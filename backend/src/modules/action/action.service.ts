import { createActionError } from "./action.errors";
import type {
  Action,
  ActionErrorCode,
  ActionExecutionData,
  ActionResult,
  ActionStatus,
  CreateActionInput,
  ListActionsFilter,
  RecordExecutionInput,
  UpdateActionInput
} from "./action.types";
import type { ActionParentAccess, ActionRepository } from "./action.repository";
import {
  VALID_ACTION_STATUSES,
  validateCreateActionInput,
  validateExecutionInput,
  validateUpdateActionInput
} from "./action.validation";
import type { AuthenticatedUserContext } from "../auth/auth.types";

export type ActionUser = AuthenticatedUserContext;

function ok<T>(data: T): ActionResult<T> {
  return { success: true, data };
}

function fail<T>(code: ActionErrorCode): ActionResult<T> {
  return { success: false, error: createActionError(code) };
}

function authenticated(user: ActionUser | null | undefined): user is ActionUser {
  return Boolean(user?.isAuthenticated && user.userId?.trim());
}

function cleanOptional(value: string | null | undefined): string | null | undefined {
  if (value === undefined) return undefined;
  if (value === null) return null;
  const trimmed = value.trim();
  return trimmed ? trimmed : null;
}

export interface ActionService {
  createAction(user: ActionUser, input: CreateActionInput): Promise<ActionResult<Action>>;
  getAction(user: ActionUser, actionId: string): Promise<ActionResult<Action>>;
  listActions(user: ActionUser, filter?: ListActionsFilter): Promise<ActionResult<Action[]>>;
  listActionsByGoal(user: ActionUser, goalId: string): Promise<ActionResult<Action[]>>;
  listActionsByProject(user: ActionUser, projectId: string): Promise<ActionResult<Action[]>>;
  updateAction(user: ActionUser, actionId: string, input: UpdateActionInput): Promise<ActionResult<Action>>;
  updateActionStatus(user: ActionUser, actionId: string, status: ActionStatus): Promise<ActionResult<Action>>;
  completeAction(
    user: ActionUser,
    actionId: string,
    input?: { executionNote?: string }
  ): Promise<ActionResult<Action>>;
  archiveAction(user: ActionUser, actionId: string): Promise<ActionResult<Action>>;
  deleteAction(user: ActionUser, actionId: string): Promise<ActionResult<boolean>>;
  recordExecution(
    user: ActionUser,
    actionId: string,
    input: RecordExecutionInput
  ): Promise<ActionResult<ActionExecutionData>>;
  getExecutionData(user: ActionUser, actionId: string): Promise<ActionResult<ActionExecutionData | null>>;
}

