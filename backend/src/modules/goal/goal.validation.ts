import type {
  CreateGoalInput,
  GoalPriorityTier,
  GoalStatus,
  UpdateGoalInput
} from "./goal.types";

const MAX_TITLE_LENGTH = 160;
const MAX_DESCRIPTION_LENGTH = 5000;
const MAX_CATEGORY_LENGTH = 80;
const MAX_CRITERIA_LENGTH = 2000;

export const VALID_GOAL_STATUSES: readonly GoalStatus[] = [
  "ACTIVE",
  "ON_HOLD",
  "COMPLETED",
  "CANCELLED",
  "ARCHIVED"
];

export const VALID_GOAL_PRIORITY_TIERS: readonly GoalPriorityTier[] = [
  "TIER_1",
  "TIER_2",
  "MAINTENANCE",
  "ON_HOLD",
  "SOMEDAY"
];

export interface GoalValidationResult {
  valid: boolean;
  code?: "GOAL_INVALID_TITLE" | "GOAL_INVALID_INPUT" | "GOAL_INVALID_HIERARCHY";
}

function validOptionalText(value: unknown, maxLength: number): boolean {
  return (
    value === undefined ||
    value === null ||
    (typeof value === "string" && value.length <= maxLength)
  );
}

function validDate(value: unknown): boolean {
  if (value === undefined || value === null || value === "") return true;
  if (typeof value !== "string") return false;
  return !Number.isNaN(Date.parse(value));
}

function validWeight(value: unknown): boolean {
  if (value === undefined || value === null) return true;
  return typeof value === "number" && Number.isInteger(value) && value >= 0 && value <= 100;
}

export function validateCreateGoalInput(
  input: CreateGoalInput & { parentGoalId?: unknown; projectId?: unknown }
): GoalValidationResult {
  if (
    (input.parentGoalId !== undefined && input.parentGoalId !== null) ||
    (input.projectId !== undefined && input.projectId !== null)
  ) {
    return { valid: false, code: "GOAL_INVALID_HIERARCHY" };
  }

  if (
    typeof input.title !== "string" ||
    input.title.trim().length === 0 ||
    input.title.trim().length > MAX_TITLE_LENGTH
  ) {
    return { valid: false, code: "GOAL_INVALID_TITLE" };
  }

  if (
    !validOptionalText(input.description, MAX_DESCRIPTION_LENGTH) ||
    !validOptionalText(input.category, MAX_CATEGORY_LENGTH) ||
    !validOptionalText(input.successCriteria, MAX_CRITERIA_LENGTH) ||
    !validDate(input.targetDate) ||
    !validWeight(input.timeAllocationWeight) ||
    (input.status !== undefined && !VALID_GOAL_STATUSES.includes(input.status)) ||
    (input.priorityTier !== undefined && !VALID_GOAL_PRIORITY_TIERS.includes(input.priorityTier))
  ) {
    return { valid: false, code: "GOAL_INVALID_INPUT" };
  }

  return { valid: true };
}

export function validateUpdateGoalInput(
  input: UpdateGoalInput & { parentGoalId?: unknown; projectId?: unknown }
): GoalValidationResult {
  if (
    (input.parentGoalId !== undefined && input.parentGoalId !== null) ||
    (input.projectId !== undefined && input.projectId !== null)
  ) {
    return { valid: false, code: "GOAL_INVALID_HIERARCHY" };
  }

  if (Object.keys(input).length === 0) {
    return { valid: false, code: "GOAL_INVALID_INPUT" };
  }

  if (
    input.title !== undefined &&
    (typeof input.title !== "string" ||
      input.title.trim().length === 0 ||
      input.title.trim().length > MAX_TITLE_LENGTH)
  ) {
    return { valid: false, code: "GOAL_INVALID_TITLE" };
  }

  if (
    !validOptionalText(input.description, MAX_DESCRIPTION_LENGTH) ||
    !validOptionalText(input.category, MAX_CATEGORY_LENGTH) ||
    !validOptionalText(input.successCriteria, MAX_CRITERIA_LENGTH) ||
    !validDate(input.targetDate) ||
    !validWeight(input.timeAllocationWeight) ||
    (input.status !== undefined && !VALID_GOAL_STATUSES.includes(input.status)) ||
    (input.priorityTier !== undefined && !VALID_GOAL_PRIORITY_TIERS.includes(input.priorityTier))
  ) {
    return { valid: false, code: "GOAL_INVALID_INPUT" };
  }

  return { valid: true };
}
