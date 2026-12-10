import type { AuthenticatedUserContext } from "../auth/auth.types";
import type {
  Action,
  ActionExecutionData,
  ActionPriority,
  ActionStatus,
  ListActionsFilter,
  RecordExecutionInput,
  UpdateActionInput
} from "./action.types";

export interface ActionRepository {
  create(input: {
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
  }): Promise<Action>;
  findById(actionId: string): Promise<Action | null>;
  listByWorkspace(workspaceId: string, filter?: ListActionsFilter): Promise<Action[]>;
  listByGoal(goalId: string): Promise<Action[]>;
  listByProject(projectId: string): Promise<Action[]>;
  update(actionId: string, input: UpdateActionInput): Promise<Action>;
  updateStatus(
    actionId: string,
    status: ActionStatus,
    completedAt: string | null
  ): Promise<Action>;
  delete(actionId: string): Promise<boolean>;
  saveExecution(
    actionId: string,
    input: RecordExecutionInput
  ): Promise<ActionExecutionData>;
  getExecution(actionId: string): Promise<ActionExecutionData | null>;
  listRecentExecutions(
    workspaceId: string,
    sinceIso: string
  ): Promise<Array<ActionExecutionData & { estimatedDurationMinutes: number | null; dueDate: string | null }>>;
}

/** Adapter boundary to B02/B03 for workspace, Goal, and Project ownership checks. */
export interface ActionParentAccess {
  getCurrentWorkspaceId(user: AuthenticatedUserContext): Promise<string | null>;

  validateGoal(
    user: AuthenticatedUserContext,
    goalId: string
  ): Promise<
    | { success: true; data: { id: string; workspaceId: string } }
    | { success: false; error: { code: string; message: string } }
  >;

  validateProject(
    user: AuthenticatedUserContext,
    projectId: string
  ): Promise<
    | { success: true; data: { id: string; workspaceId: string } }
    | { success: false; error: { code: string; message: string } }
  >;
}
