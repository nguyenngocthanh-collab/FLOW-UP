import type { ApplicationContainer } from "../../application/container.ts";
import type { AuthenticatedUserContext } from "../auth/auth.types.ts";
import type { Action, ActionPriority, ActionStatus } from "../action/action.types.ts";
import type { Goal, GoalPriorityTier, GoalStatus } from "../goal/goal.types.ts";
import type { Project, ProjectStatus } from "../workspace/workspace.types.ts";
import type { Milestone } from "../milestone/milestone.types.ts";
import type { Measurement } from "../measurement/measurement.types.ts";
import type { ScheduleEntry } from "../planning/planning.types.ts";
import type {
  SqliteAgentRepository,
  ThinkingKind,
  ThinkingRecordLink,
} from "../../infrastructure/repositories/sqlite-agent.repository.ts";
import type { BusyWindow } from "../../infrastructure/repositories/sqlite-agent.repository.ts";
import type { CalibratedCapacitySnapshot } from "../planning/adaptive-capacity.ts";
import {
  findConflictFreeSlots,
  simulateScheduleAndWorkload,
  type DailyLoadMetrics,
  type FreeSlot,
  type HypotheticalScheduleChanges,
  type ScheduleConflictInfo,
  type ScheduleSimulationResult,
} from "../planning/schedule-engine.ts";
import {
  DEFAULT_TIMEZONE,
  addDaysISO,
  diffDaysISO,
  formatDateInTimezone,
  localDateTimeToISO,
  minuteOfDayInTimezone,
  normalizeTimezone,
  timeStringInTimezone,
  weekdayOfDate,
} from "../planning/timezone-utils.ts";
import { isRecord, nonEmptyStr, optDateStr, optNumber, optPriority, optStr, scoreTitleMatch, strArray } from "./agent-schema.ts";
import type {
  HardConstraintsInput,
  HardConstraintViolation,
} from "./constraint-extractor.ts";

export type AgentEntityType = "goal" | "project" | "milestone" | "action" | "measurement";

export interface PlanBlueprintMeta {
  title: string;
  rationale?: string;
  expectedOutcome?: string;
  estimatedResources?: string[];
  estimatedCosts?: string[];
  risks?: Array<{ risk: string; mitigation: string }>;
  assumptions?: string[];
}

export type AgentOperation =
  | {
      kind: "CREATE_GOAL_TREE";
      meta?: PlanBlueprintMeta;
      goal: {
        title: string;
        description?: string;
        category?: string;
        successCriteria?: string;
        targetDate?: string | null;
        priorityTier?: GoalPriorityTier;
      };
      project?: { name: string; description?: string; deadline?: string | null };
      milestones?: Array<{ title: string; targetDate?: string | null; completionCriteria?: string }>;
      measurements?: Array<{
        label: string;
        valueType: "NUMBER" | "BOOLEAN" | "TEXT";
        unit?: string | null;
        targetValue?: number | boolean | string | null;
      }>;
      actions?: Array<{
        title: string;
        priority?: ActionPriority;
        dueDate?: string | null;
        estimatedDurationMinutes?: number;
        recurrenceRule?: string | null;
      }>;
    }
  | {
      kind: "CREATE_ENTITY";
      entityType: AgentEntityType;
      data: Record<string, unknown>;
    }
  | {
      kind: "UPDATE_ENTITY";
      entityType: AgentEntityType;
      id: string;
      patch: Record<string, unknown>;
    }
  | {
      kind: "DELETE_ENTITY";
      entityType: AgentEntityType;
      id: string;
      reason?: string;
    }
  | {
      kind: "COMPLETE_ACTION";
      actionId: string;
      executionNote?: string;
    }
  | {
      kind: "REOPEN_ACTION";
      actionId: string;
    }
  | {
      kind: "SCHEDULE_ACTION";
      actionId: string;
      date: string;
      startHour: number;
      startMinute?: number;
      durationMinutes: number;
    }
  | {
      kind: "CREATE_SCHEDULED_EVENT";
      title: string;
      description?: string;
      priority: ActionPriority;
      date: string;
      startHour: number;
      startMinute?: number;
      durationMinutes: number;
    }
  | {
      kind: "MOVE_SCHEDULE";
      scheduleId: string;
      actionId: string;
      actionTitle: string;
      fromStartAt: string;
      fromEndAt: string;
      toStartAt: string;
      toEndAt: string;
    }
  | {
      kind: "REMOVE_SCHEDULE";
      scheduleId: string;
    }
  | {
      kind: "SHIFT_DUE_DATE";
      actionId: string;
      actionTitle: string;
      fromDueDate: string | null;
      toDueDate: string;
    }
  | {
      kind: "SPLIT_ACTION";
      actionId: string;
      parts: Array<{
        title: string;
        estimatedDurationMinutes: number;
        dueDate?: string | null;
        priority?: ActionPriority;
      }>;
      archiveOriginal?: boolean;
    }
  | {
      kind: "SAVE_THINKING_RECORD";
      recordKind: ThinkingKind;
      title: string;
      summary: string;
      impactLevel: "SOFT" | "COMMITTED";
      revisitConditions?: string[];
      revisitAfterDate?: string | null;
      supersedesRecordId?: string | null;
      links?: Array<{
        targetType: ThinkingRecordLink["targetType"];
        targetId: string;
        relation: ThinkingRecordLink["relation"];
      }>;
      body?: Record<string, unknown>;
    }
  | {
      kind: "RECORD_CAPACITY_FEEDBACK";
      sentiment: "OVERLOADED" | "BALANCED" | "UNDERLOADED";
      note?: string;
    };

export interface UndoRecord {
  createdGoalIds: string[];
  createdProjectIds: string[];
  createdMilestoneIds: string[];
  createdActionIds: string[];
  createdMeasurementIds: string[];
  createdScheduleIds: string[];
  createdThinkingRecordIds?: string[];
  movedSchedules: Array<{ scheduleId: string; startAt: string; endAt: string }>;
  removedSchedules?: Array<{ actionId: string; startAt: string; endAt: string; dailyPlanId: string | null }>;
  shiftedActions: Array<{ actionId: string; dueDate: string | null; scheduledDate: string | null }>;
  updatedGoals?: Array<{ id: string; prev: Partial<Goal> }>;
  updatedProjects?: Array<{ id: string; prev: Partial<Project> }>;
  updatedMilestones?: Array<{ id: string; prev: Partial<Milestone> }>;
  updatedActions?: Array<{ id: string; prev: Partial<Action>; prevStatus?: ActionStatus }>;
  updatedMeasurements?: Array<{ id: string; prev: Partial<Measurement> }>;
  archivedGoals?: Array<{ id: string; prevStatus: GoalStatus }>;
  archivedProjects?: Array<{ id: string; prevStatus: ProjectStatus }>;
  archivedActions?: Array<{ id: string }>;
  archivedMeasurements?: Array<{ id: string }>;
  deletedMilestones?: Array<{
    goalId: string | null;
    projectId: string | null;
    title: string;
    description: string | null;
    completionCriteria: string | null;
    targetDate: string | null;
  }>;
}

export interface AgentReceiptItem {
  label: string;
  detail?: string;
  success?: boolean;
  error?: string;
}

export type MutatedScope =
  | "goals"
  | "projects"
  | "milestones"
  | "actions"
  | "schedules"
  | "measurements";

export interface ApproveProposalPlanFilter {
  includeProject?: boolean;
  milestoneIndices?: number[];
  actionIndices?: number[];
  measurementIndices?: number[];
}

export interface AgentPreviewItem {
  actionLabel: string;
  targetTitle: string;
  impact?: string;
  opIndex?: number;
  subItemType?: "goal" | "project" | "milestone" | "action" | "measurement";
  subIndex?: number;
}

export interface TradeOffChoice {
  optionId: string;
  label: string;
  rationale: string;
  impactSummary: string;
  isRecommended?: boolean;
  operations: AgentOperation[];
}

export interface BatchEvaluationResult {
  valid: boolean;
  validationErrors: string[];
  riskLevel: "LOW" | "MODERATE" | "HIGH";
  requiresConfirmation: boolean;
  reasons: string[];
  warnings: string[];
  preview: AgentPreviewItem[];
  primaryLabel: string;
  primaryOperations: AgentOperation[];
  lighterLabel?: string;
  lighterOperations?: AgentOperation[];
  choices?: TradeOffChoice[];
}

export interface EvaluatePlannedOperationsContext {
  today: string;
  timeZone: string;
  lang: "vi" | "en";
  capacity: CalibratedCapacitySnapshot;
  actions: Action[];
  schedules: ScheduleEntry[];
  goals: Goal[];
  projects: Project[];
  milestones: Milestone[];
  hardConstraints?: HardConstraintsInput;
  assumptions?: string[];
  isAmbiguousShort?: boolean;
  horizonDays?: number;
}

export interface PlannedOperationsEvaluation extends BatchEvaluationResult {
  simulation?: ScheduleSimulationResult;
  conflicts: ScheduleConflictInfo[];
  overloadedDays: DailyLoadMetrics[];
  streakOverloadDays: DailyLoadMetrics[];
  deadlineViolations: string[];
  hardConstraintViolations: HardConstraintViolation[];
  overloadDeficitMinutes: number;
  hasOverload: boolean;
  hasConflicts: boolean;
  hasRepairableConflicts: boolean;
}

function emptyUndo(): UndoRecord {
  return {
    createdGoalIds: [],
    createdProjectIds: [],
    createdMilestoneIds: [],
    createdActionIds: [],
    createdMeasurementIds: [],
    createdScheduleIds: [],
    createdThinkingRecordIds: [],
    movedSchedules: [],
    removedSchedules: [],
    shiftedActions: [],
    updatedGoals: [],
    updatedProjects: [],
    updatedMilestones: [],
    updatedActions: [],
    updatedMeasurements: [],
    archivedGoals: [],
    archivedProjects: [],
    archivedActions: [],
    archivedMeasurements: [],
    deletedMilestones: [],
  };
}

function formatHourRange(startAt: string, endAt: string, tz: string): string {
  return `${formatDateInTimezone(new Date(startAt), tz)} · ${timeStringInTimezone(startAt, tz)}–${timeStringInTimezone(endAt, tz)}`;
}

/**
 * Computes end UTC ISO timestamp for a local start time + duration, rolling over midnight cleanly.
 */
export function computeLocalEndISO(
  date: string,
  startHour: number,
  startMinute: number,
  durationMinutes: number,
  tz: string,
): string {
  const endTotalMin = startHour * 60 + startMinute + durationMinutes;
  const dayOffset = Math.floor(endTotalMin / 1440);
  const remMin = ((endTotalMin % 1440) + 1440) % 1440;
  const endDate = dayOffset === 0 ? date : addDaysISO(date, dayOffset);
  return localDateTimeToISO(endDate, Math.floor(remMin / 60), remMin % 60, tz);
}

/**
 * Converts an LLM tool call (name + args) into strictly validated `AgentOperation[]`.
 * Returns exact validation error messages so the LLM repair loop can self-correct.
 */
