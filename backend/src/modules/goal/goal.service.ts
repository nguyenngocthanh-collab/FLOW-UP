import { createGoalError } from "./goal.errors";
import type { GoalRepository, GoalWorkspaceAccess } from "./goal.repository";
import type {
  AuthenticatedUserContext,
  CreateGoalInput,
  Goal,
  GoalResult,
  GoalService,
  ListGoalsFilter,
  UpdateGoalInput
} from "./goal.types";
import {
  validateCreateGoalInput,
  validateUpdateGoalInput
} from "./goal.validation";

function success<T>(data: T): GoalResult<T> {
  return { success: true, data };
}

function failure<T>(
  code: Parameters<typeof createGoalError>[0]
): GoalResult<T> {
  return { success: false, error: createGoalError(code) };
}

function isTrustedUser(
  user: AuthenticatedUserContext | null | undefined
): user is AuthenticatedUserContext {
  return Boolean(
    user &&
      user.isAuthenticated === true &&
      typeof user.userId === "string" &&
      user.userId.trim().length > 0
  );
}

function normalizeError<T>(error: unknown): GoalResult<T> {
  const message =
    typeof error === "object" && error !== null && "message" in error
      ? String((error as { message: unknown }).message).toLowerCase()
      : "";
  if (message.includes("not found")) return failure("GOAL_NOT_FOUND");
  return failure("GOAL_PERSISTENCE_ERROR");
}

function cleanOptional(value: string | null | undefined): string | null | undefined {
  if (value === undefined) return undefined;
  if (value === null) return null;
  const trimmed = value.trim();
  return trimmed ? trimmed : null;
}

export function createGoalService(
  repository: GoalRepository,
  workspaceAccess: GoalWorkspaceAccess
): GoalService {
  async function resolveWorkspace(user: AuthenticatedUserContext) {
    if (!isTrustedUser(user)) return failure<string>("GOAL_UNAUTHENTICATED");
    try {
      const workspaceId = await workspaceAccess.getCurrentWorkspaceId(
        user.userId,
        user.workspaceId
      );
      return workspaceId ? success(workspaceId) : failure<string>("GOAL_ACCESS_DENIED");
    } catch {
      return failure<string>("GOAL_PERSISTENCE_ERROR");
    }
  }

  async function resolveOwnedGoal(
    user: AuthenticatedUserContext,
    goalId: string
  ): Promise<GoalResult<{ goal: Goal; workspaceId: string }>> {
    if (!isTrustedUser(user)) return failure("GOAL_UNAUTHENTICATED");
    if (!goalId?.trim()) return failure("GOAL_NOT_FOUND");

    try {
      const workspaceResult = await resolveWorkspace(user);
      if (!workspaceResult.success) return workspaceResult;

      const goal = await repository.findGoalById(goalId);
      if (!goal) return failure("GOAL_NOT_FOUND");
      if (goal.workspaceId !== workspaceResult.data) {
        return failure("GOAL_ACCESS_DENIED");
      }
      return success({ goal, workspaceId: workspaceResult.data });
    } catch (error) {
      return normalizeError(error);
    }
  }

  return {
    async createGoal(user, input: CreateGoalInput) {
      if (!isTrustedUser(user)) return failure("GOAL_UNAUTHENTICATED");
      const validation = validateCreateGoalInput(input);
      if (!validation.valid) {
        return failure(validation.code ?? "GOAL_INVALID_INPUT");
      }

      const workspaceResult = await resolveWorkspace(user);
      if (!workspaceResult.success) return workspaceResult;
      const workspaceId = workspaceResult.data;

      try {
        const goal = await repository.createGoal(workspaceId, {
          title: input.title.trim(),
          description: cleanOptional(input.description) ?? null,
          category: cleanOptional(input.category) ?? null,
          successCriteria: cleanOptional(input.successCriteria) ?? null,
          targetDate: cleanOptional(input.targetDate) ?? null,
          status: input.status ?? "ACTIVE",
          priorityTier: input.priorityTier ?? "TIER_1",
          timeAllocationWeight: input.timeAllocationWeight ?? null
        });

        if (goal.workspaceId !== workspaceId) {
          return failure("GOAL_PERSISTENCE_ERROR");
        }
        return success(goal);
      } catch (error) {
        return normalizeError(error);
      }
    },

    async getGoal(user, goalId) {
      const result = await resolveOwnedGoal(user, goalId);
      return result.success ? success(result.data.goal) : result;
    },

    async listGoals(user, filter: ListGoalsFilter = {}) {
      const workspaceResult = await resolveWorkspace(user);
      if (!workspaceResult.success) return workspaceResult;

      try {
        const goals = await repository.listGoalsByWorkspaceId(
          workspaceResult.data,
          filter
        );
        return success(goals);
      } catch (error) {
        return normalizeError(error);
      }
    },

    async updateGoal(user, goalId, input: UpdateGoalInput) {
      const owned = await resolveOwnedGoal(user, goalId);
      if (!owned.success) return owned;

      const validation = validateUpdateGoalInput(input);
      if (!validation.valid) {
        return failure(validation.code ?? "GOAL_INVALID_INPUT");
      }

      const safeInput: UpdateGoalInput = {};
      if (input.title !== undefined) safeInput.title = input.title.trim();
      if (input.description !== undefined) safeInput.description = cleanOptional(input.description);
      if (input.category !== undefined) safeInput.category = cleanOptional(input.category);
      if (input.successCriteria !== undefined) {
        safeInput.successCriteria = cleanOptional(input.successCriteria);
      }
      if (input.targetDate !== undefined) safeInput.targetDate = cleanOptional(input.targetDate);
      if (input.status !== undefined) {
        safeInput.status = input.status;
        if (input.status === "ARCHIVED" && !owned.data.goal.archivedAt) {
          safeInput.archivedAt = new Date().toISOString();
        } else if (input.status !== "ARCHIVED" && owned.data.goal.archivedAt) {
          safeInput.archivedAt = null;
        }
      }
      if (input.priorityTier !== undefined) safeInput.priorityTier = input.priorityTier;
      if (input.timeAllocationWeight !== undefined) {
        safeInput.timeAllocationWeight = input.timeAllocationWeight;
      }

      try {
        const updated = await repository.updateGoal(goalId, safeInput);
        if (
          updated.id !== owned.data.goal.id ||
          updated.workspaceId !== owned.data.goal.workspaceId
        ) {
          return failure("GOAL_PERSISTENCE_ERROR");
        }
        return success(updated);
      } catch (error) {
        return normalizeError(error);
      }
    },

    async archiveGoal(user, goalId) {
      const owned = await resolveOwnedGoal(user, goalId);
      if (!owned.success) return owned;
      try {
        const updated = await repository.updateGoal(goalId, {
          status: "ARCHIVED",
          archivedAt: new Date().toISOString()
        });
        return success(updated);
      } catch (error) {
        return normalizeError(error);
      }
    },

    async deleteGoal(user, goalId) {
      const owned = await resolveOwnedGoal(user, goalId);
      if (!owned.success) return owned;
      try {
        const deleted = await repository.deleteGoal(goalId);
        return success(deleted);
      } catch (error) {
        return normalizeError(error);
      }
    }
  };
}
