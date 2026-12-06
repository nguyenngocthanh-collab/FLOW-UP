import type { GoalError, GoalErrorCode } from "./goal.types";

const ERROR_MESSAGES: Record<GoalErrorCode, string> = {
  GOAL_NOT_FOUND: "Goal not found.",
  GOAL_ACCESS_DENIED: "You do not have access to this Goal.",
  GOAL_UNAUTHENTICATED: "Authentication is required.",
  GOAL_INVALID_TITLE: "Goal title is required and must be 160 characters or fewer.",
  GOAL_INVALID_INPUT: "Goal input is invalid.",
  GOAL_INVALID_HIERARCHY: "Goals are top-level outcomes and cannot be nested under other Goals or Projects.",
  GOAL_INVALID_PLACEMENT: "Goals cannot be nested inside another entity.",
  GOAL_PERSISTENCE_ERROR: "Could not save or load Goal.",
  GOAL_UNKNOWN_ERROR: "An unexpected error occurred."
};

export function createGoalError(code: GoalErrorCode): GoalError {
  return { code, message: ERROR_MESSAGES[code] };
}
