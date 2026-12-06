import type { Router } from "../router.ts";
import { getStatusCodeForError, sendError, sendSuccess } from "../http.ts";
import type {
  CreateProjectInput,
  ListProjectsFilter,
  ProjectStatus,
  UpdateProjectInput
} from "../../modules/workspace/workspace.types.ts";

export function registerProjectRoutes(router: Router): void {
  router.post(
    "/api/projects",
    async (ctx) => {
      const body = (ctx.body ?? {}) as CreateProjectInput;
      const result = await ctx.container.workspaceService.createProject(ctx.user!, body);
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
    "/api/projects",
    async (ctx) => {
      const filter: ListProjectsFilter = {};
      const goalId = ctx.query.get("goalId");
      const statusParam = ctx.query.get("status");
      const includeArchived = ctx.query.get("includeArchived");

      if (goalId !== null) filter.goalId = goalId === "null" ? null : goalId;
      if (statusParam) filter.status = statusParam as ProjectStatus;
      if (includeArchived === "true") filter.includeArchived = true;

      const result = await ctx.container.workspaceService.listProjects(ctx.user!, filter);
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
    "/api/goals/:goalId/projects",
    async (ctx) => {
      const result = await ctx.container.workspaceService.listProjects(ctx.user!, {
        goalId: ctx.params.goalId
      });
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
    "/api/projects/:id",
    async (ctx) => {
      const result = await ctx.container.workspaceService.getProject(ctx.user!, ctx.params.id);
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
    "/api/projects/:id",
    async (ctx) => {
      const body = (ctx.body ?? {}) as UpdateProjectInput;
      const result = await ctx.container.workspaceService.updateProject(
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
    "/api/projects/:id/archive",
    async (ctx) => {
      const result = await ctx.container.workspaceService.archiveProject(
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
    "/api/projects/:id",
    async (ctx) => {
      const result = await ctx.container.workspaceService.deleteProject(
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

  router.get(
    "/api/projects/:id/overview",
    async (ctx) => {
      const result = await ctx.container.workspaceService.getProjectOverview(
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
