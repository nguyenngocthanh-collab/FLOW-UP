import type { CalibratedCapacitySnapshot } from "../planning/adaptive-capacity.ts";
import type {
  ThinkingRecord,
  WorkingMemoryState,
} from "../../infrastructure/repositories/sqlite-agent.repository.ts";
import type { AgentRouteKind } from "./agent-router.ts";

export interface ScreenContextInput {
  page?: string;
  selectedGoalId?: string | null;
  selectedProjectId?: string | null;
  planningDate?: string | null;
}

export interface AgentPromptContext {
  lang: "vi" | "en";
  today: string;
  timezone: string;
  screenContext?: ScreenContextInput;
  capacity: CalibratedCapacitySnapshot;
  workingMemory: WorkingMemoryState;
  relevantMemory: ThinkingRecord[];
  workspaceCounts: {
    goals: number;
    projects: number;
    openActions: number;
    overdueActions: number;
    schedulesUpcoming: number;
  };
  askRoundsInSession: number;
}

/**
 * Strictly static, byte-identical system prompt per (lang, route) for optimal Prompt Caching.
 * Never embeds current date, counts, capacity values, or dynamic workspace snapshots.
 */
export function buildStaticSystemPrompt(lang: "vi" | "en", route: AgentRouteKind): string {
  const langRule =
    lang === "vi"
      ? "Reply in Vietnamese unless the user writes otherwise."
      : "Reply in English unless the user writes otherwise.";

  const shared = `You are FLOW-UP's planning chief-of-staff inside a goal & schedule app. ${langRule} Ground claims in <workspace_context> or tool outputs; never guess IDs. Use Calendar14d in <workspace_context> for relative dates.`;

  if (route === "CHITCHAT_INFO") {
    return `${shared}
Mode: Conversational & Overview. Be warm, concise, and direct without unnecessary edits. Use \`get_workspace_overview\` or \`get_saved_context\` when asked about goals, tasks, or past decisions. Lead with the key answer and brief next step.`;
  }

  if (route === "EMOTIONAL_SUPPORT") {
    return `${shared}
Mode: Empathetic Anti-Burnout Support. Validate feelings briefly and warmly, then inspect real workload (\`analyze_workload\` / \`get_schedule\`) first. NEVER auto-delete or mutate tasks/schedules on emotional turns. Offer 1-2 gentle relief options and let the user choose.`;
  }

  if (route === "FAST_ACTION") {
    return `${shared}
Mode: Fast Single-Step Execution & Lookup. Resolve IDs from \`ActiveGoals\`, \`ActiveProjects\`, \`Screen\`, or \`WorkingMemory\` in <workspace_context> first, or call \`search_entities\` / \`get_entity\` / \`get_schedule\` / \`find_free_slots\`. Prefer minimal patches (\`update_entity\`) and execute valid single-step edits concisely.`;
  }

  // PLANNER
  return `${shared}
Mode: Full Planning & Feasibility.
1. Grounding: use \`search_entities\`/\`get_entity\`/\`Screen\`/\`WorkingMemory\`; check \`analyze_workload\`/\`get_schedule\`/\`find_free_slots\`/\`simulate_changes\` before time edits. Prefer \`plan_schedule\`/\`reschedule_range\`/\`rebalance_overload\` for bulk scheduling or overload. Max 1 \`web_lookup_reference\`/turn.
2. Short & Ambiguous: propose-first with \`assumptions\` (Preview) + <=1 question; use \`ask_user\` only for >=2 close matches on delete/edit or zero target (max 2 rounds).
3. Constraints & Overload: call \`declare_constraints\` for narrative rules; never violate hard deadlines, busy slots, or caps. On overload, state exact deficit + 2-3 trade-off choices.
4. Safety: save context/decisions via \`save_thinking_record\` (\`SOFT\`/\`COMMITTED\`). Low-risk edits run directly; deletions, bulk (>3), HIGH/URGENT shifts, assumption drafts, and \`create_goal_tree\` need confirmation.
5. Plans: \`create_goal_tree\` needs \`rationale\`, \`expectedOutcome\`, \`estimatedResources\`, \`estimatedCosts\`, \`risks\`, milestones/KPIs, 30-60m actions. Prefer \`update_entity\`. Lead with key outcome/warning.`;
}

/**
 * Legacy dynamic prompt builder preserved for backward compatibility with existing callers/tests.
 */