export function createActionService(
  repository: ActionRepository,
  parentAccess: ActionParentAccess,
  now: () => string = () => new Date().toISOString()
): ActionService {
  async function checkGoal(user: ActionUser, goalId: string): Promise<ActionResult<{ id: string; workspaceId: string }>> {
    try {
      const result = await parentAccess.validateGoal(user, goalId);
      if (result.success) return ok(result.data);
      return fail(
        result.error.code.includes("NOT_FOUND")
          ? "ACTION_GOAL_NOT_FOUND"
          : "ACTION_GOAL_ACCESS_DENIED"
      );
    } catch {
      return fail("ACTION_PERSISTENCE_ERROR");
    }
  }

  async function checkProject(user: ActionUser, projectId: string): Promise<ActionResult<{ id: string; workspaceId: string }>> {
    try {
      const result = await parentAccess.validateProject(user, projectId);
      if (result.success) return ok(result.data);
      return fail(
        result.error.code.includes("NOT_FOUND")
          ? "ACTION_PROJECT_NOT_FOUND"
          : "ACTION_PROJECT_ACCESS_DENIED"
      );
    } catch {
      return fail("ACTION_PERSISTENCE_ERROR");
    }
  }

  async function resolveWorkspace(user: ActionUser): Promise<ActionResult<string>> {
    if (!authenticated(user)) return fail("ACTION_UNAUTHENTICATED");
    try {
      const wsId = await parentAccess.getCurrentWorkspaceId(user);
      return wsId ? ok(wsId) : fail("ACTION_ACCESS_DENIED");
    } catch {
      return fail("ACTION_PERSISTENCE_ERROR");
    }
  }

  async function resolve(user: ActionUser, actionId: string): Promise<ActionResult<Action>> {
    if (!authenticated(user)) return fail("ACTION_UNAUTHENTICATED");
    if (!actionId?.trim()) return fail("ACTION_NOT_FOUND");
    try {
      const action = await repository.findById(actionId);
      if (!action) return fail("ACTION_NOT_FOUND");

      const ws = await resolveWorkspace(user);
      if (!ws.success) return ws;
      if (action.workspaceId !== ws.data) {
        return fail("ACTION_ACCESS_DENIED");
      }

      return ok(action);
    } catch {
      return fail("ACTION_PERSISTENCE_ERROR");
    }
  }

  return {
    async createAction(user, input) {
      if (!authenticated(user)) return fail("ACTION_UNAUTHENTICATED");
      const validation = validateCreateActionInput(input);
      if (!validation.valid) return fail(validation.code);

      const ws = await resolveWorkspace(user);
      if (!ws.success) return ws;

      const projectId = input.projectId?.trim() || null;
      const goalId = input.goalId?.trim() || null;

      if (projectId && goalId) {
        return fail("ACTION_INVALID_ASSOCIATION");
      }

      if (projectId) {
        const proj = await checkProject(user, projectId);
        if (!proj.success) return proj;
      }
      if (goalId) {
        const goal = await checkGoal(user, goalId);
        if (!goal.success) return goal;
      }

      try {
        const created = await repository.create({
          workspaceId: ws.data,
          projectId,
          goalId,
          title: input.title.trim(),
          description: cleanOptional(input.description) ?? null,
          status: input.status ?? "TODO",
          priority: input.priority ?? "MEDIUM",
          dueDate: cleanOptional(input.dueDate) ?? null,
          scheduledDate: cleanOptional(input.scheduledDate) ?? null,
          estimatedDurationMinutes: input.estimatedDurationMinutes ?? null,
          recurrenceRule: cleanOptional(input.recurrenceRule) ?? null
        });
        return ok(created);
      } catch {
        return fail("ACTION_PERSISTENCE_ERROR");
      }
    },

    async getAction(user, actionId) {
      return resolve(user, actionId);
    },

    async listActions(user, filter = {}) {
      const ws = await resolveWorkspace(user);
      if (!ws.success) return ws;
      try {
        if (filter.projectId) {
          const proj = await checkProject(user, filter.projectId);
          if (!proj.success) return proj;
        }
        if (filter.goalId) {
          const goal = await checkGoal(user, filter.goalId);
          if (!goal.success) return goal;
        }
        const actions = await repository.listByWorkspace(ws.data, filter);
        return ok(actions);
      } catch {
        return fail("ACTION_PERSISTENCE_ERROR");
      }
    },

    async listActionsByGoal(user, goalId) {
      if (!authenticated(user)) return fail("ACTION_UNAUTHENTICATED");
      const goal = await checkGoal(user, goalId);
      if (!goal.success) return goal;
      try {
        const actions = await repository.listByGoal(goalId);
        return ok(actions.filter((action) => action.archivedAt === null));
      } catch {
        return fail("ACTION_PERSISTENCE_ERROR");
      }
    },

    async listActionsByProject(user, projectId) {
      if (!authenticated(user)) return fail("ACTION_UNAUTHENTICATED");
      const proj = await checkProject(user, projectId);
      if (!proj.success) return proj;
      try {
        const actions = await repository.listByProject(projectId);
        return ok(actions.filter((action) => action.archivedAt === null));
      } catch {
        return fail("ACTION_PERSISTENCE_ERROR");
      }
    },

    async updateAction(user, actionId, input) {
      const existing = await resolve(user, actionId);
      if (!existing.success) return existing;

      const validation = validateUpdateActionInput(input);
      if (!validation.valid) return fail(validation.code);

      let nextProjectId = existing.data.projectId;
      let nextGoalId = existing.data.goalId;

      const movingToProject = typeof input.projectId === "string" && input.projectId.trim().length > 0;
      const movingToGoal = typeof input.goalId === "string" && input.goalId.trim().length > 0;

      if (movingToProject && movingToGoal) {
        return fail("ACTION_INVALID_ASSOCIATION");
      }

      if (movingToProject) {
        const proj = await checkProject(user, input.projectId!.trim());
        if (!proj.success) return proj;
        nextProjectId = input.projectId!.trim();
        nextGoalId = null;
      } else if (movingToGoal) {
        const goal = await checkGoal(user, input.goalId!.trim());
        if (!goal.success) return goal;
        nextGoalId = input.goalId!.trim();
        nextProjectId = null;
      } else {
        if (input.projectId === null) nextProjectId = null;
        if (input.goalId === null) nextGoalId = null;
      }

      try {
        const updated = await repository.update(actionId, {
          ...(input.title !== undefined ? { title: input.title.trim() } : {}),
          ...(input.description !== undefined ? { description: cleanOptional(input.description) } : {}),
          ...(input.priority !== undefined ? { priority: input.priority } : {}),
          ...(input.dueDate !== undefined ? { dueDate: cleanOptional(input.dueDate) } : {}),
          ...(input.scheduledDate !== undefined
            ? { scheduledDate: cleanOptional(input.scheduledDate) }
            : {}),
          ...(input.estimatedDurationMinutes !== undefined
            ? { estimatedDurationMinutes: input.estimatedDurationMinutes }
            : {}),
          ...(input.recurrenceRule !== undefined
            ? { recurrenceRule: cleanOptional(input.recurrenceRule) }
            : {}),
          ...(input.archivedAt !== undefined ? { archivedAt: input.archivedAt } : {}),
          projectId: nextProjectId,
          goalId: nextGoalId
        });
        return ok(updated);
      } catch {
        return fail("ACTION_PERSISTENCE_ERROR");
      }
    },

    async updateActionStatus(user, actionId, status) {
      const existing = await resolve(user, actionId);
      if (!existing.success) return existing;
      if (!VALID_ACTION_STATUSES.includes(status)) {
        return fail("ACTION_INVALID_STATUS");
      }
      if (existing.data.status === status) {
        return ok(existing.data);
      }
      try {
        const completedAt = status === "COMPLETED" ? now() : null;
        return ok(await repository.updateStatus(actionId, status, completedAt));
      } catch {
        return fail("ACTION_PERSISTENCE_ERROR");
      }
    },

    async completeAction(user, actionId, input = {}) {
      const existing = await resolve(user, actionId);
      if (!existing.success) return existing;
      if (existing.data.status === "COMPLETED") return fail("ACTION_ALREADY_COMPLETED");
      try {
        if (input.executionNote !== undefined) {
          await repository.saveExecution(actionId, {
            executionNote: input.executionNote
          });
        }
        const completed = await repository.updateStatus(actionId, "COMPLETED", now());
        return ok(completed);
      } catch {
        return fail("ACTION_PERSISTENCE_ERROR");
      }
    },

    async archiveAction(user, actionId) {
      const existing = await resolve(user, actionId);
      if (!existing.success) return existing;
      try {
        const updated = await repository.update(actionId, { archivedAt: now() });
        return ok(updated);
      } catch {
        return fail("ACTION_PERSISTENCE_ERROR");
      }
    },

    async deleteAction(user, actionId) {
      const existing = await resolve(user, actionId);
      if (!existing.success) return existing;
      try {
        return ok(await repository.delete(actionId));
      } catch {
        return fail("ACTION_PERSISTENCE_ERROR");
      }
    },

    async recordExecution(user, actionId, input) {
      const existing = await resolve(user, actionId);
      if (!existing.success) return existing;
      const validation = validateExecutionInput(input);
      if (!validation.valid) return fail(validation.code);
      try {
        return ok(await repository.saveExecution(actionId, input));
      } catch {
        return fail("ACTION_PERSISTENCE_ERROR");
      }
    },

    async getExecutionData(user, actionId) {
      const existing = await resolve(user, actionId);
      if (!existing.success) return existing;
      try {
        return ok(await repository.getExecution(actionId));
      } catch {
        return fail("ACTION_PERSISTENCE_ERROR");
      }
    }
  };
}
