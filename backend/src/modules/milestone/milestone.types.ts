import type { AuthenticatedUserContext } from "../auth/auth.types";

export type { AuthenticatedUserContext };

export type MilestoneStatus = "PENDING" | "COMPLETED";

export interface Milestone {
  id: string;
  workspaceId: string;
  goalId: string | null;
  projectId: string | null;
  title: string;
  description: string | null;
  completionCriteria: string | null;
  targetDate: string | null;
  status: MilestoneStatus;
  createdAt: string;
  updatedAt: string;
  completedAt: string | null;
}

export interface CreateMilestoneInput {
  goalId?: string | null;
  projectId?: string | null;
  title: string;
  description?: string | null;
  completionCriteria?: string | null;
  targetDate?: string | null;
}

export interface UpdateMilestoneInput {
  goalId?: string | null;
  projectId?: string | null;
  title?: string;
  description?: string | null;
  completionCriteria?: string | null;
  targetDate?: string | null;
}

export type MilestoneResult<T> =
  | { success: true; data: T }
  | {
      success: false;
      error: {
        code: MilestoneErrorCode;
        message: string;
      };
    };

export type MilestoneErrorCode =
  | "MILESTONE_NOT_FOUND"
  | "MILESTONE_ACCESS_DENIED"
  | "MILESTONE_UNAUTHENTICATED"
  | "MILESTONE_INVALID_TITLE"
  | "MILESTONE_INVALID_INPUT"
  | "MILESTONE_GOAL_NOT_FOUND"
  | "MILESTONE_GOAL_ACCESS_DENIED"
  | "MILESTONE_GOAL_INVALID"
  | "MILESTONE_PROJECT_NOT_FOUND"
  | "MILESTONE_PROJECT_ACCESS_DENIED"
  | "MILESTONE_INVALID_PARENT"
  | "MILESTONE_ALREADY_COMPLETED"
  | "MILESTONE_NOT_COMPLETED"
  | "MILESTONE_COMPLETION_NOT_ALLOWED"
  | "MILESTONE_UPDATE_NOT_ALLOWED"
  | "MILESTONE_PERSISTENCE_ERROR"
  | "MILESTONE_UNKNOWN_ERROR";
