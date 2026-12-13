import type { Router } from "../router.ts";
import { initSseStream, sendError, sendSuccess, writeSseEvent } from "../http.ts";
import type { AgentChatTurnInput } from "../../modules/ai-orchestration/universal-agent.service.ts";
import type { RouteHandler } from "../types.ts";
import type { AIOperationType, AIProposalSelection } from "../../modules/ai-orchestration/index.ts";
import { AIOrchestrationError } from "../../modules/ai-orchestration/index.ts";
import { analyzeAndPlanSchedule, type CapacitySettings } from "../../modules/planning/smart-scheduler.ts";
import { DEFAULT_TIMEZONE, normalizeTimezone } from "../../modules/planning/timezone-utils.ts";
import {
  deriveMutatedScopesFromUndo,
  executeAgentOperations,
  undoAgentOperations,
  type AgentOperation,
  type ApproveProposalPlanFilter,
  type UndoRecord,
} from "../../modules/ai-orchestration/agent-operations.ts";
import type { AgentMentionRef } from "../../modules/ai-orchestration/context-builder.ts";
import type { ScreenContextInput } from "../../modules/ai-orchestration/agent-system-prompt.ts";
import type { ThinkingKind } from "../../modules/ai-orchestration/thinking-memory.types.ts";
import type { BusyWindow } from "../../infrastructure/repositories/sqlite-agent.repository.ts";

function aiStatus(code: string): number {
  if (code === "AI_UNAUTHENTICATED") return 401;
  if (code === "AI_ACCESS_DENIED" || code === "AI_PROPOSAL_ACCESS_DENIED") return 403;
  if (code === "AI_PROPOSAL_NOT_FOUND") return 404;
  if (code === "AI_USAGE_LIMIT_EXCEEDED" || code === "AI_PROVIDER_RATE_LIMITED") return 429;
  if (code === "AI_PROVIDER_UNAVAILABLE") return 503;
  if (code.startsWith("AI_INVALID") || code === "AI_APPROVAL_REQUIRED" || code === "AI_OUTPUT_INVALID") return 400;
  if (code.startsWith("AI_PROVIDER") || code === "AI_REQUEST_TIMEOUT") return 502;
  return 409;
}

function bodyObject(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? value as Record<string, unknown> : null;
}

