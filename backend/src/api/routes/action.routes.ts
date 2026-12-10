import type { Router } from "../router.ts";
import { getStatusCodeForError, sendError, sendSuccess } from "../http.ts";
import type {
  ActionStatus,
  CreateActionInput,
  ListActionsFilter,
  RecordExecutionInput,
  UpdateActionInput
} from "../../modules/action/action.types.ts";

export function registerActionRoutes(router: Router): void {
  router.post(
    "/api/actions",
    async (ctx) => {
      const body = (ctx.body ?? {}) as CreateActionInput;
      const result = await ctx.container.actionService.createAction(ctx.user!, body);
      if (!result.success) {
        const status = getStatusCodeForError(result.error.code);
        sendError(ctx.res, status, result.error.code, result.error.message, ctx.corsOrigin);
        return;
      }
      sendSuccess(ctx.res, result.data, 201, ctx.corsOrigin);
    },
    { requiresAuth: true }
  );

  router.get(
    "/api/goals/:goalId/actions",
    async (ctx) => {
      const result = await ctx.container.actionService.listActionsByGoal(
        ctx.user!,
        ctx.params.goalId
      );
      if (!result.success) {
        const status = getStatusCodeForError(result.error.code);
        sendError(ctx.res, status, result.error.code, result.error.message, ctx.corsOrigin);
        return;
      }
      sendSuccess(ctx.res, result.data, 200, ctx.corsOrigin);
    },
    { requiresAuth: true }
  );

  router.get(
    "/api/projects/:projectId/actions",
    async (ctx) => {
      const result = await ctx.container.actionService.listActionsByProject(
        ctx.user!,
        ctx.params.projectId
      );
      if (!result.success) {
        const status = getStatusCodeForError(result.error.code);
        sendError(ctx.res, status, result.error.code, result.error.message, ctx.corsOrigin);
        return;
      }
      sendSuccess(ctx.res, result.data, 200, ctx.corsOrigin);
    },
    { requiresAuth: true }
  );

  router.get(
    "/api/actions",
    async (ctx) => {
      const projectId = ctx.query.get("projectId");
      const goalId = ctx.query.get("goalId");
      const standalone = ctx.query.get("standalone");
      const statusParam = ctx.query.get("status");
      const includeArchived = ctx.query.get("includeArchived");

      const filter: ListActionsFilter = {};
      if (projectId !== null) filter.projectId = projectId === "null" ? null : projectId;
      if (goalId !== null) filter.goalId = goalId === "null" ? null : goalId;
      if (standalone === "true") filter.standalone = true;
      if (statusParam) filter.status = statusParam as ActionStatus;
      if (includeArchived === "true") filter.includeArchived = true;

      const result = await ctx.container.actionService.listActions(ctx.user!, filter);
      if (!result.success) {
        const status = getStatusCodeForError(result.error.code);
        sendError(ctx.res, status, result.error.code, result.error.message, ctx.corsOrigin);
        return;
      }
      sendSuccess(ctx.res, result.data, 200, ctx.corsOrigin);
    },
    { requiresAuth: true }
  );

  router.get(
    "/api/actions/:id",
    async (ctx) => {
      const result = await ctx.container.actionService.getAction(ctx.user!, ctx.params.id);
      if (!result.success) {
        const status = getStatusCodeForError(result.error.code);
        sendError(ctx.res, status, result.error.code, result.error.message, ctx.corsOrigin);
        return;
      }
      sendSuccess(ctx.res, result.data, 200, ctx.corsOrigin);
    },
    { requiresAuth: true }
  );

  router.patch(
    "/api/actions/:id",
    async (ctx) => {
      const body = (ctx.body ?? {}) as UpdateActionInput;
      const before = body.dueDate && ctx.user?.workspaceId
        ? await ctx.container.actionService.getAction(ctx.user, ctx.params.id)
        : null;
      const result = await ctx.container.actionService.updateAction(
        ctx.user!,
        ctx.params.id,
        body
      );
      if (!result.success) {
        const status = getStatusCodeForError(result.error.code);
        sendError(ctx.res, status, result.error.code, result.error.message, ctx.corsOrigin);
        return;
      }
      if (
        before?.success &&
        before.data.dueDate &&
        result.data.dueDate &&
        result.data.dueDate > before.data.dueDate &&
        ctx.user?.workspaceId
      ) {
        ctx.container.executionSignalsService.record({
          userId: ctx.user.userId,
          workspaceId: ctx.user.workspaceId,
          actionId: result.data.id,
          goalId: result.data.goalId,
          signalType: "POSTPONED",
          metadata: { fromDueDate: before.data.dueDate, toDueDate: result.data.dueDate, source: "manual" },
        });
      }
      sendSuccess(ctx.res, result.data, 200, ctx.corsOrigin);
    },
    { requiresAuth: true }
  );

  router.patch(
    "/api/actions/:id/status",
    async (ctx) => {
      const body = (ctx.body ?? {}) as { status?: ActionStatus };
      if (!body.status) {
        sendError(
          ctx.res,
          400,
          "ACTION_INVALID_STATUS",
          "status field is required.",
          ctx.corsOrigin
        );
        return;
      }
      const result = await ctx.container.actionService.updateActionStatus(
        ctx.user!,
        ctx.params.id,
        body.status
      );
      if (!result.success) {
        const status = getStatusCodeForError(result.error.code);
        sendError(ctx.res, status, result.error.code, result.error.message, ctx.corsOrigin);
        return;
      }
      sendSuccess(ctx.res, result.data, 200, ctx.corsOrigin);
    },
    { requiresAuth: true }
  );

  router.post(
    "/api/actions/:id/complete",
    async (ctx) => {
      const result = await ctx.container.actionService.completeAction(
        ctx.user!,
        ctx.params.id
      );
      if (!result.success) {
        const status = getStatusCodeForError(result.error.code);
        sendError(ctx.res, status, result.error.code, result.error.message, ctx.corsOrigin);
        return;
      }
      if (ctx.user?.workspaceId) {
        const today = new Date().toISOString().slice(0, 10);
        const late = result.data.dueDate !== null && result.data.dueDate < today;
        ctx.container.executionSignalsService.record({
          userId: ctx.user.userId,
          workspaceId: ctx.user.workspaceId,
          actionId: result.data.id,
          goalId: result.data.goalId,
          signalType: late ? "COMPLETED_LATE" : "COMPLETED_ON_TIME",
          metadata: { source: "manual" },
        });
      }
      sendSuccess(ctx.res, result.data, 200, ctx.corsOrigin);
    },
    { requiresAuth: true }
  );

  router.post(
    "/api/actions/:id/archive",
    async (ctx) => {
      const result = await ctx.container.actionService.archiveAction(
        ctx.user!,
        ctx.params.id
      );
      if (!result.success) {
        const status = getStatusCodeForError(result.error.code);
        sendError(ctx.res, status, result.error.code, result.error.message, ctx.corsOrigin);
        return;
      }
      sendSuccess(ctx.res, result.data, 200, ctx.corsOrigin);
    },
    { requiresAuth: true }
  );

  router.delete(
    "/api/actions/:id",
    async (ctx) => {
      const result = await ctx.container.actionService.deleteAction(
        ctx.user!,
        ctx.params.id
      );
      if (!result.success) {
        const status = getStatusCodeForError(result.error.code);
        sendError(ctx.res, status, result.error.code, result.error.message, ctx.corsOrigin);
        return;
      }
      sendSuccess(ctx.res, { deleted: result.data }, 200, ctx.corsOrigin);
    },
    { requiresAuth: true }
  );

  router.post(
    "/api/actions/:id/execution",
    async (ctx) => {
      const body = (ctx.body ?? {}) as RecordExecutionInput;
      const result = await ctx.container.actionService.recordExecution(
        ctx.user!,
        ctx.params.id,
        body
      );
      if (!result.success) {
        const status = getStatusCodeForError(result.error.code);
        sendError(ctx.res, status, result.error.code, result.error.message, ctx.corsOrigin);
        return;
      }
      sendSuccess(ctx.res, result.data, 200, ctx.corsOrigin);
    },
    { requiresAuth: true }
  );

  router.get(
    "/api/actions/:id/execution",
    async (ctx) => {
      const result = await ctx.container.actionService.getExecutionData(
        ctx.user!,
        ctx.params.id
      );
      if (!result.success) {
        const status = getStatusCodeForError(result.error.code);
        sendError(ctx.res, status, result.error.code, result.error.message, ctx.corsOrigin);
        return;
      }
      sendSuccess(ctx.res, result.data, 200, ctx.corsOrigin);
    },
    { requiresAuth: true }
  );
}
