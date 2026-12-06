import type {
  CreateMilestoneInput,
  UpdateMilestoneInput
} from "./milestone.types";

const MAX_TITLE_LENGTH = 160;
const MAX_DESCRIPTION_LENGTH = 5000;
const MAX_CRITERIA_LENGTH = 2000;

export interface MilestoneValidationResult {
  valid: boolean;
  code?: "MILESTONE_INVALID_TITLE" | "MILESTONE_INVALID_INPUT" | "MILESTONE_INVALID_PARENT";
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
  return typeof value === "string" && !Number.isNaN(Date.parse(value));
}

export function validateCreateMilestoneInput(
  input: CreateMilestoneInput
): MilestoneValidationResult {
  if (
    typeof input.title !== "string" ||
    input.title.trim().length === 0 ||
    input.title.trim().length > MAX_TITLE_LENGTH
  ) {
    return { valid: false, code: "MILESTONE_INVALID_TITLE" };
  }

  const hasGoal = typeof input.goalId === "string" && input.goalId.trim().length > 0;
  const hasProject = typeof input.projectId === "string" && input.projectId.trim().length > 0;

  if ((hasGoal && hasProject) || (!hasGoal && !hasProject)) {
    return { valid: false, code: "MILESTONE_INVALID_PARENT" };
  }

  if (
    !validOptionalText(input.description, MAX_DESCRIPTION_LENGTH) ||
    !validOptionalText(input.completionCriteria, MAX_CRITERIA_LENGTH) ||
    !validDate(input.targetDate)
  ) {
    return { valid: false, code: "MILESTONE_INVALID_INPUT" };
  }

  return { valid: true };
}

export function validateUpdateMilestoneInput(
  input: UpdateMilestoneInput
): MilestoneValidationResult {
  if (Object.keys(input).length === 0) {
    return { valid: false, code: "MILESTONE_INVALID_INPUT" };
  }

  if (
    input.title !== undefined &&
    (typeof input.title !== "string" ||
      input.title.trim().length === 0 ||
      input.title.trim().length > MAX_TITLE_LENGTH)
  ) {
    return { valid: false, code: "MILESTONE_INVALID_TITLE" };
  }

  if (
    !validOptionalText(input.description, MAX_DESCRIPTION_LENGTH) ||
    !validOptionalText(input.completionCriteria, MAX_CRITERIA_LENGTH) ||
    !validDate(input.targetDate)
  ) {
    return { valid: false, code: "MILESTONE_INVALID_INPUT" };
  }

  return { valid: true };
}
