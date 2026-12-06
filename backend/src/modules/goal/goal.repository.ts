import type {
  CreateGoalInput,
  Goal,
  ListGoalsFilter,
  UpdateGoalInput
} from "./goal.types";

/**
 * D01 persistence boundary for top-level Goals.
 */
export interface GoalRepository {
  createGoal(workspaceId: string, input: CreateGoalInput): Promise<Goal>;
  findGoalById(goalId: string): Promise<Goal | null>;
  listGoalsByWorkspaceId(
    workspaceId: string,
    filter?: ListGoalsFilter
  ): Promise<Goal[]>;
  updateGoal(goalId: string, input: UpdateGoalInput): Promise<Goal>;
  deleteGoal(goalId: string): Promise<boolean>;
}

/**
 * B02 boundary. Implement this adapter using B02 ownership validation operations.
 */
export interface GoalWorkspaceAccess {
  getCurrentWorkspaceId(userId: string, selectedWorkspaceId?: string): Promise<string | null>;
}