export function toolCallToOperations(
  toolName: string,
  rawArgs: unknown,
  context: {
    timeZone: string;
    today: string;
    schedulesById: Map<string, ScheduleEntry>;
    actionsById: Map<string, Action>;
  },
): { valid: true; operations: AgentOperation[] } | { valid: false; errors: string[] } {
  if (!isRecord(rawArgs)) {
    return { valid: false, errors: [`Tool "${toolName}" arguments must be a JSON object.`] };
  }
  const tz = normalizeTimezone(context.timeZone);

  if (toolName === "create_goal_tree") {
    if (!isRecord(rawArgs.goal)) {
      return { valid: false, errors: ["create_goal_tree.goal object with title is required."] };
    }
    const goalTitle = nonEmptyStr(rawArgs.goal.title, 160);
    if (!goalTitle) {
      return { valid: false, errors: ["create_goal_tree.goal.title must be a non-empty string."] };
    }
    const tierRaw = rawArgs.goal.priorityTier;
    const priorityTier: GoalPriorityTier | undefined =
      tierRaw === "TIER_1" || tierRaw === "TIER_2" || tierRaw === "MAINTENANCE" || tierRaw === "SOMEDAY"
        ? tierRaw
        : undefined;

    const project = isRecord(rawArgs.project) && nonEmptyStr(rawArgs.project.name, 140)
      ? {
          name: nonEmptyStr(rawArgs.project.name, 140)!,
          description: optStr(rawArgs.project.description, 800) ?? undefined,
          deadline: optDateStr(rawArgs.project.deadline) ?? null,
        }
      : undefined;

    const milestones: NonNullable<Extract<AgentOperation, { kind: "CREATE_GOAL_TREE" }>["milestones"]> = [];
    if (Array.isArray(rawArgs.milestones)) {
      for (const m of rawArgs.milestones.slice(0, 6)) {
        if (isRecord(m) && nonEmptyStr(m.title, 160)) {
          milestones.push({
            title: nonEmptyStr(m.title, 160)!,
            targetDate: optDateStr(m.targetDate) ?? null,
            completionCriteria: optStr(m.completionCriteria, 400) ?? undefined,
          });
        }
      }
    }

    const measurements: NonNullable<Extract<AgentOperation, { kind: "CREATE_GOAL_TREE" }>["measurements"]> = [];
    if (Array.isArray(rawArgs.measurements)) {
      for (const k of rawArgs.measurements.slice(0, 4)) {
        if (!isRecord(k)) continue;
        const label = nonEmptyStr(k.label, 120);
        const vt = k.valueType === "BOOLEAN" || k.valueType === "TEXT" ? k.valueType : "NUMBER";
        if (!label) continue;
        measurements.push({
          label,
          valueType: vt,
          unit: vt === "NUMBER" ? (optStr(k.unit, 40) ?? null) : null,
          targetValue:
            k.targetValue === undefined || k.targetValue === null
              ? null
              : (k.targetValue as number | boolean | string),
        });
      }
    }

    const actions: NonNullable<Extract<AgentOperation, { kind: "CREATE_GOAL_TREE" }>["actions"]> = [];
    if (Array.isArray(rawArgs.actions)) {
      for (const a of rawArgs.actions.slice(0, 10)) {
        if (!isRecord(a)) continue;
        const title = nonEmptyStr(a.title, 160);
        if (!title) continue;
        actions.push({
          title,
          priority: optPriority(a.priority) ?? "MEDIUM",
          dueDate: optDateStr(a.dueDate) ?? null,
          estimatedDurationMinutes: optNumber(a.estimatedDurationMinutes, 10, 240) ?? 45,
          recurrenceRule: optStr(a.recurrenceRule, 64) ?? null,
        });
      }
    }

    const risks: Array<{ risk: string; mitigation: string }> = [];
    if (Array.isArray(rawArgs.risks)) {
      for (const r of rawArgs.risks.slice(0, 5)) {
        if (isRecord(r) && nonEmptyStr(r.risk, 300) && nonEmptyStr(r.mitigation, 300)) {
          risks.push({ risk: String(r.risk), mitigation: String(r.mitigation) });
        }
      }
    }

    return {
      valid: true,
      operations: [
        {
          kind: "CREATE_GOAL_TREE",
          meta: {
            title: goalTitle,
            rationale: optStr(rawArgs.rationale, 800) ?? undefined,
            expectedOutcome: optStr(rawArgs.expectedOutcome, 600) ?? undefined,
            estimatedResources: strArray(rawArgs.estimatedResources, 6),
            estimatedCosts: strArray(rawArgs.estimatedCosts, 6),
            risks,
            assumptions: strArray(rawArgs.assumptions, 6),
          },
          goal: {
            title: goalTitle,
            description: optStr(rawArgs.goal.description, 1000) ?? undefined,
            category: optStr(rawArgs.goal.category, 80) ?? undefined,
            successCriteria: optStr(rawArgs.goal.successCriteria, 500) ?? undefined,
            targetDate: optDateStr(rawArgs.goal.targetDate) ?? null,
            priorityTier,
          },
          project,
          milestones,
          measurements,
          actions,
        },
      ],
    };
  }

  if (toolName === "create_entity" || toolName === "update_entity" || toolName === "delete_entity") {
    const et = rawArgs.entityType;
    if (et !== "goal" && et !== "project" && et !== "milestone" && et !== "action" && et !== "measurement") {
      return { valid: false, errors: [`${toolName}.entityType must be one of goal|project|milestone|action|measurement.`] };
    }
    if (toolName === "create_entity") {
      if (!isRecord(rawArgs.data)) return { valid: false, errors: ["create_entity.data must be an object."] };
      return { valid: true, operations: [{ kind: "CREATE_ENTITY", entityType: et, data: rawArgs.data }] };
    }
    const id = nonEmptyStr(rawArgs.id, 120);
    if (!id) return { valid: false, errors: [`${toolName}.id is required.`] };
    if (toolName === "update_entity") {
      if (!isRecord(rawArgs.patch)) return { valid: false, errors: ["update_entity.patch must be an object."] };
      return { valid: true, operations: [{ kind: "UPDATE_ENTITY", entityType: et, id, patch: rawArgs.patch }] };
    }
    return {
      valid: true,
      operations: [{ kind: "DELETE_ENTITY", entityType: et, id, reason: optStr(rawArgs.reason, 300) ?? undefined }],
    };
  }

  if (toolName === "complete_action" || toolName === "reopen_action") {
    const actionId = nonEmptyStr(rawArgs.actionId, 120);
    if (!actionId) return { valid: false, errors: [`${toolName}.actionId is required.`] };
    if (toolName === "complete_action") {
      return {
        valid: true,
        operations: [{ kind: "COMPLETE_ACTION", actionId, executionNote: optStr(rawArgs.executionNote, 400) ?? undefined }],
      };
    }
    return { valid: true, operations: [{ kind: "REOPEN_ACTION", actionId }] };
  }

  if (toolName === "schedule_action") {
    const actionId = nonEmptyStr(rawArgs.actionId, 120);
    const date = optDateStr(rawArgs.date);
    const startHour = optNumber(rawArgs.startHour, 0, 23);
    const startMinute = optNumber(rawArgs.startMinute ?? 0, 0, 59) ?? 0;
    const durationMinutes = optNumber(rawArgs.durationMinutes, 10, 480);
    if (!actionId || !date || startHour === undefined || durationMinutes === undefined) {
      return { valid: false, errors: ["schedule_action requires actionId, date (YYYY-MM-DD), startHour (0-23), and durationMinutes."] };
    }
    return {
      valid: true,
      operations: [{ kind: "SCHEDULE_ACTION", actionId, date, startHour, startMinute, durationMinutes }],
    };
  }

  if (toolName === "create_scheduled_event") {
    const title = nonEmptyStr(rawArgs.title, 160);
    const date = optDateStr(rawArgs.date);
    const startHour = optNumber(rawArgs.startHour, 0, 23);
    const startMinute = optNumber(rawArgs.startMinute ?? 0, 0, 59) ?? 0;
    const durationMinutes = optNumber(rawArgs.durationMinutes, 10, 480);
    if (!title || !date || startHour === undefined || durationMinutes === undefined) {
      return { valid: false, errors: ["create_scheduled_event requires title, date (YYYY-MM-DD), startHour, and durationMinutes."] };
    }
    return {
      valid: true,
      operations: [
        {
          kind: "CREATE_SCHEDULED_EVENT",
          title,
          description: optStr(rawArgs.description, 600) ?? undefined,
          priority: optPriority(rawArgs.priority) ?? "MEDIUM",
          date,
          startHour,
          startMinute,
          durationMinutes,
        },
      ],
    };
  }

  if (toolName === "move_schedule") {
    const scheduleId = nonEmptyStr(rawArgs.scheduleId, 120);
    const toDate = optDateStr(rawArgs.toDate);
    const toStartHour = optNumber(rawArgs.toStartHour, 0, 23);
    const toStartMinute = optNumber(rawArgs.toStartMinute ?? 0, 0, 59) ?? 0;
    if (!scheduleId || !toDate || toStartHour === undefined) {
      return { valid: false, errors: ["move_schedule requires scheduleId, toDate (YYYY-MM-DD), and toStartHour."] };
    }
    const existing = context.schedulesById.get(scheduleId);
    if (!existing) {
      return { valid: false, errors: [`Schedule id "${scheduleId}" was not found.`] };
    }
    const existingDur = Math.max(15, Math.round((Date.parse(existing.endAt) - Date.parse(existing.startAt)) / 60000));
    const dur = optNumber(rawArgs.durationMinutes, 15, 480) ?? existingDur;
    const toStartAt = localDateTimeToISO(toDate, toStartHour, toStartMinute, tz);
    const toEndAt = computeLocalEndISO(toDate, toStartHour, toStartMinute, dur, tz);
    const act = context.actionsById.get(existing.actionId);

    return {
      valid: true,
      operations: [
        {
          kind: "MOVE_SCHEDULE",
          scheduleId,
          actionId: existing.actionId,
          actionTitle: act?.title ?? "Scheduled action",
          fromStartAt: existing.startAt,
          fromEndAt: existing.endAt,
          toStartAt,
          toEndAt,
        },
      ],
    };
  }

  if (toolName === "remove_schedule") {
    const scheduleId = nonEmptyStr(rawArgs.scheduleId, 120);
    if (!scheduleId) return { valid: false, errors: ["remove_schedule.scheduleId is required."] };
    return { valid: true, operations: [{ kind: "REMOVE_SCHEDULE", scheduleId }] };
  }

  if (toolName === "shift_due_date") {
    const actionId = nonEmptyStr(rawArgs.actionId, 120);
    const toDate = optDateStr(rawArgs.toDate);
    if (!actionId || !toDate) {
      return { valid: false, errors: ["shift_due_date requires actionId and toDate (YYYY-MM-DD)."] };
    }
    const act = context.actionsById.get(actionId);
    if (!act) return { valid: false, errors: [`Action id "${actionId}" was not found.`] };
    return {
      valid: true,
      operations: [
        {
          kind: "SHIFT_DUE_DATE",
          actionId,
          actionTitle: act.title,
          fromDueDate: act.dueDate,
          toDueDate: toDate,
        },
      ],
    };
  }

  if (toolName === "bulk_reschedule") {
    const ops: AgentOperation[] = [];
    const errors: string[] = [];
    const moves = Array.isArray(rawArgs.moves) ? rawArgs.moves : [];
    const shifts = Array.isArray(rawArgs.shifts) ? rawArgs.shifts : [];
    if (moves.length === 0 && shifts.length === 0) {
      return { valid: false, errors: ["bulk_reschedule requires at least one item in moves or shifts."] };
    }
    for (const mv of moves) {
      const converted = toolCallToOperations("move_schedule", mv, context);
      if (converted.valid) ops.push(...converted.operations);
      else errors.push(...converted.errors);
    }
    for (const sh of shifts) {
      const converted = toolCallToOperations("shift_due_date", sh, context);
      if (converted.valid) ops.push(...converted.operations);
      else errors.push(...converted.errors);
    }
    if (errors.length > 0) return { valid: false, errors };
    return { valid: true, operations: ops };
  }

  if (toolName === "split_action") {
    const actionId = nonEmptyStr(rawArgs.actionId, 120);
    if (!actionId || !Array.isArray(rawArgs.parts) || rawArgs.parts.length < 2) {
      return { valid: false, errors: ["split_action requires actionId and at least 2 parts."] };
    }
    const parts: Extract<AgentOperation, { kind: "SPLIT_ACTION" }>["parts"] = [];
    for (const p of rawArgs.parts.slice(0, 8)) {
      if (!isRecord(p)) continue;
      const title = nonEmptyStr(p.title, 160);
      const dur = optNumber(p.estimatedDurationMinutes, 10, 180) ?? 30;
      if (!title) continue;
      parts.push({
        title,
        estimatedDurationMinutes: dur,
        dueDate: optDateStr(p.dueDate) ?? null,
        priority: optPriority(p.priority),
      });
    }
    if (parts.length < 2) {
      return { valid: false, errors: ["split_action needs at least 2 valid parts with titles."] };
    }
    return {
      valid: true,
      operations: [{ kind: "SPLIT_ACTION", actionId, parts, archiveOriginal: rawArgs.archiveOriginal !== false }],
    };
  }

  if (toolName === "save_thinking_record") {
    const kindRaw = rawArgs.kind;
    if (kindRaw !== "USER_CONTEXT" && kindRaw !== "ANALYSIS" && kindRaw !== "DECISION") {
      return { valid: false, errors: ["save_thinking_record.kind must be USER_CONTEXT | ANALYSIS | DECISION."] };
    }
    const title = nonEmptyStr(rawArgs.title, 180);
    const summary = nonEmptyStr(rawArgs.summary, 1500);
    if (!title || !summary) {
      return { valid: false, errors: ["save_thinking_record requires non-empty title and summary."] };
    }
    const impactLevel =
      rawArgs.impactLevel === "COMMITTED" || rawArgs.impactLevel === "SOFT"
        ? rawArgs.impactLevel
        : kindRaw === "DECISION"
          ? "COMMITTED"
          : "SOFT";

    const links: NonNullable<Extract<AgentOperation, { kind: "SAVE_THINKING_RECORD" }>["links"]> = [];
    if (Array.isArray(rawArgs.linkedEntityIds)) {
      for (const l of rawArgs.linkedEntityIds.slice(0, 8)) {
        if (!isRecord(l)) continue;
        const targetType = l.targetType;
        const targetId = nonEmptyStr(l.targetId, 120);
        if (
          targetId &&
          (targetType === "GOAL" ||
            targetType === "PROJECT" ||
            targetType === "MILESTONE" ||
            targetType === "ACTION" ||
            targetType === "SCHEDULE" ||
            targetType === "THINKING_RECORD")
        ) {
          const rel =
            l.relation === "INFORMS" ||
            l.relation === "MOTIVATES" ||
            l.relation === "CONSTRAINS" ||
            l.relation === "SUPERSEDES" ||
            l.relation === "DEFERRED_FROM"
              ? l.relation
              : "RELATED";
          links.push({ targetType, targetId, relation: rel });
        }
      }
    }

    return {
      valid: true,
      operations: [
        {
          kind: "SAVE_THINKING_RECORD",
          recordKind: kindRaw,
          title,
          summary,
          impactLevel,
          revisitConditions: strArray(rawArgs.revisitConditions, 8),
          revisitAfterDate: optDateStr(rawArgs.revisitAfterDate) ?? null,
          supersedesRecordId: optStr(rawArgs.supersedesRecordId, 120) ?? null,
          links,
          body: isRecord(rawArgs.body) ? rawArgs.body : {},
        },
      ],
    };
  }

  if (toolName === "record_capacity_feedback") {
    const s = rawArgs.sentiment;
    if (s !== "OVERLOADED" && s !== "BALANCED" && s !== "UNDERLOADED") {
      return { valid: false, errors: ["record_capacity_feedback.sentiment must be OVERLOADED | BALANCED | UNDERLOADED."] };
    }
    return {
      valid: true,
      operations: [{ kind: "RECORD_CAPACITY_FEEDBACK", sentiment: s, note: optStr(rawArgs.note, 400) ?? undefined }],
    };
  }

  return { valid: false, errors: [`Unknown write tool "${toolName}".`] };
}

function mergeEffectiveBusyWindows(
  capacityBusyWindows: BusyWindow[] | undefined,
  hardConstraints?: HardConstraintsInput,
): BusyWindow[] {
  const merged: BusyWindow[] = [...(capacityBusyWindows ?? [])];
  for (const slot of hardConstraints?.fixedBusySlots ?? []) {
    if (!slot.date && slot.daysOfWeek && slot.daysOfWeek.length > 0) {
      merged.push({
        daysOfWeek: slot.daysOfWeek,
        startMinute: slot.startMinute,
        endMinute: slot.endMinute,
        label: slot.label,
      });
    }
  }
  return merged;
}

function isBlockBlockedByHardConstraints(
  date: string,
  startMin: number,
  endMin: number,
  hardConstraints?: HardConstraintsInput,
): { blocked: boolean; reason?: string } {
  if (!hardConstraints) return { blocked: false };
  const dow = weekdayOfDate(date);
  for (const slot of hardConstraints.fixedBusySlots ?? []) {
    const matchesDay = slot.date ? slot.date === date : Boolean(slot.daysOfWeek?.includes(dow));
    if (!matchesDay) continue;
    if (slot.startMinute < endMin && slot.endMinute > startMin) {
      return { blocked: true, reason: slot.label };
    }
  }
  if (hardConstraints.noWorkAfterMinute !== undefined && endMin > hardConstraints.noWorkAfterMinute) {
    return { blocked: true, reason: "noWorkAfterMinute" };
  }
  if (hardConstraints.noWorkBeforeMinute !== undefined && startMin < hardConstraints.noWorkBeforeMinute) {
    return { blocked: true, reason: "noWorkBeforeMinute" };
  }
  return { blocked: false };
}

function formatShortageViEn(minutes: number, vi: boolean): string {
  const rounded = Math.max(1, Math.round(minutes));
  const h = Math.floor(rounded / 60);
  const m = rounded % 60;
  if (vi) {
    if (h > 0 && m > 0) return `${h}h${m}p`;
    if (h > 0) return `${h}h`;
    return `${m}p`;
  }
  if (h > 0 && m > 0) return `${h}h ${m}m`;
  if (h > 0) return `${h}h`;
  return `${m}m`;
}

