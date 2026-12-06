import type { ActionErrorCode } from "./action.types";

const MESSAGES: Record<ActionErrorCode, string> = {
  ACTION_NOT_FOUND: "Action not found.",
  ACTION_ACCESS_DENIED: "You do not have access to this Action.",
  ACTION_UNAUTHENTICATED: "Authentication is required.",
  ACTION_INVALID_TITLE: "Action title is required and must be 160 characters or fewer.",
  ACTION_INVALID_INPUT: "Action input is invalid.",
  ACTION_INVALID_STATUS: "Action status is invalid.",
  ACTION_INVALID_STATUS_TRANSITION: "Cannot transition to that status.",
  ACTION_ALREADY_COMPLETED: "Action is already completed.",
  ACTION_COMPLETION_NOT_ALLOWED: "Cannot complete this Action.",
  ACTION_UPDATE_NOT_ALLOWED: "Cannot update this Action.",
  ACTION_ARCHIVE_NOT_ALLOWED: "Cannot archive this Action.",
  ACTION_DELETE_NOT_ALLOWED: "Cannot delete this Action.",
  ACTION_GOAL_NOT_FOUND: "Parent Goal not found.",
  ACTION_GOAL_ACCESS_DENIED: "You do not have access to the parent Goal.",
  ACTION_PROJECT_NOT_FOUND: "Parent Project not found.",
  ACTION_PROJECT_ACCESS_DENIED: "You do not have access to the parent Project.",
  ACTION_INVALID_ASSOCIATION: "An Action cannot belong to both a Project and a Goal simultaneously.",
  ACTION_INVALID_EXECUTION_DATA: "Execution data is invalid.",
  ACTION_INVALID_TIME_RANGE: "Execution end time cannot precede start time.",
  ACTION_PERSISTENCE_ERROR: "Could not save or load Action.",
  ACTION_UNKNOWN_ERROR: "An unexpected error occurred."
};

export function createActionError(code: ActionErrorCode) {
  return { code, message: MESSAGES[code] };
}
