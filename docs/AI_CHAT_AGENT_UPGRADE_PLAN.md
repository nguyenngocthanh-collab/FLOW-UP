# FLOW-UP — AI Chat Agent Comprehensive Upgrade Runbook (v2)

> **Document Role:** Canonical Single-Source-of-Truth Specification & Multi-Session Execution Runbook  
> **Plan Status:** `READY_FOR_PHASED_EXECUTION` *(User duyệt từng Phase trước khi chạy)*  
> **Last Updated:** 2026-12-11  
> **Codebase Baseline:** 223/223 backend tests + 9/9 frontend tests passing (`pnpm test:all`)

---

## 0. QUY TẮC BẮT BUỘC DÀNH CHO PHIÊN CHAT MỚI (AGENT EXECUTION CONTRACT)

Bất kỳ phiên AI chat mới nào được giao triển khai theo tài liệu này **BẮT BUỘC** đọc mục này trước khi viết code:

1. **Đọc trạng thái hiện tại trước khi làm:**
   - Kiểm tra bảng **Section 1 (Phase Tracker)** và **Section 7 (Execution & Measurement Log)** ở cuối file để biết Phase nào đã hoàn tất (`[x]`), các quyết định đã chốt, và chỉ số Baseline/KPI hiện hành.
2. **Tuân thủ tuyệt đối phạm vi 1 Phase duy nhất:**
   - **CHỈ** triển khai đúng Phase mà người dùng duyệt trong tin nhắn mở đầu (ví dụ: `"Triển khai Phase 0"`).
   - **TUYỆT ĐỐI KHÔNG** làm trước các phần nằm trong mục `Out-of-Scope` của Phase đó hoặc nhảy sang Phase kế tiếp.
   - **CHỈ** chạm đúng các file liệt kê trong Phase (chỉ thêm file phát sinh nếu thật sự cần cho typecheck/test và phải ghi rõ vào Log cuối file).
3. **Bất biến kiến trúc không được phá vỡ (Non-Negotiable Invariants):**
   - Stack thật: Node `>=20` (hiện tại `v26`), SQLite built-in `node:sqlite` (`DatabaseSync`), backend TypeScript ESM (dùng đuôi `.ts` trong import nội bộ), `@google/genai@^3.5.0`, React 18 + Vite 6, Vitest 3.2.4, package manager `pnpm`.
   - Nguyên tắc lõi: **AI chỉ phát lệnh/tool call có cấu trúc — Server xác thực, đánh giá rủi ro, thực thi qua domain services và phát hành Idempotent Undo Receipt.**
   - Tương thích ngược 100%: Giữ hoạt động nguyên vẹn `POST /api/ai/agent/chat`, `createConfiguredLLMClient()`, `runScopedAgentTurn()`, các routes legacy `/api/ai/goal-*`, `/api/ai/smart-schedule*`, và tên các read tools hiện có (`search_entities`, `get_entity`, `get_schedule`, `analyze_workload`, `find_free_slots`, `get_saved_context`, `get_workspace_overview`, `web_lookup_reference`).
   - SQLite Triggers (`DOMAIN_GUARDS_SQL` trong `schema.ts`): `milestones` thuộc đúng 1 `goal_id` **XOR** `project_id`; `actions` không được đồng thời có cả `project_id` và `goal_id`.
   - Không over-engineer: **KHÔNG** thêm Vector DB / Embedding / thư viện nặng mới.
4. **Cổng nghiệm thu bắt buộc trước khi kết thúc mỗi Phase:**
   - Chạy lần lượt:
     ```powershell
     pnpm backend:typecheck
     pnpm typecheck
     pnpm test:all
     ```
   - Từ Phase 0 trở đi, chạy thêm:
     ```powershell
     pnpm eval:agent
     ```
     *(Chạy thêm `pnpm eval:agent:live` nếu môi trường có `GEMINI_API_KEY` / `AI_API_KEY` và người dùng yêu cầu đo Live LLM.)*
   - **Bắt buộc cập nhật lại chính file `docs/AI_CHAT_AGENT_UPGRADE_PLAN.md`:**
     - Đổi trạng thái Phase vừa hoàn tất sang `[x] Done (YYYY-MM-DD)` trong **Section 1 (Phase Tracker)**.
     - Ghi thêm 1 block kết quả vào **Section 7 (Execution & Measurement Log)**: các file đã sửa/tạo, bảng KPI đạt/chưa đạt so với mốc trước, và lưu ý bàn giao cho Phase kế tiếp.
   - **DỪNG LẠI** sau khi báo cáo kết quả Phase vừa làm; chờ người dùng duyệt mới sang Phase tiếp theo.

---

## 1. PHASE TRACKER (NGUỒN SỰ THẬT TIẾN ĐỘ)

| Phase | Tên Phase | Điều kiện tiên quyết | Trạng thái | Trục tác động chính | Cổng kiểm chứng |
| :--- | :--- | :--- | :--- | :--- | :--- |
| **Phase 0** | Core Bug Fixes, Role-Based Model Registry & Eval/Telemetry Baseline | Không | `[x] Done (2026-12-11)` | Độ tin cậy + Đo lường + Chi phí | `pnpm test:all` + `pnpm eval:agent` |
| **Phase 1** | Context Optimization, Rule-Based Router, Tool Subsetting & Fast-Path | Phase 0 `[x]` | `[x] Done (2026-12-11)` | Hiệu năng (↓≥50% token) + Tốc độ | `pnpm test:all` + `pnpm eval:agent` |
| **Phase 2** | Controlled Loop, SSOT `simulate_changes`, Deterministic Planners & Hard Inputs | Phase 1 `[x]` | `[x] Done (2026-12-11)` | Độ thông minh (≥90% không xung đột) | `pnpm test:all` + `pnpm eval:agent` (+ live) |
| **Phase 3** | End-to-End SSE Streaming, Step Status & Dev Debug Trace | Phase 1 `[x]` *(khuyến nghị sau Phase 2)* | `[x] Done (2026-12-11)` | Tốc độ cảm nhận (TTFT < 1.5s) | `pnpm test:all` + streaming tests |
| **Phase 4** | Structured UX (`@mention`, Partial Approval, Reject-with-Reason, Quick-Replies, Optimistic Sync) | Phase 2 `[x]` & Phase 3 `[x]` | `[x] Done (2026-12-11)` | Độ chính xác (≥95% mention) + UX | `pnpm test:all` + UI tests |
| **Phase 5** | Rolling Summary, Editable Durable Memory, Duration Calibration & Proactive Assistant | Phase 0–4 `[x]` | `[x] Done (2026-12-11)` | Bền vững dài hạn + Cá nhân hóa | `pnpm test:all` + `pnpm eval:agent` (+ live) |

---

## 2. AUDIT CODEBASE THỰC TẾ & 5 LỖI NỀN CẦN VÁ