/**
 * Deterministically paces starter actions of a CREATE_GOAL_TREE across capacity-safe days
 * without mutating the caller's operation object.
 */
export function paceGoalTreeActions(
  op: Extract<AgentOperation, { kind: "CREATE_GOAL_TREE" }>,
  ctx: {
    today: string;
    timeZone: string;
    capacity: CalibratedCapacitySnapshot;
    actions: Action[];
    schedules: ScheduleEntry[];
    hardConstraints?: HardConstraintsInput;
  },
  options: { onlyUnsetDueDates?: boolean; respectTargetDate?: boolean } = {},
): Extract<AgentOperation, { kind: "CREATE_GOAL_TREE" }> {
  const rawActions = op.actions ?? [];
  if (rawActions.length === 0) return op;

  const onlyUnset = options.onlyUnsetDueDates ?? true;
  const respectTarget = options.respectTargetDate ?? true;
  if (onlyUnset && rawActions.every((a) => Boolean(a.dueDate))) {
    return op;
  }

  const effectiveBusy = mergeEffectiveBusyWindows(ctx.capacity.busyWindows, ctx.hardConstraints);
  const horizonSpan = op.goal.targetDate
    ? Math.max(14, Math.min(28, diffDaysISO(ctx.today, op.goal.targetDate) + 1))
    : 21;

  const sim = simulateScheduleAndWorkload(
    ctx.actions,
    ctx.schedules,
    {
      dailyCapacityMinutes: ctx.capacity.dailyCapacityMinutes,
      workStartHour: ctx.capacity.workStartHour,
      workEndHour: ctx.capacity.workEndHour,
      maxContinuousMinutes: ctx.capacity.maxContinuousMinutes,
      bufferMinutes: ctx.capacity.bufferMinutes,
      busyWindows: effectiveBusy,
      horizonDays: horizonSpan,
      timeZone: ctx.timeZone,
    },
    ctx.today,
  );

  const capLimit = Math.min(
    Math.round(ctx.capacity.dailyCapacityMinutes * 0.85),
    ctx.hardConstraints?.maxDailyMinutes ?? ctx.capacity.dailyCapacityMinutes,
  );
  const maxCont = ctx.hardConstraints?.maxContinuousMinutes;
  const dailyLoad = new Map<string, number>();
  for (const d of sim.dailyLoads) {
    dailyLoad.set(d.date, d.totalLoadMinutes);
  }

  const targetCapDate =
    respectTarget && op.goal.targetDate && op.goal.targetDate >= ctx.today
      ? op.goal.targetDate
      : null;

  const candidateDays = sim.dailyLoads
    .map((d) => d.date)
    .filter((d) => d >= addDaysISO(ctx.today, 1) || sim.dailyLoads.length <= 1)
    .filter((d) => !targetCapDate || d <= targetCapDate);
  if (candidateDays.length === 0) {
    candidateDays.push(ctx.today);
  }

  // Reserve existing due dates first
  for (const act of rawActions) {
    if (act.dueDate && dailyLoad.has(act.dueDate)) {
      dailyLoad.set(act.dueDate, (dailyLoad.get(act.dueDate) ?? 0) + (act.estimatedDurationMinutes ?? 45));
    }
  }

  let dayCursor = 0;
  const pacedActions = rawActions.map((act) => {
    const dur = !onlyUnset && maxCont
      ? Math.min(maxCont, act.estimatedDurationMinutes ?? 45)
      : (act.estimatedDurationMinutes ?? 45);

    if (onlyUnset && act.dueDate) {
      return { ...act, estimatedDurationMinutes: dur };
    }

    let chosenDate: string | null = null;
    for (let step = 0; step < candidateDays.length; step++) {
      const idx = (dayCursor + step) % candidateDays.length;
      const day = candidateDays[idx];
      const used = dailyLoad.get(day) ?? 0;
      if (used + dur <= capLimit) {
        chosenDate = day;
        dailyLoad.set(day, used + dur);
        dayCursor = (idx + 1) % candidateDays.length;
        break;
      }
    }

    if (!chosenDate) {
      // Pick lightest candidate day
      chosenDate = [...candidateDays].sort((a, b) => (dailyLoad.get(a) ?? 0) - (dailyLoad.get(b) ?? 0))[0] ?? ctx.today;
      dailyLoad.set(chosenDate, (dailyLoad.get(chosenDate) ?? 0) + dur);
    }

    return {
      ...act,
      dueDate: chosenDate,
      estimatedDurationMinutes: dur,
    };
  });

  return {
    ...op,
    actions: pacedActions,
  };
}

/**
 * SSOT evaluation core shared by both read-only `simulate_changes` and pre-write `evaluateOperationBatch`.
 * Checks workspace ownership, schedule collisions, intra-batch overlaps, busyWindows, daily/streak overload,
 * deadline violations, and extracted/declared hardConstraints.
 */