export function registerAIRoutes(router: Router): void {
  const run = (operation: AIOperationType): RouteHandler => async (ctx) => {
    const body = bodyObject(ctx.body);
    if (typeof body?.input !== "string" || !body.input.trim()) {
      sendError(ctx.res, 400, "AI_INVALID_REQUEST", "A goal description is required.", ctx.corsOrigin);
      return;
    }
    try {
      const result = await ctx.container.aiService.execute(ctx.user!, operation, body.input);
      sendSuccess(ctx.res, result, 200, ctx.corsOrigin);
    } catch (error) {
      const failure = error instanceof AIOrchestrationError
        ? error : new AIOrchestrationError("AI_PROVIDER_ERROR", "AI assistance is temporarily unavailable.", error);
      sendError(ctx.res, aiStatus(failure.code), failure.code, failure.message, ctx.corsOrigin);
    }
  };

  router.post("/api/ai/goal-understanding", run("GOAL_CLARIFICATION"));
  router.post("/api/ai/feasibility", run("GOAL_FEASIBILITY"));
  router.post("/api/ai/goal-proposals", run("GOAL_TREE_PROPOSAL"));

  router.get("/api/ai/proposals/:id", async (ctx) => {
    try {
      sendSuccess(ctx.res, await ctx.container.aiService.getProposal(ctx.user!, ctx.params.id), 200, ctx.corsOrigin);
    } catch (error) {
      const failure = error instanceof AIOrchestrationError ? error : new AIOrchestrationError("AI_PERSISTENCE_ERROR", "Unable to load proposal.");
      sendError(ctx.res, aiStatus(failure.code), failure.code, failure.message, ctx.corsOrigin);
    }
  });

  router.patch("/api/ai/proposals/:id", async (ctx) => {
    const body = bodyObject(ctx.body);
    if (!body || !("proposalData" in body)) {
      sendError(ctx.res, 400, "AI_INVALID_REQUEST", "proposalData is required.", ctx.corsOrigin);
      return;
    }
    try {
      sendSuccess(ctx.res, await ctx.container.aiService.updateProposal(ctx.user!, ctx.params.id, body.proposalData), 200, ctx.corsOrigin);
    } catch (error) {
      const failure = error instanceof AIOrchestrationError ? error : new AIOrchestrationError("AI_PERSISTENCE_ERROR", "Unable to update proposal.");
      sendError(ctx.res, aiStatus(failure.code), failure.code, failure.message, ctx.corsOrigin);
    }
  });

  router.post("/api/ai/proposals/:id/reject", async (ctx) => {
    try {
      sendSuccess(ctx.res, await ctx.container.aiService.rejectProposal(ctx.user!, ctx.params.id), 200, ctx.corsOrigin);
    } catch (error) {
      const failure = error instanceof AIOrchestrationError ? error : new AIOrchestrationError("AI_PERSISTENCE_ERROR", "Unable to reject proposal.");
      sendError(ctx.res, aiStatus(failure.code), failure.code, failure.message, ctx.corsOrigin);
    }
  });

  router.post("/api/ai/proposals/:id/apply", async (ctx) => {
    const body = bodyObject(ctx.body) as { selection?: AIProposalSelection } | null;
    if (!body?.selection || !Array.isArray(body.selection.selectedItemIds)) {
      sendError(ctx.res, 400, "AI_APPROVAL_REQUIRED", "Select proposal items before approving.", ctx.corsOrigin);
      return;
    }
    try {
      sendSuccess(ctx.res, await ctx.container.aiService.approveAndApplyProposal(ctx.user!, ctx.params.id, body.selection), 200, ctx.corsOrigin);
    } catch (error) {
      const failure = error instanceof AIOrchestrationError ? error : new AIOrchestrationError("AI_PROPOSAL_APPLICATION_FAILED", "Unable to apply proposal.");
      sendError(ctx.res, aiStatus(failure.code), failure.code, failure.message, ctx.corsOrigin);
    }
  });

  router.post("/api/ai/smart-schedule", async (ctx) => {
    const body = bodyObject(ctx.body) ?? {};
    try {
      const actionsRes = await ctx.container.actionService.listActions(ctx.user!, {});
      if (!actionsRes.success) {
        sendError(ctx.res, 400, actionsRes.error.code, actionsRes.error.message, ctx.corsOrigin);
        return;
      }
      const schedules = await ctx.container.planningService.getSchedulesByDateRange(
        ctx.user!,
        { startDate: "0001-01-01", endDate: "9999-12-31" },
      );
      const timeZone = normalizeTimezone(typeof body.timezone === "string" ? body.timezone : DEFAULT_TIMEZONE);
      let calibratedDaily = typeof body.dailyCapacityMinutes === "number" ? body.dailyCapacityMinutes : undefined;
      if (calibratedDaily === undefined && ctx.user?.workspaceId) {
        const cap = await ctx.container.adaptiveCapacityEngine.calibrate({
          userId: ctx.user.userId,
          workspaceId: ctx.user.workspaceId,
          actions: actionsRes.data,
        });
        calibratedDaily = cap.dailyCapacityMinutes;
      }
      const settings: Partial<CapacitySettings> = {
        ...(calibratedDaily !== undefined ? { dailyCapacityMinutes: calibratedDaily } : {}),
        ...(typeof body.workStartHour === "number" ? { workStartHour: body.workStartHour } : {}),
        ...(typeof body.workEndHour === "number" ? { workEndHour: body.workEndHour } : {}),
        ...(typeof body.maxContinuousMinutes === "number" ? { maxContinuousMinutes: body.maxContinuousMinutes } : {}),
        ...(typeof body.bufferMinutes === "number" ? { bufferMinutes: body.bufferMinutes } : {}),
        timeZone,
        lang: body.lang === "en" ? "en" : "vi",
      };
      const today = typeof body.today === "string" && /^\d{4}-\d{2}-\d{2}$/.test(body.today) ? body.today : undefined;
      const analysis = analyzeAndPlanSchedule(actionsRes.data, schedules, settings, today);
      sendSuccess(ctx.res, analysis, 200, ctx.corsOrigin);
    } catch (error) {
      const message = error instanceof Error ? error.message : "Unable to analyze schedule.";
      sendError(ctx.res, 500, "SMART_SCHEDULE_ERROR", message, ctx.corsOrigin);
    }
  });

  router.post("/api/ai/smart-schedule/apply", async (ctx) => {
    const body = bodyObject(ctx.body);
    const schedulesToCreate = Array.isArray(body?.schedules) ? body.schedules : [];
    const reschedules = Array.isArray(body?.reschedules) ? body.reschedules : [];
    const results: Array<{ id: string; success: boolean; error?: string }> = [];

    for (const raw of schedulesToCreate) {
      const item = bodyObject(raw);
      if (!item || typeof item.actionId !== "string" || typeof item.startAt !== "string" || typeof item.endAt !== "string") continue;
      const id = typeof item.id === "string" ? item.id : item.actionId;
      try {
        await ctx.container.planningService.createSchedule(ctx.user!, {
          actionId: item.actionId,
          startAt: item.startAt,
          endAt: item.endAt,
          dailyPlanId: null,
        });
        results.push({ id, success: true });
      } catch (error) {
        results.push({ id, success: false, error: error instanceof Error ? error.message : "Schedule conflict" });
      }
    }

    for (const raw of reschedules) {
      const item = bodyObject(raw);
      if (!item || typeof item.actionId !== "string") continue;
      const id = typeof item.id === "string" ? item.id : item.actionId;
      try {
        if (item.kind === "MOVE_SCHEDULE" && typeof item.scheduleId === "string" && typeof item.proposedStartAt === "string" && typeof item.proposedEndAt === "string") {
          await ctx.container.planningService.updateSchedule(ctx.user!, item.scheduleId, {
            startAt: item.proposedStartAt,
            endAt: item.proposedEndAt,
            dailyPlanId: null,
          });
          results.push({ id, success: true });
        } else if (item.kind === "SHIFT_DUE_DATE" && typeof item.toDate === "string") {
          const updated = await ctx.container.actionService.updateAction(ctx.user!, item.actionId, {
            dueDate: item.toDate,
            scheduledDate: item.toDate,
          });
          if (!updated.success) throw new Error(updated.error.message);
          results.push({ id, success: true });
        }
      } catch (error) {
        results.push({ id, success: false, error: error instanceof Error ? error.message : "Reschedule failed" });
      }
    }

    sendSuccess(ctx.res, { appliedCount: results.filter((r) => r.success).length, results }, 200, ctx.corsOrigin);
  });

  // --- Universal Adaptive Agent Routes ---

  const parseAgentChatInput = (rawBody: unknown): AgentChatTurnInput | null => {
    const body = bodyObject(rawBody);
    const message = typeof body?.message === "string" ? body.message.trim() : "";
    const originalPrompt = typeof body?.originalPrompt === "string" ? body.originalPrompt.trim() : undefined;
    if (!message && !originalPrompt) return null;
    const historyRaw = Array.isArray(body?.history) ? body.history : undefined;
    const history = historyRaw
      ? historyRaw
          .map((h) => bodyObject(h))
          .filter((h): h is { role: "user" | "assistant"; text: string } =>
            Boolean(h && (h.role === "user" || h.role === "assistant") && typeof h.text === "string"),
          )
      : undefined;
    const screenContext = bodyObject(body?.screenContext) as ScreenContextInput | null;
    const mentions: AgentMentionRef[] = [];
    if (Array.isArray(body?.mentions)) {
      const seenMentions = new Set<string>();
      for (const raw of body.mentions) {
        const obj = bodyObject(raw);
        if (!obj) continue;
        const et = obj.entityType;
        const eid = typeof obj.entityId === "string" ? obj.entityId.trim().slice(0, 120) : "";
        if ((et === "goal" || et === "project" || et === "milestone" || et === "action") && eid) {
          const key = `${et}:${eid}`;
          if (seenMentions.has(key)) continue;
          seenMentions.add(key);
          mentions.push({
            entityType: et,
            entityId: eid,
            ...(typeof obj.title === "string" && obj.title.trim() ? { title: obj.title.trim().slice(0, 160) } : {}),
          });
          if (mentions.length >= 10) break;
        }
      }
    }
    return {
      message: message || originalPrompt || "",
      sessionId: typeof body?.sessionId === "string" ? body.sessionId : undefined,
      history,
      originalPrompt,
      answers: bodyObject(body?.answers) as Record<string, string> | undefined,
      intentHint: body?.intentHint === "SCHEDULE_ADJUST" || body?.intentHint === "GOAL_PLAN" ? body.intentHint : undefined,
      screenContext: screenContext ?? undefined,
      ...(mentions.length > 0 ? { mentions } : {}),
      timezone: typeof body?.timezone === "string" ? body.timezone : undefined,
      today: typeof body?.today === "string" ? body.today : undefined,
      lang: body?.lang === "en" ? "en" : "vi",
    };
  };

  router.post("/api/ai/agent/chat", async (ctx) => {
    const input = parseAgentChatInput(ctx.body);
    if (!input) {
      sendError(ctx.res, 400, "AI_INVALID_REQUEST", "Message is required.", ctx.corsOrigin);
      return;
    }
    try {
      const result = await ctx.container.universalAgentService.handleTurn(ctx.user!, input);
      sendSuccess(ctx.res, result, 200, ctx.corsOrigin);
    } catch (error) {
      const msg = error instanceof Error ? error.message : "Agent request failed.";
      sendError(ctx.res, 500, "AI_AGENT_ERROR", msg, ctx.corsOrigin);
    }
  });

  router.post("/api/ai/agent/chat/stream", async (ctx) => {
    const input = parseAgentChatInput(ctx.body);
    if (!input) {
      sendError(ctx.res, 400, "AI_INVALID_REQUEST", "Message is required.", ctx.corsOrigin);
      return;
    }
    const abortController = new AbortController();
    ctx.res.on("close", () => {
      if (!ctx.res.writableEnded) abortController.abort();
    });
    initSseStream(ctx.res, ctx.corsOrigin);
    try {
      const result = await ctx.container.universalAgentService.handleTurn(ctx.user!, input, undefined, {
        signal: abortController.signal,
        onMeta: (data) => writeSseEvent(ctx.res, "meta", data),
        onStatus: (data) => writeSseEvent(ctx.res, "status", data),
        onTextDelta: (text) => writeSseEvent(ctx.res, "delta", { text }),
      });
      writeSseEvent(ctx.res, "final", { response: result });
    } catch (error) {
      const msg = error instanceof Error ? error.message : "Agent request failed.";
      writeSseEvent(ctx.res, "error", { code: "AI_AGENT_ERROR", message: msg });
    } finally {
      if (!ctx.res.writableEnded) ctx.res.end();
    }
  });

  router.get("/api/ai/agent/sessions", async (ctx) => {
    if (!ctx.user?.workspaceId) {
      sendError(ctx.res, 400, "AI_INVALID_REQUEST", "Workspace header is required.", ctx.corsOrigin);
      return;
    }
    const sessions = ctx.container.agentRepository.listSessions(ctx.user.userId, ctx.user.workspaceId, 15);
    sendSuccess(ctx.res, sessions, 200, ctx.corsOrigin);
  });

  router.get("/api/ai/agent/sessions/:id", async (ctx) => {
    if (!ctx.user?.workspaceId) {
      sendError(ctx.res, 400, "AI_INVALID_REQUEST", "Workspace header is required.", ctx.corsOrigin);
      return;
    }
    const session = ctx.container.agentRepository.getSession(ctx.user.userId, ctx.user.workspaceId, ctx.params.id);
    if (!session) {
      sendError(ctx.res, 404, "AI_SESSION_NOT_FOUND", "Session not found.", ctx.corsOrigin);
      return;
    }
    const messages = ctx.container.agentRepository.listMessages(session.id, 40);
    sendSuccess(ctx.res, { session, messages }, 200, ctx.corsOrigin);
  });

  router.post("/api/ai/agent/proposals/:id/approve", async (ctx) => {
    const body = bodyObject(ctx.body) ?? {};
    const lang = body.lang === "en" ? "en" : "vi";
    const selectedOperationIndices = Array.isArray(body.selectedOperationIndices)
      ? body.selectedOperationIndices.filter((i): i is number => typeof i === "number" && Number.isInteger(i) && i >= 0)
      : undefined;
    const rawFilter = bodyObject(body.planFilter);
    const planFilter: ApproveProposalPlanFilter | undefined = rawFilter
      ? {
          ...(typeof rawFilter.includeProject === "boolean" ? { includeProject: rawFilter.includeProject } : {}),
          ...(Array.isArray(rawFilter.milestoneIndices)
            ? {
                milestoneIndices: rawFilter.milestoneIndices.filter(
                  (i): i is number => typeof i === "number" && Number.isInteger(i) && i >= 0,
                ),
              }
            : {}),
          ...(Array.isArray(rawFilter.actionIndices)
            ? {
                actionIndices: rawFilter.actionIndices.filter(
                  (i): i is number => typeof i === "number" && Number.isInteger(i) && i >= 0,
                ),
              }
            : {}),
          ...(Array.isArray(rawFilter.measurementIndices)
            ? {
                measurementIndices: rawFilter.measurementIndices.filter(
                  (i): i is number => typeof i === "number" && Number.isInteger(i) && i >= 0,
                ),
              }
            : {}),
        }
      : undefined;
    try {
      const result = await ctx.container.universalAgentService.approveProposal(ctx.user!, ctx.params.id, {
        optionId: typeof body.optionId === "string" ? body.optionId : undefined,
        ...(selectedOperationIndices !== undefined ? { selectedOperationIndices } : {}),
        ...(planFilter ? { planFilter } : {}),
        lang,
        timeZone: typeof body.timezone === "string" ? body.timezone : undefined,
      });
      sendSuccess(ctx.res, result, 200, ctx.corsOrigin);
    } catch (error) {
      const msg = error instanceof Error ? error.message : "Proposal approval failed.";
      sendError(ctx.res, 400, "AI_PROPOSAL_APPROVAL_FAILED", msg, ctx.corsOrigin);
    }
  });

  router.post("/api/ai/agent/proposals/:id/reject", async (ctx) => {
    const body = bodyObject(ctx.body);
    const reason = typeof body?.reason === "string" ? body.reason.trim().slice(0, 500) : undefined;
    const ok = ctx.container.universalAgentService.rejectProposal(ctx.user!, ctx.params.id, reason);
    if (!ok) {
      sendError(ctx.res, 404, "AI_PROPOSAL_NOT_FOUND", "Proposal not found.", ctx.corsOrigin);
      return;
    }
    sendSuccess(ctx.res, { rejected: true, ...(reason ? { reason } : {}) }, 200, ctx.corsOrigin);
  });

  router.post("/api/ai/agent/execute", async (ctx) => {
    const body = bodyObject(ctx.body);
    const operations = Array.isArray(body?.operations) ? (body.operations as AgentOperation[]) : [];
    const lang = body?.lang === "en" ? "en" : "vi";
    const timeZone = normalizeTimezone(typeof body?.timezone === "string" ? body.timezone : DEFAULT_TIMEZONE);
    if (!operations.length) {
      sendError(ctx.res, 400, "AI_INVALID_REQUEST", "Operations are required.", ctx.corsOrigin);
      return;
    }
    try {
      const executed = await executeAgentOperations(ctx.container, ctx.user!, operations, lang, {
        timeZone,
        sessionId: typeof body?.sessionId === "string" ? body.sessionId : null,
        agentRepo: ctx.container.agentRepository,
      });
      const summary =
        executed.failedCount === 0
          ? lang === "vi" ? `Đã áp dụng ${executed.succeededCount} thay đổi` : `Applied ${executed.succeededCount} change(s)`
          : lang === "vi"
            ? `Đã áp dụng ${executed.succeededCount} mục, ${executed.failedCount} mục thất bại`
            : `Applied ${executed.succeededCount}, failed ${executed.failedCount}`;
      sendSuccess(
        ctx.res,
        {
          receiptId: executed.receiptId,
          summary,
          items: executed.items,
          undo: executed.undo,
          mutatedScopes: executed.mutatedScopes,
          partialFailure: executed.failedCount > 0 || undefined,
        },
        200,
        ctx.corsOrigin,
      );
    } catch (error) {
      const msg = error instanceof Error ? error.message : "Execution failed.";
      sendError(ctx.res, 500, "AI_AGENT_EXECUTE_ERROR", msg, ctx.corsOrigin);
    }
  });

  router.post("/api/ai/agent/receipts/:id/undo", async (ctx) => {
    try {
      const receipt = ctx.user?.workspaceId
        ? ctx.container.agentRepository.getReceipt(ctx.user.userId, ctx.user.workspaceId, ctx.params.id)
        : null;
      const mutatedScopes = receipt
        ? deriveMutatedScopesFromUndo(receipt.undoPayload as UndoRecord)
        : [];
      const reverted = await ctx.container.universalAgentService.undoByReceiptId(ctx.user!, ctx.params.id);
      sendSuccess(ctx.res, { reverted, mutatedScopes }, 200, ctx.corsOrigin);
    } catch (error) {
      const msg = error instanceof Error ? error.message : "Undo failed.";
      sendError(ctx.res, 400, "AI_AGENT_UNDO_ERROR", msg, ctx.corsOrigin);
    }
  });

  router.post("/api/ai/agent/undo", async (ctx) => {
    const body = bodyObject(ctx.body);
    if (typeof body?.receiptId === "string" && body.receiptId.trim()) {
      try {
        const rid = body.receiptId.trim();
        const receipt = ctx.user?.workspaceId
          ? ctx.container.agentRepository.getReceipt(ctx.user.userId, ctx.user.workspaceId, rid)
          : null;
        const mutatedScopes = receipt
          ? deriveMutatedScopesFromUndo(receipt.undoPayload as UndoRecord)
          : [];
        const reverted = await ctx.container.universalAgentService.undoByReceiptId(ctx.user!, rid);
        sendSuccess(ctx.res, { reverted, mutatedScopes }, 200, ctx.corsOrigin);
        return;
      } catch (error) {
        const msg = error instanceof Error ? error.message : "Undo failed.";
        sendError(ctx.res, 400, "AI_AGENT_UNDO_ERROR", msg, ctx.corsOrigin);
        return;
      }
    }
    const undo = bodyObject(body?.undo) as UndoRecord | null;
    if (!undo) {
      sendError(ctx.res, 400, "AI_INVALID_REQUEST", "Undo payload or receiptId is required.", ctx.corsOrigin);
      return;
    }
    try {
      const mutatedScopes = deriveMutatedScopesFromUndo(undo);
      const reverted = await undoAgentOperations(ctx.container, ctx.user!, undo, ctx.container.agentRepository);
      sendSuccess(ctx.res, { reverted, mutatedScopes }, 200, ctx.corsOrigin);
    } catch (error) {
      const msg = error instanceof Error ? error.message : "Undo failed.";
      sendError(ctx.res, 500, "AI_AGENT_UNDO_ERROR", msg, ctx.corsOrigin);
    }
  });

  // --- Thinking & Decision Memory Routes ---

  router.get("/api/ai/memory", async (ctx) => {
    if (!ctx.user?.workspaceId) {
      sendError(ctx.res, 400, "AI_INVALID_REQUEST", "Workspace header is required.", ctx.corsOrigin);
      return;
    }
    const kindParam = ctx.query.get("kind");
    const kinds =
      kindParam === "USER_CONTEXT" || kindParam === "ANALYSIS" || kindParam === "DECISION"
        ? ([kindParam] as ThinkingKind[])
        : undefined;
    const records = ctx.container.thinkingMemoryService.listRecords(ctx.user, { kinds, limit: 100 });
    sendSuccess(ctx.res, records, 200, ctx.corsOrigin);
  });

  router.post("/api/ai/memory", async (ctx) => {
    const body = bodyObject(ctx.body);
    if (
      !body ||
      typeof body.title !== "string" ||
      !body.title.trim() ||
      typeof body.summary !== "string" ||
      !body.summary.trim()
    ) {
      sendError(ctx.res, 400, "AI_INVALID_REQUEST", "title and summary are required.", ctx.corsOrigin);
      return;
    }
    const kind: ThinkingKind =
      body.kind === "ANALYSIS" || body.kind === "DECISION" ? body.kind : "USER_CONTEXT";
    try {
      const created = ctx.container.thinkingMemoryService.saveRecord(ctx.user!, {
        kind,
        title: body.title,
        summary: body.summary,
        provenance: "USER_CONFIRMED",
        impactLevel: body.impactLevel === "COMMITTED" ? "COMMITTED" : "SOFT",
        revisitConditions: Array.isArray(body.revisitConditions)
          ? body.revisitConditions.filter((x): x is string => typeof x === "string")
          : undefined,
        revisitAfterDate: typeof body.revisitAfterDate === "string" ? body.revisitAfterDate : null,
      });
      sendSuccess(ctx.res, created, 201, ctx.corsOrigin);
    } catch (error) {
      sendError(ctx.res, 400, "AI_MEMORY_ERROR", error instanceof Error ? error.message : "Failed to save memory", ctx.corsOrigin);
    }
  });

  router.patch("/api/ai/memory/:id", async (ctx) => {
    const body = bodyObject(ctx.body);
    if (!body) {
      sendError(ctx.res, 400, "AI_INVALID_REQUEST", "Body is required.", ctx.corsOrigin);
      return;
    }
    if (body.title !== undefined && (typeof body.title !== "string" || !body.title.trim())) {
      sendError(ctx.res, 400, "AI_INVALID_REQUEST", "title must be a non-empty string.", ctx.corsOrigin);
      return;
    }
    if (body.summary !== undefined && (typeof body.summary !== "string" || !body.summary.trim())) {
      sendError(ctx.res, 400, "AI_INVALID_REQUEST", "summary must be a non-empty string.", ctx.corsOrigin);
      return;
    }
    try {
      const updated = ctx.container.thinkingMemoryService.updateRecord(ctx.user!, ctx.params.id, {
        ...(typeof body.title === "string" ? { title: body.title } : {}),
        ...(typeof body.summary === "string" ? { summary: body.summary } : {}),
        ...(Array.isArray(body.revisitConditions)
          ? { revisitConditions: body.revisitConditions.filter((x): x is string => typeof x === "string") }
          : {}),
        ...(body.revisitAfterDate !== undefined
          ? { revisitAfterDate: typeof body.revisitAfterDate === "string" ? body.revisitAfterDate : null }
          : {}),
      });
      if (!updated) {
        sendError(ctx.res, 404, "AI_MEMORY_NOT_FOUND", "Memory record not found.", ctx.corsOrigin);
        return;
      }
      sendSuccess(ctx.res, updated, 200, ctx.corsOrigin);
    } catch (error) {
      sendError(ctx.res, 400, "AI_MEMORY_ERROR", error instanceof Error ? error.message : "Update failed", ctx.corsOrigin);
    }
  });

  router.post("/api/ai/memory/:id/confirm", async (ctx) => {
    const updated = ctx.container.thinkingMemoryService.confirmRecord(ctx.user!, ctx.params.id);
    if (!updated) {
      sendError(ctx.res, 404, "AI_MEMORY_NOT_FOUND", "Memory record not found.", ctx.corsOrigin);
      return;
    }
    sendSuccess(ctx.res, updated, 200, ctx.corsOrigin);
  });

  router.delete("/api/ai/memory/:id", async (ctx) => {
    const ok = ctx.container.thinkingMemoryService.deleteRecord(ctx.user!, ctx.params.id);
    if (!ok) {
      sendError(ctx.res, 404, "AI_MEMORY_NOT_FOUND", "Memory record not found.", ctx.corsOrigin);
      return;
    }
    sendSuccess(ctx.res, { deleted: true }, 200, ctx.corsOrigin);
  });

  // --- Adaptive Capacity Routes ---

  router.get("/api/ai/capacity", async (ctx) => {
    if (!ctx.user?.workspaceId) {
      sendError(ctx.res, 400, "AI_INVALID_REQUEST", "Workspace header is required.", ctx.corsOrigin);
      return;
    }
    const actionsRes = await ctx.container.actionService.listActions(ctx.user, {});
    const milestonesRes = await ctx.container.milestoneService.listMilestonesByWorkspace(ctx.user);
    const snapshot = await ctx.container.adaptiveCapacityEngine.calibrate({
      userId: ctx.user.userId,
      workspaceId: ctx.user.workspaceId,
      actions: actionsRes.success ? actionsRes.data : [],
      milestones: milestonesRes.success ? milestonesRes.data : [],
      lang: ctx.query.get("lang") === "en" ? "en" : "vi",
      persist: false,
    });
    sendSuccess(ctx.res, snapshot, 200, ctx.corsOrigin);
  });

  router.post("/api/ai/capacity/feedback", async (ctx) => {
    if (!ctx.user?.workspaceId) {
      sendError(ctx.res, 400, "AI_INVALID_REQUEST", "Workspace header is required.", ctx.corsOrigin);
      return;
    }
    const body = bodyObject(ctx.body);
    const sentiment = body?.sentiment;
    if (sentiment !== "OVERLOADED" && sentiment !== "BALANCED" && sentiment !== "UNDERLOADED") {
      sendError(ctx.res, 400, "AI_INVALID_REQUEST", "sentiment must be OVERLOADED | BALANCED | UNDERLOADED.", ctx.corsOrigin);
      return;
    }
    ctx.container.executionSignalsService.recordUserLoadFeedback(
      ctx.user.userId,
      ctx.user.workspaceId,
      sentiment,
      typeof body?.note === "string" ? body.note : undefined,
    );
    const actionsRes = await ctx.container.actionService.listActions(ctx.user, {});
    const milestonesRes = await ctx.container.milestoneService.listMilestonesByWorkspace(ctx.user);
    const snapshot = await ctx.container.adaptiveCapacityEngine.calibrate({
      userId: ctx.user.userId,
      workspaceId: ctx.user.workspaceId,
      actions: actionsRes.success ? actionsRes.data : [],
      milestones: milestonesRes.success ? milestonesRes.data : [],
      lang: body?.lang === "en" ? "en" : "vi",
      persist: true,
    });
    sendSuccess(ctx.res, snapshot, 200, ctx.corsOrigin);
  });

  router.patch("/api/ai/capacity", async (ctx) => {
    if (!ctx.user?.workspaceId) {
      sendError(ctx.res, 400, "AI_INVALID_REQUEST", "Workspace header is required.", ctx.corsOrigin);
      return;
    }
    const body = bodyObject(ctx.body);
    if (!body) {
      sendError(ctx.res, 400, "AI_INVALID_REQUEST", "Body is required.", ctx.corsOrigin);
      return;
    }

    const patch: {
      baseDailyCapacityMinutes?: number;
      workStartHour?: number;
      workEndHour?: number;
      maxContinuousMinutes?: number;
      bufferMinutes?: number;
      busyWindows?: BusyWindow[];
    } = {};

    if (body.baseDailyCapacityMinutes !== undefined) {
      if (
        typeof body.baseDailyCapacityMinutes !== "number" ||
        !Number.isFinite(body.baseDailyCapacityMinutes) ||
        body.baseDailyCapacityMinutes < 60 ||
        body.baseDailyCapacityMinutes > 720
      ) {
        sendError(ctx.res, 400, "AI_INVALID_REQUEST", "baseDailyCapacityMinutes must be between 60 and 720.", ctx.corsOrigin);
        return;
      }
      patch.baseDailyCapacityMinutes = Math.round(body.baseDailyCapacityMinutes);
    }

    if (body.workStartHour !== undefined) {
      if (
        typeof body.workStartHour !== "number" ||
        !Number.isFinite(body.workStartHour) ||
        body.workStartHour < 5 ||
        body.workStartHour > 14
      ) {
        sendError(ctx.res, 400, "AI_INVALID_REQUEST", "workStartHour must be between 5 and 14.", ctx.corsOrigin);
        return;
      }
      patch.workStartHour = Math.round(body.workStartHour);
    }

    if (body.workEndHour !== undefined) {
      if (
        typeof body.workEndHour !== "number" ||
        !Number.isFinite(body.workEndHour) ||
        body.workEndHour < 14 ||
        body.workEndHour > 23
      ) {
        sendError(ctx.res, 400, "AI_INVALID_REQUEST", "workEndHour must be between 14 and 23.", ctx.corsOrigin);
        return;
      }
      patch.workEndHour = Math.round(body.workEndHour);
    }

    if (body.maxContinuousMinutes !== undefined) {
      if (
        typeof body.maxContinuousMinutes !== "number" ||
        !Number.isFinite(body.maxContinuousMinutes) ||
        body.maxContinuousMinutes < 30 ||
        body.maxContinuousMinutes > 180
      ) {
        sendError(ctx.res, 400, "AI_INVALID_REQUEST", "maxContinuousMinutes must be between 30 and 180.", ctx.corsOrigin);
        return;
      }
      patch.maxContinuousMinutes = Math.round(body.maxContinuousMinutes);
    }

    if (body.bufferMinutes !== undefined) {
      if (
        typeof body.bufferMinutes !== "number" ||
        !Number.isFinite(body.bufferMinutes) ||
        body.bufferMinutes < 5 ||
        body.bufferMinutes > 45
      ) {
        sendError(ctx.res, 400, "AI_INVALID_REQUEST", "bufferMinutes must be between 5 and 45.", ctx.corsOrigin);
        return;
      }
      patch.bufferMinutes = Math.round(body.bufferMinutes);
    }

    if (body.busyWindows !== undefined) {
      if (!Array.isArray(body.busyWindows) || body.busyWindows.length > 20) {
        sendError(ctx.res, 400, "AI_INVALID_REQUEST", "busyWindows must be an array of at most 20 windows.", ctx.corsOrigin);
        return;
      }
      const parsedWindows: BusyWindow[] = [];
      for (const rawWin of body.busyWindows) {
        const w = bodyObject(rawWin);
        if (
          !w ||
          !Array.isArray(w.daysOfWeek) ||
          w.daysOfWeek.length === 0 ||
          typeof w.startMinute !== "number" ||
          !Number.isFinite(w.startMinute) ||
          typeof w.endMinute !== "number" ||
          !Number.isFinite(w.endMinute)
        ) {
          sendError(ctx.res, 400, "AI_INVALID_REQUEST", "Each busyWindow requires daysOfWeek, startMinute, and endMinute.", ctx.corsOrigin);
          return;
        }
        const days = w.daysOfWeek.filter(
          (d): d is number => typeof d === "number" && Number.isInteger(d) && d >= 0 && d <= 6,
        );
        const startMinute = Math.trunc(w.startMinute);
        const endMinute = Math.trunc(w.endMinute);
        if (days.length === 0 || startMinute < 0 || endMinute > 1440 || startMinute >= endMinute) {
          sendError(ctx.res, 400, "AI_INVALID_REQUEST", "Invalid busyWindow day or minute range.", ctx.corsOrigin);
          return;
        }
        parsedWindows.push({
          daysOfWeek: [...new Set(days)],
          startMinute,
          endMinute,
          label: typeof w.label === "string" ? w.label.trim().slice(0, 80) : "",
        });
      }
      patch.busyWindows = parsedWindows;
    }

    try {
      ctx.container.adaptiveCapacityEngine.updateProfileConstraints(
        ctx.user.userId,
        ctx.user.workspaceId,
        patch,
      );
    } catch (error) {
      sendError(ctx.res, 400, "AI_INVALID_REQUEST", error instanceof Error ? error.message : "Invalid capacity constraints.", ctx.corsOrigin);
      return;
    }

    ctx.container.proactiveBriefingService.clearCache(ctx.user.workspaceId);
    const actionsRes = await ctx.container.actionService.listActions(ctx.user, {});
    const milestonesRes = await ctx.container.milestoneService.listMilestonesByWorkspace(ctx.user);
    const snapshot = await ctx.container.adaptiveCapacityEngine.calibrate({
      userId: ctx.user.userId,
      workspaceId: ctx.user.workspaceId,
      actions: actionsRes.success ? actionsRes.data : [],
      milestones: milestonesRes.success ? milestonesRes.data : [],
      lang: body.lang === "en" ? "en" : "vi",
      persist: true,
    });
    sendSuccess(ctx.res, snapshot, 200, ctx.corsOrigin);
  });

  // --- Proactive Briefing Route ---

  router.get("/api/ai/proactive/briefing", async (ctx) => {
    if (!ctx.user?.workspaceId) {
      sendError(ctx.res, 400, "AI_INVALID_REQUEST", "Workspace header is required.", ctx.corsOrigin);
      return;
    }
    const lang = ctx.query.get("lang") === "en" ? "en" : "vi";
    const timezone = ctx.query.get("timezone") ?? undefined;
    const todayParam = ctx.query.get("today");
    const today = todayParam && /^\d{4}-\d{2}-\d{2}$/.test(todayParam) ? todayParam : undefined;
    const hourParam = ctx.query.get("hour");
    let localHour: number | undefined;
    if (hourParam !== null && hourParam !== "") {
      const parsed = Number(hourParam);
      if (!Number.isInteger(parsed) || parsed < 0 || parsed > 23) {
        sendError(ctx.res, 400, "AI_INVALID_REQUEST", "hour must be an integer between 0 and 23.", ctx.corsOrigin);
        return;
      }
      localHour = parsed;
    }

    try {
      const briefing = await ctx.container.proactiveBriefingService.getBriefing(ctx.user, {
        lang,
        timezone,
        today,
        localHour,
      });
      sendSuccess(ctx.res, briefing, 200, ctx.corsOrigin);
    } catch (error) {
      sendError(ctx.res, 500, "AI_PROACTIVE_ERROR", error instanceof Error ? error.message : "Failed to generate briefing.", ctx.corsOrigin);
    }
  });
}