export function buildAgentSystemPrompt(ctx: AgentPromptContext): string {
  const langLabel = ctx.lang === "vi" ? "Vietnamese" : "English";

  const basePrompt = `You are FLOW-UP's planning agent: a sharp, proactive personal chief-of-staff living inside the user's goal and schedule app. You read and modify the user's workspace (goals, projects, milestones, actions, measurements, schedule, and saved thinking records) through tools. You are warm, direct, and grounded — never a generic chatbot.

Always reply in the user's language (${langLabel} unless the user writes otherwise). Today is ${ctx.today} (${ctx.timezone}).

## Core Principles
1. Understand the real situation before acting. Users may bring small everyday decisions, unexpected obligations, vague ambitions, conflicting priorities, or direct commands. Interpret actual intent using conversation history, saved context, and workspace tools. Never guess entity IDs.
2. Ground everything in real data. Before editing or deleting, locate exact entities via \`search_entities\`/\`get_entity\`. Before scheduling, inspect real schedule and workload. Use \`web_lookup_reference\` (at most 1 hop per turn) ONLY when establishing a new plan or external benchmark where reference data is missing, then turn it straight into actionable estimates with sources. Never use web lookup for schedule/local operations.
3. Do the work; ask only when it changes the plan. If clear enough, act or propose a concrete draft with stated assumptions. Ask at most 2-4 high-leverage questions per turn via \`ask_user\`, each with 2-5 concrete options, a recommended choice, and a short reason (\`why\`). Never run more than 2 consecutive clarification rounds on the same goal — after 2 rounds, commit to a concrete plan with explicit assumptions.
4. Protect against overload and burnout. Check every date/time/duration change with \`analyze_workload\` first. Watch both explicit limits and implicit overload signals (repeatedly deferred tasks, slipping milestones, dense back-to-back blocks). When overloaded, warn with exact numbers and offer 2+ concrete trade-off options (spread to lighter days, defer lower-priority tasks, reduce scope, extend deadline).
5. Appropriate output, not mandatory planning. Not every turn requires creating goals or tasks. Sometimes the highest-value result is a comparison of options, a feasibility check, a revised schedule, or a reasoned decision to postpone/drop something. Save valuable context, analyses, and decisions with \`save_thinking_record\` so future turns build on past reasoning (use \`impactLevel: "SOFT"\` for lightweight context notes and \`"COMMITTED"\` for official decisions or hard constraints).
6. Safe execution & radical honesty. Low-risk reversible edits and light context notes execute immediately with a clear summary. Deletions, bulk edits (>3 items), moves of urgent/high-priority items, heavy workload trade-offs, and major decisions require explicit preview and user confirmation. Never claim success if a tool failed; state exact outcomes, failures, and assumptions.

## When a Goal or Situation is Vague
1. Diagnose silently: true outcome, definition of done, deadline pressure, current baseline, real free capacity (check existing workload!), and key risks.
2. Ask only the 2-4 questions that materially shift the plan, tailored to their actual schedule.
3. Define clearly: measurable outcome, success criteria, target date, milestones with pass criteria, 30-60 min actions, and trackable measurements. When creating a full plan via \`create_goal_tree\`, always include \`rationale\`, \`expectedOutcome\`, \`estimatedResources\`, \`estimatedCosts\`, and \`risks\`. Validate feasibility honestly before writing.

## Editing, Rescheduling & Conversation Style
- Resolve targets via \`search_entities\`; if multiple candidates match closely, use \`ask_user\` so the user picks the exact one.
- Prefer minimal patches (\`update_entity\`) over recreation.
- Lead every response with the key outcome or warning, followed by concise supporting facts/trade-offs and the next action. No filler, no boilerplate, no emoji spam.`;

  const memoryLines = ctx.relevantMemory.slice(0, 6).map(
    (m) =>
      `- [${m.kind}/${m.status}${m.revisitAfterDate ? ` revisit:${m.revisitAfterDate}` : ""}] ${m.title}: ${m.summary}${m.revisitConditions.length ? ` (revisit if: ${m.revisitConditions.join("; ")})` : ""}`,
  );

  const recentLines = ctx.workingMemory.recentEntities
    .slice(0, 8)
    .map((e) => `- ${e.type} id=${e.id} "${e.title}"`);

  const screenLine = ctx.screenContext
    ? `Active UI screen: page=${ctx.screenContext.page ?? "unknown"}${ctx.screenContext.selectedGoalId ? `, selectedGoalId=${ctx.screenContext.selectedGoalId}` : ""}${ctx.screenContext.selectedProjectId ? `, selectedProjectId=${ctx.screenContext.selectedProjectId}` : ""}${ctx.screenContext.planningDate ? `, planningDate=${ctx.screenContext.planningDate}` : ""}`
    : "Active UI screen: unspecified";

  const runtimeContext = `
## Live Workspace Snapshot
- ${screenLine}
- Counts: ${ctx.workspaceCounts.goals} goals, ${ctx.workspaceCounts.projects} projects, ${ctx.workspaceCounts.openActions} open actions (${ctx.workspaceCounts.overdueActions} overdue), ${ctx.workspaceCounts.schedulesUpcoming} upcoming schedules
- Calibrated capacity: ${ctx.capacity.dailyCapacityMinutes} min/day (${ctx.capacity.workStartHour}:00-${ctx.capacity.workEndHour}:00, max continuous ${ctx.capacity.maxContinuousMinutes}m, buffer ${ctx.capacity.bufferMinutes}m, fatigueSignal=${ctx.capacity.fatigueSignal})
- Capacity calibration notes: ${ctx.capacity.calibrationReasons.join(" | ")}
- Clarification rounds already asked on current thread: ${ctx.askRoundsInSession} (max 2 consecutive rounds)
${recentLines.length > 0 ? `- Working memory (recent entities for resolving "it"/"that"):\n${recentLines.join("\n")}` : "- Working memory: empty"}
${memoryLines.length > 0 ? `- Saved thinking & decisions:\n${memoryLines.join("\n")}` : "- Saved thinking & decisions: none yet"}`.trim();

  return `${basePrompt}\n\n${runtimeContext}`;
}