export function evaluatePlannedOperations(
  operations: AgentOperation[],
  evalCtx: EvaluatePlannedOperationsContext,
): PlannedOperationsEvaluation {
  const vi = evalCtx.lang === "vi";
  const tz = normalizeTimezone(evalCtx.timeZone);
  const validationErrors: string[] = [];
  const reasons: string[] = [];
  const warnings: string[] = [];
  const preview: AgentPreviewItem[] = [];
  const deadlineViolations: string[] = [];
  const hardConstraintViolations: HardConstraintViolation[] = [];

  const goalMap = new Map(evalCtx.goals.map((g) => [g.id, g]));
  const projectMap = new Map(evalCtx.projects.map((p) => [p.id, p]));
  const milestoneMap = new Map(evalCtx.milestones.map((m) => [m.id, m]));
  const actionMap = new Map(evalCtx.actions.map((a) => [a.id, a]));
  const scheduleMap = new Map(evalCtx.schedules.map((s) => [s.id, s]));

  // Pace unset starter action dates in CREATE_GOAL_TREE without mutating input array
  const effectiveOps: AgentOperation[] = operations.map((op) => {
    if (op.kind !== "CREATE_GOAL_TREE") return op;
    return paceGoalTreeActions(
      op,
      {
        today: evalCtx.today,
        timeZone: tz,
        capacity: evalCtx.capacity,
        actions: evalCtx.actions,
        schedules: evalCtx.schedules,
        hardConstraints: evalCtx.hardConstraints,
      },
      { onlyUnsetDueDates: true, respectTargetDate: true },
    );
  });

  let hasDelete = false;
  let hasCommittedMemory = false;
  let hasPlanTree = false;
  let hasUrgentScheduleChange = false;
  let hasNonMemoryMutation = false;
  let mutationCount = 0;

  const hypothetical: HypotheticalScheduleChanges = {
    addSchedules: [],
    moveSchedules: [],
    removeScheduleIds: [],
    shiftDueDates: [],
    newActions: [],
  };

  interface PlannedBlockCheck {
    opIndex: number;
    title: string;
    date: string;
    startMin: number;
    endMin: number;
    durationMinutes: number;
    priority: ActionPriority;
    actionDueDate?: string | null;
    projectDeadline?: string | null;
    goalTargetDate?: string | null;
    actionId?: string;
    goalId?: string | null;
    projectId?: string | null;
  }

  interface PlannedDateCheck {
    opIndex: number;
    title: string;
    date: string;
    targetId?: string;
    projectDeadline?: string | null;
    goalTargetDate?: string | null;
  }

  const plannedBlocks: PlannedBlockCheck[] = [];
  const plannedDates: PlannedDateCheck[] = [];
  const addedDailyMinutes = new Map<string, number>();
  const addDayMin = (date: string, mins: number) => {
    addedDailyMinutes.set(date, (addedDailyMinutes.get(date) ?? 0) + mins);
  };

  const resolveParentBounds = (act?: Action) => {
    if (!act) return { projectDeadline: null, goalTargetDate: null };
    const proj = act.projectId ? projectMap.get(act.projectId) : undefined;
    const goal = act.goalId
      ? goalMap.get(act.goalId)
      : proj?.goalId
        ? goalMap.get(proj.goalId)
        : undefined;
    return {
      projectDeadline: proj?.deadline ?? null,
      goalTargetDate: goal?.targetDate ?? null,
    };
  };

  for (let opIdx = 0; opIdx < effectiveOps.length; opIdx++) {
    const op = effectiveOps[opIdx];
    if (op.kind !== "SAVE_THINKING_RECORD" && op.kind !== "RECORD_CAPACITY_FEEDBACK") {
      hasNonMemoryMutation = true;
    }

    if (op.kind === "CREATE_GOAL_TREE") {
      hasPlanTree = true;
      mutationCount += 1 + (op.actions?.length ?? 0) + (op.milestones?.length ?? 0);
      preview.push({
        actionLabel: vi ? "Tạo kế hoạch" : "Create plan",
        targetTitle: op.goal.title,
        impact: vi
          ? `${op.milestones?.length ?? 0} cột mốc, ${op.actions?.length ?? 0} hành động, ${op.measurements?.length ?? 0} KPI`
          : `${op.milestones?.length ?? 0} milestone(s), ${op.actions?.length ?? 0} action(s)`,
        opIndex: opIdx,
        subItemType: "goal",
      });
      if (op.goal.targetDate) {
        plannedDates.push({ opIndex: opIdx, title: op.goal.title, date: op.goal.targetDate });
      }
      if (op.project?.deadline) {
        plannedDates.push({
          opIndex: opIdx,
          title: op.project.name,
          date: op.project.deadline,
          goalTargetDate: op.goal.targetDate ?? null,
        });
      }
      for (const m of op.milestones ?? []) {
        if (m.targetDate) {
          plannedDates.push({
            opIndex: opIdx,
            title: m.title,
            date: m.targetDate,
            projectDeadline: op.project?.deadline ?? null,
            goalTargetDate: op.goal.targetDate ?? null,
          });
        }
      }
      for (const act of op.actions ?? []) {
        const dur = act.estimatedDurationMinutes ?? 45;
        hypothetical.newActions!.push({
          title: act.title,
          priority: act.priority ?? "MEDIUM",
          dueDate: act.dueDate ?? null,
          estimatedDurationMinutes: dur,
        });
        if (act.dueDate) {
          addDayMin(act.dueDate, dur);
          plannedDates.push({
            opIndex: opIdx,
            title: act.title,
            date: act.dueDate,
            projectDeadline: op.project?.deadline ?? null,
            goalTargetDate: op.goal.targetDate ?? null,
          });
        }
        if (
          evalCtx.hardConstraints?.maxContinuousMinutes !== undefined &&
          dur > evalCtx.hardConstraints.maxContinuousMinutes
        ) {
          hardConstraintViolations.push({
            kind: "MAX_CONTINUOUS",
            operationIndex: opIdx,
            targetTitle: act.title,
            date: act.dueDate ?? undefined,
            message: vi
              ? `Công việc "${act.title}" (${dur}p) vượt giới hạn liên tục ${evalCtx.hardConstraints.maxContinuousMinutes}p.`
              : `Action "${act.title}" (${dur}m) exceeds ${evalCtx.hardConstraints.maxContinuousMinutes}m continuous limit.`,
          });
        }
      }
    } else if (op.kind === "CREATE_ENTITY") {
      mutationCount++;
      const title = String(op.data.title ?? op.data.name ?? op.data.label ?? op.entityType);
      preview.push({ actionLabel: vi ? "Tạo mới" : "Create", targetTitle: title, opIndex: opIdx });
      if (op.entityType === "action") {
        const dueDate = optDateStr(op.data.dueDate) ?? null;
        const dur = optNumber(op.data.estimatedDurationMinutes, 10, 240) ?? 45;
        hypothetical.newActions!.push({
          title,
          priority: optPriority(op.data.priority) ?? "MEDIUM",
          dueDate,
          estimatedDurationMinutes: dur,
        });
        if (dueDate) {
          addDayMin(dueDate, dur);
          plannedDates.push({ opIndex: opIdx, title, date: dueDate });
        }
        if (
          evalCtx.hardConstraints?.maxContinuousMinutes !== undefined &&
          dur > evalCtx.hardConstraints.maxContinuousMinutes
        ) {
          hardConstraintViolations.push({
            kind: "MAX_CONTINUOUS",
            operationIndex: opIdx,
            targetTitle: title,
            date: dueDate ?? undefined,
            message: vi
              ? `Công việc "${title}" (${dur}p) vượt giới hạn liên tục ${evalCtx.hardConstraints.maxContinuousMinutes}p.`
              : `Action "${title}" (${dur}m) exceeds ${evalCtx.hardConstraints.maxContinuousMinutes}m continuous limit.`,
          });
        }
      }
    } else if (op.kind === "UPDATE_ENTITY") {
      mutationCount++;
      const exists =
        (op.entityType === "goal" && goalMap.has(op.id)) ||
        (op.entityType === "project" && projectMap.has(op.id)) ||
        (op.entityType === "milestone" && milestoneMap.has(op.id)) ||
        (op.entityType === "action" && actionMap.has(op.id)) ||
        op.entityType === "measurement";
      if (!exists) {
        validationErrors.push(`Target ${op.entityType} id "${op.id}" not found in workspace.`);
      } else {
        const title =
          op.entityType === "goal"
            ? goalMap.get(op.id)!.title
            : op.entityType === "project"
              ? projectMap.get(op.id)!.name
              : op.entityType === "milestone"
                ? milestoneMap.get(op.id)!.title
                : op.entityType === "action"
                  ? actionMap.get(op.id)!.title
                  : op.id;
        preview.push({ actionLabel: vi ? "Cập nhật" : "Update", targetTitle: title, opIndex: opIdx });
        if (op.entityType === "action" && typeof op.patch.dueDate === "string") {
          hypothetical.shiftDueDates!.push({ actionId: op.id, toDate: op.patch.dueDate });
          const act = actionMap.get(op.id);
          const bounds = resolveParentBounds(act);
          plannedDates.push({
            opIndex: opIdx,
            title,
            date: op.patch.dueDate,
            targetId: op.id,
            ...bounds,
          });
        }
      }
    } else if (op.kind === "DELETE_ENTITY") {
      hasDelete = true;
      mutationCount++;
      const exists =
        (op.entityType === "goal" && goalMap.has(op.id)) ||
        (op.entityType === "project" && projectMap.has(op.id)) ||
        (op.entityType === "milestone" && milestoneMap.has(op.id)) ||
        (op.entityType === "action" && actionMap.has(op.id)) ||
        op.entityType === "measurement";
      if (!exists) {
        validationErrors.push(`Target ${op.entityType} id "${op.id}" not found in workspace.`);
      } else {
        const title =
          op.entityType === "goal"
            ? goalMap.get(op.id)!.title
            : op.entityType === "project"
              ? projectMap.get(op.id)!.name
              : op.entityType === "milestone"
                ? milestoneMap.get(op.id)!.title
                : op.entityType === "action"
                  ? actionMap.get(op.id)!.title
                  : op.id;
        preview.push({
          actionLabel: vi ? "Xóa / Lưu trữ" : "Delete / Archive",
          targetTitle: title,
          impact: op.reason,
          opIndex: opIdx,
        });
      }
    } else if (op.kind === "COMPLETE_ACTION" || op.kind === "REOPEN_ACTION") {
      mutationCount++;
      const act = actionMap.get(op.actionId);
      if (!act) validationErrors.push(`Action "${op.actionId}" not found.`);
      else {
        preview.push({
          actionLabel: op.kind === "COMPLETE_ACTION" ? (vi ? "Hoàn thành" : "Complete") : (vi ? "Mở lại" : "Reopen"),
          targetTitle: act.title,
          opIndex: opIdx,
        });
      }
    } else if (op.kind === "SCHEDULE_ACTION") {
      mutationCount++;
      const act = actionMap.get(op.actionId);
      if (!act) {
        validationErrors.push(`Action "${op.actionId}" not found.`);
      } else {
        const startAt = localDateTimeToISO(op.date, op.startHour, op.startMinute ?? 0, tz);
        const endAt = computeLocalEndISO(op.date, op.startHour, op.startMinute ?? 0, op.durationMinutes, tz);
        hypothetical.addSchedules!.push({
          actionId: act.id,
          title: act.title,
          startAt,
          endAt,
          priority: act.priority,
        });
        preview.push({
          actionLabel: vi ? "Xếp lịch" : "Schedule",
          targetTitle: act.title,
          impact: formatHourRange(startAt, endAt, tz),
          opIndex: opIdx,
        });
        const startMin = op.startHour * 60 + (op.startMinute ?? 0);
        const bounds = resolveParentBounds(act);
        plannedBlocks.push({
          opIndex: opIdx,
          title: act.title,
          date: op.date,
          startMin,
          endMin: startMin + op.durationMinutes,
          durationMinutes: op.durationMinutes,
          priority: act.priority,
          actionDueDate: act.dueDate,
          actionId: act.id,
          goalId: act.goalId,
          projectId: act.projectId,
          ...bounds,
        });
        addDayMin(op.date, op.durationMinutes);
        plannedDates.push({
          opIndex: opIdx,
          title: act.title,
          date: op.date,
          targetId: act.id,
          ...bounds,
        });
      }
    } else if (op.kind === "CREATE_SCHEDULED_EVENT") {
      mutationCount++;
      const startAt = localDateTimeToISO(op.date, op.startHour, op.startMinute ?? 0, tz);
      const endAt = computeLocalEndISO(op.date, op.startHour, op.startMinute ?? 0, op.durationMinutes, tz);
      hypothetical.addSchedules!.push({
        title: op.title,
        startAt,
        endAt,
        priority: op.priority,
      });
      preview.push({
        actionLabel: vi ? "Thêm lịch" : "Add event",
        targetTitle: op.title,
        impact: formatHourRange(startAt, endAt, tz),
        opIndex: opIdx,
      });
      const startMin = op.startHour * 60 + (op.startMinute ?? 0);
      plannedBlocks.push({
        opIndex: opIdx,
        title: op.title,
        date: op.date,
        startMin,
        endMin: startMin + op.durationMinutes,
        durationMinutes: op.durationMinutes,
        priority: op.priority,
      });
      addDayMin(op.date, op.durationMinutes);
      plannedDates.push({ opIndex: opIdx, title: op.title, date: op.date });
    } else if (op.kind === "MOVE_SCHEDULE") {
      mutationCount++;
      const sched = scheduleMap.get(op.scheduleId);
      if (!sched) {
        validationErrors.push(`Schedule "${op.scheduleId}" not found.`);
      } else {
        const act = actionMap.get(sched.actionId);
        if (act && (act.priority === "URGENT" || act.priority === "HIGH")) {
          hasUrgentScheduleChange = true;
        }
        hypothetical.moveSchedules!.push({
          scheduleId: op.scheduleId,
          toStartAt: op.toStartAt,
          toEndAt: op.toEndAt,
        });
        preview.push({
          actionLabel: vi ? "Dời lịch" : "Move schedule",
          targetTitle: op.actionTitle,
          impact: `${formatHourRange(op.fromStartAt, op.fromEndAt, tz)} → ${formatHourRange(op.toStartAt, op.toEndAt, tz)}`,
          opIndex: opIdx,
        });
        const toDate = formatDateInTimezone(new Date(op.toStartAt), tz);
        const startMin = minuteOfDayInTimezone(op.toStartAt, tz);
        const dur = Math.max(15, Math.round((Date.parse(op.toEndAt) - Date.parse(op.toStartAt)) / 60000));
        const bounds = resolveParentBounds(act);
        plannedBlocks.push({
          opIndex: opIdx,
          title: op.actionTitle,
          date: toDate,
          startMin,
          endMin: startMin + dur,
          durationMinutes: dur,
          priority: act?.priority ?? "MEDIUM",
          actionDueDate: act?.dueDate,
          actionId: act?.id,
          goalId: act?.goalId,
          projectId: act?.projectId,
          ...bounds,
        });
        addDayMin(toDate, dur);
        plannedDates.push({
          opIndex: opIdx,
          title: op.actionTitle,
          date: toDate,
          targetId: act?.id,
          ...bounds,
        });
      }
    } else if (op.kind === "REMOVE_SCHEDULE") {
      mutationCount++;
      if (!scheduleMap.has(op.scheduleId)) {
        validationErrors.push(`Schedule "${op.scheduleId}" not found.`);
      } else {
        hypothetical.removeScheduleIds!.push(op.scheduleId);
        preview.push({ actionLabel: vi ? "Gỡ khỏi lịch" : "Remove schedule", targetTitle: op.scheduleId, opIndex: opIdx });
      }
    } else if (op.kind === "SHIFT_DUE_DATE") {
      mutationCount++;
      const act = actionMap.get(op.actionId);
      if (!act) {
        validationErrors.push(`Action "${op.actionId}" not found.`);
      } else {
        if (act.priority === "URGENT" || act.priority === "HIGH") {
          hasUrgentScheduleChange = true;
        }
        hypothetical.shiftDueDates!.push({ actionId: op.actionId, toDate: op.toDueDate });
        preview.push({
          actionLabel: vi ? "Đổi hạn" : "Shift due date",
          targetTitle: op.actionTitle,
          impact: `${op.fromDueDate ?? "—"} → ${op.toDueDate}`,
          opIndex: opIdx,
        });
        const bounds = resolveParentBounds(act);
        plannedDates.push({
          opIndex: opIdx,
          title: op.actionTitle,
          date: op.toDueDate,
          targetId: act.id,
          ...bounds,
        });
      }
    } else if (op.kind === "SPLIT_ACTION") {
      mutationCount += op.parts.length;
      const act = actionMap.get(op.actionId);
      if (!act) validationErrors.push(`Action "${op.actionId}" not found.`);
      else {
        preview.push({
          actionLabel: vi ? "Chia nhỏ việc" : "Split action",
          targetTitle: act.title,
          impact: `${op.parts.length} phần`,
          opIndex: opIdx,
        });
      }
    } else if (op.kind === "SAVE_THINKING_RECORD") {
      if (op.impactLevel === "COMMITTED") {
        hasCommittedMemory = true;
        preview.push({
          actionLabel: vi ? "Lưu quyết định/bối cảnh chính thức" : "Confirm decision/context",
          targetTitle: op.title,
          impact: op.summary.slice(0, 120),
          opIndex: opIdx,
        });
      }
    }
  }

  if (validationErrors.length > 0) {
    return {
      valid: false,
      validationErrors,
      riskLevel: "HIGH",
      requiresConfirmation: false,
      reasons: validationErrors,
      warnings: [],
      preview,
      primaryLabel: vi ? "Xác nhận" : "Confirm",
      primaryOperations: effectiveOps,
      conflicts: [],
      overloadedDays: [],
      streakOverloadDays: [],
      deadlineViolations: [],
      hardConstraintViolations: [],
      overloadDeficitMinutes: 0,
      hasOverload: false,
      hasConflicts: false,
      hasRepairableConflicts: false,
    };
  }

  const effectiveBusyWindows = mergeEffectiveBusyWindows(evalCtx.capacity.busyWindows, evalCtx.hardConstraints);
  const effectiveMaxContinuous = Math.min(
    evalCtx.capacity.maxContinuousMinutes,
    evalCtx.hardConstraints?.maxContinuousMinutes ?? evalCtx.capacity.maxContinuousMinutes,
  );
  const effectiveDailyCapacity = Math.min(
    evalCtx.capacity.dailyCapacityMinutes,
    evalCtx.hardConstraints?.maxDailyMinutes ?? evalCtx.capacity.dailyCapacityMinutes,
  );

  // Run dry-run simulation against real calibrated capacity + hard constraints
  const sim = simulateScheduleAndWorkload(
    evalCtx.actions,
    evalCtx.schedules,
    {
      dailyCapacityMinutes: effectiveDailyCapacity,
      workStartHour: evalCtx.capacity.workStartHour,
      workEndHour: evalCtx.capacity.workEndHour,
      maxContinuousMinutes: effectiveMaxContinuous,
      bufferMinutes: evalCtx.capacity.bufferMinutes,
      busyWindows: effectiveBusyWindows,
      horizonDays: evalCtx.horizonDays ?? 14,
      timeZone: tz,
      lang: evalCtx.lang,
    },
    evalCtx.today,
    hypothetical,
  );

  // Check deadline violations (project deadline, goal targetDate)
  for (const blk of plannedBlocks) {
    if (blk.projectDeadline && blk.date > blk.projectDeadline) {
      deadlineViolations.push(
        vi
          ? `Lịch "${blk.title}" (${blk.date}) vượt quá deadline dự án (${blk.projectDeadline}).`
          : `Schedule for "${blk.title}" (${blk.date}) exceeds project deadline (${blk.projectDeadline}).`,
      );
    }
    if (blk.goalTargetDate && blk.date > blk.goalTargetDate) {
      deadlineViolations.push(
        vi
          ? `Lịch "${blk.title}" (${blk.date}) vượt quá ngày đích mục tiêu (${blk.goalTargetDate}).`
          : `Schedule for "${blk.title}" (${blk.date}) exceeds goal target date (${blk.goalTargetDate}).`,
      );
    }
  }
  for (const pd of plannedDates) {
    if (pd.projectDeadline && pd.date > pd.projectDeadline) {
      deadlineViolations.push(
        vi
          ? `"${pd.title}" (${pd.date}) vượt deadline dự án (${pd.projectDeadline}).`
          : `"${pd.title}" (${pd.date}) exceeds project deadline (${pd.projectDeadline}).`,
      );
    }
    if (pd.goalTargetDate && pd.date > pd.goalTargetDate) {
      deadlineViolations.push(
        vi
          ? `"${pd.title}" (${pd.date}) vượt ngày đích mục tiêu (${pd.goalTargetDate}).`
          : `"${pd.title}" (${pd.date}) exceeds goal target date (${pd.goalTargetDate}).`,
      );
    }
  }

  // Check hardConstraints (fixedBusySlots, noWorkAfterMinute, noWorkBeforeMinute, maxContinuous, hardDeadlines, maxDailyMinutes)
  const hc = evalCtx.hardConstraints;
  if (hc) {
    for (const blk of plannedBlocks) {
      const dow = weekdayOfDate(blk.date);
      for (const slot of hc.fixedBusySlots ?? []) {
        const matchesDay = slot.date ? slot.date === blk.date : Boolean(slot.daysOfWeek?.includes(dow));
        if (!matchesDay) continue;
        if (slot.startMinute < blk.endMin && slot.endMinute > blk.startMin) {
          hardConstraintViolations.push({
            kind: "FIXED_BUSY_SLOT",
            operationIndex: blk.opIndex,
            targetTitle: blk.title,
            date: blk.date,
            message: vi
              ? `Vi phạm khung bận cố định "${slot.label}" trên "${blk.title}" ngày ${blk.date}.`
              : `Violates fixed busy slot "${slot.label}" for "${blk.title}" on ${blk.date}.`,
          });
        }
      }

      if (hc.noWorkAfterMinute !== undefined && blk.endMin > hc.noWorkAfterMinute) {
        const hh = String(Math.floor(hc.noWorkAfterMinute / 60)).padStart(2, "0");
        const mm = String(hc.noWorkAfterMinute % 60).padStart(2, "0");
        hardConstraintViolations.push({
          kind: "NO_WORK_AFTER",
          operationIndex: blk.opIndex,
          targetTitle: blk.title,
          date: blk.date,
          message: vi
            ? `"${blk.title}" kết thúc quá giờ giới hạn ${hh}:${mm}.`
            : `"${blk.title}" runs past curfew ${hh}:${mm}.`,
        });
      }

      if (hc.noWorkBeforeMinute !== undefined && blk.startMin < hc.noWorkBeforeMinute) {
        const hh = String(Math.floor(hc.noWorkBeforeMinute / 60)).padStart(2, "0");
        const mm = String(hc.noWorkBeforeMinute % 60).padStart(2, "0");
        hardConstraintViolations.push({
          kind: "NO_WORK_BEFORE",
          operationIndex: blk.opIndex,
          targetTitle: blk.title,
          date: blk.date,
          message: vi
            ? `"${blk.title}" bắt đầu trước giờ cho phép ${hh}:${mm}.`
            : `"${blk.title}" starts before allowed hour ${hh}:${mm}.`,
        });
      }

      if (hc.maxContinuousMinutes !== undefined && blk.durationMinutes > hc.maxContinuousMinutes) {
        hardConstraintViolations.push({
          kind: "MAX_CONTINUOUS",
          operationIndex: blk.opIndex,
          targetTitle: blk.title,
          date: blk.date,
          message: vi
            ? `"${blk.title}" dài ${blk.durationMinutes}p, vượt mức liên tục tối đa ${hc.maxContinuousMinutes}p.`
            : `"${blk.title}" (${blk.durationMinutes}m) exceeds ${hc.maxContinuousMinutes}m continuous limit.`,
        });
      }
    }

    if ((hc.hardDeadlines?.length ?? 0) > 0) {
      for (const pd of plannedDates) {
        for (const hd of hc.hardDeadlines!) {
          const matchesTarget =
            (hd.targetId && pd.targetId && hd.targetId === pd.targetId) ||
            scoreTitleMatch(hd.label, pd.title) >= 0.45 ||
            (hc.hardDeadlines!.length === 1 && hasPlanTree);
          if (matchesTarget && pd.date > hd.dueDate) {
            hardConstraintViolations.push({
              kind: "HARD_DEADLINE",
              operationIndex: pd.opIndex,
              targetTitle: pd.title,
              date: pd.date,
              message: vi
                ? `"${pd.title}" (${pd.date}) vi phạm hạn cứng "${hd.label}" (${hd.dueDate}).`
                : `"${pd.title}" (${pd.date}) violates hard deadline "${hd.label}" (${hd.dueDate}).`,
            });
          }
        }
      }
    }

    if (hc.maxDailyMinutes !== undefined) {
      for (const [date, mins] of addedDailyMinutes.entries()) {
        if (mins > hc.maxDailyMinutes) {
          hardConstraintViolations.push({
            kind: "MAX_DAILY_MINUTES",
            date,
            message: vi
              ? `Tổng thời lượng mới ngày ${date} (${mins}p) vượt trần ${hc.maxDailyMinutes}p/ngày.`
              : `Added minutes on ${date} (${mins}m) exceed ${hc.maxDailyMinutes}m/day cap.`,
          });
        }
      }
    }
  }

  const touchesTimeOrPlan =
    hypothetical.addSchedules!.length > 0 ||
    hypothetical.moveSchedules!.length > 0 ||
    hypothetical.shiftDueDates!.length > 0 ||
    hypothetical.newActions!.length > 0;

  const streakOverloadDays = sim.dailyLoads.filter(
    (d) => d.longestStreakMinutes > effectiveMaxContinuous * 1.4,
  );
  const overloadDeficitMinutes = sim.overloadedDays.reduce(
    (sum, d) => sum + Math.max(0, d.totalLoadMinutes - d.capacityMinutes),
    0,
  );
  const hasOverload =
    touchesTimeOrPlan &&
    (sim.overloadedDays.length > 0 || sim.burnoutLevel === "HIGH" || streakOverloadDays.length > 0);
  const hasConflicts = sim.conflicts.length > 0;
  const hasHardViolations = hardConstraintViolations.length > 0;
  const hasDeadlineViolations = deadlineViolations.length > 0;

  if (hasDelete) {
    reasons.push(vi ? "Thao tác có xóa/lưu trữ dữ liệu hiện có." : "Includes deletion/archival of existing items.");
  }
  if (mutationCount > 3 && !hasPlanTree) {
    reasons.push(vi ? `Thay đổi hàng loạt (${mutationCount} mục).` : `Bulk change (${mutationCount} items).`);
  }
  if (hasUrgentScheduleChange) {
    reasons.push(vi ? "Có thay đổi lịch/hạn của việc ưu tiên CAO hoặc KHẨN CẤP." : "Modifies HIGH/URGENT priority deadlines or schedules.");
  }
  if (hasConflicts) {
    const msg = vi
      ? `Trùng lịch với ${sim.conflicts.length} việc đã xếp: ${sim.conflicts.map((c) => c.existingActionTitle).join(", ")}.`
      : `Conflicts with ${sim.conflicts.length} scheduled block(s): ${sim.conflicts.map((c) => c.existingActionTitle).join(", ")}.`;
    reasons.push(msg);
    warnings.push(msg);
  }
  if (hasOverload) {
    const shortageText = overloadDeficitMinutes > 0
      ? vi
        ? ` — thiếu ${formatShortageViEn(overloadDeficitMinutes, true)}`
        : ` — short by ${formatShortageViEn(overloadDeficitMinutes, false)}`
      : "";
    const msg = vi
      ? `Vượt ngưỡng tải (${Math.round((effectiveDailyCapacity / 60) * 10) / 10}h/ngày${shortageText}) ở ${sim.overloadedDays.map((d) => `${d.date} (${Math.round(d.loadRatio * 100)}%)`).join(", ")}.`
      : `Exceeds safe capacity (${Math.round((effectiveDailyCapacity / 60) * 10) / 10}h/day${shortageText}) on ${sim.overloadedDays.map((d) => `${d.date} (${Math.round(d.loadRatio * 100)}%)`).join(", ")}.`;
    reasons.push(msg);
    warnings.push(msg);
  }
  for (const dv of deadlineViolations) {
    reasons.push(dv);
    warnings.push(dv);
  }
  for (const hcv of hardConstraintViolations) {
    reasons.push(hcv.message);
    warnings.push(hcv.message);
  }
  if (hasPlanTree) {
    reasons.push(
      hasOverload
        ? vi
          ? "Kế hoạch mới đang đẩy tải ngày vượt ngưỡng an toàn."
          : "New plan pushes daily load beyond safe capacity."
        : vi
          ? "Khởi tạo cấu trúc kế hoạch mới (Goal/Milestone/Actions) cần bạn duyệt trước khi ghi."
          : "New structured plan creation requires your review before saving.",
    );
  }
  if (hasCommittedMemory) {
    reasons.push(vi ? "Ghi nhận quyết định/ràng buộc chính thức vào bộ nhớ." : "Saves an official decision/constraint to memory.");
  }

  const hasAssumptionsOrAmbiguity =
    hasNonMemoryMutation &&
    ((evalCtx.assumptions?.length ?? 0) > 0 || Boolean(evalCtx.isAmbiguousShort));
  if (hasAssumptionsOrAmbiguity) {
    reasons.push(
      vi
        ? "Đề xuất có giả định tự điền từ yêu cầu ngắn/mơ hồ — cần bạn xem trước khi lưu."
        : "Draft contains assumptions for an underspecified request — review before applying.",
    );
  }

  // Classify Risk
  let riskLevel: "LOW" | "MODERATE" | "HIGH" = "LOW";
  if (
    hasDelete ||
    hasConflicts ||
    hasOverload ||
    hasHardViolations ||
    hasDeadlineViolations ||
    hasUrgentScheduleChange ||
    mutationCount > 3
  ) {
    riskLevel =
      hasDelete || hasOverload || hasConflicts || hasHardViolations || hasDeadlineViolations
        ? "HIGH"
        : "MODERATE";
  } else if (hasPlanTree || hasCommittedMemory || hasAssumptionsOrAmbiguity) {
    riskLevel = "MODERATE";
  }

  const requiresConfirmation = riskLevel !== "LOW";

  // Build lighter / trade-off alternatives whenever overload, conflicts, or constraint violations exist
  let lighterLabel: string | undefined;
  let lighterOperations: AgentOperation[] | undefined;
  const choices: TradeOffChoice[] = [];

  if (requiresConfirmation && (hasOverload || hasConflicts || hasHardViolations || hasDeadlineViolations)) {
    const lighterDays = sim.dailyLoads
      .filter((d) => d.date >= evalCtx.today && d.loadRatio < 0.75)
      .sort((a, b) => a.loadRatio - b.loadRatio);

    if ((lighterDays.length > 0 || hasConflicts || hasHardViolations) && !hasPlanTree) {
      const candidateLighterDates = lighterDays.map((d) => d.date);
      const virtualSchedules: ScheduleEntry[] = [...evalCtx.schedules];
      const nowForSlots =
        evalCtx.today === formatDateInTimezone(new Date(), tz)
          ? new Date()
          : new Date(localDateTimeToISO(evalCtx.today, evalCtx.capacity.workStartHour, 0, tz));
      const slotWorkStart =
        hc?.noWorkBeforeMinute !== undefined
          ? Math.max(evalCtx.capacity.workStartHour, Math.ceil(hc.noWorkBeforeMinute / 60))
          : evalCtx.capacity.workStartHour;
      const slotWorkEnd =
        hc?.noWorkAfterMinute !== undefined
          ? Math.min(evalCtx.capacity.workEndHour, Math.floor(hc.noWorkAfterMinute / 60))
          : evalCtx.capacity.workEndHour;
      const slotSettings = {
        dailyCapacityMinutes: effectiveDailyCapacity,
        workStartHour: Math.min(slotWorkStart, Math.max(5, slotWorkEnd - 1)),
        workEndHour: Math.max(slotWorkEnd, slotWorkStart + 1),
        maxContinuousMinutes: effectiveMaxContinuous,
        bufferMinutes: evalCtx.capacity.bufferMinutes,
        busyWindows: effectiveBusyWindows,
        timeZone: tz,
        now: nowForSlots,
      };

      const pickFreeSlot = (
        durationMinutes: number,
        preferredDays: string[],
        excludeScheduleId?: string,
      ): FreeSlot | null => {
        const searchDays = [...preferredDays];
        for (const day of searchDays) {
          const found = findConflictFreeSlots(evalCtx.actions, virtualSchedules, {
            startDate: day,
            endDate: day,
            durationMinutes,
            settings: slotSettings,
            excludeScheduleId,
            maxResults: 5,
          }).filter((s) => {
            const min = minuteOfDayInTimezone(s.startAt, tz);
            return !isBlockBlockedByHardConstraints(s.date, min, min + durationMinutes, hc).blocked;
          });
          if (found.length > 0) return found[0];
        }
        const fallbackFound = findConflictFreeSlots(evalCtx.actions, virtualSchedules, {
          startDate: evalCtx.today,
          endDate: addDaysISO(evalCtx.today, 13),
          durationMinutes,
          settings: slotSettings,
          excludeScheduleId,
          maxResults: 10,
        }).filter((s) => {
          const min = minuteOfDayInTimezone(s.startAt, tz);
          return !isBlockBlockedByHardConstraints(s.date, min, min + durationMinutes, hc).blocked;
        });
        return fallbackFound[0] ?? null;
      };

      const chosenDates: string[] = [];
      let changedAny = false;
      const spreadOps: AgentOperation[] = effectiveOps.map((op, idx) => {
        const rotatedDays =
          candidateLighterDates.length > 0
            ? [
                ...candidateLighterDates.slice(idx % candidateLighterDates.length),
                ...candidateLighterDates.slice(0, idx % candidateLighterDates.length),
              ]
            : [];
        const fallbackDay = rotatedDays[0] ?? evalCtx.today;

        if (op.kind === "SHIFT_DUE_DATE") {
          if (op.toDueDate !== fallbackDay) changedAny = true;
          chosenDates.push(fallbackDay);
          return { ...op, toDueDate: fallbackDay };
        }
        if (op.kind === "SCHEDULE_ACTION") {
          const dur = Math.min(op.durationMinutes, effectiveMaxContinuous);
          const slot = pickFreeSlot(dur, rotatedDays);
          if (slot) {
            const minOfDay = minuteOfDayInTimezone(slot.startAt, tz);
            virtualSchedules.push({
              id: `virtual-sched-${idx}`,
              actionId: op.actionId,
              dailyPlanId: null,
              startAt: slot.startAt,
              endAt: slot.endAt,
              createdAt: slot.startAt,
              updatedAt: slot.startAt,
            });
            changedAny = true;
            chosenDates.push(slot.date);
            return {
              ...op,
              date: slot.date,
              startHour: Math.floor(minOfDay / 60),
              startMinute: minOfDay % 60,
              durationMinutes: dur,
            };
          }
          return { ...op, date: fallbackDay, durationMinutes: dur };
        }
        if (op.kind === "CREATE_SCHEDULED_EVENT") {
          const dur = Math.min(op.durationMinutes, effectiveMaxContinuous);
          const slot = pickFreeSlot(dur, rotatedDays);
          if (slot) {
            const minOfDay = minuteOfDayInTimezone(slot.startAt, tz);
            virtualSchedules.push({
              id: `virtual-event-${idx}`,
              actionId: `virtual-action-${idx}`,
              dailyPlanId: null,
              startAt: slot.startAt,
              endAt: slot.endAt,
              createdAt: slot.startAt,
              updatedAt: slot.startAt,
            });
            changedAny = true;
            chosenDates.push(slot.date);
            return {
              ...op,
              date: slot.date,
              startHour: Math.floor(minOfDay / 60),
              startMinute: minOfDay % 60,
              durationMinutes: dur,
            };
          }
          return { ...op, date: fallbackDay, durationMinutes: dur };
        }
        if (op.kind === "MOVE_SCHEDULE") {
          const dur = Math.min(
            effectiveMaxContinuous,
            Math.max(15, Math.round((Date.parse(op.toEndAt) - Date.parse(op.toStartAt)) / 60000)),
          );
          const slot = pickFreeSlot(dur, rotatedDays, op.scheduleId);
          if (slot) {
            const existingIdx = virtualSchedules.findIndex((s) => s.id === op.scheduleId);
            if (existingIdx >= 0) {
              virtualSchedules[existingIdx] = {
                ...virtualSchedules[existingIdx],
                startAt: slot.startAt,
                endAt: slot.endAt,
              };
            } else {
              virtualSchedules.push({
                id: op.scheduleId,
                actionId: op.actionId,
                dailyPlanId: null,
                startAt: slot.startAt,
                endAt: slot.endAt,
                createdAt: slot.startAt,
                updatedAt: slot.startAt,
              });
            }
            changedAny = true;
            chosenDates.push(slot.date);
            return { ...op, toStartAt: slot.startAt, toEndAt: slot.endAt };
          }
          const toStartAt = localDateTimeToISO(fallbackDay, slotSettings.workStartHour, 0, tz);
          const toEndAt = computeLocalEndISO(fallbackDay, slotSettings.workStartHour, 0, dur, tz);
          chosenDates.push(fallbackDay);
          return { ...op, toStartAt, toEndAt };
        }
        return op;
      });

      if (candidateLighterDates.length > 0 || changedAny) {
        const displayDates = Array.from(new Set(chosenDates.length > 0 ? chosenDates : candidateLighterDates));
        const firstDisplay = displayDates[0] ?? evalCtx.today;
        lighterLabel = vi
          ? `Dàn đều sang khung trống (${firstDisplay})`
          : `Spread onto free slots (${firstDisplay})`;
        lighterOperations = spreadOps;
        choices.push({
          optionId: "opt-spread",
          label: lighterLabel,
          rationale: vi
            ? "Phân bổ vào khung giờ trống không xung đột trên các ngày thoáng để giữ nhịp bền vững."
            : "Distributes work into conflict-free slots on lighter days to protect recovery.",
          impactSummary: vi
            ? `Xếp vào khung trống an toàn (${displayDates.slice(0, 2).join(", ")}).`
            : `Places into conflict-free slots (${displayDates.slice(0, 2).join(", ")}).`,
          isRecommended: true,
          operations: spreadOps,
        });
      }

      // Add a 3rd choice when multiple ops allow keeping URGENT/HIGH and deferring LOW/MEDIUM
      if (effectiveOps.length >= 2) {
        const deferOps = effectiveOps.filter((op) => {
          if (op.kind === "CREATE_SCHEDULED_EVENT") return op.priority === "URGENT" || op.priority === "HIGH";
          if (op.kind === "SCHEDULE_ACTION" || op.kind === "SHIFT_DUE_DATE") {
            const act = actionMap.get(op.actionId);
            return act?.priority === "URGENT" || act?.priority === "HIGH";
          }
          return true;
        });
        if (deferOps.length > 0 && deferOps.length < effectiveOps.length) {
          choices.push({
            optionId: "opt-keep-high-only",
            label: vi ? "Chỉ giữ việc ưu tiên Cao/Khẩn" : "Keep High/Urgent items only",
            rationale: vi
              ? "Giảm phạm vi ngay lập tức bằng cách tạm gác việc ưu tiên Thấp/Trung bình."
              : "Reduces immediate load by omitting LOW/MEDIUM items.",
            impactSummary: vi
              ? `Giữ ${deferOps.length}/${effectiveOps.length} mục quan trọng nhất.`
              : `Keeps ${deferOps.length}/${effectiveOps.length} highest-priority items.`,
            operations: deferOps,
          });
        }
      }
    } else if (hasPlanTree) {
      const pacedFullOps: AgentOperation[] = effectiveOps.map((op) => {
        if (op.kind !== "CREATE_GOAL_TREE") return op;
        return paceGoalTreeActions(
          op,
          {
            today: evalCtx.today,
            timeZone: tz,
            capacity: evalCtx.capacity,
            actions: evalCtx.actions,
            schedules: evalCtx.schedules,
            hardConstraints: evalCtx.hardConstraints,
          },
          { onlyUnsetDueDates: false, respectTargetDate: false },
        );
      });

      const lighterPlanOps: AgentOperation[] = effectiveOps.map((op) => {
        if (op.kind !== "CREATE_GOAL_TREE") return op;
        const reduced: Extract<AgentOperation, { kind: "CREATE_GOAL_TREE" }> = {
          ...op,
          goal: {
            ...op.goal,
            targetDate: op.goal.targetDate ? addDaysISO(op.goal.targetDate, 30) : null,
          },
          actions: (op.actions ?? []).slice(0, 3).map((a) => ({
            ...a,
            dueDate: null,
            estimatedDurationMinutes: Math.min(45, effectiveMaxContinuous, a.estimatedDurationMinutes ?? 45),
          })),
        };
        return paceGoalTreeActions(
          reduced,
          {
            today: evalCtx.today,
            timeZone: tz,
            capacity: evalCtx.capacity,
            actions: evalCtx.actions,
            schedules: evalCtx.schedules,
            hardConstraints: evalCtx.hardConstraints,
          },
          { onlyUnsetDueDates: false, respectTargetDate: false },
        );
      });

      lighterLabel = vi ? "Tạo lộ trình giảm tải (giãn nhịp & rút gọn bước đầu)" : "Create lighter-paced plan";
      lighterOperations = lighterPlanOps;
      choices.push({
        optionId: "opt-lighter-plan",
        label: lighterLabel,
        rationale: vi
          ? "Giảm khối lượng mỗi phiên và giãn mốc để vừa với sức chứa thực tế."
          : "Reduces session load and extends timeline to fit calibrated capacity.",
        impactSummary: vi ? "Giữ tải ngày trong vùng xanh." : "Keeps daily load within healthy bounds.",
        isRecommended: true,
        operations: lighterPlanOps,
      });
      choices.push({
        optionId: "opt-paced-plan",
        label: vi ? "Giữ đủ việc nhưng rải đều nhiều ngày" : "Keep all actions & spread across days",
        rationale: vi
          ? "Giữ nguyên phạm vi đầu việc nhưng tự động rải ngày thực hiện theo quỹ giờ từng ngày."
          : "Keeps full scope while pacing due dates across capacity-safe days.",
        impactSummary: vi ? "Không mất đầu việc, tránh dồn quá tải 1 ngày." : "Preserves scope while avoiding single-day overload.",
        operations: pacedFullOps,
      });
    }

    choices.unshift({
      optionId: "opt-primary",
      label: hasPlanTree
        ? vi ? "Áp dụng kế hoạch đề xuất" : "Apply proposed plan"
        : vi ? "Vẫn thực hiện theo yêu cầu gốc" : "Proceed as requested",
      rationale: vi ? "Thực hiện đúng theo phương án chính." : "Execute primary option.",
      impactSummary: warnings[0] ?? (vi ? "Thay đổi trực tiếp dữ liệu." : "Applies changes directly."),
      isRecommended: choices.length === 0,
      operations: effectiveOps,
    });
  }

  const primaryLabel = hasDelete
    ? vi ? "Xác nhận xóa / lưu trữ" : "Confirm delete / archive"
    : hasPlanTree
      ? vi ? "Duyệt & Tạo kế hoạch" : "Approve & Create Plan"
      : hasCommittedMemory && mutationCount === 0
        ? vi ? "Xác nhận lưu quyết định" : "Confirm decision"
        : vi ? "Áp dụng thay đổi" : "Apply changes";

  const hasRepairableConflicts =
    hasConflicts ||
    hardConstraintViolations.some(
      (v) =>
        v.kind === "FIXED_BUSY_SLOT" ||
        v.kind === "NO_WORK_AFTER" ||
        v.kind === "NO_WORK_BEFORE",
    );

  return {
    valid: true,
    validationErrors: [],
    riskLevel,
    requiresConfirmation,
    reasons,
    warnings,
    preview,
    primaryLabel,
    primaryOperations: effectiveOps,
    lighterLabel,
    lighterOperations,
    choices: choices.length > 0 ? choices : undefined,
    simulation: sim,
    conflicts: sim.conflicts,
    overloadedDays: sim.overloadedDays,
    streakOverloadDays,
    deadlineViolations,
    hardConstraintViolations,
    overloadDeficitMinutes,
    hasOverload,
    hasConflicts,
    hasRepairableConflicts,
  };
}

