export type ActionStatus = "TODO" | "IN_PROGRESS" | "COMPLETED" | "CANCELLED";
export type ActionPriority = "LOW" | "MEDIUM" | "HIGH" | "URGENT";

export interface Action {
  id: string;
  workspaceId: string;
  projectId: string | null;
  goalId: string | null;
  title: string;
  description: string | null;
  status: ActionStatus;
  priority: ActionPriority;
  dueDate: string | null;
  scheduledDate: string | null;
  estimatedDurationMinutes: number | null;
  recurrenceRule: string | null;
  createdAt: string;
  updatedAt: string;
  completedAt: string | null;
  archivedAt: string | null;
}

export interface ActionExecutionData {
  actionId: string;
  actualStartedAt: string | null;
  actualCompletedAt: string | null;
  actualDurationMinutes: number | null;
  executionNote: string | null;
}

export interface CreateActionInput {
  projectId?: string | null;
  goalId?: string | null;
  title: string;
  description?: string | null;
  status?: ActionStatus;
  priority?: ActionPriority;
  dueDate?: string | null;
  scheduledDate?: string | null;
  estimatedDurationMinutes?: number | null;
  recurrenceRule?: string | null;
}

export interface UpdateActionInput {
  projectId?: string | null;
  goalId?: string | null;
  title?: string;
  description?: string | null;
  priority?: ActionPriority;
  dueDate?: string | null;
  scheduledDate?: string | null;
  estimatedDurationMinutes?: number | null;
  recurrenceRule?: string | null;
  archivedAt?: string | null;
}

export interface ListActionsFilter {
  projectId?: string | null;
  goalId?: string | null;
  standalone?: boolean;
  status?: ActionStatus;
  includeArchived?: boolean;
}

export interface RecordExecutionInput {
  actualStartedAt?: string | null;
  actualCompletedAt?: string | null;
  actualDurationMinutes?: number | null;
  executionNote?: string | null;
}

export type ActionErrorCode =
  | "ACTION_NOT_FOUND"
  | "ACTION_ACCESS_DENIED"
  | "ACTION_UNAUTHENTICATED"
  | "ACTION_INVALID_TITLE"
  | "ACTION_INVALID_INPUT"
  | "ACTION_INVALID_STATUS"
  | "ACTION_INVALID_STATUS_TRANSITION"
  | "ACTION_ALREADY_COMPLETED"
  | "ACTION_COMPLETION_NOT_ALLOWED"
  | "ACTION_UPDATE_NOT_ALLOWED"
  | "ACTION_ARCHIVE_NOT_ALLOWED"
  | "ACTION_DELETE_NOT_ALLOWED"
  | "ACTION_GOAL_NOT_FOUND"
  | "ACTION_GOAL_ACCESS_DENIED"
  | "ACTION_PROJECT_NOT_FOUND"
  | "ACTION_PROJECT_ACCESS_DENIED"
  | "ACTION_INVALID_ASSOCIATION"
  | "ACTION_INVALID_EXECUTION_DATA"
  | "ACTION_INVALID_TIME_RANGE"
  | "ACTION_PERSISTENCE_ERROR"
  | "ACTION_UNKNOWN_ERROR";

export type ActionResult<T> =
  | { success: true; data: T }
  | { success: false; error: { code: ActionErrorCode; message: string } };
