import type { Router } from "../router.ts";
import { sendError, sendSuccess } from "../http.ts";
import type { RouteHandler } from "../types.ts";
import type { AIOperationType, AIProposalSelection } from "../../modules/ai-orchestration/index.ts";
import { AIOrchestrationError } from "../../modules/ai-orchestration/index.ts";
import { analyzeAndPlanSchedule, type CapacitySettings } from "../../modules/planning/smart-scheduler.ts";
import {
  executeAgentOperations,
  runScopedAgentTurn,
  undoAgentOperations,
  type AgentOperation,
  type UndoRecord,
} from "../../modules/ai-orchestration/scoped-agent.service.ts";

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
      const settings: Partial<CapacitySettings> = {
        ...(typeof body.dailyCapacityMinutes === "number" ? { dailyCapacityMinutes: body.dailyCapacityMinutes } : {}),
        ...(typeof body.workStartHour === "number" ? { workStartHour: body.workStartHour } : {}),
        ...(typeof body.workEndHour === "number" ? { workEndHour: body.workEndHour } : {}),
        ...(typeof body.maxContinuousMinutes === "number" ? { maxContinuousMinutes: body.maxContinuousMinutes } : {}),
        ...(typeof body.bufferMinutes === "number" ? { bufferMinutes: body.bufferMinutes } : {}),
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

  // Unified Scoped Agent Chat routes (backend-controlled model selection)
  router.post("/api/ai/agent/chat", async (ctx) => {
    const body = bodyObject(ctx.body);
    const message = typeof body?.message === "string" ? body.message.trim() : "";
    const originalPrompt = typeof body?.originalPrompt === "string" ? body.originalPrompt.trim() : undefined;
    if (!message && !originalPrompt) {
      sendError(ctx.res, 400, "AI_INVALID_REQUEST", "Message is required.", ctx.corsOrigin);
      return;
    }
    try {
      const result = await runScopedAgentTurn(ctx.container, ctx.user!, {
        message: message || originalPrompt || "",
        originalPrompt,
        answers: bodyObject(body?.answers) as Record<string, string> | undefined,
        intentHint: body?.intentHint === "SCHEDULE_ADJUST" || body?.intentHint === "GOAL_PLAN" ? body.intentHint : undefined,
        lang: body?.lang === "en" ? "en" : "vi",
        today: typeof body?.today === "string" ? body.today : undefined,
      });
      sendSuccess(ctx.res, result, 200, ctx.corsOrigin);
    } catch (error) {
      const msg = error instanceof Error ? error.message : "Agent request failed.";
      sendError(ctx.res, 500, "AI_AGENT_ERROR", msg, ctx.corsOrigin);
    }
  });

  router.post("/api/ai/agent/execute", async (ctx) => {
    const body = bodyObject(ctx.body);
    const operations = Array.isArray(body?.operations) ? (body.operations as AgentOperation[]) : [];
    const lang = body?.lang === "en" ? "en" : "vi";
    if (!operations.length) {
      sendError(ctx.res, 400, "AI_INVALID_REQUEST", "Operations are required.", ctx.corsOrigin);
      return;
    }
    try {
      const executed = await executeAgentOperations(ctx.container, ctx.user!, operations, lang);
      sendSuccess(
        ctx.res,
        {
          summary: lang === "vi" ? `Đã áp dụng ${executed.items.length} thay đổi` : `Applied ${executed.items.length} change(s)`,
          items: executed.items,
          undo: executed.undo,
        },
        200,
        ctx.corsOrigin,
      );
    } catch (error) {
      const msg = error instanceof Error ? error.message : "Execution failed.";
      sendError(ctx.res, 500, "AI_AGENT_EXECUTE_ERROR", msg, ctx.corsOrigin);
    }
  });

  router.post("/api/ai/agent/undo", async (ctx) => {
    const body = bodyObject(ctx.body);
    const undo = bodyObject(body?.undo) as UndoRecord | null;
    if (!undo) {
      sendError(ctx.res, 400, "AI_INVALID_REQUEST", "Undo payload is required.", ctx.corsOrigin);
      return;
    }
    try {
      const reverted = await undoAgentOperations(ctx.container, ctx.user!, undo);
      sendSuccess(ctx.res, { reverted }, 200, ctx.corsOrigin);
    } catch (error) {
      const msg = error instanceof Error ? error.message : "Undo failed.";
      sendError(ctx.res, 500, "AI_AGENT_UNDO_ERROR", msg, ctx.corsOrigin);
    }
  });
}