/**
 * Deterministic server-side safety evaluation:
 * Delegates directly to SSOT `evaluatePlannedOperations`.
 */
export async function evaluateOperationBatch(
  container: ApplicationContainer,
  user: AuthenticatedUserContext,
  operations: AgentOperation[],
  options: EvaluatePlannedOperationsContext,
): Promise<PlannedOperationsEvaluation> {
  void container;
  void user;
  return evaluatePlannedOperations(operations, options);
}

/**
 * Filters persisted proposal operations on the server according to user partial-approval selections,
 * while preserving valid SQLite parent-child invariants (e.g. milestones/actions attach to goalId if project is omitted).
 */
export function filterProposalOperations(
  operations: AgentOperation[],
  selection?: {
    selectedOperationIndices?: number[];
    planFilter?: ApproveProposalPlanFilter;
    lang?: "vi" | "en";
  },
): AgentOperation[] {
  const lang = selection?.lang === "en" ? "en" : "vi";
  let filtered = operations;

  if (selection?.selectedOperationIndices !== undefined) {
    const allowedIndices = Array.from(
      new Set(
        selection.selectedOperationIndices.filter(
          (idx): idx is number => Number.isInteger(idx) && idx >= 0 && idx < operations.length,
        ),
      ),
    ).sort((a, b) => a - b);
    filtered = allowedIndices.map((idx) => operations[idx]);
    if (filtered.length === 0) {
      throw new Error(
        lang === "en"
          ? "Select at least one item to apply."
          : "Vui lòng chọn ít nhất 1 mục để áp dụng.",
      );
    }
  }

  const pf = selection?.planFilter;
  if (!pf) return filtered;

  return filtered.map((op) => {
    if (op.kind !== "CREATE_GOAL_TREE") return op;
    const nextMilestones = Array.isArray(pf.milestoneIndices)
      ? (() => {
          const set = new Set(pf.milestoneIndices.filter((i) => Number.isInteger(i) && i >= 0));
          return (op.milestones ?? []).filter((_, idx) => set.has(idx));
        })()
      : op.milestones;
    const nextActions = Array.isArray(pf.actionIndices)
      ? (() => {
          const set = new Set(pf.actionIndices.filter((i) => Number.isInteger(i) && i >= 0));
          return (op.actions ?? []).filter((_, idx) => set.has(idx));
        })()
      : op.actions;
    const nextMeasurements = Array.isArray(pf.measurementIndices)
      ? (() => {
          const set = new Set(pf.measurementIndices.filter((i) => Number.isInteger(i) && i >= 0));
          return (op.measurements ?? []).filter((_, idx) => set.has(idx));
        })()
      : op.measurements;

    return {
      ...op,
      project: pf.includeProject === false ? undefined : op.project,
      milestones: nextMilestones,
      actions: nextActions,
      measurements: nextMeasurements,
    };
  });
}

