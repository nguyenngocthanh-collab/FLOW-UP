import type { Router } from "../router.ts";
import { getStatusCodeForError, sendError, sendSuccess } from "../http.ts";
import type {
  CreateGoalInput,
  GoalPriorityTier,
  GoalStatus,
  ListGoalsFilter,
  UpdateGoalInput
} from "../../modules/goal/goal.types.ts";

export function registerGoalRoutes(router: Router): void {
  router.post(
    "/api/goals",
    async (ctx) => {
      const body = (ctx.body ?? {}) as CreateGoalInput;
      const result = await ctx.container.goalService.createGoal(ctx.user!, body);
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
    "/api/goals",
    async (ctx) => {
      const filter: ListGoalsFilter = {};
      const statusParam = ctx.query.get("status");
      const priorityTierParam = ctx.query.get("priorityTier");
      const categoryParam = ctx.query.get("category");
      const includeArchived = ctx.query.get("includeArchived");

      if (statusParam) filter.status = statusParam as GoalStatus;
      if (priorityTierParam) filter.priorityTier = priorityTierParam as GoalPriorityTier;
      if (categoryParam) filter.category = categoryParam;
      if (includeArchived === "true") filter.includeArchived = true;

      const result = await ctx.container.goalService.listGoals(ctx.user!, filter);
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
    "/api/goals/:id",
    async (ctx) => {
      const result = await ctx.container.goalService.getGoal(ctx.user!, ctx.params.id);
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
    "/api/goals/:id",
    async (ctx) => {
      const body = (ctx.body ?? {}) as UpdateGoalInput;
      const result = await ctx.container.goalService.updateGoal(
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

  router.post(
    "/api/goals/:id/archive",
    async (ctx) => {
      const result = await ctx.container.goalService.archiveGoal(ctx.user!, ctx.params.id);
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
    "/api/goals/:id",
    async (ctx) => {
      const result = await ctx.container.goalService.deleteGoal(ctx.user!, ctx.params.id);
      if (!result.success) {
        const status = getStatusCodeForError(result.error.code);
        sendError(ctx.res, status, result.error.code, result.error.message, ctx.corsOrigin);
        return;
      }
      sendSuccess(ctx.res, { deleted: result.data }, 200, ctx.corsOrigin);
    },
    { requiresAuth: true }
  );
}
