import type { MilestoneErrorCode } from "./milestone.types";

const ERROR_MESSAGES: Record<MilestoneErrorCode, string> = {
  MILESTONE_NOT_FOUND: "Milestone not found.",
  MILESTONE_ACCESS_DENIED: "You do not have access to this Milestone.",
  MILESTONE_UNAUTHENTICATED: "Authentication is required.",
  MILESTONE_INVALID_TITLE: "Milestone title is required and must be 160 characters or fewer.",
  MILESTONE_INVALID_INPUT: "Milestone input is invalid.",
  MILESTONE_GOAL_NOT_FOUND: "Parent Goal not found.",
  MILESTONE_GOAL_ACCESS_DENIED: "You do not have access to this Goal.",
  MILESTONE_GOAL_INVALID: "Goal is not valid for Milestone.",
  MILESTONE_PROJECT_NOT_FOUND: "Parent Project not found.",
  MILESTONE_PROJECT_ACCESS_DENIED: "You do not have access to this Project.",
  MILESTONE_INVALID_PARENT: "A Milestone must belong to exactly one Goal or one Project.",
  MILESTONE_ALREADY_COMPLETED: "Milestone is already completed.",
  MILESTONE_NOT_COMPLETED: "Milestone is not completed.",
  MILESTONE_COMPLETION_NOT_ALLOWED: "Cannot complete this Milestone.",
  MILESTONE_UPDATE_NOT_ALLOWED: "Cannot update this Milestone.",
  MILESTONE_PERSISTENCE_ERROR: "Could not save or load Milestone.",
  MILESTONE_UNKNOWN_ERROR: "An unexpected error occurred."
};

export function createMilestoneError(code: MilestoneErrorCode) {
  return { code, message: ERROR_MESSAGES[code] };
}
