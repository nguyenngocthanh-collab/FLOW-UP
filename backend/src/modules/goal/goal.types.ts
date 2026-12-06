import type { AuthenticatedUserContext } from "../auth/auth.types";

export type { AuthenticatedUserContext };

export type GoalStatus = "ACTIVE" | "ON_HOLD" | "COMPLETED" | "CANCELLED" | "ARCHIVED";

export type GoalPriorityTier = "TIER_1" | "TIER_2" | "MAINTENANCE" | "ON_HOLD" | "SOMEDAY";

export interface Goal {
  id: string;
  workspaceId: string;
  title: string;
  description: string | null;
  category: string | null;
  successCriteria: string | null;
  targetDate: string | null;
  status: GoalStatus;
  priorityTier: GoalPriorityTier;
  timeAllocationWeight: number | null;
  createdAt: string;
  updatedAt: string;
  archivedAt: string | null;
}

export interface CreateGoalInput {
  title: string;
  description?: string | null;
  category?: string | null;
  successCriteria?: string | null;
  targetDate?: string | null;
  status?: GoalStatus;
  priorityTier?: GoalPriorityTier;
  timeAllocationWeight?: number | null;
}

export interface UpdateGoalInput {
  title?: string;
  description?: string | null;
  category?: string | null;
  successCriteria?: string | null;
  targetDate?: string | null;
  status?: GoalStatus;
  priorityTier?: GoalPriorityTier;
  timeAllocationWeight?: number | null;
  archivedAt?: string | null;
}

export interface ListGoalsFilter {
  status?: GoalStatus;
  priorityTier?: GoalPriorityTier;
  category?: string;
  includeArchived?: boolean;
}

export type GoalErrorCode =
  | "GOAL_NOT_FOUND"
  | "GOAL_ACCESS_DENIED"
  | "GOAL_UNAUTHENTICATED"
  | "GOAL_INVALID_TITLE"
  | "GOAL_INVALID_INPUT"
  | "GOAL_INVALID_HIERARCHY"
  | "GOAL_INVALID_PLACEMENT"
  | "GOAL_PERSISTENCE_ERROR"
  | "GOAL_UNKNOWN_ERROR";

export interface GoalError {
  code: GoalErrorCode;
  message: string;
}

export type GoalResult<T> =
  | { success: true; data: T }
  | { success: false; error: GoalError };

export interface GoalService {
  createGoal(
    user: AuthenticatedUserContext,
    input: CreateGoalInput
  ): Promise<GoalResult<Goal>>;

  getGoal(
    user: AuthenticatedUserContext,
    goalId: string
  ): Promise<GoalResult<Goal>>;

  listGoals(
    user: AuthenticatedUserContext,
    filter?: ListGoalsFilter
  ): Promise<GoalResult<Goal[]>>;

  updateGoal(
    user: AuthenticatedUserContext,
    goalId: string,
    input: UpdateGoalInput
  ): Promise<GoalResult<Goal>>;

  archiveGoal(
    user: AuthenticatedUserContext,
    goalId: string
  ): Promise<GoalResult<Goal>>;

  deleteGoal(
    user: AuthenticatedUserContext,
    goalId: string
  ): Promise<GoalResult<boolean>>;
}