export function deriveMutatedScopesFromUndo(undo: Partial<UndoRecord> | null | undefined): MutatedScope[] {
  if (!undo) return [];
  const scopes: MutatedScope[] = [];
  if (
    (undo.createdGoalIds?.length ?? 0) > 0 ||
    (undo.updatedGoals?.length ?? 0) > 0 ||
    (undo.archivedGoals?.length ?? 0) > 0
  ) {
    scopes.push("goals");
  }
  if (
    (undo.createdProjectIds?.length ?? 0) > 0 ||
    (undo.updatedProjects?.length ?? 0) > 0 ||
    (undo.archivedProjects?.length ?? 0) > 0
  ) {
    scopes.push("projects");
  }
  if (
    (undo.createdMilestoneIds?.length ?? 0) > 0 ||
    (undo.updatedMilestones?.length ?? 0) > 0 ||
    (undo.deletedMilestones?.length ?? 0) > 0
  ) {
    scopes.push("milestones");
  }
  if (
    (undo.createdActionIds?.length ?? 0) > 0 ||
    (undo.updatedActions?.length ?? 0) > 0 ||
    (undo.archivedActions?.length ?? 0) > 0 ||
    (undo.shiftedActions?.length ?? 0) > 0
  ) {
    scopes.push("actions");
  }
  if (
    (undo.createdScheduleIds?.length ?? 0) > 0 ||
    (undo.movedSchedules?.length ?? 0) > 0 ||
    (undo.removedSchedules?.length ?? 0) > 0
  ) {
    scopes.push("schedules");
  }
  if (
    (undo.createdMeasurementIds?.length ?? 0) > 0 ||
    (undo.updatedMeasurements?.length ?? 0) > 0 ||
    (undo.archivedMeasurements?.length ?? 0) > 0
  ) {
    scopes.push("measurements");
  }
  return scopes;
}

