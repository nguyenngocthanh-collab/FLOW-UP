import type { AgentModelRole } from "./agent-config.ts";
import type { ScreenContextInput } from "./agent-system-prompt.ts";

export type AgentRouteKind =
  | "CHITCHAT_INFO"
  | "FAST_ACTION"
  | "PLANNER"
  | "EMOTIONAL_SUPPORT";

export interface AgentRouteDecision {
  route: AgentRouteKind;
  modelRole: AgentModelRole;
  reason: string;
  confidence: "HIGH" | "MEDIUM" | "FALLBACK";
  signals: string[];
}

export interface RouteTurnInput {
  message: string;
  hasAnswers?: boolean;
  intentHint?: "SCHEDULE_ADJUST" | "GOAL_PLAN";
  hasHistory?: boolean;
  screenContext?: ScreenContextInput;
}

function foldVietnamese(text: string): string {
  return text
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/đ/g, "d")
    .replace(/Đ/g, "D")
    .toLowerCase()
    .replace(/\s+/g, " ")
    .trim();
}

const MUTATION_VERB_PATTERNS: RegExp[] = [
  /\b(hoan thanh|danh dau|xong roi|mo lai|complete|reopen)\b/,
  /\b(tao viec|them viec|them \d+ viec|nhac toi|tao muc tieu|them kpi|create|add task)\b/,
  /\b(doi uu tien|ha uu tien|tang uu tien|gia han|cap nhat han|doi ten|update)\b/,
  /\b(xep viec|xep lich|dat lich|them lich|them cuoc hop|them buoi|them hop|doi lich|doi han|doi viec|go lich|schedule|move|reschedule)\b|\bxep @\[|\bdoi\b.*\b(sang|len)\b/,
];

function countDistinctMutationClauses(folded: string): number {
  let count = 0;
  for (const pat of MUTATION_VERB_PATTERNS) {
    if (pat.test(folded)) count++;
  }
  return count;
}

/**
 * Deterministic <1ms rule-based router classifying every turn into one of 4 routes.
 * Fails safe to PLANNER on long, multi-clause, destructive, planning, or uncertain inputs.
 */
export function routeAgentTurn(input: RouteTurnInput): AgentRouteDecision {
  const raw = (input.message ?? "").trim();
  const folded = foldVietnamese(raw);
  const signals: string[] = [];

  if (input.hasAnswers) {
    return {
      route: "PLANNER",
      modelRole: "planner",
      reason: "Clarification answers submitted for multi-step plan.",
      confidence: "HIGH",
      signals: ["has_answers"],
    };
  }

  if (input.intentHint === "GOAL_PLAN") {
    return {
      route: "PLANNER",
      modelRole: "planner",
      reason: "Explicit GOAL_PLAN intent hint.",
      confidence: "HIGH",
      signals: ["intent_hint_goal_plan"],
    };
  }

  // 1. Long narrative fail-safe (>160 chars)
  if (raw.length > 160) {
    return {
      route: "PLANNER",
      modelRole: "planner",
      reason: "Long narrative exceeds 160 characters; routing to full planner.",
      confidence: "HIGH",
      signals: ["length_gt_160"],
    };
  }

  // 2. Emotional / burnout / stress support (checked before generic planner unless explicit mutation)
  const emotionalCue =
    /\b(met moi|met ra roi|kiet suc|stress|cang thang|ap luc|lo lang|so khong kip|roi tung|chan nan|nan khong muon|mat dong luc|mat phuong huong|be tac|burnout|overwhelmed|exhausted|anxious|stressed|nhieu viec qua)\b/.test(
      folded,
    );
  const hasExplicitConcreteCommand =
    /\b(tao viec|dat lich|xep lich|xep viec|doi lich|go lich|hoan thanh|xoa|delete)\b/.test(folded);

  if (emotionalCue && !hasExplicitConcreteCommand) {
    signals.push("emotional_cue");
    return {
      route: "EMOTIONAL_SUPPORT",
      modelRole: "fast_action",
      reason: "Detected emotional fatigue/stress expression without mutation command.",
      confidence: "HIGH",
      signals,
    };
  }

  // 3. Compound / multi-clause mutation fail-safe
  const hasCompoundConnector = /\b(va|roi|dong thoi|sau do|and|then)\b|,/.test(folded);
  const distinctVerbFamilies = countDistinctMutationClauses(folded);
  const sentenceBreaks = folded.split(/[.!?;]+/).filter((s) => s.trim().length > 0).length;
  if (
    distinctVerbFamilies >= 2 ||
    (hasCompoundConnector && raw.length > 100) ||
    (sentenceBreaks >= 2 && distinctVerbFamilies >= 1 && raw.length > 80)
  ) {
    return {
      route: "PLANNER",
      modelRole: "planner",
      reason: "Multi-clause or compound request detected; fail-safe to PLANNER.",
      confidence: "HIGH",
      signals: ["multi_clause"],
    };
  }

  // 4. Destructive / bulk / rebalance / split / planning / workload analysis -> PLANNER
  const isRemoveScheduleOnly = /\b(go lich|remove schedule|xoa lich)\b/.test(folded);
  if (!isRemoveScheduleOnly && /\b(xoa|delete|archive|huy viec|bo viec)\b/.test(folded)) {
    return {
      route: "PLANNER",
      modelRole: "planner",
      reason: "Destructive action requires full planner and confirmation pipeline.",
      confidence: "HIGH",
      signals: ["destructive"],
    };
  }

  if (
    /\b(tat ca|toan bo|chuyen het|doi het|hang loat|sap xep lai|toi uu|can bang|gian lich|tach viec|chia nho|split|rebalance|giam bot viec|dong loat)\b/.test(
      folded,
    )
  ) {
    return {
      route: "PLANNER",
      modelRole: "planner",
      reason: "Bulk/rebalance/split operation routed to PLANNER.",
      confidence: "HIGH",
      signals: ["bulk_or_rebalance"],
    };
  }

  if (
    /\b(lap ke hoach|lo trinh|roadmap|muon hoc|muon gioi|muon tang|tap gym|giam can|co nen|phan tich|so sanh|danh doi|tam hoan|lam sao xong kip|co kip khong|kiem tra tai|tai lich|tuan nay on khong|workload|burnout|qua tai)\b/.test(
      folded,
    ) ||
    (/\bke hoach\b/.test(folded) && !/\b(xem lai ke hoach|xem ke hoach)\b/.test(folded)) ||
    (/\bquyet dinh\b/.test(folded) && !/\b(xem lai quyet dinh|xem quyet dinh)\b/.test(folded))
  ) {
    return {
      route: "PLANNER",
      modelRole: "planner",
      reason: "Planning, trade-off, or workload analysis routed to PLANNER.",
      confidence: "HIGH",
      signals: ["planning_or_analysis"],
    };
  }

  if (/\b(ghi nho|luu y|nho giup|hay ban|remember that)\b/.test(folded)) {
    return {
      route: "PLANNER",
      modelRole: "planner",
      reason: "Memory persistence routed to PLANNER.",
      confidence: "HIGH",
      signals: ["memory_write"],
    };
  }

  if (/^(len lich giup( toi)?|doi gio hop|tao du an moi|sap xep giup( toi)?)$/.test(folded)) {
    return {
      route: "PLANNER",
      modelRole: "planner",
      reason: "Ambiguous short planning/disambiguation request routed to PLANNER.",
      confidence: "MEDIUM",
      signals: ["ambiguous_short_plan"],
    };
  }

  // Short @mention inspection query without a mutation verb -> FAST_ACTION (has get_entity + search_entities)
  if (/@\[[^\]]+\]/.test(raw) && distinctVerbFamilies === 0) {
    return {
      route: "FAST_ACTION",
      modelRole: "fast_action",
      reason: "Short @mention inspection query routed to FAST_ACTION.",
      confidence: "MEDIUM",
      signals: ["mention_inspection"],
    };
  }

  // 5. CHITCHAT_INFO: greetings, gratitude, capabilities, overview/saved-context recall
  const isGreetingOrThanks =
    /^(xin chao|chao|chao ban|hello|hi|hey|cam on|cam on ban|thank|thanks)\b/.test(folded) ||
    /\b(cam on.*nhe|ban lam duoc gi|ban la ai|ban giup duoc gi|nhe dau hon)\b/.test(folded);
  const isOverviewOrRecall =
    /\b(tong quan|xem lai ke hoach|xem ke hoach|hom nay lam gi|hom nay co viec gi|xem lai quyet dinh|xem quyet dinh|workspace overview|cap nhat muc tieu)\b/.test(
      folded,
    ) && distinctVerbFamilies === 0;

  if (isGreetingOrThanks || isOverviewOrRecall) {
    return {
      route: "CHITCHAT_INFO",
      modelRole: "fast_action",
      reason: isGreetingOrThanks
        ? "Conversational greeting/gratitude/capability query."
        : "Pure overview or saved decision recall.",
      confidence: "HIGH",
      signals: [isGreetingOrThanks ? "chitchat" : "overview_recall"],
    };
  }

  // 6. FAST_ACTION: single-step mutation or fast schedule/slot/search lookup
  const isFastLookup =
    /\b(co lich gi|lich hom nay|lich ngay mai|lich trinh|khung trong|gio trong|ranh luc nao|free slot|tim kiem|search)\b/.test(
      folded,
    ) || /\btim\b.*\b(viec|muc tieu|du an)\b/.test(folded);

  if (distinctVerbFamilies === 1 || isFastLookup) {
    return {
      route: "FAST_ACTION",
      modelRole: "fast_action",
      reason: isFastLookup
        ? "Fast schedule/free-slot/entity lookup."
        : "Clear single-step entity/schedule operation.",
      confidence: "HIGH",
      signals: [isFastLookup ? "fast_read" : "single_mutation"],
    };
  }

  // 7. Fail-safe default -> PLANNER
  return {
    route: "PLANNER",
    modelRole: "planner",
    reason: "Default fail-safe fallback to PLANNER.",
    confidence: "FALLBACK",
    signals: ["default_fallback"],
  };
}