### 2.1 Kiến trúc hiện trạng (Verified From Code)
- **Schema:** [schema.ts](file:///w:/Projects/FLOW-UP/backend/src/infrastructure/database/schema.ts) — `workspaces`, `goals`, `projects`, `milestones`, `actions`, `action_executions`, `daily_plans`, `schedules`, `measurements`, `measurement_records`, `agent_sessions`, `agent_messages`, `agent_proposals`, `agent_execution_receipts`, `agent_thinking_records`, `agent_record_links`, `user_capacity_profiles`, `execution_signals`.
- **AI Entry & Loop:** [ai.routes.ts](file:///w:/Projects/FLOW-UP/backend/src/api/routes/ai.routes.ts) → [universal-agent.service.ts](file:///w:/Projects/FLOW-UP/backend/src/modules/ai-orchestration/universal-agent.service.ts) → [model-registry.ts](file:///w:/Projects/FLOW-UP/backend/src/modules/ai-orchestration/model-registry.ts) → [agent-operations.ts](file:///w:/Projects/FLOW-UP/backend/src/modules/ai-orchestration/agent-operations.ts) → [schedule-engine.ts](file:///w:/Projects/FLOW-UP/backend/src/modules/planning/schedule-engine.ts).
- **Frontend Chat:** [App.tsx](file:///w:/Projects/FLOW-UP/src/app/App.tsx) → [AppLayout.tsx](file:///w:/Projects/FLOW-UP/src/app/AppLayout.tsx) → [AssistantPanel.tsx](file:///w:/Projects/FLOW-UP/src/features/assistant/AssistantPanel.tsx), [AgentPlanCard.tsx](file:///w:/Projects/FLOW-UP/src/features/assistant/AgentPlanCard.tsx), [AgentMemoryView.tsx](file:///w:/Projects/FLOW-UP/src/features/assistant/AgentMemoryView.tsx), [api.ts](file:///w:/Projects/FLOW-UP/src/lib/api.ts).

### 2.2 Nút thắt Token & Latency chính
1. **Tool Schema Bloat:** Luôn gửi cả **22 tools** (~3,000+ input tokens) ở mọi lượt lặp kể cả chitchat/lệnh 1 bước.
2. **Extra LLM Turn Tax:** Lệnh đơn giản (`complete_action`, `create_entity`) phải gọi LLM 2 lần (Turn 0 phát tool → Turn 1 chỉ viết câu xác nhận).
3. **Không có Streaming:** Blocking `generateContent` → TTFT = Total Latency (8–25s).
4. **Mất Prompt Caching & Thiếu neo ngữ cảnh nhẹ:** `Today is ...` và `runtimeContext` động nằm trong `systemInstruction`; thiếu bảng 14 ngày tới, thiếu Entity Index gọn (Goals/Projects), `screenContext` chỉ truyền raw UUID; lịch sử nạp nguyên văn 20 tin nhắn.
5. **DB Load & Tuần tự:** `loadWorkspaceReality()` query `schedules("0001-01-01", "9999-12-31")` mọi lượt; read tools trong cùng turn chạy `await` tuần tự và không có cache theo turn.

### 2.3 5 Lỗi nền thực tế (Vá ở Phase 0)
- **BUG-1 (`adaptive-capacity.ts:128, 229-246`):** `calibrate({ persist: true })` chạy mỗi lượt chat và nhân dồn `0.85`/`0.92` (hoặc `1.10`) vào `profile.dailyCapacityMinutes` đã biến đổi → kéo sập sức chứa về `120p/ngày` (hoặc tăng trần `540p/ngày`).
- **BUG-2 (`model-registry.ts:275`):** `thinkingBudget === 0` bị bỏ qua thay vì gửi `thinkingConfig: { thinkingBudget: 0 }`; `OpenAICompatibleLLMClient` thiếu retry/fallback.
- **BUG-3 (`schedule-engine.ts:254-301` + `agent-operations.ts:1009-1024`):** Chưa check xung đột nội bộ giữa các lịch mới trong cùng batch; chưa check đè `busyWindows`; `opt-spread` hardcode `09:00` không dùng `findConflictFreeSlots`.
- **BUG-4 (`agent-operations.ts:482, 809, 1500, 1530`):** `Math.min(23, Math.floor(endMin / 60))` làm lịch qua 23:59 sinh `endAt <= startAt`.
- **BUG-5 (`universal-agent.service.ts:1012-1081`):** `approveProposal` tin raw `input.operations` từ client; Approve/Reject không ghi sự kiện vào `agent_messages`.

---

## 3. HỢP ĐỒNG DỮ LIỆU CHUNG GIỮA CÁC PHASE (SHARED CONTRACTS)

> Các phiên chat triển khai Phase 0 → Phase 5 **phải dùng đúng tên trường & kiểu dữ liệu** dưới đây để không lệch nhau giữa các phiên!

### 3.1 Model Roles & Telemetry Schema (Phase 0)
```ts
// backend/src/modules/ai-orchestration/agent-config.ts
export type AgentModelRole = "planner" | "fast_action" | "summarizer" | "proactive";

export interface RoleModelSpec {
  role: AgentModelRole;
  provider: "gemini" | "openai-compatible";
  model: string;
  fallbackModels: string[];
  thinkingBudget: number; // 0 = disabled explicitly, >0 = token budget
  maxOutputTokens: number;
  timeoutMs: number;
}
```

```sql
-- Thêm vào SCHEMA_SQL trong backend/src/infrastructure/database/schema.ts
CREATE TABLE IF NOT EXISTS agent_telemetry (
  id TEXT PRIMARY KEY,
  request_id TEXT NOT NULL,
  session_id TEXT,
  user_id TEXT NOT NULL,
  workspace_id TEXT NOT NULL,
  receipt_id TEXT,
  route TEXT NOT NULL,
  model TEXT NOT NULL,
  thinking_budget INTEGER NOT NULL DEFAULT 0,
  ttft_ms INTEGER,
  total_latency_ms INTEGER NOT NULL,
  input_tokens INTEGER NOT NULL DEFAULT 0,
  output_tokens INTEGER NOT NULL DEFAULT 0,
  cached_tokens INTEGER NOT NULL DEFAULT 0,
  step_count INTEGER NOT NULL DEFAULT 0,
  tool_calls_json TEXT NOT NULL DEFAULT '[]',
  tool_valid INTEGER NOT NULL DEFAULT 1,
  escalated INTEGER NOT NULL DEFAULT 0,
  undo_triggered INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_agent_telemetry_ws_created
  ON agent_telemetry(workspace_id, created_at);
CREATE INDEX IF NOT EXISTS idx_agent_telemetry_receipt
  ON agent_telemetry(receipt_id);
```

### 3.2 Route Enum (Phase 1+)
```ts
export type AgentRouteKind =
  | "CHITCHAT_INFO"
  | "FAST_ACTION"
  | "PLANNER"
  | "EMOTIONAL_SUPPORT";
```

### 3.3 Extended Chat Input / Output & SSE Events (Phase 2, 3, 4)
```ts
export interface AgentMentionRef {
  entityType: "goal" | "project" | "milestone" | "action";
  entityId: string;
  title?: string;
}

export interface AgentQuickReply {
  id: string;
  label: string;
  value: string;
  isDefault?: boolean;
}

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

// SSE events từ POST /api/ai/agent/chat/stream (Phase 3)
export type AgentStreamEvent =
  | { event: "meta"; data: { requestId: string; sessionId: string; route: AgentRouteKind; model: string } }
  | { event: "status"; data: { step: string; label: string } }
  | { event: "delta"; data: { text: string } }
  | { event: "final"; data: { response: AgentChatResponse } }
  | { event: "error"; data: { code: string; message: string } };

// Partial Approval payload cho POST /api/ai/agent/proposals/:id/approve (Phase 4)
export interface ApproveProposalRequest {
  optionId?: string;
  selectedOperationIndices?: number[];
  planFilter?: {
    includeProject?: boolean;
    milestoneIndices?: number[];
    actionIndices?: number[];
    measurementIndices?: number[];
  };
  lang?: "vi" | "en";
  timezone?: string;
}
```

---

## 4. CHI TIẾT TRIỂN KHAI TỪNG PHASE

---

### PHASE 0: Core Bug Fixes, Role-Based Model Registry & Eval/Telemetry Baseline

- **Điều kiện tiên quyết:** Không.
- **Mục tiêu & KPI nghiệm thu:**
  - Vá 100% BUG-1 đến BUG-5 kèm unit tests chống tái diễn.
  - Có `ModelRegistry` hỗ trợ 4 vai trò (`planner`, `fast_action`, `summarizer`, `proactive`) + explicit `thinkingBudget` + retry backoff/jitter + fallback cho cả Gemini và OpenAI-compatible.
  - Có bảng `agent_telemetry` tự động ghi mọi lượt chat và tự đánh dấu `undo_triggered = 1` khi gọi `undoByReceiptId`.
  - Có bộ **Eval Harness 80 kịch bản tiếng Việt** chạy bằng 1 lệnh (`pnpm eval:agent` cho Tier A offline `<10s`, `pnpm eval:agent:live` cho Tier B real LLM) và lưu file kết quả Baseline (`backend/eval/results/phase0-baseline.json`).

#### In-Scope (Làm đúng các đầu mục sau)
1. **Vá BUG-1 (`adaptive-capacity.ts`):**
   - Lưu `baseDailyCapacityMinutes` trong `CapacityCalibrationMeta` (khởi tạo = `HUMAN_BASELINE_CAPACITY.dailyCapacityMinutes = 360` nếu chưa có).
   - Luôn tính `effectiveMinutes` từ `ctxAdj.explicitDailyMinutes ?? profile.calibrationMeta.baseDailyCapacityMinutes ?? 360`, tuyệt đối không lấy `profile.dailyCapacityMinutes` đã giảm để nhân tiếp!
   - Test bắt buộc: gọi `calibrate({ ..., persist: true })` 10 lần liên tiếp với 1 feedback `OVERLOADED` → `dailyCapacityMinutes` giữ nguyên ở `306`, không tụt về `120`.
2. **Vá BUG-2 & Role-Based Registry (`agent-config.ts`, `model-registry.ts`, `gemini.provider.ts`):**
   - Trong `agent-config.ts`: thêm `roles: Record<AgentModelRole, RoleModelSpec>` đọc từ env (`AI_MODEL_PLANNER`, `AI_MODEL_FAST`, `AI_MODEL_SUMMARIZER`, `AI_MODEL_PROACTIVE`, `AI_THINKING_PLANNER`, `AI_THINKING_FAST`, `AI_THINKING_SUMMARIZER`, `AI_THINKING_PROACTIVE`), fallback sạch về `AI_MODEL` / `GEMINI_MODEL`.
   - Trong `GeminiLLMClient`: truyền `thinkingConfig: { thinkingBudget }` kể cả khi `thinkingBudget === 0`; thêm auto-fallback nếu model trả HTTP 400 vì không hỗ trợ `thinkingConfig` (cache tên model không hỗ trợ trong bộ nhớ process và retry không có `thinkingConfig`). Đọc thêm `cachedTokens: response.usageMetadata?.cachedContentTokenCount`.
   - Trong `OpenAICompatibleLLMClient`: bổ sung `runWithRetryAndFallback` (backoff `400ms`, `1200ms` + jitter, thử lần lượt `fallbackModels`, đọc `usage.prompt_tokens`/`completion_tokens`/`prompt_tokens_details.cached_tokens`).
   - Xuất `createRoleLLMClient(role, overrides?)` và `AgentModelRegistry` (giữ `createConfiguredLLMClient()` dùng mặc định vai trò `planner`).
3. **Vá BUG-3 (`schedule-engine.ts`, `agent-operations.ts`):**
   - Thêm `conflictKind?: "SCHEDULE" | "BUSY_WINDOW" | "INTRA_BATCH"` vào `ScheduleConflictInfo`.
   - Trong `simulateScheduleAndWorkload`: (a) kiểm tra va chạm từng cặp trong `addSchedules` và `moveSchedules`; (b) kiểm tra va chạm với `busyWindows` trong ngày tương ứng.
   - Trong `evaluateOperationBatch` (`agent-operations.ts:1009-1024`): nhánh `opt-spread` gọi `findConflictFreeSlots()` để chọn giờ trống thật thay vì hardcode `9:00` (nếu không tìm thấy slot trong ngày đầu thì thử ngày thoáng kế tiếp).
4. **Vá BUG-4 (`agent-operations.ts`):**
   - Tạo helper `computeLocalEndISO(date, startHour, startMinute, durationMinutes, tz)` xử lý đúng trường hợp `endTotalMin >= 1440` bằng `addDaysISO(date, Math.floor(endTotalMin / 1440))`, dùng chung ở `move_schedule`, `SCHEDULE_ACTION`, `CREATE_SCHEDULED_EVENT`.
5. **Vá BUG-5 (`universal-agent.service.ts`):**
   - Khi `approveProposal` thành công → gọi `this.agentRepo.appendMessage(proposal.sessionId, "system", ...)` ghi nhận gọn phương án vừa duyệt.
   - Khi `rejectProposal` thành công → ghi nhận gọn proposal đã bị từ chối vào `agent_messages`.
6. **Telemetry & Eval Harness 80 kịch bản VI:**
   - Thêm bảng `agent_telemetry` vào `schema.ts`, methods tương ứng trong `sqlite-agent.repository.ts`, và service `agent-telemetry.service.ts`.
   - Nối ghi telemetry ở cuối `handleTurn()` (kể cả error/repair path) và gọi `markTelemetryUndoneByReceipt(receiptId)` trong `undoByReceiptId()`.
   - Tạo `backend/eval/scenarios.vi.ts` gồm đúng **80 kịch bản tiếng Việt**:
     - 20 lệnh rõ ràng (`clear_command`)
     - 25 tin ngắn mơ hồ (`short_ambiguous`)
     - 18 đoạn kể hoàn cảnh dài (`long_narrative`)
     - 12 tình huống quá tải / xung đột / cảm xúc (`overload_conflict_emotional`)
     - 5 tình huống `@mention` & đồng tham chiếu (`mention_coref`)
   - Tạo `backend/eval/run-agent-eval.ts` hỗ trợ `--mode=offline` (Tier A, deterministic/scripted, \$0, `<10s`) và `--mode=live` (Tier B, gọi LLM thật khi có API key), xuất bảng Markdown + lưu JSON vào `backend/eval/results/`.
   - Thêm scripts vào `package.json`: `"eval:agent": "vite-node backend/eval/run-agent-eval.ts --mode=offline"`, `"eval:agent:live": "vite-node backend/eval/run-agent-eval.ts --mode=live"`.

#### Out-of-Scope (KHÔNG làm ở Phase 0)
- Không làm Rule-Based Router hay Tool Subsetting (Phase 1).
- Không sửa giao diện Frontend (Phase 3, 4, 5).
- Không thêm SSE Streaming (Phase 3) hay Deterministic Planners mới (Phase 2).

#### Danh sách file
- **[MODIFY]** `backend/src/infrastructure/database/schema.ts`
- **[MODIFY]** `backend/src/infrastructure/repositories/sqlite-agent.repository.ts`
- **[MODIFY]** `backend/src/modules/planning/adaptive-capacity.ts`
- **[MODIFY]** `backend/src/modules/planning/schedule-engine.ts`
- **[MODIFY]** `backend/src/modules/ai-orchestration/agent-operations.ts`
- **[MODIFY]** `backend/src/modules/ai-orchestration/agent-config.ts`
- **[MODIFY]** `backend/src/modules/ai-orchestration/model-registry.ts`
- **[MODIFY]** `backend/src/modules/ai-orchestration/universal-agent.service.ts`
- **[MODIFY]** `backend/tests/planning/adaptive-capacity.test.ts`, `backend/tests/planning/schedule-engine.test.ts`
- **[MODIFY]** `package.json`, `.env.example`
- **[NEW]** `backend/src/modules/ai-orchestration/agent-telemetry.service.ts`
- **[NEW]** `backend/eval/scenarios.vi.ts`
- **[NEW]** `backend/eval/run-agent-eval.ts`
- **[NEW]** `backend/tests/ai-orchestration/model-registry.test.ts`

---

### PHASE 1: Context Optimization, Rule-Based Router, Tool Subsetting & Fast-Path

- **Điều kiện tiên quyết:** Phase 0 `[x]`.
- **Mục tiêu & KPI nghiệm thu:**
  - **Input tokens/lượt giảm ≥ 50%** so với Baseline Phase 0 mà độ chính xác trên Eval không giảm.
  - Lệnh đơn giản (`FAST_ACTION` / `CHITCHAT_INFO`) hoàn tất **< 4s**.
  - Suy luận ngày/thứ trong 14 ngày tới chính xác **100%**.

#### In-Scope
1. **Static vs Dynamic Context Split (`context-builder.ts`, `agent-system-prompt.ts`):**
   - `buildStaticSystemPrompt(lang, route)` **không chứa** ngày hôm nay, counts, hay dữ liệu động → byte-identical giữa các lượt để tận dụng Prompt Caching.
   - `buildTurnContextBlock(...)` tạo block `<workspace_context>` gọn gắn trước tin nhắn user hiện tại:
     - `now` (ngày, giờ hiện tại, timezone) + **Bảng 14 ngày tới** (`2026-12-11 (T6) | 2026-12-12 (T7) ...`).
     - **Active Screen (Implicit Mention):** Hydrate chi tiết `selectedGoalId` / `selectedProjectId` (tiêu đề, trạng thái, deadline, số action mở, tiến độ sơ bộ) thay vì chỉ in UUID.
     - **Calibrated Capacity & Busy Windows** tóm tắt 1–2 dòng.
     - **Compact Entity Index:** Tối đa 12 active Goals (`id | title | tier | targetDate`) + 12 active Projects (`id | name | goalId | deadline`).
     - **Working Memory (≤6 recent entities)** + **Top 5 Relevant Thinking Records**.
2. **Scoped DB Loading (`universal-agent.service.ts`):**
   - Thay `getSchedulesByDateRange("0001-01-01", "9999-12-31")` bằng cửa sổ `[addDaysISO(today, -7), addDaysISO(today, 60)]`. Tool `get_schedule` tự query DB trực tiếp nếu `startDate`/`endDate` nằm ngoài cửa sổ đã load.
   - Route `CHITCHAT_INFO` bỏ qua `loadWorkspaceReality()` và `calibrate()` nặng (chỉ đọc nhẹ session history).
3. **Rule-Based Router + Tool Subsetting + Escalation (`agent-router.ts`, `agent-tools.ts`):**
   - Phân loại `<1ms` vào 4 route: `CHITCHAT_INFO`, `EMOTIONAL_SUPPORT`, `FAST_ACTION`, `PLANNER` (luôn fail-safe về `PLANNER` với câu dài >160 ký tự, đa mệnh đề, lập kế hoạch, quá tải, xung đột).
   - `getToolDeclarationsForRoute(route)`:
     - `CHITCHAT_INFO`: `[]` hoặc chỉ `["get_workspace_overview", "get_saved_context"]`.
     - `EMOTIONAL_SUPPORT`: `["get_schedule", "analyze_workload", "find_free_slots", "record_capacity_feedback", "save_thinking_record"]`.
     - `FAST_ACTION`: subset gọn **8 tools** (`search_entities`, `get_schedule`, `find_free_slots`, `create_entity`, `update_entity`, `complete_action`, `create_scheduled_event`, `shift_due_date`, `move_schedule`).
     - `PLANNER`: full toolset.
   - **Auto-Escalation:** Nếu `FAST_ACTION` gặp lỗi không đủ tool, yêu cầu phức tạp, hoặc `evaluateOperationBatch` trả `hasOverload || hasConflicts` cần đàm phán → nâng cấp sang `PLANNER` trong cùng turn (`escalated: true`).
4. **Parallel Read Tools + Per-Turn Cache + Single-Turn Fast Write:**
   - Thực thi đồng thời các read tool calls trong 1 turn bằng `Promise.all()`, cache kết quả theo `${name}:${stableStringify(args)}`.
   - **Single-Turn Fast Write:** Trên `FAST_ACTION`, khi Turn 0 chỉ phát write ops rủi ro `LOW` hợp lệ (0 lỗi validation, 0 xung đột/quá tải) → thực thi ngay và trả câu xác nhận gọn mà **không gọi Turn 1 LLM thừa**.

#### Out-of-Scope
- Không viết các Deterministic Planners mới (`plan_schedule`, `reschedule_range`, `rebalance_overload`) hay `simulate_changes` (Phase 2).
- Không làm SSE Streaming (Phase 3) hay thay đổi UI Frontend (Phase 3–4).

#### Danh sách file
- **[NEW]** `backend/src/modules/ai-orchestration/agent-router.ts`
- **[NEW]** `backend/src/modules/ai-orchestration/context-builder.ts`
- **[NEW]** `backend/tests/ai-orchestration/agent-router.test.ts`
- **[MODIFY]** `backend/src/modules/ai-orchestration/agent-system-prompt.ts`
- **[MODIFY]** `backend/src/modules/ai-orchestration/agent-tools.ts`
- **[MODIFY]** `backend/src/modules/ai-orchestration/universal-agent.service.ts`

---

### PHASE 2: Intelligence Upgrade — Controlled Loop, SSOT `simulate_changes`, Deterministic Planners & Hard-Input Mastery

- **Điều kiện tiên quyết:** Phase 1 `[x]`.
- **Mục tiêu & KPI nghiệm thu:**
  - Kế hoạch **không xung đột ngay lần chốt đầu tiên ≥ 90%**.
  - Tin ngắn mơ hồ: **≥ 80%** ra bản nháp hợp lý với **≤ 1 câu hỏi lại**; **100%** thao tác có giả định bắt buộc đi qua thẻ Preview (0 auto-execute).
  - Tin dài kể hoàn cảnh: **≥ 90%** ràng buộc được trích đúng; **0 kế hoạch vi phạm ràng buộc cứng**.
  - Quá tải quỹ giờ: **100%** báo thẳng kèm **2–3 phương án đánh đổi**.
  - Tin cảm xúc: **0** lần tự ý xóa/sửa lịch.

#### In-Scope
1. **SSOT `simulate_changes` & Hard-Constraint Checking (`agent-operations.ts`, `agent-tools.ts`):**
   - Hợp nhất lõi mô phỏng/kiểm tra thành 1 hàm SSOT `evaluatePlannedOperations(operations, evalCtx)` dùng chung cho:
     - Read tool mới `simulate_changes` (nhận mảng `operations` cùng định dạng write tools + `hardConstraints?`).
     - Tầng kiểm tra an toàn trước ghi DB `evaluateOperationBatch()`.
   - Kiểm tra đầy đủ: schedule overlaps, intra-batch overlaps, `busyWindows`, daily overload, streak overload, deadline violation, và `hardConstraints` (fixed busy blocks + hard deadlines).
2. **Controlled Loop + Server-Enforced Auto Self-Repair (`universal-agent.service.ts`):**
   - Cứng giới hạn `maxAgentTurns`: `6` (`PLANNER`) / `3` (`FAST_ACTION`), kèm thông điệp nhắc chốt ở bước áp chót.
   - Nếu `evaluateOperationBatch()` ở cuối loop phát hiện xung đột lịch hoặc vi phạm `hardConstraints` có thể sửa được (và `selfRepairUsed === false` + còn lượt), tự động bơm danh sách xung đột + top 5 `findConflictFreeSlots()` quay lại LLM để tự sửa đúng **1 vòng** trước khi ra Preview Card.
3. **Deterministic Planners thuần code (`deterministic-planners.ts`):**
   - `plan_schedule`: Xếp lịch tự động không xung đột cho danh sách `actionIds` hoặc bộ lọc (`overdue` / `unscheduled_high`) theo `preference` (`morning` | `afternoon` | `spread`), trả về lịch đề xuất + danh sách việc không đủ quỹ giờ.
   - `reschedule_range`: Dời hàng loạt việc từ ngày/khoảng `fromDate..fromEndDate` sang `toDate` (hoặc ngày trống gần nhất) theo chiến lược (`move_all_spread` | `keep_urgent_move_rest` | `defer_low_medium`), báo rõ nếu ngày đích bị quá tải kèm 2 phương án thay thế.
   - `rebalance_overload`: Tự động xử lý các ngày quá tải trong horizon và tạo sẵn 2–3 `TradeOffChoice` không xung đột.
   - `paceGoalTreeActions()` (chạy trong `agent-operations.ts` cho `create_goal_tree`): tự động rải ngày `dueDate` cho các starter actions theo sức chứa ngày thực tế (thay cho ý tưởng tách milestone bằng code thuần).
4. **Xử lý chuẩn 3 nhóm Input khó (`constraint-extractor.ts`, `agent-system-prompt.ts`, `universal-agent.service.ts`):**
   - **Tin ngắn mơ hồ:** Luật "Đề xuất trước, hỏi sau" — tra cứu lịch/tải thật, dựng bản nháp kèm `assumptions[]` rõ ràng + tối đa 1 câu hỏi/Quick-Reply tùy chọn. Server đặt cổng cứng: nếu `assumptions.length > 0` hoặc `routeMeta.isAmbiguousShort` → ép `requiresConfirmation = true` (Preview Card). *(Giữ ngoại lệ `ask_user` khi lệnh xóa/sửa có ≥2 thực thể trùng tên sát nhau.)*
   - **Tin dài kể hoàn cảnh:** `ConstraintExtractor` (kết hợp regex/parser thời gian deterministic + tool `declare_constraints`) tách `{ goals, hardDeadlines, fixedBusySlots, energyLevel, softPreferences, intents }`; đẩy `hardDeadlines` & `fixedBusySlots` vào SSOT validator (0 vi phạm) và trả `extractedConstraints` trong response; khi tổng giờ vượt quỹ → bắt buộc báo thẳng số giờ thiếu + 2–3 `choices` đánh đổi.
   - **Tin cảm xúc (`EMOTIONAL_SUPPORT`):** Server khóa cứng auto-mutation; AI đọc tải hôm nay, phản hồi ngắn gọn ấm áp + trả `quickReplies` (2–4 nút gợi ý hạ tải nhẹ nhàng kèm 1 lựa chọn mặc định).

#### Out-of-Scope
- Không làm SSE Streaming (Phase 3) hay UI `@mention` / Partial Approval (Phase 4).

#### Danh sách file
- **[NEW]** `backend/src/modules/ai-orchestration/deterministic-planners.ts`
- **[NEW]** `backend/src/modules/ai-orchestration/constraint-extractor.ts`
- **[NEW]** `backend/tests/ai-orchestration/deterministic-planners.test.ts`
- **[NEW]** `backend/tests/ai-orchestration/hard-inputs.test.ts`
- **[MODIFY]** `backend/src/modules/ai-orchestration/agent-tools.ts`
- **[MODIFY]** `backend/src/modules/ai-orchestration/agent-operations.ts`
- **[MODIFY]** `backend/src/modules/ai-orchestration/agent-system-prompt.ts`
- **[MODIFY]** `backend/src/modules/ai-orchestration/universal-agent.service.ts`

---

### PHASE 3: End-to-End SSE Streaming, Step Status & Dev Debug Trace

- **Điều kiện tiên quyết:** Phase 1 `[x]` *(khuyến nghị Phase 2 `[x]`)*.
- **Mục tiêu & KPI nghiệm thu:**
  - **TTFT < 1.5s**, lệnh đơn giản hoàn tất **< 4s**.
  - Hiển thị trạng thái bước tool trực tiếp trên UI (*"Đang tìm kiếm công việc..."*, *"Đang kiểm tra lịch trống..."*, *"Đang mô phỏng xung đột..."*) và chữ stream mượt theo thời gian thực.
  - Có **Dev Debug Trace** gọn (chỉ bật ở dev/admin) hiển thị `route`, `model`, `thinkingBudget`, `TTFT`, `totalLatency`, `tokens (in/out/cached)`, `toolsCalled`.
  - Endpoint `POST /api/ai/agent/chat` giữ tương thích ngược 100%.

#### In-Scope
1. **Provider Streaming (`model-registry.ts`):**
   - Implement `chatWithToolsStream(params, { onTextDelta, signal })` trên `GeminiLLMClient` (`generateContentStream`, bỏ qua part `thought === true`) và `OpenAICompatibleLLMClient` (`stream: true`, SSE chunk parser).
2. **Backend SSE Endpoint (`http.ts`, `ai.routes.ts`, `universal-agent.service.ts`, `agent-stream.types.ts`):**
   - Thêm `initSseStream(res, corsOrigin)` (`Content-Type: text/event-stream`, `Cache-Control: no-cache, no-transform`, `X-Accel-Buffering: no`, `res.flushHeaders()`) và `writeSseEvent(res, event, data)`.
   - Đăng ký `POST /api/ai/agent/chat/stream` phát tuần tự `meta` → `status` → `delta` → `final` (hoặc `error`), nối `req.on("close")` sang `AbortController`.
   - Đo chính xác `ttftMs` (từ lúc nhận request đến text delta đầu tiên hoặc status/final đầu tiên) và lưu vào `agent_telemetry`; đính kèm `debugTrace` trong `AgentChatResponse` **chỉ khi** `NODE_ENV !== "production" || process.env.AI_DEBUG === "true"`.
3. **Frontend Streaming Consumer & Dev Debug Trace (`api.ts`, `AssistantPanel.tsx`, `AgentDebugTrace.tsx`):**
   - Viết `api.agentChatStream(body, callbacks, signal)` dùng `fetch` + `ReadableStream` SSE parser (giữ `Authorization` & `X-Workspace-Id`).
   - Trên `AssistantPanel.tsx`: hiển thị ngay placeholder bubble có live status label, stream markdown theo từng `delta`, thêm nút Stop (hủy request), và render component `AgentDebugTrace.tsx` dạng pill đóng/mở gọn khi `debugTrace` tồn tại ở môi trường dev.

#### Out-of-Scope
- Không làm `@mention` autocomplete, checkbox Partial Approval, hay Reject-with-Reason (Phase 4).

#### Danh sách file
- **[NEW]** `backend/src/modules/ai-orchestration/agent-stream.types.ts`
- **[NEW]** `backend/tests/ai-orchestration/agent-streaming.test.ts`
- **[NEW]** `src/features/assistant/AgentDebugTrace.tsx`
- **[MODIFY]** `backend/src/api/http.ts`
- **[MODIFY]** `backend/src/modules/ai-orchestration/model-registry.ts`
- **[MODIFY]** `backend/src/modules/ai-orchestration/universal-agent.service.ts`
- **[MODIFY]** `backend/src/api/routes/ai.routes.ts`
- **[MODIFY]** `src/types/domain.ts`, `src/lib/api.ts`
- **[MODIFY]** `src/features/assistant/AssistantPanel.tsx`, `src/features/assistant/assistant-panel.css`

---

### PHASE 4: Structured Chat UX — `@mention`, Partial Approval, Reject-with-Reason, Quick-Replies & Optimistic Sync

- **Điều kiện tiên quyết:** Phase 2 `[x]` & Phase 3 `[x]`.
- **Mục tiêu & KPI nghiệm thu:**
  - Câu có `@mention` đạt độ chính xác **≥ 95%**.
  - Tỉ lệ bấm Hoàn tác (`undo_triggered`) **< 10%**.
  - Người dùng chọn/bỏ chọn từng mục trước khi Duyệt; Từ chối kèm lý do gửi ngược về AI xếp lại phương án mới; chọn nhanh Quick-Reply 1 click.

#### In-Scope
1. **`@mention` End-to-End:**
   - Truyền `mentionables` (`goals`, `projects`, `milestones`, `actions`) từ `App.tsx` → `AppLayout.tsx` → `AssistantPanel.tsx`.
   - Tạo `MentionPopover.tsx` (kích hoạt khi gõ `@`, tìm mờ không dấu tiếng Việt, điều hướng bàn phím `↑/↓/Enter/Tab/Esc`, gắn badge loại thực thể).
   - Gửi kèm `mentions: AgentMentionRef[]` trong payload `/chat` và `/chat/stream`; Backend `ContextBuilder` tự động hydrate chi tiết đầy đủ của thực thể được mention (và các con/lịch liên quan) vào `<workspace_context>`.
2. **Partial Approval an toàn trên Server:**
   - Nâng cấp `AgentPreviewItem` có `opIndex` và `subItemType`/`subIndex`.
   - `AgentPlanCard.tsx` render checkbox bật/tắt từng mục trong `preview` và từng action/milestone/KPI trong `planBlueprint`, hiển thị số lượng đang chọn.
   - `POST /api/ai/agent/proposals/:id/approve` nhận `selectedOperationIndices` + `planFilter` (bỏ nhận raw `operations` không kiểm soát từ client); server cắt từ `proposal.options` đã lưu trong DB, tự giữ hợp lệ quan hệ cha–con SQLite (nếu bỏ tick Project trong `CREATE_GOAL_TREE`, Milestone/Action tự gắn về `goalId`).
3. **Reject-with-Reason → Auto Re-plan:**
   - Trên `AgentPlanCard.tsx`: khi bấm Từ chối, hiện chip lý do nhanh (*"Quá dày"*, *"Đổi ngày khác"*, *"Rút gọn bớt"*) + ô nhập lý do + nút `"Gửi lý do để AI xếp lại"` hoặc `"Chỉ bỏ qua"`.
   - `POST /api/ai/agent/proposals/:id/reject` lưu `reason` vào `agent_messages`; nếu chọn xếp lại, UI tự gửi turn follow-up mang ngữ cảnh lý do để AI đề xuất phương án khác.
4. **Inline Quick-Reply Options:**
   - `AssistantPanel.tsx` render dãy nút `quickReplies` (2–4 nút, nổi bật nút `isDefault`) ngay dưới tin nhắn assistant; click là gửi ngay.
5. **Optimistic Approve/Undo & Targeted Refresh:**
   - Cập nhật trạng thái card tức thì khi Duyệt/Hoàn tác (rollback sạch nếu API lỗi).
   - Trả `mutatedScopes` (`goals | projects | actions | schedules | measurements`) để `App.tsx` chỉ refetch đúng bảng bị thay đổi thay vì `loadBase()` toàn bộ.

#### Out-of-Scope
- Không làm Rolling Summary, Durable Memory Editor, Duration Calibration, Proactive Briefing (Phase 5).

#### Danh sách file
- **[NEW]** `src/features/assistant/MentionPopover.tsx`
- **[NEW]** `tests/assistant-structured-ux.test.tsx`
- **[MODIFY]** `src/app/App.tsx`, `src/app/AppLayout.tsx`
- **[MODIFY]** `src/features/assistant/AssistantPanel.tsx`, `src/features/assistant/AgentPlanCard.tsx`, `src/features/assistant/assistant-panel.css`
- **[MODIFY]** `src/lib/api.ts`, `src/types/domain.ts`
- **[MODIFY]** `backend/src/api/routes/ai.routes.ts`
- **[MODIFY]** `backend/src/modules/ai-orchestration/universal-agent.service.ts`
- **[MODIFY]** `backend/src/modules/ai-orchestration/context-builder.ts`
- **[MODIFY]** `backend/src/modules/ai-orchestration/agent-operations.ts`

---

### PHASE 5: Rolling Summary, Editable Durable Memory, Duration Calibration & Proactive Assistant

- **Điều kiện tiên quyết:** Phase 0–4 `[x]`.
- **Mục tiêu & KPI nghiệm thu:**
  - Phiên hội thoại dài 25+ lượt giữ token lịch sử ổn định (`≤ 1,500 tokens`), **0ms latency cộng thêm** cho lượt chính.
  - Tab `Bối cảnh` hỗ trợ đầy đủ Xem / Thêm / Sửa / Xác nhận / Xóa ràng buộc bền vững + khung giờ bận (`busyWindows`) + sức chứa ngày cơ sở.
  - Học hệ số thời lượng thực tế/ước tính (median, kẹp `[0.75, 1.80]`, tối thiểu 3 mẫu) và áp dụng trực tiếp vào `schedule-engine.ts`.
  - Trợ lý chủ động sáng/tối/quá tải/việc trễ/revisit-due hoạt động chính xác, có cache theo `stateFingerprint`, không spam.

#### In-Scope
1. **Async Rolling Summary (`session-summarizer.service.ts`):**
   - Lưu `rollingSummary` trong `agent_sessions.working_memory_json`.
   - Mỗi lượt chỉ nạp `rollingSummary` + **6 tin nhắn gần nhất** (thay cho 20 tin cố định).
   - Khi có `>= 6` tin nhắn chưa tóm tắt, kích hoạt background job dùng vai trò `summarizer` (`thinkingBudget: 0`) sau khi trả response (bọc `try/catch` an toàn, không ảnh hưởng latency user).
2. **Editable Durable Memory & Capacity Constraints (`AgentMemoryView.tsx`, `ai.routes.ts`):**
   - Bổ sung form Thêm / Sửa trong `AgentMemoryView.tsx` nối với `POST /api/ai/memory` và `PATCH /api/ai/memory/:id`.
   - Thêm `PATCH /api/ai/capacity` cho phép user sửa `baseDailyCapacityMinutes`, `workStartHour`, `workEndHour`, `busyWindows` ngay trên UI.
3. **Duration Calibration (`execution-signals.service.ts`, `adaptive-capacity.ts`, `schedule-engine.ts`):**
   - Tính `durationCalibrationFactor` bằng **median** của `actualDurationMinutes / estimatedDurationMinutes` trong 30 ngày (kẹp `[0.75, 1.80]`, chỉ kích hoạt khi `sampleCount >= 3`).
   - Áp dụng trong `schedule-engine.ts` khi ước tính tải/slot cho action chưa xếp lịch, và hiển thị rõ trên `AgentMemoryView` & `analyze_workload`.
4. **Proactive Briefing Engine (`proactive-briefing.service.ts`, `ProactiveBanner.tsx`):**
   - Thêm `GET /api/ai/proactive/briefing`: chạy kiểm tra trigger deterministic trước (Sáng 06–11h, Tối 18–23h, Quá tải/Overdue ≥3, Thinking Record đến hạn `revisitAfterDate <= today`).
   - Cache kết quả theo `(workspaceId, stateFingerprint)`; chỉ gọi vai trò `proactive` khi có trigger mới và cache miss.
   - Hiển thị `ProactiveBanner.tsx` (có nút ẩn trong ngày và 2–3 nút mở `AssistantPanel` với seed prompt cụ thể).

#### Danh sách file
- **[NEW]** `backend/src/modules/ai-orchestration/session-summarizer.service.ts`
- **[NEW]** `backend/src/modules/ai-orchestration/proactive-briefing.service.ts`
- **[NEW]** `backend/tests/ai-orchestration/proactive-and-summary.test.ts`
- **[NEW]** `src/features/assistant/ProactiveBanner.tsx`
- **[MODIFY]** `backend/src/infrastructure/repositories/sqlite-agent.repository.ts`
- **[MODIFY]** `backend/src/modules/ai-orchestration/universal-agent.service.ts`
- **[MODIFY]** `backend/src/modules/planning/execution-signals.service.ts`, `adaptive-capacity.ts`, `schedule-engine.ts`
- **[MODIFY]** `backend/src/api/routes/ai.routes.ts`
- **[MODIFY]** `src/features/assistant/AgentMemoryView.tsx`, `src/features/dashboard/DashboardHome.tsx`, `src/lib/api.ts`

---

## 5. BẢNG KPI MỤC TIÊU TOÀN CHIẾN DỊCH

| Chỉ số KPI | Mục tiêu cuối cùng | Phase nghiệm thu |
| :--- | :--- | :--- |
| Input tokens / lượt | Giảm **≥ 50%** so với Baseline Phase 0, không giảm accuracy | Phase 1 & Phase 5 |
| Kế hoạch không xung đột ngay lần chốt đầu tiên | **≥ 90%** | Phase 2 |
| Tỉ lệ bấm Hoàn tác (`undo_triggered`) | **< 10%** | Phase 2 & Phase 4 |
| Câu có `@mention` đạt độ chính xác | **≥ 95%** | Phase 4 |
| Tin ngắn mơ hồ | **≥ 80%** ra bản nháp hợp lý với **≤ 1** câu hỏi; **0** auto-execute khi có giả định | Phase 2 |
| Tin dài kể hoàn cảnh | **≥ 90%** ràng buộc trích đúng; **0** vi phạm ràng buộc cứng | Phase 2 |
| Quá tải quỹ giờ | **100%** báo rõ & đưa 2–3 phương án đánh đổi | Phase 2 |
| Tốc độ chữ đầu tiên (TTFT) | **< 1.5s** | Phase 3 |
| Lệnh đơn giản hoàn tất | **< 4s** | Phase 1 & Phase 3 |
| Regression Gate | **100% PASS** (`pnpm test:all`, `typecheck`) | Mọi Phase |

---

## 6. MẪU PROMPT MỞ ĐẦU CHO PHIÊN CHAT MỚI (COPY & PASTE)

> Khi mở một phiên chat mới để triển khai một Phase đã duyệt, bạn chỉ cần copy đúng mẫu dưới đây (thay `Phase X` bằng `Phase 0`, `Phase 1`, ...):

```text
Đọc kỹ toàn bộ file `docs/AI_CHAT_AGENT_UPGRADE_PLAN.md` (đặc biệt Section 0, Section 1, Section 3, Section 7 và mục chi tiết của Phase X).

Tôi duyệt triển khai **Phase X**. Yêu cầu bắt buộc:
1. Chỉ làm đúng phạm vi In-Scope của Phase X, không sửa lan sang Phase khác.
2. Giữ tương thích ngược và tuân thủ mọi bất biến kiến trúc trong Section 0.
3. Sau khi hoàn tất, chạy đầy đủ `pnpm backend:typecheck`, `pnpm typecheck`, `pnpm test:all` và `pnpm eval:agent` (báo rõ nếu cần chạy thêm `pnpm eval:agent:live`).
4. Cập nhật trạng thái `[x]` trong bảng Phase Tracker và ghi kết quả đo KPI vào Section 7 của `docs/AI_CHAT_AGENT_UPGRADE_PLAN.md`, sau đó dừng lại báo cáo cho tôi duyệt trước khi sang Phase tiếp theo.
```

---

## 7. EXECUTION & MEASUREMENT LOG (CẬP NHẬT SAU MỖI PHASE)

> *Mỗi phiên chat hoàn tất 1 Phase sẽ nối thêm 1 mục nhật ký bên dưới để phiên chat kế tiếp nắm chính xác hiện trạng mà không cần đọc lại lịch sử hội thoại cũ.*

### Baseline (2026-12-11 — Pre-Phase 0 Audit)
- **Tests:** 223/223 backend passed, 9/9 frontend passed.
- **Eval Harness:** Chưa có (sẽ khởi tạo và đo Baseline ở Phase 0).
- **Known Active Bugs:** BUG-1 (Capacity death spiral), BUG-2 (`thinkingBudget: 0` omitted + OpenAI-compat no retry), BUG-3 (Intra-batch & busyWindow collision blind spots + hardcoded 09:00 spread), BUG-4 (Midnight end-time clamp), BUG-5 (Client raw `operations` override + Approve/Reject missing from `agent_messages`).

### Phase 0 Completed (2026-12-11) — Core Bug Fixes, Role-Based Model Registry & Eval/Telemetry Baseline
- **Files Modified:**
  - `backend/src/infrastructure/database/schema.ts` (thêm bảng `agent_telemetry` + indexes `idx_agent_telemetry_ws_created`, `idx_agent_telemetry_receipt`)
  - `backend/src/infrastructure/repositories/sqlite-agent.repository.ts` (`baseDailyCapacityMinutes` trong `CapacityCalibrationMeta` + `recordTelemetry`, `markTelemetryUndoneByReceipt`, `attachReceiptToLatestSessionTelemetry`, `listTelemetry`, `getTelemetryByRequestId`)
  - `backend/src/modules/planning/adaptive-capacity.ts` (vá BUG-1: neo `baseDailyCapacityMinutes`, không nhân dồn trên `profile.dailyCapacityMinutes`)
  - `backend/src/modules/planning/schedule-engine.ts` (vá BUG-3: `conflictKind` cho `SCHEDULE` / `BUSY_WINDOW` / `INTRA_BATCH` trong `simulateScheduleAndWorkload`)
  - `backend/src/modules/ai-orchestration/agent-operations.ts` (vá BUG-4: `computeLocalEndISO` roll-over qua nửa đêm; vá BUG-3: `opt-spread` dùng `findConflictFreeSlots`)
  - `backend/src/modules/ai-orchestration/agent-config.ts` (thêm `AgentModelRole`, `RoleModelSpec`, `roles` đọc `AI_MODEL_*` / `AI_THINKING_*`)
  - `backend/src/modules/ai-orchestration/model-registry.ts` (vá BUG-2: truyền tường minh `thinkingBudget: 0`, auto-fallback HTTP 400 unsupported `thinkingConfig`, đọc `cachedTokens`, retry backoff/jitter + fallback cho OpenAI-compatible, `createRoleLLMClient`, `AgentModelRegistry`)
  - `backend/src/modules/ai-orchestration/universal-agent.service.ts` (nối `AgentTelemetryService` vào `handleTurn` & `undoByReceiptId`; vá BUG-5: bỏ `input.operations` từ client trong `approveProposal`, ghi `system` message vào `agent_messages` khi approve/reject và nạp lại trong `dbHistory`)
  - `backend/tests/planning/adaptive-capacity.test.ts`, `backend/tests/planning/schedule-engine.test.ts` (unit tests chống tái diễn BUG-1, BUG-3, BUG-4)
  - `package.json` (`eval:agent`, `eval:agent:live`), `.env.example` (commented role env vars)
- **Files Created:**
  - `backend/src/modules/ai-orchestration/agent-telemetry.service.ts`
  - `backend/eval/scenarios.vi.ts` (80 kịch bản tiếng Việt: `20 clear_command`, `25 short_ambiguous`, `18 long_narrative`, `12 overload_conflict_emotional`, `5 mention_coref`)
  - `backend/eval/run-agent-eval.ts` (Tier A offline & Tier B live runner)
  - `backend/eval/results/phase0-baseline.json` (generated baseline report)
  - `backend/tests/ai-orchestration/model-registry.test.ts`
- **Verification Gates:**
  - `pnpm backend:typecheck`: PASS
  - `pnpm typecheck`: PASS
  - `pnpm test:all`: **9/9 frontend passed**, **233/233 backend unit/integration passed** (46 files passed, 1 live file skipped)
  - `pnpm eval:agent` (Tier A Offline): **80/80 (100%)** trong **3912ms** (`<10s`), `Telemetry: 80/80`
- **Phase 0 Baseline KPI (`backend/eval/results/phase0-baseline.json`):**

| Metric | Phase 0 Baseline | Ghi chú |
| :--- | :---: | :--- |
| Offline Eval Pass Rate | **100%** (80/80) | `20/20` clear, `25/25` short_ambiguous, `18/18` long_narrative, `12/12` overload_conflict_emotional, `5/5` mention_coref |
| Avg Input Tokens / Turn | **10,049** (`totalIn = 803,916`) | Mốc so sánh cho Phase 1 (mục tiêu ↓ ≥ 50%, tức `≤ ~5,024`) |
| Avg Output Tokens / Turn | **98** | |
| Avg Cached Tokens / Turn | **0** | Sẽ cải thiện sau Static/Dynamic split ở Phase 1 |
| Avg Steps / Turn | **2.01** | Mốc so sánh cho Fast-Path Single-Turn Write ở Phase 1 |
| Offline Eval Latency (`p50` / `p95`) | **3ms / 9ms** (tổng 3,912ms) | |
| Tool Validation Rate | **100%** (`1.0`) | |

- **Handoff Notes cho Phase 1:**
  - Trong `scenarios.vi.ts`, `SA-01` và `SA-02` hiện cho phép `EXECUTED` ở Phase 0 vì cổng ép `NEEDS_CONFIRMATION` cho tin ngắn mơ hồ chỉ được triển khai ở Phase 2 (đã gắn chú thích để siết lại ở Phase 2).
  - `.env` / `.env.local` hiện có sẵn `GEMINI_API_KEY` / `AI_API_KEY` nên user có thể chạy thêm `pnpm eval:agent:live` nếu muốn lấy thêm baseline real LLM trước khi sang Phase 1.

### Phase 1 Completed (2026-12-11) — Context Optimization, Rule-Based Router, Tool Subsetting & Fast-Path
- **Files Created:**
  - `backend/src/modules/ai-orchestration/agent-router.ts` (`AgentRouteKind`, `AgentRouteDecision`, `routeAgentTurn` phân loại `<1ms` vào `CHITCHAT_INFO` / `EMOTIONAL_SUPPORT` / `FAST_ACTION` / `PLANNER`, fail-safe `PLANNER` cho câu >160 ký tự, đa mệnh đề, xóa, bulk, lập kế hoạch, phân tích tải)
  - `backend/src/modules/ai-orchestration/context-builder.ts` (`resolveWeekdayLabel`, `build14DayCalendarLines`, `buildTurnContextBlock` tạo `<workspace_context>` gồm bảng 14 ngày tới, hydrate `selectedGoalId`/`selectedProjectId`, capacity + busyWindows, index tối đa 12 Goals/12 Projects, ≤6 WorkingMemory, ≤5 ThinkingRecords, chế độ `minimal` cho `CHITCHAT_INFO`)
  - `backend/tests/ai-orchestration/agent-router.test.ts` (12 unit/integration tests cho router `<1ms`, tool subsetting, static prompt caching invariant, lịch 14 ngày qua cuối năm & năm nhuận 2028, screen hydration, lazy load `CHITCHAT_INFO`, single-turn fast write, auto-escalation, parallel read cache, out-of-window `get_schedule`, summary pass `tools: []`)
  - `backend/eval/results/phase1-eval.json` (kết quả eval Phase 1; giữ nguyên `phase0-baseline.json`)
- **Files Modified:**
  - `backend/src/modules/ai-orchestration/agent-system-prompt.ts` (thêm `buildStaticSystemPrompt(lang, route)` byte-identical không chứa dữ liệu động; giữ `buildAgentSystemPrompt` tương thích ngược)
  - `backend/src/modules/ai-orchestration/agent-tools.ts` (tinh gọn mô tả/schema các tool giữ nguyên 100% tên tool, property, enum, `required`; thêm `ALL_TOOL_NAMES`, `getToolNamesForRoute`, `getToolDeclarationsForRoute` theo 4 route)
  - `backend/src/modules/ai-orchestration/universal-agent.service.ts` (tích hợp `routeAgentTurn` + `AgentModelRegistry` chọn model theo role; lazy `loadWorkspaceReality` trong cửa sổ `[today-7, today+60]` và fallback DB query trên `get_schedule` ngoài cửa sổ; bỏ qua DB load nặng trên `CHITCHAT_INFO`; parallel `Promise.all` read tools + per-turn cache + single-hop guard cho `web_lookup_reference`; Single-Turn Fast Write trên `FAST_ACTION`; auto-escalation `FAST_ACTION`→`PLANNER` khi overload/conflict/out-of-subset; tool-free summary pass `tools: []` sau các tool kết thúc như `create_goal_tree`, `delete_entity`, `split_action`, `save_thinking_record`, `record_capacity_feedback`; ghi đầy đủ `route`, `thinkingBudget`, `escalated` vào telemetry)
- **Verification Gates:**
  - `pnpm backend:typecheck`: PASS
  - `pnpm typecheck`: PASS
  - `pnpm test:all`: **9/9 frontend passed**, **245/245 backend unit/integration passed** (47 files passed, 1 live file skipped)
  - `pnpm eval:agent --output=backend/eval/results/phase1-eval.json` (Tier A Offline): **80/80 (100%)** trong **3723ms** (`<10s`), `Telemetry: 80/80`
- **Phase 1 KPI Comparison vs Phase 0 Baseline:**

| Metric | Phase 0 Baseline | Phase 1 Result | Delta | Target |
| :--- | :---: | :---: | :---: | :---: |
| Offline Eval Pass Rate | **100%** (80/80) | **100%** (80/80) | `0.0%` | Không giảm |
| Avg Input Tokens / Turn | **10,049** | **4,325** | **-56.96%** (`-5,724`) | **↓ ≥ 50%** (`≤ 5,024`) |
| Total Input Tokens (80 kịch bản) | **803,916** | **346,005** | **-56.96%** | ↓ ≥ 50% |
| Avg Output Tokens / Turn | **98** | **92** | **-6.1%** | — |
| Avg Steps / Turn | **2.01** | **1.74** | **-13.4%** | Giảm nhờ Fast-Path |
| Offline Eval Latency (`p50` / `p95`) | **3ms / 9ms** (3,912ms) | **3ms / 15ms** (3,723ms) | `-4.8%` tổng | `< 10s` |
| Tool Validation Rate | **100%** (`1.0`) | **100%** (`1.0`) | `0.0%` | `100%` |

- **Per-Category Avg Input Tokens:**
  - `clear_command`: `9,901` → **2,430** (**-75.5%**)
  - `short_ambiguous`: `9,987` → **4,816** (**-51.8%**)
  - `long_narrative`: `10,393` → **6,308** (**-39.3%**)
  - `overload_conflict_emotional`: `9,107` → **4,234** (**-53.5%**)
  - `mention_coref`: `11,977` → **2,529** (**-78.9%**)
- **Handoff Notes cho Phase 2:**
  - `UniversalAgentService` hiện giữ `cfg.maxAgentTurns = 8`; Phase 2 sẽ siết cứng `6` (`PLANNER`) / `3` (`FAST_ACTION`), thêm SSOT `simulate_changes`, `deterministic-planners.ts`, `constraint-extractor.ts`, và cổng `requiresConfirmation = true` khi tin ngắn mơ hồ có `assumptions` (cùng lúc siết lại `SA-01`, `SA-02` trong `scenarios.vi.ts`).
  - Có thể chạy `pnpm eval:agent:live` trước/sau Phase 2 để đo thêm TTFT & cachedTokens với Gemini API thật.

### Phase 2 Completed (2026-12-11) — Controlled Loop, SSOT `simulate_changes`, Deterministic Planners & Hard-Input Mastery
- **Files Created:**
  - `backend/src/modules/ai-orchestration/constraint-extractor.ts` (`extractConstraintsFromText`, `parseDeclareConstraintsArgs`, `mergeExtractedConstraints`, `toHardConstraintsInput`, `formatConstraintsForPrompt`, `detectAmbiguousShortInput`, `buildEmotionalQuickReplies`, `buildAmbiguousDraftQuickReplies`)
  - `backend/src/modules/ai-orchestration/deterministic-planners.ts` (`planScheduleDeterministic`, `rescheduleRangeDeterministic`, `rebalanceOverloadDeterministic` tạo lịch/dời khoảng/cân bằng quá tải không xung đột + 2–3 `TradeOffChoice`)
  - `backend/tests/ai-orchestration/deterministic-planners.test.ts` (5 tests cho `plan_schedule`, `reschedule_range`, `rebalance_overload`, `paceGoalTreeActions`, và SSOT `evaluatePlannedOperations`)
  - `backend/tests/ai-orchestration/hard-inputs.test.ts` (7 tests cho giới hạn vòng lặp `6`/`3` + `wrapUpHint`, Auto Self-Repair 1 vòng, tin ngắn mơ hồ ép Preview Card, trích xuất ràng buộc tin dài + 0 vi phạm, khóa auto-mutation trên `EMOTIONAL_SUPPORT` + `quickReplies`)
  - `backend/eval/results/phase2-eval.json` (kết quả offline eval Phase 2)
- **Files Modified:**
  - `backend/src/modules/ai-orchestration/agent-operations.ts` (thêm SSOT `evaluatePlannedOperations` dùng chung cho `simulate_changes` & `evaluateOperationBatch`, `paceGoalTreeActions`, kiểm tra `hardConstraints` / `deadlineViolations` / `streakOverload` / `overloadDeficitMinutes`, cổng ép `requiresConfirmation = true` cho draft có `assumptions` hoặc `isAmbiguousShort`)
  - `backend/src/modules/ai-orchestration/agent-tools.ts` (thêm 5 tools cho `PLANNER`: `simulate_changes`, `declare_constraints`, `plan_schedule`, `reschedule_range`, `rebalance_overload`; giữ nguyên subset cho `CHITCHAT_INFO` / `EMOTIONAL_SUPPORT` / `FAST_ACTION`)
  - `backend/src/modules/ai-orchestration/agent-system-prompt.ts` (cập nhật `buildStaticSystemPrompt` cho `PLANNER` & `EMOTIONAL_SUPPORT` giữ nguyên tính byte-identical)
  - `backend/src/modules/ai-orchestration/universal-agent.service.ts` (cứng giới hạn vòng lặp `6` `PLANNER` / `3` `FAST_ACTION` + `wrapUpHint` ở lượt áp chót; 1 vòng Auto Self-Repair tự sửa xung đột với top 5 slot trống trước khi ra Preview Card; xử lý `declare_constraints`, `simulate_changes`, 3 deterministic planners; Single-Turn Preview fast-path cho draft ngắn mơ hồ sạch; khóa cứng mọi mutation trên `EMOTIONAL_SUPPORT` + trả `quickReplies` & `extractedConstraints`)
  - `backend/eval/scenarios.vi.ts` (siết `SA-01` & `SA-02` cấm `EXECUTED`, bắt buộc qua Preview/Ask/Info như đã ghi trong Handoff Notes Phase 0–1)
- **Verification Gates:**
  - `pnpm backend:typecheck`: PASS
  - `pnpm typecheck`: PASS
  - `pnpm test:all`: **9/9 frontend passed** (2 files), **257/257 backend unit/integration passed** (49 files passed, 1 live file skipped)
  - `pnpm eval:agent --output=backend/eval/results/phase2-eval.json` (Tier A Offline): **80/80 (100%)** trong **4,021ms** (`<10s`), `Telemetry: 80/80`
- **Phase 2 KPI Comparison vs Phase 0 & Phase 1:**

| Metric | Phase 0 Baseline | Phase 1 Result | Phase 2 Result | Target |
| :--- | :---: | :---: | :---: | :---: |
| Offline Eval Pass Rate | **100%** (80/80) | **100%** (80/80) | **100%** (80/80) | Không giảm |
| Avg Input Tokens / Turn | **10,049** | **4,325** (`-56.96%`) | **4,884** (`-51.40%`) | `↓ ≥ 50%` (`≤ 5,024`) |
| Total Input Tokens (80 kịch bản) | **803,916** | **346,005** | **390,680** | `↓ ≥ 50%` |
| Avg Output Tokens / Turn | **98** | **92** | **92** | — |
| Avg Steps / Turn | **2.01** | **1.74** | **1.75** | Ổn định |
| Offline Eval Latency (`p50` / `p95`) | **3ms / 9ms** (3,912ms) | **3ms / 15ms** (3,723ms) | **4ms / 17ms** (4,021ms) | `< 10s` |
| Tool Validation Rate | **100%** (`1.0`) | **100%** (`1.0`) | **100%** (`1.0`) | `100%` |
| Phase 2 Intelligence Gates (`deterministic-planners.test.ts` + `hard-inputs.test.ts` + `eval:agent`) | — | — | **12/12 tests + 80/80 eval PASS** | ≥90% không xung đột; 0 auto-execute khi có giả định; 0 vi phạm hard constraints; 100% báo thiếu giờ + 2–3 choices khi quá tải; 0 mutation trên tin cảm xúc |

- **Per-Category Avg Input Tokens (Phase 2):**
  - `clear_command`: `2,574` (`20/20`, `6ms`)
  - `short_ambiguous`: `5,447` (`25/25`, `4ms`)
  - `long_narrative`: `7,205` (`18/18`, `6ms`)
  - `overload_conflict_emotional`: `5,053` (`12/12`, `12ms`)
  - `mention_coref`: `2,538` (`5/5`, `4ms`)
- **Handoff Notes cho Phase 3:**
  - `AgentChatResponse` đã mở rộng sẵn `quickReplies?: AgentQuickReply[]` và `extractedConstraints?: ExtractedConstraints` để Phase 3/4 tiêu thụ trực tiếp trên Frontend và SSE `final` payload.
  - Có thể chạy thêm `pnpm eval:agent:live` nếu muốn đo hiệu năng real LLM (`TTFT`, `cachedTokens`, tỷ lệ không xung đột thực tế với Gemini) trước/trong Phase 3.


### Phase 3 Completed (2026-12-11) — End-to-End SSE Streaming, Step Status & Dev Debug Trace
- **Files Created:**
  - `backend/src/modules/ai-orchestration/agent-stream.types.ts` (`AgentDebugTrace`, `AgentStreamEvent`, `AgentTurnStreamOptions`, `isAgentDebugTraceEnabled`, `getToolStatusLabel` VI/EN)
  - `backend/tests/ai-orchestration/agent-streaming.test.ts` (11 tests: Gemini/OpenAI-compat streaming, no-retry-after-emit, abort, SSE helpers, `handleTurn` meta→status→delta + TTFT telemetry + `debugTrace`, fallback non-stream client, abort, production gate, HTTP e2e `POST /api/ai/agent/chat/stream`)
  - `src/features/assistant/AgentDebugTrace.tsx` (pill đóng/mở gọn)
  - `tests/agent-stream-client.test.tsx` (3 tests: `parseSseFrame`, `api.agentChatStream` qua chunk boundary tuỳ ý + header `Authorization`/`X-Workspace-Id`, `AgentDebugTrace`)
  - `backend/eval/results/phase3-eval.json`
- **Files Modified:**
  - `backend/src/modules/ai-orchestration/model-registry.ts` (`LLMStreamOptions`, `LLMChatParams`, `chatWithToolsStream` trên `GeminiLLMClient` dùng `generateContentStream` bỏ qua part `thought`, và `OpenAICompatibleLLMClient` dùng `stream: true` + SSE chunk parser gom `tool_calls`; `runWithRetryAndFallback` thêm `shouldStop` để KHÔNG retry/fallback sau khi đã phát delta hoặc bị abort)
  - `backend/src/api/http.ts` (`initSseStream`, `writeSseEvent`)
  - `backend/src/api/routes/ai.routes.ts` (`POST /api/ai/agent/chat/stream`; tách `parseAgentChatInput` dùng chung, `/agent/chat` giữ nguyên hành vi)
  - `backend/src/modules/ai-orchestration/universal-agent.service.ts` (`handleTurn(user, input, llmClient?, streamOptions?)` → `onMeta`/`onStatus`/`onTextDelta`/`signal`; đo `ttftMs` ghi vào `agent_telemetry`; `debugTrace` chỉ khi `NODE_ENV !== "production" || AI_DEBUG === "true"`; client không hỗ trợ stream tự fallback `chatWithTools` + 1 delta)
  - `src/types/domain.ts` (`AgentRouteKind`, `AgentDebugTrace`, `AgentChatResponse.debugTrace`), `src/lib/api.ts` (`api.agentChatStream`, `parseSseFrame`, `AgentChatBody`)
  - `src/features/assistant/AssistantPanel.tsx`, `assistant-panel.css` (bubble live + status label, stream markdown theo `delta`, nút Dừng, render `AgentDebugTrace`)
  - `tests/app.test.tsx` (file phát sinh ngoài danh sách: mock fetch của 2 test AI Drawer chuyển sang `/api/ai/agent/chat/stream` vì panel đã dùng stream)
- **Verification Gates:**
  - `pnpm backend:typecheck`: PASS
  - `pnpm typecheck`: PASS
  - `pnpm test:all`: **12/12 frontend passed** (3 files), **268/268 backend passed** (50 files passed, 1 live file skipped)
  - `pnpm eval:agent --output=backend/eval/results/phase3-eval.json` (Tier A Offline): **80/80 (100%)**, `Telemetry: 80/80`
  - `pnpm eval:agent:live`: **chưa chạy** (chưa được yêu cầu) → TTFT thật với Gemini chưa đo.
- **Phase 3 KPI vs Phase 2:**

| Metric | Phase 2 | Phase 3 | Target | Ghi chú |
| :--- | :---: | :---: | :---: | :--- |
| Offline Eval Pass Rate | 100% (80/80) | **100%** (80/80) | Không giảm | Đạt |
| Avg Input Tokens / Turn | 4,884 | **4,884** | ≤ 5,024 | Không đổi (đạt, −51.40% vs P0) |
| Avg Output Tokens / Turn | 92 | **92** | — | |
| Avg Steps / Turn | 1.75 | **1.75** | Ổn định | |
| Tool Validation Rate | 100% | **100%** | 100% | |
| Regression (backend / frontend) | 257 / 9 | **268 / 12** | 100% PASS | +11 backend, +3 frontend tests |
| TTFT `< 1.5s` | — | **Cơ chế đạt** (đo từ lúc nhận request tới delta/status/final đầu tiên; `status: thinking` phát ngay trước khi gọi LLM, `ttft_ms` lưu vào `agent_telemetry`). **Chưa xác nhận số liệu real-LLM** | `< 1.5s` | Cần `pnpm eval:agent:live` hoặc xem `debugTrace.ttftMs` trên dev |
| Lệnh đơn giản hoàn tất `< 4s` | — | Chưa đo real-LLM | `< 4s` | Như trên |

- **Handoff Notes cho Phase 4:**
  - Abort dùng `res.on("close")` (không phải `req.on("close")` như plan) vì với Node ≥ 16 `req` phát `close` ngay khi body đọc xong; chỉ abort khi `!res.writableEnded`.
  - Delta của lượt có tool-call (lời dẫn trước tool) được stream rồi bị Frontend xoá khi nhận `status` kế tiếp; `final.response.reply` luôn là nguồn chân lý.
  - `AssistantPanel` chỉ stream cho `sendPrompt` và `submitStepper`; approve/reject/undo vẫn dùng JSON endpoints. `quickReplies` / `extractedConstraints` đã có trong SSE `final` nhưng type Frontend `AgentChatResponse` chưa khai báo — Phase 4 bổ sung khi dựng Quick-Replies.
  - Trong lúc làm, `backend/eval/results/phase0-baseline.json` bị một tiến trình ngoài ghi đè (vào ~21:22, không phải từ phiên này); đã `git checkout` khôi phục bản gốc.

### Phase 4 Completed (2026-12-11) — Structured Chat UX (`@mention`, Partial Approval, Reject-with-Reason, Quick-Replies & Optimistic Sync)
- **Files Created:**
  - `src/features/assistant/MentionPopover.tsx` (`foldVietnamese`, `detectMentionTrigger`, `filterMentionables`, component `MentionPopover` hỗ trợ tìm mờ không dấu tiếng Việt, badge loại thực thể `Mục tiêu`/`Dự án`/`Cột mốc`/`Công việc`, chọn bằng chuột hoặc bàn phím)
  - `tests/assistant-structured-ux.test.tsx` (5 tests: `@mention` không dấu + `↑/↓/Enter/Escape` + payload `mentions`, Partial Approval checkboxes cho cả `planBlueprint` & `preview`, Reject-with-Reason → Auto Re-plan + Quick-Replies, Optimistic Approve/Undo & rollback khi HTTP 500, Targeted Refresh theo `mutatedScopes`)
  - `backend/tests/ai-orchestration/phase4-structured-ux.test.ts` *(file test phát sinh ngoài danh sách nhằm kiểm chứng backend HTTP + DB)* (3 tests: hydrate `MentionedEntities` + nâng route khỏi `CHITCHAT_INFO`, `selectedOperationIndices` & `planFilter` giữ nguyên ràng buộc XOR SQLite, lưu `reason` vào `agent_messages` + `mutatedScopes` trên execute/approve/undo)
  - `backend/eval/results/phase4-eval.json` (kết quả eval Phase 4; giữ nguyên `phase0-baseline.json`)
- **Files Modified:**
  - `backend/src/modules/ai-orchestration/agent-operations.ts` (thêm `MutatedScope`, `ApproveProposalPlanFilter`, mở rộng `AgentPreviewItem` với `opIndex`/`subItemType`/`subIndex`, thêm `filterProposalOperations` và `deriveMutatedScopesFromUndo`, trả `mutatedScopes` từ `executeAgentOperations`)
  - `backend/src/modules/ai-orchestration/context-builder.ts` (thêm `AgentMentionRef`, `milestones`, `schedules`, `formatHydratedMentions` xuất block `MentionedEntities:` đầy đủ vào `<workspace_context>`)
  - `backend/src/modules/ai-orchestration/universal-agent.service.ts` (nhận `mentions` trong `AgentChatTurnInput`, nâng `CHITCHAT_INFO` → `FAST_ACTION` khi có `mentions`, thêm `project` vào `planBlueprint`, trả `mutatedScopes`, nối `filterProposalOperations` vào `approveProposal`, nhận `reason` trong `rejectProposal` và lưu vào `agent_messages`)
  - `backend/src/api/routes/ai.routes.ts` (parse `mentions` trong `parseAgentChatInput`, bỏ nhận `body.operations` và parse `selectedOperationIndices` + `planFilter` trên `/proposals/:id/approve`, nhận `reason` trên `/proposals/:id/reject`, trả `mutatedScopes` trên `/execute`, `/receipts/:id/undo`, `/undo`)
  - `src/types/domain.ts` (thêm `MutatedScope`, `AgentMentionRef`, `AgentMentionable`, `AgentQuickReply`, `ApproveProposalPlanFilter`, `ApproveProposalRequest`, mở rộng `AgentPreviewItem`, `AgentPlanBlueprint.project`, `AgentChatResponse`)
  - `src/lib/api.ts` (gửi `mentions` trong `AgentChatBody`, cập nhật `approveAgentProposal` dùng `ApproveProposalRequest` không gửi `operations`, `rejectAgentProposal` gửi `{ reason }`, thêm `mutatedScopes` vào return types của `approveAgentProposal`, `agentExecute`, `agentUndo`, `undoAgentReceipt`)
  - `src/features/assistant/AgentPlanCard.tsx` (checkbox chọn/bỏ chọn từng mục cho `preview` & `planBlueprint`, hiển thị bộ đếm `Chọn X/Y`, nút Từ chối mở panel lý do nhanh `"Quá dày"` / `"Đổi ngày khác"` / `"Rút gọn bớt"` + ô nhập lý do + `"Gửi lý do để AI xếp lại"` / `"Chỉ bỏ qua"`)
  - `src/features/assistant/AssistantPanel.tsx` (tích hợp `MentionPopover`, chip thực thể đã gắn thẻ, điều hướng bàn phím `↑/↓/Enter/Tab/Esc` không đóng drawer khi popover mở, render inline `quickReplies`, optimistic approve/reject/undo kèm rollback sạch khi lỗi, chuyển `mutatedScopes` vào `onDataMutated`)
  - `src/app/AppLayout.tsx`, `src/app/App.tsx` (truyền `mentionables` từ state workspace và triển khai `refreshMutatedScopes` chỉ refetch đúng bảng bị thay đổi)
  - `src/features/assistant/assistant-panel.css` (style cho popover `@mention`, mention chips, checkbox partial approval, box reject-with-reason, quick-replies, trạng thái pending)
- **Verification Gates:**
  - `pnpm backend:typecheck`: PASS
  - `pnpm typecheck`: PASS
  - `pnpm test:all`: **17/17 frontend passed** (4 files), **271/271 backend passed** (51 files passed, 1 live file skipped)
  - `pnpm eval:agent --output=backend/eval/results/phase4-eval.json` (Tier A Offline): **80/80 (100%)** trong **3,881ms** (`<10s`), `Telemetry: 80/80`
  - `pnpm eval:agent:live`: **chưa chạy** (chưa được yêu cầu)
- **Phase 4 KPI vs Phase 3:**

| Metric | Phase 3 | Phase 4 | Target | Ghi chú |
| :--- | :---: | :---: | :---: | :--- |
| Offline Eval Pass Rate | 100% (80/80) | **100%** (80/80) | Không giảm | Đạt (`mention_coref` 5/5) |
| Avg Input Tokens / Turn | 4,884 | **4,884** | ≤ 5,024 | Không đổi (đạt, −51.40% vs P0) |
| Avg Output Tokens / Turn | 92 | **92** | — | |
| Avg Steps / Turn | 1.75 | **1.75** | Ổn định | |
| Tool Validation Rate | 100% | **100%** | 100% | |
| Regression (backend / frontend) | 268 / 12 | **271 / 17** | 100% PASS | +3 backend, +5 frontend tests |
| `@mention` Accuracy | — | **5/5 eval + full unit/e2e hydration PASS** | ≥ 95% | Live LLM chưa đo riêng tỷ lệ thực tế trên prod |
| `undo_triggered` rate | — | **Đo tự động qua telemetry + UI optimistic rollback** | < 10% | Chờ số liệu phiên dùng thực tế / live |

- **Handoff Notes cho Phase 5:**
  - `AssistantPanel` đã nhận `quickReplies`, `mentions` và xử lý `mutatedScopes` qua `onDataMutated`; `AgentMemoryView.tsx` hiện vẫn ở bản chỉ xem/xác nhận/xóa để Phase 5 mở rộng thành Editable Durable Memory + Capacity Editor + Proactive Banner + Rolling Summary.
  - `approveProposal` trên route HTTP đã bỏ hoàn toàn việc đọc `body.operations`; chỉ giữ `input.operations` bị vô hiệu hóa (`void`) trong signature nội bộ của `UniversalAgentService.approveProposal` để tương thích test bảo mật BUG-5 trong `model-registry.test.ts`.

### Phase 5 Completed (2026-12-11) — Rolling Summary, Editable Durable Memory, Duration Calibration & Proactive Assistant
- **Files Created:**
  - `backend/src/modules/ai-orchestration/session-summarizer.service.ts` (`RECENT_HISTORY_WINDOW = 6`, `SUMMARIZE_UNSUMMARIZED_THRESHOLD = 6`, `buildDeterministicRollingSummary`, `buildBoundedHistoryMessages`, `SessionSummarizerService` chạy async nền không chặn turn chính với vai trò `summarizer`, `thinkingBudget: 0`, `tools: []`, fallback deterministic nếu provider lỗi)
  - `backend/src/modules/ai-orchestration/proactive-briefing.service.ts` (`ProactiveBriefingService` kiểm tra trigger deterministic trước: `MORNING_BRIEFING` 06–11h, `EVENING_WRAPUP` 18–23h, `OVERLOAD_WARNING`, `OVERDUE_ALERT` ≥3, `REVISIT_DUE`; cache theo `(userId:workspaceId, stateFingerprint)` TTL 6h; chỉ gọi role `proactive` khi có trigger và cache miss)
  - `backend/tests/ai-orchestration/proactive-and-summary.test.ts` (4 integration/unit tests: Rolling Summary async 0ms latency & 25+ lượt `≤ 1,500` tokens + error resilience; Duration Calibration median `[0.75, 1.80]` ≥3 mẫu 30 ngày + `schedule-engine.ts` + `analyze_workload`; Editable Memory + `PATCH /api/ai/capacity` validation & persistence; Proactive triggers + `stateFingerprint` caching/invalidation + `GET /api/ai/proactive/briefing`)
  - `src/features/assistant/ProactiveBanner.tsx` (hiển thị briefing chủ động trên Today Focus, 2–3 nút mở `AssistantPanel` kèm seed prompt, nút ẩn trong ngày lưu theo workspace + ngày)
  - `tests/phase5-memory-proactive.test.tsx` *(file test phát sinh ngoài danh sách nhằm kiểm chứng UI Phase 5)* (2 tests: `AgentMemoryView` hiển thị `durationCalibrationFactor` + thêm/sửa memory + chỉnh capacity & `busyWindows`; `ProactiveBanner` mở AI với seed prompt + ẩn trong ngày)
  - `backend/eval/results/phase5-eval.json` (kết quả offline eval Phase 5; giữ nguyên `phase0-baseline.json`)
- **Files Modified:**
  - `backend/src/infrastructure/repositories/sqlite-agent.repository.ts` (mở rộng `WorkingMemoryState` với `rollingSummary` / `rollingSummaryUpdatedAt` / `summarizedUpToMessageId` / `summarizedMessageCount`, `CapacityCalibrationMeta` với `durationCalibrationFactor` / `durationSampleCount`, tie-breaker `rowid` trong `listMessages`, thêm `listAllMessages` & `updateRollingSummary` an toàn không ghi đè `recentEntities`)
  - `backend/src/modules/ai-orchestration/universal-agent.service.ts` (dùng `buildBoundedHistoryMessages` với `rollingSummary` + 6 tin gần nhất; kích hoạt `sessionSummarizer.scheduleIfNeeded` ở cuối `finishTurn`; truyền `durationCalibrationFactor` vào `analyze_workload`)
  - `backend/src/modules/planning/execution-signals.service.ts` (thêm `computeDurationCalibration` median 30 ngày kẹp `[0.75, 1.80]` với `sampleCount >= 3`; mở rộng `SignalBehavioralSummary`)
  - `backend/src/modules/planning/adaptive-capacity.ts` (thêm `durationCalibrationFactor`, `durationSampleCount` vào `CalibratedCapacitySnapshot` & `calibrationMeta`; thêm `updateProfileConstraints` phục vụ chỉnh sửa sức chứa cơ sở, giờ làm việc, và `busyWindows`)
  - `backend/src/modules/planning/schedule-engine.ts` (thêm `applyDurationCalibration`, dùng `durationCalibrationFactor` cho ước tính tải chưa xếp lịch `dueUnscheduledMinutes` & `proposedSchedules` trong `simulateScheduleAndWorkload`)
  - `backend/src/application/container.ts` *(file phát sinh hỗ trợ DI)* (khởi tạo `proactiveBriefingService` trong `ApplicationContainer`)
  - `backend/src/api/routes/ai.routes.ts` (siết validation không rỗng trên `POST /api/ai/memory` và `PATCH /api/ai/memory/:id`; thêm `PATCH /api/ai/capacity` và `GET /api/ai/proactive/briefing`)
  - `src/types/domain.ts`, `src/lib/api.ts` *(cập nhật type & client hỗ trợ)* (`BusyWindowDTO`, `ProactiveBriefingDTO`, `CapacityProfileDTO` mở rộng, `api.updateCapacity`, `api.getProactiveBriefing`, mở rộng `api.updateMemory`)
  - `src/features/assistant/AgentMemoryView.tsx`, `src/features/assistant/assistant-panel.css` (hiển thị hệ số thời lượng + `busyWindows`, form thêm/sửa Durable Memory, editor sức chứa cơ sở + giờ làm + `busyWindows`)
  - `src/features/dashboard/DashboardHome.tsx`, `src/features/dashboard/dashboard-home.css` (gắn `<ProactiveBanner onOpenAI={onOpenAI} />` trên màn Today Focus)
- **Verification Gates:**
  - `pnpm backend:typecheck`: PASS
  - `pnpm typecheck`: PASS
  - `pnpm test:all`: **19/19 frontend passed** (5 files), **275/275 backend unit/integration passed** (52 files passed, 1 live file skipped)
  - `pnpm eval:agent -- --output=backend/eval/results/phase5-eval.json` (Tier A Offline): **80/80 (100%)** trong **3,856ms** (`<10s`), `Telemetry: 80/80`
  - `pnpm eval:agent:live`: **chưa chạy** (chưa được yêu cầu)
- **Phase 5 KPI Comparison vs Phase 0–4:**

| Metric | Phase 0 Baseline | Phase 4 | Phase 5 | Target | Ghi chú |
| :--- | :---: | :---: | :---: | :---: | :--- |
| Offline Eval Pass Rate | 100% (80/80) | 100% (80/80) | **100%** (80/80) | Không giảm | Đạt |
| Avg Input Tokens / Turn | 10,049 | 4,884 | **4,886** | ↓ ≥ 50% (`≤ 5,024`) | **−51.38%** so với Phase 0 (đạt) |
| Avg Output Tokens / Turn | 98 | 92 | **92** | — | |
| Avg Steps / Turn | 2.01 | 1.75 | **1.75** | Ổn định | |
| Tool Validation Rate | 100% | 100% | **100%** | 100% | |
| Regression (backend / frontend) | 233 / 9 | 271 / 17 | **275 / 19** | 100% PASS | +4 backend, +2 frontend tests |
| Long-Session History Token Cap (25+ turns) | Unbounded (20 msgs) | Unbounded (20 msgs) | **≤ 1,500 tokens + 0ms latency** | `≤ 1,500` tokens, 0ms latency | Verified trong `proactive-and-summary.test.ts` (26 lượt) |
| Duration Calibration (30d median) | — | Chưa có | **Median `[0.75, 1.80]`, ≥3 mẫu** | Áp dụng vào `schedule-engine` | Verified qua SQLite `action_executions` + `analyze_workload` |
| Proactive Assistant Caching | — | Chưa có | **Trigger deterministic + cache `stateFingerprint`** | Không spam, cache hit 0 LLM call | Verified qua `ProactiveBriefingService` + `ProactiveBanner` |