export async function executeAgentOperations(
  container: ApplicationContainer,
  user: AuthenticatedUserContext,
  operations: AgentOperation[],
  lang: "vi" | "en",
  meta?: {
    timeZone?: string;
    sessionId?: string | null;
    proposalId?: string | null;
    agentRepo?: SqliteAgentRepository;
  },
): Promise<{
  items: AgentReceiptItem[];
  undo: UndoRecord;
  receiptId?: string;
  succeededCount: number;
  failedCount: number;
  touchedEntities: Array<{ type: string; id: string; title: string }>;
  mutatedScopes: MutatedScope[];
}> {
  const vi = lang === "vi";
  const tz = normalizeTimezone(meta?.timeZone ?? DEFAULT_TIMEZONE);
  const items: AgentReceiptItem[] = [];
  const undo = emptyUndo();
  const touchedEntities: Array<{ type: string; id: string; title: string }> = [];
  let succeededCount = 0;
  let failedCount = 0;

  const failItem = (label: string, errMsg: string) => {
    failedCount++;
    items.push({ label, success: false, error: errMsg, detail: errMsg });
  };

  for (const op of operations) {
    try {
      if (op.kind === "CREATE_GOAL_TREE") {
        const gRes = await container.goalService.createGoal(user, {
          title: op.goal.title,
          description: op.goal.description,
          category: op.goal.category,
          successCriteria: op.goal.successCriteria,
          targetDate: op.goal.targetDate ?? null,
          priorityTier: op.goal.priorityTier ?? "TIER_1",
        });
        if (!gRes.success) {
          failItem(`${vi ? "Mục tiêu" : "Goal"}: ${op.goal.title}`, gRes.error.message);
          continue;
        }
        succeededCount++;
        undo.createdGoalIds.push(gRes.data.id);
        touchedEntities.push({ type: "goal", id: gRes.data.id, title: gRes.data.title });
        items.push({ label: `${vi ? "Mục tiêu" : "Goal"}: ${gRes.data.title}`, success: true });

        let projectId: string | null = null;
        if (op.project) {
          const pRes = await container.workspaceService.createProject(user, {
            name: op.project.name,
            description: op.project.description,
            goalId: gRes.data.id,
            deadline: op.project.deadline ?? null,
            status: "ACTIVE",
          });
          if (pRes.success) {
            succeededCount++;
            projectId = pRes.data.id;
            undo.createdProjectIds.push(pRes.data.id);
            touchedEntities.push({ type: "project", id: pRes.data.id, title: pRes.data.name });
            items.push({ label: `${vi ? "Dự án" : "Project"}: ${pRes.data.name}`, success: true });
          } else {
            failItem(`${vi ? "Dự án" : "Project"}: ${op.project.name}`, pRes.error.message);
          }
        }

        for (const m of op.milestones ?? []) {
          const mRes = await container.milestoneService.createMilestone(user, {
            ...(projectId ? { projectId } : { goalId: gRes.data.id }),
            title: m.title,
            targetDate: m.targetDate ?? null,
            completionCriteria: m.completionCriteria ?? null,
          });
          if (mRes.success) {
            succeededCount++;
            undo.createdMilestoneIds.push(mRes.data.id);
            touchedEntities.push({ type: "milestone", id: mRes.data.id, title: mRes.data.title });
            items.push({ label: `${vi ? "Cột mốc" : "Milestone"}: ${mRes.data.title}`, detail: m.targetDate ?? undefined, success: true });
          } else {
            failItem(`${vi ? "Cột mốc" : "Milestone"}: ${m.title}`, mRes.error.message);
          }
        }

        for (const kpi of op.measurements ?? []) {
          try {
            const createdKpi = await container.measurementService.createMeasurement(user, {
              goalId: gRes.data.id,
              label: kpi.label,
              valueType: kpi.valueType,
              unit: kpi.valueType === "NUMBER" ? (kpi.unit ?? null) : null,
              targetValue: kpi.targetValue ?? null,
            });
            succeededCount++;
            undo.createdMeasurementIds.push(createdKpi.id);
            items.push({
              label: `KPI: ${createdKpi.label}`,
              detail: kpi.targetValue != null ? `${vi ? "Mục tiêu" : "Target"} ${kpi.targetValue}${kpi.unit ? ` ${kpi.unit}` : ""}` : undefined,
              success: true,
            });
          } catch (err) {
            failItem(`KPI: ${kpi.label}`, err instanceof Error ? err.message : "Invalid measurement");
          }
        }

        for (const act of op.actions ?? []) {
          const aRes = await container.actionService.createAction(user, {
            ...(projectId ? { projectId } : { goalId: gRes.data.id }),
            title: act.title,
            priority: act.priority ?? "MEDIUM",
            dueDate: act.dueDate ?? null,
            scheduledDate: act.dueDate ?? null,
            estimatedDurationMinutes: act.estimatedDurationMinutes ?? 45,
            recurrenceRule: act.recurrenceRule ?? null,
          });
          if (aRes.success) {
            succeededCount++;
            undo.createdActionIds.push(aRes.data.id);
            touchedEntities.push({ type: "action", id: aRes.data.id, title: aRes.data.title });
            items.push({ label: `${vi ? "Việc" : "Action"}: ${aRes.data.title}`, success: true });
          } else {
            failItem(`${vi ? "Việc" : "Action"}: ${act.title}`, aRes.error.message);
          }
        }
      } else if (op.kind === "CREATE_ENTITY") {
        if (op.entityType === "goal") {
          const r = await container.goalService.createGoal(user, {
            title: String(op.data.title ?? ""),
            description: optStr(op.data.description, 1000) ?? undefined,
            category: optStr(op.data.category, 80) ?? undefined,
            successCriteria: optStr(op.data.successCriteria, 500) ?? undefined,
            targetDate: optDateStr(op.data.targetDate) ?? null,
            priorityTier: (op.data.priorityTier as GoalPriorityTier) ?? "TIER_1",
          });
          if (r.success) {
            succeededCount++;
            undo.createdGoalIds.push(r.data.id);
            touchedEntities.push({ type: "goal", id: r.data.id, title: r.data.title });
            items.push({ label: `${vi ? "Tạo mục tiêu" : "Created goal"}: ${r.data.title}`, success: true });
          } else failItem(String(op.data.title ?? "Goal"), r.error.message);
        } else if (op.entityType === "project") {
          const r = await container.workspaceService.createProject(user, {
            name: String(op.data.name ?? op.data.title ?? ""),
            description: optStr(op.data.description, 1000) ?? undefined,
            goalId: optStr(op.data.goalId, 120) ?? null,
            deadline: optDateStr(op.data.deadline) ?? null,
            status: "ACTIVE",
          });
          if (r.success) {
            succeededCount++;
            undo.createdProjectIds.push(r.data.id);
            touchedEntities.push({ type: "project", id: r.data.id, title: r.data.name });
            items.push({ label: `${vi ? "Tạo dự án" : "Created project"}: ${r.data.name}`, success: true });
          } else failItem(String(op.data.name ?? "Project"), r.error.message);
        } else if (op.entityType === "milestone") {
          const r = await container.milestoneService.createMilestone(user, {
            goalId: optStr(op.data.goalId, 120) ?? null,
            projectId: optStr(op.data.projectId, 120) ?? null,
            title: String(op.data.title ?? ""),
            description: optStr(op.data.description, 800) ?? undefined,
            completionCriteria: optStr(op.data.completionCriteria, 500) ?? undefined,
            targetDate: optDateStr(op.data.targetDate) ?? null,
          });
          if (r.success) {
            succeededCount++;
            undo.createdMilestoneIds.push(r.data.id);
            touchedEntities.push({ type: "milestone", id: r.data.id, title: r.data.title });
            items.push({ label: `${vi ? "Tạo cột mốc" : "Created milestone"}: ${r.data.title}`, success: true });
          } else failItem(String(op.data.title ?? "Milestone"), r.error.message);
        } else if (op.entityType === "action") {
          const r = await container.actionService.createAction(user, {
            goalId: optStr(op.data.goalId, 120) ?? null,
            projectId: optStr(op.data.projectId, 120) ?? null,
            title: String(op.data.title ?? ""),
            description: optStr(op.data.description, 1000) ?? undefined,
            priority: optPriority(op.data.priority) ?? "MEDIUM",
            dueDate: optDateStr(op.data.dueDate) ?? null,
            scheduledDate: optDateStr(op.data.scheduledDate ?? op.data.dueDate) ?? null,
            estimatedDurationMinutes: optNumber(op.data.estimatedDurationMinutes, 5, 480) ?? 45,
          });
          if (r.success) {
            succeededCount++;
            undo.createdActionIds.push(r.data.id);
            touchedEntities.push({ type: "action", id: r.data.id, title: r.data.title });
            items.push({ label: `${vi ? "Tạo việc" : "Created action"}: ${r.data.title}`, success: true });
          } else failItem(String(op.data.title ?? "Action"), r.error.message);
        } else if (op.entityType === "measurement") {
          const vt = op.data.valueType === "BOOLEAN" || op.data.valueType === "TEXT" ? op.data.valueType : "NUMBER";
          const created = await container.measurementService.createMeasurement(user, {
            goalId: String(op.data.goalId ?? ""),
            label: String(op.data.label ?? op.data.title ?? ""),
            valueType: vt,
            unit: vt === "NUMBER" ? (optStr(op.data.unit, 40) ?? null) : null,
            targetValue: (op.data.targetValue ?? null) as number | string | boolean | null,
          });
          succeededCount++;
          undo.createdMeasurementIds.push(created.id);
          items.push({ label: `KPI: ${created.label}`, success: true });
        }
      } else if (op.kind === "UPDATE_ENTITY") {
        if (op.entityType === "goal") {
          const prevRes = await container.goalService.getGoal(user, op.id);
          if (!prevRes.success) { failItem(op.id, prevRes.error.message); continue; }
          const r = await container.goalService.updateGoal(user, op.id, op.patch);
          if (r.success) {
            succeededCount++;
            undo.updatedGoals!.push({
              id: op.id,
              prev: {
                title: prevRes.data.title,
                description: prevRes.data.description,
                category: prevRes.data.category,
                successCriteria: prevRes.data.successCriteria,
                targetDate: prevRes.data.targetDate,
                status: prevRes.data.status,
                priorityTier: prevRes.data.priorityTier,
              },
            });
            touchedEntities.push({ type: "goal", id: r.data.id, title: r.data.title });
            items.push({ label: `${vi ? "Cập nhật mục tiêu" : "Updated goal"}: ${r.data.title}`, success: true });
          } else failItem(prevRes.data.title, r.error.message);
        } else if (op.entityType === "project") {
          const prevRes = await container.workspaceService.getProject(user, op.id);
          if (!prevRes.success) { failItem(op.id, prevRes.error.message); continue; }
          const r = await container.workspaceService.updateProject(user, op.id, op.patch);
          if (r.success) {
            succeededCount++;
            undo.updatedProjects!.push({
              id: op.id,
              prev: {
                name: prevRes.data.name,
                description: prevRes.data.description,
                deadline: prevRes.data.deadline,
                status: prevRes.data.status,
              },
            });
            touchedEntities.push({ type: "project", id: r.data.id, title: r.data.name });
            items.push({ label: `${vi ? "Cập nhật dự án" : "Updated project"}: ${r.data.name}`, success: true });
          } else failItem(prevRes.data.name, r.error.message);
        } else if (op.entityType === "milestone") {
          const prevRes = await container.milestoneService.getMilestone(user, op.id);
          if (!prevRes.success) { failItem(op.id, prevRes.error.message); continue; }
          const r = await container.milestoneService.updateMilestone(user, op.id, op.patch);
          if (r.success) {
            succeededCount++;
            undo.updatedMilestones!.push({
              id: op.id,
              prev: {
                title: prevRes.data.title,
                description: prevRes.data.description,
                completionCriteria: prevRes.data.completionCriteria,
                targetDate: prevRes.data.targetDate,
              },
            });
            touchedEntities.push({ type: "milestone", id: r.data.id, title: r.data.title });
            items.push({ label: `${vi ? "Cập nhật cột mốc" : "Updated milestone"}: ${r.data.title}`, success: true });
          } else failItem(prevRes.data.title, r.error.message);
        } else if (op.entityType === "action") {
          const prevRes = await container.actionService.getAction(user, op.id);
          if (!prevRes.success) { failItem(op.id, prevRes.error.message); continue; }
          const patch = { ...op.patch };
          let finalAction = prevRes.data;
          if (typeof patch.status === "string" && ["TODO", "IN_PROGRESS", "COMPLETED", "CANCELLED"].includes(patch.status)) {
            const stRes = await container.actionService.updateActionStatus(user, op.id, patch.status as ActionStatus);
            if (!stRes.success) { failItem(prevRes.data.title, stRes.error.message); continue; }
            finalAction = stRes.data;
            delete patch.status;
          }
          if (Object.keys(patch).length > 0) {
            const upRes = await container.actionService.updateAction(user, op.id, patch);
            if (!upRes.success) { failItem(prevRes.data.title, upRes.error.message); continue; }
            finalAction = upRes.data;
          }
          succeededCount++;
          undo.updatedActions!.push({
            id: op.id,
            prev: {
              title: prevRes.data.title,
              description: prevRes.data.description,
              priority: prevRes.data.priority,
              dueDate: prevRes.data.dueDate,
              scheduledDate: prevRes.data.scheduledDate,
              estimatedDurationMinutes: prevRes.data.estimatedDurationMinutes,
            },
            prevStatus: prevRes.data.status,
          });
          touchedEntities.push({ type: "action", id: finalAction.id, title: finalAction.title });
          items.push({ label: `${vi ? "Cập nhật việc" : "Updated action"}: ${finalAction.title}`, success: true });
        } else if (op.entityType === "measurement") {
          const prev = await container.measurementService.getMeasurement(user, op.id);
          const updated = await container.measurementService.updateMeasurement(user, op.id, op.patch);
          succeededCount++;
          undo.updatedMeasurements!.push({
            id: op.id,
            prev: { label: prev.label, description: prev.description, unit: prev.unit, targetValue: prev.targetValue },
          });
          items.push({ label: `${vi ? "Cập nhật KPI" : "Updated KPI"}: ${updated.label}`, success: true });
        }
      } else if (op.kind === "DELETE_ENTITY") {
        if (op.entityType === "goal") {
          const prevRes = await container.goalService.getGoal(user, op.id);
          if (!prevRes.success) { failItem(op.id, prevRes.error.message); continue; }
          const r = await container.goalService.archiveGoal(user, op.id);
          if (r.success) {
            succeededCount++;
            undo.archivedGoals!.push({ id: op.id, prevStatus: prevRes.data.status });
            items.push({ label: `${vi ? "Đã lưu trữ mục tiêu" : "Archived goal"}: ${prevRes.data.title}`, success: true });
          } else failItem(prevRes.data.title, r.error.message);
        } else if (op.entityType === "project") {
          const prevRes = await container.workspaceService.getProject(user, op.id);
          if (!prevRes.success) { failItem(op.id, prevRes.error.message); continue; }
          const r = await container.workspaceService.archiveProject(user, op.id);
          if (r.success) {
            succeededCount++;
            undo.archivedProjects!.push({ id: op.id, prevStatus: prevRes.data.status });
            items.push({ label: `${vi ? "Đã lưu trữ dự án" : "Archived project"}: ${prevRes.data.name}`, success: true });
          } else failItem(prevRes.data.name, r.error.message);
        } else if (op.entityType === "action") {
          const prevRes = await container.actionService.getAction(user, op.id);
          if (!prevRes.success) { failItem(op.id, prevRes.error.message); continue; }
          const r = await container.actionService.archiveAction(user, op.id);
          if (r.success) {
            succeededCount++;
            undo.archivedActions!.push({ id: op.id });
            items.push({ label: `${vi ? "Đã xóa việc" : "Archived action"}: ${prevRes.data.title}`, success: true });
          } else failItem(prevRes.data.title, r.error.message);
        } else if (op.entityType === "milestone") {
          const prevRes = await container.milestoneService.getMilestone(user, op.id);
          if (!prevRes.success) { failItem(op.id, prevRes.error.message); continue; }
          const r = await container.milestoneService.deleteMilestone(user, op.id);
          if (r.success) {
            succeededCount++;
            undo.deletedMilestones!.push({
              goalId: prevRes.data.goalId,
              projectId: prevRes.data.projectId,
              title: prevRes.data.title,
              description: prevRes.data.description,
              completionCriteria: prevRes.data.completionCriteria,
              targetDate: prevRes.data.targetDate,
            });
            items.push({ label: `${vi ? "Đã xóa cột mốc" : "Deleted milestone"}: ${prevRes.data.title}`, success: true });
          } else failItem(prevRes.data.title, r.error.message);
        } else if (op.entityType === "measurement") {
          const prev = await container.measurementService.getMeasurement(user, op.id);
          await container.measurementService.archiveMeasurement(user, op.id);
          succeededCount++;
          undo.archivedMeasurements!.push({ id: op.id });
          items.push({ label: `${vi ? "Đã lưu trữ KPI" : "Archived KPI"}: ${prev.label}`, success: true });
        }
      } else if (op.kind === "COMPLETE_ACTION") {
        const prevRes = await container.actionService.getAction(user, op.actionId);
        if (!prevRes.success) { failItem(op.actionId, prevRes.error.message); continue; }
        const r = await container.actionService.completeAction(user, op.actionId, {
          ...(op.executionNote ? { executionNote: op.executionNote } : {}),
        });
        if (r.success) {
          succeededCount++;
          undo.updatedActions!.push({ id: op.actionId, prev: {}, prevStatus: prevRes.data.status });
          touchedEntities.push({ type: "action", id: r.data.id, title: r.data.title });
          items.push({ label: `${vi ? "Hoàn thành" : "Completed"}: ${r.data.title}`, success: true });
          if (meta?.agentRepo && user.workspaceId) {
            const today = formatDateInTimezone(new Date(), tz);
            const late = prevRes.data.dueDate !== null && prevRes.data.dueDate < today;
            meta.agentRepo.recordSignal({
              userId: user.userId,
              workspaceId: user.workspaceId,
              actionId: r.data.id,
              goalId: r.data.goalId,
              signalType: late ? "COMPLETED_LATE" : "COMPLETED_ON_TIME",
            });
          }
        } else failItem(prevRes.data.title, r.error.message);
      } else if (op.kind === "REOPEN_ACTION") {
        const prevRes = await container.actionService.getAction(user, op.actionId);
        if (!prevRes.success) { failItem(op.actionId, prevRes.error.message); continue; }
        const r = await container.actionService.updateActionStatus(user, op.actionId, "TODO");
        if (r.success) {
          succeededCount++;
          undo.updatedActions!.push({ id: op.actionId, prev: {}, prevStatus: prevRes.data.status });
          items.push({ label: `${vi ? "Mở lại" : "Reopened"}: ${r.data.title}`, success: true });
        } else failItem(prevRes.data.title, r.error.message);
      } else if (op.kind === "SCHEDULE_ACTION") {
        const startAt = localDateTimeToISO(op.date, op.startHour, op.startMinute ?? 0, tz);
        const endAt = computeLocalEndISO(op.date, op.startHour, op.startMinute ?? 0, op.durationMinutes, tz);
        const sched = await container.planningService.createSchedule(user, {
          actionId: op.actionId,
          startAt,
          endAt,
          dailyPlanId: null,
        });
        succeededCount++;
        undo.createdScheduleIds.push(sched.id);
        const act = await container.actionService.getAction(user, op.actionId);
        items.push({
          label: `${vi ? "Đã xếp lịch" : "Scheduled"}: ${act.success ? act.data.title : op.actionId}`,
          detail: formatHourRange(startAt, endAt, tz),
          success: true,
        });
      } else if (op.kind === "CREATE_SCHEDULED_EVENT") {
        const aRes = await container.actionService.createAction(user, {
          title: op.title,
          description: op.description,
          priority: op.priority,
          dueDate: op.date,
          scheduledDate: op.date,
          estimatedDurationMinutes: op.durationMinutes,
        });
        if (!aRes.success) { failItem(op.title, aRes.error.message); continue; }
        undo.createdActionIds.push(aRes.data.id);
        touchedEntities.push({ type: "action", id: aRes.data.id, title: aRes.data.title });

        const startAt = localDateTimeToISO(op.date, op.startHour, op.startMinute ?? 0, tz);
        const endAt = computeLocalEndISO(op.date, op.startHour, op.startMinute ?? 0, op.durationMinutes, tz);
        const sched = await container.planningService.createSchedule(user, {
          actionId: aRes.data.id,
          startAt,
          endAt,
          dailyPlanId: null,
        });
        succeededCount++;
        undo.createdScheduleIds.push(sched.id);
        items.push({
          label: `${vi ? "Đã thêm lịch" : "Scheduled"}: ${op.title}`,
          detail: formatHourRange(startAt, endAt, tz),
          success: true,
        });
      } else if (op.kind === "MOVE_SCHEDULE") {
        await container.planningService.updateSchedule(user, op.scheduleId, {
          startAt: op.toStartAt,
          endAt: op.toEndAt,
          dailyPlanId: null,
        });
        succeededCount++;
        undo.movedSchedules.push({
          scheduleId: op.scheduleId,
          startAt: op.fromStartAt,
          endAt: op.fromEndAt,
        });
        items.push({
          label: `${vi ? "Đã dời lịch" : "Moved"}: ${op.actionTitle}`,
          detail: formatHourRange(op.toStartAt, op.toEndAt, tz),
          success: true,
        });
        if (meta?.agentRepo && user.workspaceId && Date.parse(op.toStartAt) > Date.parse(op.fromStartAt)) {
          meta.agentRepo.recordSignal({
            userId: user.userId,
            workspaceId: user.workspaceId,
            actionId: op.actionId,
            signalType: "POSTPONED",
            metadata: { fromStartAt: op.fromStartAt, toStartAt: op.toStartAt },
          });
        }
      } else if (op.kind === "REMOVE_SCHEDULE") {
        const existing = await container.planningService.getSchedule(user, op.scheduleId);
        await container.planningService.deleteSchedule(user, op.scheduleId);
        succeededCount++;
        undo.removedSchedules!.push({
          actionId: existing.actionId,
          startAt: existing.startAt,
          endAt: existing.endAt,
          dailyPlanId: existing.dailyPlanId,
        });
        items.push({ label: `${vi ? "Đã gỡ lịch" : "Removed schedule"}`, success: true });
      } else if (op.kind === "SHIFT_DUE_DATE") {
        const existing = await container.actionService.getAction(user, op.actionId);
        if (!existing.success) { failItem(op.actionTitle, existing.error.message); continue; }
        const res = await container.actionService.updateAction(user, op.actionId, {
          dueDate: op.toDueDate,
          scheduledDate: op.toDueDate,
        });
        if (res.success) {
          succeededCount++;
          undo.shiftedActions.push({
            actionId: op.actionId,
            dueDate: existing.data.dueDate,
            scheduledDate: existing.data.scheduledDate,
          });
          items.push({
            label: `${vi ? "Cập nhật hạn" : "Updated due date"}: ${op.actionTitle}`,
            detail: `${op.fromDueDate ?? "—"} → ${op.toDueDate}`,
            success: true,
          });
          if (meta?.agentRepo && user.workspaceId && existing.data.dueDate && op.toDueDate > existing.data.dueDate) {
            meta.agentRepo.recordSignal({
              userId: user.userId,
              workspaceId: user.workspaceId,
              actionId: op.actionId,
              goalId: existing.data.goalId,
              signalType: "POSTPONED",
              metadata: { fromDueDate: existing.data.dueDate, toDueDate: op.toDueDate },
            });
          }
        } else failItem(op.actionTitle, res.error.message);
      } else if (op.kind === "SPLIT_ACTION") {
        const origRes = await container.actionService.getAction(user, op.actionId);
        if (!origRes.success) { failItem(op.actionId, origRes.error.message); continue; }
        const orig = origRes.data;
        for (const p of op.parts) {
          const childRes = await container.actionService.createAction(user, {
            ...(orig.projectId ? { projectId: orig.projectId } : orig.goalId ? { goalId: orig.goalId } : {}),
            title: p.title,
            priority: p.priority ?? orig.priority,
            dueDate: p.dueDate ?? orig.dueDate,
            scheduledDate: p.dueDate ?? orig.scheduledDate,
            estimatedDurationMinutes: p.estimatedDurationMinutes,
          });
          if (childRes.success) {
            succeededCount++;
            undo.createdActionIds.push(childRes.data.id);
            items.push({ label: `${vi ? "Tách việc" : "Split"}: ${childRes.data.title}`, success: true });
          } else failItem(p.title, childRes.error.message);
        }
        if (op.archiveOriginal !== false) {
          const archRes = await container.actionService.archiveAction(user, orig.id);
          if (archRes.success) undo.archivedActions!.push({ id: orig.id });
        }
      } else if (op.kind === "SAVE_THINKING_RECORD") {
        if (!meta?.agentRepo || !user.workspaceId) {
          failItem(op.title, "Thinking repository unavailable.");
          continue;
        }
        const status = op.impactLevel === "COMMITTED" ? "CONFIRMED" : "DRAFT_INFERRED";
        const provenance = op.impactLevel === "COMMITTED" ? "USER_CONFIRMED" : "AI_INFERRED";
        const created = meta.agentRepo.createThinkingRecord({
          userId: user.userId,
          workspaceId: user.workspaceId,
          kind: op.recordKind,
          title: op.title,
          summary: op.summary,
          body: op.body,
          provenance,
          status,
          impactLevel: op.impactLevel,
          revisitConditions: op.revisitConditions,
          revisitAfterDate: op.revisitAfterDate ?? null,
          sourceSessionId: meta.sessionId ?? null,
          links: op.links,
        });
        if (op.supersedesRecordId) {
          meta.agentRepo.updateThinkingRecord(user.userId, user.workspaceId, op.supersedesRecordId, {
            status: "SUPERSEDED",
            supersededById: created.id,
          });
        }
        succeededCount++;
        undo.createdThinkingRecordIds!.push(created.id);
        items.push({ label: `${vi ? "Ghi nhớ" : "Saved"}: ${created.title}`, success: true });
      } else if (op.kind === "RECORD_CAPACITY_FEEDBACK") {
        if (meta?.agentRepo && user.workspaceId) {
          meta.agentRepo.recordSignal({
            userId: user.userId,
            workspaceId: user.workspaceId,
            signalType: "USER_LOAD_FEEDBACK",
            metadata: { sentiment: op.sentiment, ...(op.note ? { note: op.note } : {}) },
          });
          succeededCount++;
          items.push({ label: `${vi ? "Cập nhật cảm nhận tải" : "Recorded load feedback"}: ${op.sentiment}`, success: true });
        }
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Operation failed";
      console.error("[AgentOperationError]", op.kind, msg);
      failItem(op.kind, msg);
    }
  }

  let receiptId: string | undefined;
  if (meta?.agentRepo && user.workspaceId && succeededCount > 0) {
    const summary =
      failedCount === 0
        ? vi ? `Đã áp dụng ${succeededCount} thay đổi` : `Applied ${succeededCount} change(s)`
        : vi
          ? `Áp dụng ${succeededCount} mục, ${failedCount} mục thất bại`
          : `Applied ${succeededCount} item(s), ${failedCount} failed`;
    const receipt = meta.agentRepo.createReceipt({
      sessionId: meta.sessionId ?? null,
      proposalId: meta.proposalId ?? null,
      userId: user.userId,
      workspaceId: user.workspaceId,
      summary,
      items,
      undoPayload: undo,
    });
    receiptId = receipt.id;
  }

  const mutatedScopes = deriveMutatedScopesFromUndo(undo);
  return { items, undo, receiptId, succeededCount, failedCount, touchedEntities, mutatedScopes };
}

export async function undoAgentOperations(
  container: ApplicationContainer,
  user: AuthenticatedUserContext,
  undo: UndoRecord,
  agentRepo?: SqliteAgentRepository,
): Promise<number> {
  let reverted = 0;

  for (const id of undo.createdScheduleIds ?? []) {
    try { await container.planningService.deleteSchedule(user, id); reverted++; } catch (e) { console.error("[UndoSchedule]", id, e); }
  }
  for (const m of undo.movedSchedules ?? []) {
    try {
      await container.planningService.updateSchedule(user, m.scheduleId, {
        startAt: m.startAt,
        endAt: m.endAt,
        dailyPlanId: null,
      });
      reverted++;
    } catch (e) { console.error("[UndoMoveSchedule]", m.scheduleId, e); }
  }
  for (const rs of undo.removedSchedules ?? []) {
    try {
      await container.planningService.createSchedule(user, {
        actionId: rs.actionId,
        startAt: rs.startAt,
        endAt: rs.endAt,
        dailyPlanId: rs.dailyPlanId,
      });
      reverted++;
    } catch (e) { console.error("[UndoRemovedSchedule]", rs.actionId, e); }
  }
  for (const s of undo.shiftedActions ?? []) {
    const r = await container.actionService.updateAction(user, s.actionId, {
      dueDate: s.dueDate,
      scheduledDate: s.scheduledDate,
    });
    if (r.success) reverted++;
  }
  for (const ua of undo.updatedActions ?? []) {
    if (ua.prevStatus) {
      const st = await container.actionService.updateActionStatus(user, ua.id, ua.prevStatus);
      if (st.success) reverted++;
    }
    if (Object.keys(ua.prev).length > 0) {
      const r = await container.actionService.updateAction(user, ua.id, {
        title: ua.prev.title,
        description: ua.prev.description,
        priority: ua.prev.priority,
        dueDate: ua.prev.dueDate,
        scheduledDate: ua.prev.scheduledDate,
        estimatedDurationMinutes: ua.prev.estimatedDurationMinutes,
      });
      if (r.success) reverted++;
    }
  }
  for (const aa of undo.archivedActions ?? []) {
    const r = await container.actionService.updateAction(user, aa.id, { archivedAt: null });
    if (r.success) reverted++;
  }
  for (const um of undo.updatedMilestones ?? []) {
    const r = await container.milestoneService.updateMilestone(user, um.id, {
      title: um.prev.title,
      description: um.prev.description,
      completionCriteria: um.prev.completionCriteria,
      targetDate: um.prev.targetDate,
    });
    if (r.success) reverted++;
  }
  for (const dm of undo.deletedMilestones ?? []) {
    const r = await container.milestoneService.createMilestone(user, {
      goalId: dm.goalId,
      projectId: dm.projectId,
      title: dm.title,
      description: dm.description,
      completionCriteria: dm.completionCriteria,
      targetDate: dm.targetDate,
    });
    if (r.success) reverted++;
  }
  for (const up of undo.updatedProjects ?? []) {
    const r = await container.workspaceService.updateProject(user, up.id, {
      name: up.prev.name,
      description: up.prev.description,
      deadline: up.prev.deadline,
      status: up.prev.status,
    });
    if (r.success) reverted++;
  }
  for (const ap of undo.archivedProjects ?? []) {
    const r = await container.workspaceService.updateProject(user, ap.id, { status: ap.prevStatus });
    if (r.success) reverted++;
  }
  for (const ug of undo.updatedGoals ?? []) {
    const r = await container.goalService.updateGoal(user, ug.id, {
      title: ug.prev.title,
      description: ug.prev.description,
      category: ug.prev.category,
      successCriteria: ug.prev.successCriteria,
      targetDate: ug.prev.targetDate,
      status: ug.prev.status,
      priorityTier: ug.prev.priorityTier,
    });
    if (r.success) reverted++;
  }
  for (const ag of undo.archivedGoals ?? []) {
    const r = await container.goalService.updateGoal(user, ag.id, { status: ag.prevStatus });
    if (r.success) reverted++;
  }
  for (const um of undo.updatedMeasurements ?? []) {
    try {
      await container.measurementService.updateMeasurement(user, um.id, {
        label: um.prev.label,
        description: um.prev.description,
        unit: um.prev.unit,
        targetValue: um.prev.targetValue,
      });
      reverted++;
    } catch (e) { console.error("[UndoMeasurement]", um.id, e); }
  }
  for (const am of undo.archivedMeasurements ?? []) {
    try {
      await container.measurementService.unarchiveMeasurement(user, am.id);
      reverted++;
    } catch (e) { console.error("[UndoArchiveMeasurement]", am.id, e); }
  }
  for (const id of undo.createdActionIds ?? []) {
    const r = await container.actionService.deleteAction(user, id);
    if (r.success) reverted++;
  }
  for (const id of undo.createdMilestoneIds ?? []) {
    const r = await container.milestoneService.deleteMilestone(user, id);
    if (r.success) reverted++;
  }
  for (const id of undo.createdMeasurementIds ?? []) {
    try { await container.measurementService.archiveMeasurement(user, id); reverted++; } catch (e) { console.error("[UndoCreateMeasurement]", id, e); }
  }
  for (const id of undo.createdProjectIds ?? []) {
    const r = await container.workspaceService.deleteProject(user, id);
    if (r.success) reverted++;
  }
  for (const id of undo.createdGoalIds ?? []) {
    const r = await container.goalService.deleteGoal(user, id);
    if (r.success) reverted++;
  }
  for (const id of undo.createdThinkingRecordIds ?? []) {
    if (agentRepo && user.workspaceId && agentRepo.deleteThinkingRecord(user.userId, user.workspaceId, id)) {
      reverted++;
    }
  }
  return reverted;
}
