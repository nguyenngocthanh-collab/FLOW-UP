# FLOW-UP — Universal Adaptive Reasoning & Planning Agent
## Unified Architecture Design & Implementation Plan

**Status:** APPROVED FOR EXECUTION  
**Date:** 2026-12-10  
**Scope:** Redesign FLOW-UP's AI Agent (`scoped-agent.service.ts` + `AssistantPanel.tsx` + supporting planning/memory infrastructure) into an LLM-first **Universal Adaptive Reasoning & Planning Agent** with full workspace execution, self-calibrating workload protection, independent Thinking & Decision Memory, and 1-hop grounded lookup.  
**Historical Reference Policy:** Older specs (`FLOW-UP_MASTER_BLUEPRINT_v0.4.md`, `scratch_idea_spec.md`, `backend/MODULE_CONTRACT_*.txt`) are historical reference only and do not constrain this redesign.

---

## 0. Approved Design Decisions

1. **Single-Shot Grounded Lookup:** Use `@google/genai` native Google Search Grounding (`tools: [{ googleSearch: {} }]`) by default for `gemini`, with graceful degradation (`unverifiedAssumptions[]`) when offline or on other providers. Strictly gated to **1 hop per turn** only when initiating a new plan or external benchmark missing real-world reference data; schedule/local workspace turns run instantaneously without web calls.
2. **Legacy Routes & Dead UI Cleanup:** Keep existing `/api/ai/goal-*`, `/api/ai/proposals/*`, and `/api/ai/smart-schedule*` backend routes working so existing integration tests remain green. Do not modify unrelated UI pages (`DashboardHome`, `GoalWorkspace`, `PlanningCalendar`, `GoalReviewPage`, `WidgetsHub`). Only remove unreferenced assistant UI files (`GoalAssistantPage.tsx`, `FloatingAIButton.tsx`) if confirmed zero imports exist across `src/` and `tests/`.
3. **Token Budget, Quality Mode & Usage Limiter:** Centralize model/thinking/budget config in `agent-config.ts` defaulting to `MODE = "max_quality"` (`maxOutputTokens >= 8192`, `thinkingBudget` enabled, timeout `60–90s`). Apply `AIUsageLimiter` consistently to `/api/ai/agent/chat`, controlled by `AI_USAGE_LIMIT_ENABLED` (default `false` in non-production for seamless testing, `true` in production).
4. **Backward-Compatible `AgentChatResponse` Contract:** Preserve `status` (`OUT_OF_SCOPE` | `ASK_QUESTIONS` | `EXECUTED` | `NEEDS_CONFIRMATION` | `INFO`) and all existing fields (`reply`, `intent`, `contextHint`, `questions`, `questionContext`, `receipt`, `confirmation`). Only add optional fields (`sessionId`, `mode`, `warnings`, `assumptions`, `preview`, `choices`, `planBlueprint`, `citations`, `memoryUpdates`, `capacitySummary`, `proposalId`, `receiptId`, `partialFailure`).

---

## 1. Diagnosed Problems in Current Codebase (Verified via Graphify Audit)

- Regex routing (`detectOutOfScope`, `detectIntent`, `hasIncomeContext`, `parseMoneyMillions`) locks the agent into 3 rigid intents and hardcoded domain branches (`isMoneyGoal`, `isHealthGoal`).
- LLM branch sits inside an empty `try {} catch {}` and silently falls back to fake hardcoded templates (`buildGoalPlanFallback`).
- Only 4 write operations exist (`CREATE_GOAL_TREE`, `CREATE_SCHEDULED_EVENT`, `MOVE_SCHEDULE`, `SHIFT_DUE_DATE`), lacking update/delete/complete/reopen/schedule-existing-action/milestone/measurement/project mutations.
- No server-persisted conversation history or working memory ("it", "that task").
- Known bugs to eliminate:
  1. `GeminiLLMClient` / `GeminiAIProvider` cap `maxOutputTokens` too low (`2048` / `1800`) and run `JSON.parse` before checking `finishReason === "MAX_TOKENS"`.
  2. `GoalDiscoveryOutputValidator` rejects omitted `unit`/`targetValue` (`undefined` instead of `null`).
  3. `buildScheduleAdjustResponse` creates dummy `MOVE_SCHEDULE` with `scheduleId: ""` and filters it out; `hourMatch` misreads `"(4 giờ)"` as `4:00`; JS `\b` fails on Vietnamese diacritic words; conflict relocation hardcodes `cursorHour = 9` without checking existing blocks on `lightestDay`.
  4. `AIUsageLimiter` defaults to 12/day without dev/test bypass.
  5. `toLocalDate` / `makeISO` use server local clock instead of user `timezone` (`Asia/Ho_Chi_Minh` default).
  6. `actionService.updateAction` drops `archivedAt`, blocking Undo of archived actions; `MeasurementService` lacks unarchive for Undo.

---

## 2. Architecture Overview

### 2.1 Neuro-Symbolic Split
- **LLM (`ReasoningEngine` via native Function Calling):** Interprets open-ended user intent, chooses the right response mode (`CLARIFY`, `ADVISE_OR_ANALYZE`, `PLAN_PROPOSAL`, `SCHEDULE_ACTION`, `BOUNDARY_REDIRECT`), gathers real data via read tools, calls 1-hop grounded lookup only when needed, critiques infeasible goals honestly, and frames options/rationale.
- **Deterministic Engines (`AdaptiveCapacityEngine`, `ScheduleEngine`, `AgentOperations`):** Perform all date/timezone arithmetic, load ratios, conflict checks, dry-run disruption simulations, server-side risk classification, owning-service execution, and idempotent Undo.

