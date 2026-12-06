import type {
  ActionPriority,
  ActionStatus,
  CreateActionInput,
  RecordExecutionInput,
  UpdateActionInput
} from "./action.types";

const MAX_TITLE_LENGTH = 160;
const MAX_DESCRIPTION_LENGTH = 5000;
const MAX_NOTE_LENGTH = 5000;
const MAX_RECURRENCE_LENGTH = 100;

export const VALID_ACTION_STATUSES: readonly ActionStatus[] = [
  "TODO",
  "IN_PROGRESS",
  "COMPLETED",
  "CANCELLED"
];

export const VALID_ACTION_PRIORITIES: readonly ActionPriority[] = [
  "LOW",
  "MEDIUM",
  "HIGH",
  "URGENT"
];

function validDate(value: unknown): boolean {
  return (
    value === undefined ||
    value === null ||
    value === "" ||
    (typeof value === "string" && !Number.isNaN(Date.parse(value)))
  );
}

function validDuration(value: unknown): boolean {
  return (
    value === undefined ||
    value === null ||
    (typeof value === "number" && Number.isInteger(value) && value >= 1 && value <= 1440)
  );
}

function validOptionalId(value: unknown): boolean {
  return (
    value === undefined ||
    value === null ||
    (typeof value === "string" && value.trim().length > 0)
  );
}

export function validateCreateActionInput(input: CreateActionInput) {
  if (
    typeof input.title !== "string" ||
    input.title.trim().length === 0 ||
    input.title.trim().length > MAX_TITLE_LENGTH
  ) {
    return { valid: false as const, code: "ACTION_INVALID_TITLE" as const };
  }

  const hasProject = typeof input.projectId === "string" && input.projectId.trim().length > 0;
  const hasGoal = typeof input.goalId === "string" && input.goalId.trim().length > 0;
  if (hasProject && hasGoal) {
    return { valid: false as const, code: "ACTION_INVALID_ASSOCIATION" as const };
  }

  if (
    !validOptionalId(input.projectId) ||
    !validOptionalId(input.goalId) ||
    (input.description !== undefined &&
      input.description !== null &&
      (typeof input.description !== "string" || input.description.length > MAX_DESCRIPTION_LENGTH)) ||
    (input.status !== undefined && !VALID_ACTION_STATUSES.includes(input.status)) ||
    (input.priority !== undefined && !VALID_ACTION_PRIORITIES.includes(input.priority)) ||
    !validDate(input.dueDate) ||
    !validDate(input.scheduledDate) ||
    !validDuration(input.estimatedDurationMinutes) ||
    (input.recurrenceRule !== undefined &&
      input.recurrenceRule !== null &&
      (typeof input.recurrenceRule !== "string" ||
        input.recurrenceRule.length > MAX_RECURRENCE_LENGTH))
  ) {
    return { valid: false as const, code: "ACTION_INVALID_INPUT" as const };
  }

  return { valid: true as const };
}

export function validateUpdateActionInput(input: UpdateActionInput) {
  if (Object.keys(input).length === 0) {
    return { valid: false as const, code: "ACTION_INVALID_INPUT" as const };
  }

  const hasProject = typeof input.projectId === "string" && input.projectId.trim().length > 0;
  const hasGoal = typeof input.goalId === "string" && input.goalId.trim().length > 0;
  if (hasProject && hasGoal) {
    return { valid: false as const, code: "ACTION_INVALID_ASSOCIATION" as const };
  }

  if (
    input.title !== undefined &&
    (typeof input.title !== "string" ||
      !input.title.trim() ||
      input.title.trim().length > MAX_TITLE_LENGTH)
  ) {
    return { valid: false as const, code: "ACTION_INVALID_TITLE" as const };
  }

  if (
    !validOptionalId(input.projectId) ||
    !validOptionalId(input.goalId) ||
    (input.description !== undefined &&
      input.description !== null &&
      (typeof input.description !== "string" || input.description.length > MAX_DESCRIPTION_LENGTH)) ||
    (input.priority !== undefined && !VALID_ACTION_PRIORITIES.includes(input.priority)) ||
    !validDate(input.dueDate) ||
    !validDate(input.scheduledDate) ||
    !validDuration(input.estimatedDurationMinutes) ||
    (input.recurrenceRule !== undefined &&
      input.recurrenceRule !== null &&
      (typeof input.recurrenceRule !== "string" ||
        input.recurrenceRule.length > MAX_RECURRENCE_LENGTH))
  ) {
    return { valid: false as const, code: "ACTION_INVALID_INPUT" as const };
  }

  return { valid: true as const };
}

export function validateExecutionInput(input: RecordExecutionInput) {
  if (
    !validDate(input.actualStartedAt) ||
    !validDate(input.actualCompletedAt) ||
    (input.actualDurationMinutes !== undefined &&
      input.actualDurationMinutes !== null &&
      (!Number.isFinite(input.actualDurationMinutes) || input.actualDurationMinutes < 0)) ||
    (input.executionNote !== undefined &&
      input.executionNote !== null &&
      (typeof input.executionNote !== "string" || input.executionNote.length > MAX_NOTE_LENGTH))
  ) {
    return { valid: false as const, code: "ACTION_INVALID_EXECUTION_DATA" as const };
  }

  if (
    input.actualStartedAt &&
    input.actualCompletedAt &&
    Date.parse(input.actualCompletedAt) < Date.parse(input.actualStartedAt)
  ) {
    return { valid: false as const, code: "ACTION_INVALID_TIME_RANGE" as const };
  }

  if (Object.keys(input).length === 0) {
    return { valid: false as const, code: "ACTION_INVALID_EXECUTION_DATA" as const };
  }
  return { valid: true as const };
}
