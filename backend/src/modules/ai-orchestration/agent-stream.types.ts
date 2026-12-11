import type { AgentRouteKind } from "./agent-router.ts";
import type { AgentChatResponse } from "./universal-agent.service.ts";

/** Compact developer trace attached to AgentChatResponse (dev / AI_DEBUG only). */
export interface AgentDebugTrace {
  requestId: string;
  route: AgentRouteKind;
  model: string;
  thinkingBudget: number;
  ttftMs: number | null;
  totalLatencyMs: number;
  inputTokens: number;
  outputTokens: number;
  cachedTokens: number;
  stepCount: number;
  escalated: boolean;
  toolsCalled: Array<{ name: string; durationMs: number; cached: boolean; ok: boolean }>;
}

/** SSE events emitted by POST /api/ai/agent/chat/stream. */
export type AgentStreamEvent =
  | { event: "meta"; data: { requestId: string; sessionId: string; route: AgentRouteKind; model: string } }
  | { event: "status"; data: { step: string; label: string } }
  | { event: "delta"; data: { text: string } }
  | { event: "final"; data: { response: AgentChatResponse } }
  | { event: "error"; data: { code: string; message: string } };

/** Callbacks + abort signal handed to UniversalAgentService.handleTurn for streaming turns. */
export interface AgentTurnStreamOptions {
  signal?: AbortSignal;
  onMeta?: (data: Extract<AgentStreamEvent, { event: "meta" }>["data"]) => void;
  onStatus?: (data: { step: string; label: string }) => void;
  onTextDelta?: (text: string) => void;
}

/** Whether debug traces may be exposed (non-production or AI_DEBUG=true). */
export function isAgentDebugTraceEnabled(): boolean {
  return process.env.NODE_ENV !== "production" || process.env.AI_DEBUG === "true";
}

const TOOL_STATUS_LABELS_VI: Record<string, string> = {
  search_entities: "Đang tìm kiếm công việc...",
  get_entity: "Đang đọc chi tiết mục...",
  get_schedule: "Đang xem lịch...",
  analyze_workload: "Đang phân tích khối lượng công việc...",
  find_free_slots: "Đang kiểm tra lịch trống...",
  get_saved_context: "Đang đọc bộ nhớ đã lưu...",
  get_workspace_overview: "Đang xem tổng quan không gian làm việc...",
  web_lookup_reference: "Đang tra cứu tham khảo...",
  simulate_changes: "Đang mô phỏng xung đột...",
  declare_constraints: "Đang ghi nhận ràng buộc...",
  plan_schedule: "Đang xếp lịch...",
  reschedule_range: "Đang dời lịch...",
  rebalance_overload: "Đang cân bằng khối lượng quá tải...",
  ask_user: "Đang chuẩn bị câu hỏi...",
};

const TOOL_STATUS_LABELS_EN: Record<string, string> = {
  search_entities: "Searching tasks...",
  get_entity: "Reading item details...",
  get_schedule: "Checking the schedule...",
  analyze_workload: "Analyzing workload...",
  find_free_slots: "Checking free slots...",
  get_saved_context: "Reading saved memory...",
  get_workspace_overview: "Reviewing the workspace...",
  web_lookup_reference: "Looking up references...",
  simulate_changes: "Simulating conflicts...",
  declare_constraints: "Recording constraints...",
  plan_schedule: "Scheduling...",
  reschedule_range: "Rescheduling...",
  rebalance_overload: "Rebalancing overload...",
  ask_user: "Preparing questions...",
};

export function getToolStatusLabel(toolName: string, lang: "vi" | "en"): string {
  const table = lang === "vi" ? TOOL_STATUS_LABELS_VI : TOOL_STATUS_LABELS_EN;
  return table[toolName] ?? (lang === "vi" ? "Đang chuẩn bị thay đổi..." : "Preparing changes...");
}