### 2.2 Tooling & Pipeline
- **Read Tools (auto-executed):** `get_workspace_overview`, `search_entities` (accent-folded Vietnamese fuzzy search), `get_entity`, `get_schedule`, `analyze_workload` (supports `dry-run` `hypotheticalChanges`), `find_free_slots`, `get_saved_context`, `web_lookup_reference` (strict 1-hop/turn cap).
- **Write/Control Tools (staged into server pipeline):** `create_goal_tree`, `create_entity`, `update_entity`, `delete_entity`, `complete_action`, `reopen_action`, `schedule_action`, `create_scheduled_event`, `move_schedule`, `remove_schedule`, `shift_due_date`, `bulk_reschedule`, `split_action`, `save_thinking_record`, `record_capacity_feedback`, `ask_user`.
- **Server Safety Pipeline:** Schema validation (up to 2 LLM repair turns) → Entity ownership resolution → Workload dry-run simulation → Risk classification (`LOW` auto-exec + persisted receipt + Undo; `MODERATE`/`HIGH` persisted `agent_proposals` + `NEEDS_CONFIRMATION` with `preview` and lighter alternatives). Zero empty `catch {}` or silent skips; partial batch failures reported honestly.

### 2.3 Thinking & Decision Memory + Adaptive Capacity
- **Thinking Memory (`agent_thinking_records` + `agent_record_links`):** Independent of Planning; stores `USER_CONTEXT`, `ANALYSIS`, `DECISION` with `revisit_conditions_json` / `revisit_after_date` and `superseded_by_id`. Option 1 impact tiering: light inferences soft-saved (`DRAFT_INFERRED`, editable/deletable), official decisions/hard constraints confirmed explicitly (`CONFIRMED`).
- **Self-Calibrating Capacity (`user_capacity_profiles` + `execution_signals`):** Starts at human average (`360m/day`, `08:00–21:00`, `90m` max streak, `15m` buffer) and calibrates smoothly across 3 sources: (1) direct feedback & confirmed constraints, (2) milestone/tracking check-ins, (3) implicit execution signals (`POSTPONED`, `COMPLETED_ON_TIME`, `COMPLETED_LATE`, duration bias).

---

## 3. Additive SQLite Schema Additions (`backend/src/infrastructure/database/schema.ts`)

1. `agent_sessions` — persistent conversation sessions + `working_memory_json`
2. `agent_messages` — ordered turns + response payloads
3. `agent_proposals` — server-owned pending/approved/rejected proposals + trade-off options
4. `agent_execution_receipts` — persisted execution receipts + snapshot undo payloads
5. `agent_thinking_records` — `USER_CONTEXT | ANALYSIS | DECISION` records + revisit triggers
6. `agent_record_links` — loose links to Goals/Projects/Milestones/Actions/Schedules/ThinkingRecords
7. `user_capacity_profiles` — self-calibrating capacity settings + busy windows + calibration metadata
8. `execution_signals` — append-only implicit/explicit execution & load signals

---

## 4. Phased Execution Slices

- **Slice 0:** `IMPLEMENTATION_PLAN.md` (this document).
- **Slice 1:** Additive SQLite schema, `sqlite-agent.repository.ts`, domain service fixes (`archivedAt`, `listRecentExecutions`, `unarchiveMeasurement`, validator `undefined -> null`, `AIUsageLimiter` env control, `GeminiAIProvider` token/finishReason fix), `timezone-utils.ts`, `execution-signals.service.ts`, `adaptive-capacity.ts` + tests.
- **Slice 2:** `schedule-engine.ts` (dry-run simulation, busy windows, conflict-free relocation, `findFreeSlots`, trade-off options) & `smart-scheduler.ts` upgrade + tests.
- **Slice 3:** `agent-config.ts`, `model-registry.ts` (native tool use, `thinkingConfig`, `finishReason` guard, retry/backoff/fallback, Gemini Google Search 1-hop grounding), `thinking-memory.types.ts`, `thinking-memory.service.ts` + tests.
- **Slice 4:** `agent-system-prompt.ts`, `agent-schema.ts`, `agent-operations.ts`, `agent-tools.ts`, `universal-agent.service.ts`, `scoped-agent.service.ts` clean bridge, `container.ts`, `ai.routes.ts` (+ signal hooks on action/planning routes), `.env.example` + 13+ mandatory automated tests & guarded `@live` suite.
- **Slice 5:** `src/types/domain.ts`, `src/lib/api.ts`, `App.tsx`/`AppLayout.tsx` screen context, `AgentPlanCard.tsx`, `AgentMemoryView.tsx`, `AssistantPanel.tsx` + `assistant-panel.css`, dead UI verification, full typecheck, tests & production build.

---

## 5. Verification Gates

- `npm run backend:typecheck`
- `npm run typecheck`
- `npm run backend:test` (including all 13+ mandatory agent scenarios, timezone tests, capacity calibration, schedule dry-run, thinking memory, and existing integration tests)
- `npm run test` (expanded `tests/app.test.tsx`)
- `npm run build`
