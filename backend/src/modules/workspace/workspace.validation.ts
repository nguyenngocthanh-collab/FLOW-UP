import type {
  CreateProjectInput,
  ProjectStatus,
  UpdateProjectInput
} from "./workspace.types";

const MAX_PROJECT_NAME_LENGTH = 120;
const MAX_PROJECT_DESCRIPTION_LENGTH = 2000;

export const VALID_PROJECT_STATUSES: readonly ProjectStatus[] = [
  "ACTIVE",
  "ON_HOLD",
  "COMPLETED",
  "CANCELLED",
  "ARCHIVED"
];

export interface WorkspaceValidationResult {
  valid: boolean;
  code?: "PROJECT_INVALID_NAME" | "PROJECT_INVALID_INPUT";
}

function validDate(value: unknown): boolean {
  if (value === undefined || value === null || value === "") return true;
  return typeof value === "string" && !Number.isNaN(Date.parse(value));
}

export function validateCreateProjectInput(
  input: CreateProjectInput
): WorkspaceValidationResult {
  if (typeof input.name !== "string" || input.name.trim().length === 0) {
    return { valid: false, code: "PROJECT_INVALID_NAME" };
  }

  if (input.name.trim().length > MAX_PROJECT_NAME_LENGTH) {
    return { valid: false, code: "PROJECT_INVALID_NAME" };
  }

  if (
    input.description !== undefined &&
    input.description !== null &&
    (typeof input.description !== "string" ||
      input.description.length > MAX_PROJECT_DESCRIPTION_LENGTH)
  ) {
    return { valid: false, code: "PROJECT_INVALID_INPUT" };
  }

  if (
    (input.goalId !== undefined &&
      input.goalId !== null &&
      (typeof input.goalId !== "string" || !input.goalId.trim())) ||
    (input.status !== undefined && !VALID_PROJECT_STATUSES.includes(input.status)) ||
    !validDate(input.startDate) ||
    !validDate(input.deadline)
  ) {
    return { valid: false, code: "PROJECT_INVALID_INPUT" };
  }

  if (
    input.startDate &&
    input.deadline &&
    Date.parse(input.deadline) < Date.parse(input.startDate)
  ) {
    return { valid: false, code: "PROJECT_INVALID_INPUT" };
  }

  return { valid: true };
}

export function validateUpdateProjectInput(
  input: UpdateProjectInput
): WorkspaceValidationResult {
  if (Object.keys(input).length === 0) {
    return { valid: false, code: "PROJECT_INVALID_INPUT" };
  }

  if (
    input.name !== undefined &&
    (typeof input.name !== "string" ||
      input.name.trim().length === 0 ||
      input.name.trim().length > MAX_PROJECT_NAME_LENGTH)
  ) {
    return { valid: false, code: "PROJECT_INVALID_NAME" };
  }

  if (
    input.description !== undefined &&
    input.description !== null &&
    (typeof input.description !== "string" ||
      input.description.length > MAX_PROJECT_DESCRIPTION_LENGTH)
  ) {
    return { valid: false, code: "PROJECT_INVALID_INPUT" };
  }

  if (
    (input.goalId !== undefined &&
      input.goalId !== null &&
      (typeof input.goalId !== "string" || !input.goalId.trim())) ||
    (input.status !== undefined && !VALID_PROJECT_STATUSES.includes(input.status)) ||
    !validDate(input.startDate) ||
    !validDate(input.deadline)
  ) {
    return { valid: false, code: "PROJECT_INVALID_INPUT" };
  }

  if (
    input.startDate &&
    input.deadline &&
    Date.parse(input.deadline) < Date.parse(input.startDate)
  ) {
    return { valid: false, code: "PROJECT_INVALID_INPUT" };
  }

  return { valid: true };
}
