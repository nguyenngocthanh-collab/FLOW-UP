import { describe, expect, it } from "vitest";
import type { Action } from "../../src/modules/action/action.types.ts";
import type { Goal } from "../../src/modules/goal/goal.types.ts";
import type { CalibratedCapacitySnapshot } from "../../src/modules/planning/adaptive-capacity.ts";
import type { ScheduleEntry } from "../../src/modules/planning/planning.types.ts";
import type { Project } from "../../src/modules/workspace/workspace.types.ts";
import { localDateTimeToISO, minuteOfDayInTimezone } from "../../src/modules/planning/timezone-utils.ts";
import {
  evaluatePlannedOperations,
  paceGoalTreeActions,
  type AgentOperation,
} from "../../src/modules/ai-orchestration/agent-operations.ts";
import {
  planScheduleDeterministic,
  rebalanceOverloadDeterministic,
  rescheduleRangeDeterministic,
} from "../../src/modules/ai-orchestration/deterministic-planners.ts";

const TZ = "Asia/Ho_Chi_Minh";
const TODAY = "2026-12-11"; // Friday

function makeCapacity(overrides: Partial<CalibratedCapacitySnapshot> = {}): CalibratedCapacitySnapshot {
  return {
    dailyCapacityMinutes: 360,
    workStartHour: 8,
    workEndHour: 21,
    maxContinuousMinutes: 90,
    bufferMinutes: 15,
    busyWindows: [],
    fatigueSignal: "NONE",
    calibrationReasons: [],
    ...overrides,
  };
}

function makeAction(overrides: Partial<Action> & { id: string; title: string }): Action {
  return {
    workspaceId: "ws-1",
    goalId: null,
    projectId: null,
    title: overrides.title,
    description: null,
    status: "TODO",
    priority: "MEDIUM",
    dueDate: null,
    scheduledDate: null,
    estimatedDurationMinutes: 45,
    recurrenceRule: null,
    createdAt: "2026-12-01T00:00:00Z",
    updatedAt: "2026-12-01T00:00:00Z",
    completedAt: null,
    archivedAt: null,
    ...overrides,
  };
}

function makeSchedule(id: string, actionId: string, date: string, startHour: number, durationMinutes: number): ScheduleEntry {
  const startAt = localDateTimeToISO(date, startHour, 0, TZ);
  const endMin = startHour * 60 + durationMinutes;
  const endAt = localDateTimeToISO(date, Math.floor(endMin / 60), endMin % 60, TZ);
  return {
    id,
    actionId,
    dailyPlanId: null,
    startAt,
    endAt,
    createdAt: startAt,
    updatedAt: startAt,
  };
}

describe("Phase 2: Deterministic Planners & SSOT evaluatePlannedOperations", () => {
  it("planScheduleDeterministic supports morning, afternoon, and spread preferences with zero conflicts", () => {
    const actions: Action[] = [
      makeAction({ id: "a1", title: "Overdue High", priority: "HIGH", dueDate: "2026-12-10", estimatedDurationMinutes: 60 }),
      makeAction({ id: "a2", title: "Unscheduled Urgent", priority: "URGENT", dueDate: "2026-12-13", estimatedDurationMinutes: 45 }),
      makeAction({ id: "a3", title: "Low Task", priority: "LOW", dueDate: "2026-12-14", estimatedDurationMinutes: 60 }),
    ];
    const existingBusyAction = makeAction({ id: "a0", title: "Existing Block", priority: "HIGH" });
    const schedules: ScheduleEntry[] = [
      makeSchedule("s0", "a0", "2026-12-12", 9, 90), // 09:00 - 10:30 occupied
    ];

    const morningRes = planScheduleDeterministic(
      {
        today: TODAY,
        timeZone: TZ,
        lang: "vi",
        capacity: makeCapacity({
          busyWindows: [{ daysOfWeek: [6], startMinute: 14 * 60, endMinute: 16 * 60, label: "Yoga" }],
        }),
        actions: [existingBusyAction, ...actions],
        schedules,
      },
      { startDate: "2026-12-12", endDate: "2026-12-14", preference: "morning" },
    );

    expect(morningRes.scheduled).toHaveLength(3);
    expect(morningRes.operations).toHaveLength(3);

    // SSOT validation must confirm 0 conflicts & 0 hard-constraint violations
    const evalMorning = evaluatePlannedOperations(morningRes.operations, {
      today: TODAY,
      timeZone: TZ,
      lang: "vi",
      capacity: makeCapacity({
        busyWindows: [{ daysOfWeek: [6], startMinute: 14 * 60, endMinute: 16 * 60, label: "Yoga" }],
      }),
      actions: [existingBusyAction, ...actions],
      schedules,
      goals: [],
      projects: [],
      milestones: [],
    });
    expect(evalMorning.hasConflicts).toBe(false);
    expect(evalMorning.hardConstraintViolations).toHaveLength(0);

    // Afternoon preference puts blocks >= 13:00 when available
    const afternoonRes = planScheduleDeterministic(
      {
        today: TODAY,
        timeZone: TZ,
        lang: "vi",
        capacity: makeCapacity(),
        actions,
        schedules: [],
      },
      { startDate: "2026-12-12", endDate: "2026-12-14", preference: "afternoon", filter: "unscheduled_high" },
    );
    expect(afternoonRes.scheduled).toHaveLength(2);
    for (const item of afternoonRes.scheduled) {
      const hour = Number(item.startLocal.slice(0, 2));
      expect(hour).toBeGreaterThanOrEqual(13);
    }

    // Shortfall reporting when daily capacity is tight
    const tightRes = planScheduleDeterministic(
      {
        today: TODAY,
        timeZone: TZ,
        lang: "vi",
        capacity: makeCapacity({ dailyCapacityMinutes: 60, workStartHour: 9, workEndHour: 10 }),
        actions,
        schedules: [],
      },
      { startDate: "2026-12-12", endDate: "2026-12-12", preference: "spread" },
    );
    expect(tightRes.unfitActions.length).toBeGreaterThanOrEqual(1);
    expect(tightRes.shortfallMinutes).toBeGreaterThan(0);
  });

  it("rescheduleRangeDeterministic handles strategies and generates 2 conflict-free alternatives when targetDate overloads", () => {
    const actions: Action[] = [
      makeAction({ id: "a1", title: "Critical Release", priority: "URGENT", dueDate: "2026-12-12", estimatedDurationMinutes: 90 }),
      makeAction({ id: "a2", title: "Review Docs", priority: "MEDIUM", dueDate: "2026-12-12", estimatedDurationMinutes: 90 }),
      makeAction({ id: "a3", title: "Clean Inbox", priority: "LOW", dueDate: "2026-12-12", estimatedDurationMinutes: 90 }),
      makeAction({ id: "a4", title: "Target Full Day", priority: "HIGH", dueDate: "2026-12-13", estimatedDurationMinutes: 240 }),
    ];
    const schedules: ScheduleEntry[] = [
      makeSchedule("s1", "a1", "2026-12-12", 9, 90),
      makeSchedule("s2", "a2", "2026-12-12", 11, 90),
      makeSchedule("s4", "a4", "2026-12-13", 9, 240),
    ];

    const keepUrgent = rescheduleRangeDeterministic(
      { today: TODAY, timeZone: TZ, lang: "vi", capacity: makeCapacity(), actions, schedules },
      { fromDate: "2026-12-12", toDate: "2026-12-13", strategy: "keep_urgent_move_rest" },
    );

    expect(keepUrgent.keptCount).toBe(1); // Critical Release kept
    expect(keepUrgent.movedCount).toBe(2); // Review Docs + Clean Inbox
    expect(keepUrgent.targetDateOverloaded).toBe(true); // 240 + 180 = 420 > 360
    expect(keepUrgent.targetOverloadMinutes).toBe(60);
    expect(keepUrgent.alternatives.length).toBeGreaterThanOrEqual(2);
    for (const alt of keepUrgent.alternatives) {
      const check = evaluatePlannedOperations(alt.operations, {
        today: TODAY,
        timeZone: TZ,
        lang: "vi",
        capacity: makeCapacity(),
        actions,
        schedules,
        goals: [],
        projects: [],
        milestones: [],
      });
      expect(check.hasConflicts).toBe(false);
    }

    const deferLowMed = rescheduleRangeDeterministic(
      { today: TODAY, timeZone: TZ, lang: "vi", capacity: makeCapacity(), actions, schedules },
      { fromDate: "2026-12-12", strategy: "defer_low_medium" },
    );
    expect(deferLowMed.keptCount).toBe(1);
    expect(deferLowMed.movedCount).toBe(2);
  });

  it("rebalanceOverloadDeterministic creates 2-3 conflict-free TradeOffChoices for overloaded days", () => {
    const actions: Action[] = [
      makeAction({ id: "a1", title: "Urgent Spec", priority: "URGENT", dueDate: "2026-12-12", estimatedDurationMinutes: 120 }),
      makeAction({ id: "a2", title: "Medium Refactor", priority: "MEDIUM", dueDate: "2026-12-12", estimatedDurationMinutes: 120 }),
      makeAction({ id: "a3", title: "Low Cleanup", priority: "LOW", dueDate: "2026-12-12", estimatedDurationMinutes: 120 }),
      makeAction({ id: "a4", title: "Unscheduled Heavy", priority: "LOW", dueDate: "2026-12-12", estimatedDurationMinutes: 120 }),
    ];
    const schedules: ScheduleEntry[] = [
      makeSchedule("s1", "a1", "2026-12-12", 8, 120),
      makeSchedule("s2", "a2", "2026-12-12", 11, 120),
      makeSchedule("s3", "a3", "2026-12-12", 14, 120),
    ];

    const res = rebalanceOverloadDeterministic(
      { today: TODAY, timeZone: TZ, lang: "vi", capacity: makeCapacity(), actions, schedules },
      { startDate: "2026-12-11", horizonDays: 7 },
    );

    expect(res.hasOverload).toBe(true);
    expect(res.totalDeficitMinutes).toBe(120); // 480 - 360
    expect(res.choices.length).toBeGreaterThanOrEqual(2);
    expect(res.choices.length).toBeLessThanOrEqual(3);

    for (const choice of res.choices) {
      const check = evaluatePlannedOperations(choice.operations, {
        today: TODAY,
        timeZone: TZ,
        lang: "vi",
        capacity: makeCapacity(),
        actions,
        schedules,
        goals: [],
        projects: [],
        milestones: [],
      });
      expect(check.hasConflicts).toBe(false);
    }
  });

  it("paceGoalTreeActions distributes unset starter actions across safe days without mutating explicit dates", () => {
    const op: Extract<AgentOperation, { kind: "CREATE_GOAL_TREE" }> = {
      kind: "CREATE_GOAL_TREE",
      goal: { title: "Học TypeScript nâng cao", targetDate: "2026-12-30", priorityTier: "TIER_1" },
      actions: [
        { title: "Step 1", priority: "HIGH", estimatedDurationMinutes: 60 },
        { title: "Step 2", priority: "MEDIUM", estimatedDurationMinutes: 60 },
        { title: "Step 3", priority: "MEDIUM", estimatedDurationMinutes: 60 },
        { title: "Step 4", priority: "LOW", estimatedDurationMinutes: 60 },
      ],
    };

    const existingFull = makeAction({ id: "ex1", title: "Full Day", dueDate: "2026-12-12", estimatedDurationMinutes: 330 });
    const paced = paceGoalTreeActions(
      op,
      {
        today: TODAY,
        timeZone: TZ,
        capacity: makeCapacity({ dailyCapacityMinutes: 120 }), // safe cap ~102m
        actions: [existingFull],
        schedules: [],
      },
      { onlyUnsetDueDates: true, respectTargetDate: true },
    );

    const assignedDates = (paced.actions ?? []).map((a) => a.dueDate);
    expect(assignedDates.every((d) => typeof d === "string" && d >= "2026-12-12" && d <= "2026-12-30")).toBe(true);
    expect(assignedDates).not.toContain("2026-12-12"); // skips full day!
    // Distinct days because safe cap = 102m < 2*60m
    expect(new Set(assignedDates).size).toBe(4);
    // Input op was not mutated
    expect(op.actions?.[0].dueDate).toBeUndefined();
  });

  it("SSOT evaluatePlannedOperations detects hardConstraints, deadlines, streak overload, and busyWindows", () => {
    const goal: Goal = {
      id: "g1",
      workspaceId: "ws-1",
      title: "Launch MVP",
      description: null,
      category: null,
      successCriteria: null,
      targetDate: "2026-12-15",
      status: "ACTIVE",
      priorityTier: "TIER_1",
      timeAllocationWeight: null,
      createdAt: "2026-12-01T00:00:00Z",
      updatedAt: "2026-12-01T00:00:00Z",
      archivedAt: null,
    };
    const project: Project = {
      id: "p1",
      workspaceId: "ws-1",
      goalId: "g1",
      name: "MVP Core",
      description: null,
      status: "ACTIVE",
      startDate: null,
      deadline: "2026-12-14",
      createdAt: "2026-12-01T00:00:00Z",
      updatedAt: "2026-12-01T00:00:00Z",
      archivedAt: null,
    };
    const act = makeAction({
      id: "a1",
      projectId: "p1",
      title: "Deploy Auth",
      priority: "HIGH",
      dueDate: "2026-12-14",
      estimatedDurationMinutes: 60,
    });

    const ops: AgentOperation[] = [
      {
        kind: "SCHEDULE_ACTION",
        actionId: "a1",
        date: "2026-12-16", // violates action dueDate, project deadline, goal targetDate, hardDeadline!
        startHour: 21, // runs 21:00 - 22:30 -> violates noWorkAfterMinute=1320 (22:00) and fixedBusySlot 21:00-22:00
        durationMinutes: 90, // violates maxContinuousMinutes=45
      },
    ];

    const res = evaluatePlannedOperations(ops, {
      today: TODAY,
      timeZone: TZ,
      lang: "vi",
      capacity: makeCapacity(),
      actions: [act],
      schedules: [],
      goals: [goal],
      projects: [project],
      milestones: [],
      hardConstraints: {
        hardDeadlines: [{ label: "Deploy Auth", dueDate: "2026-12-14", targetId: "a1" }],
        fixedBusySlots: [{ label: "Evening Class", date: "2026-12-16", startMinute: 21 * 60, endMinute: 22 * 60 }],
        noWorkAfterMinute: 22 * 60,
        maxContinuousMinutes: 45,
      },
    });

    expect(res.riskLevel).toBe("HIGH");
    expect(res.requiresConfirmation).toBe(true);
    expect(res.deadlineViolations.length).toBeGreaterThanOrEqual(2);
    const kinds = new Set(res.hardConstraintViolations.map((v) => v.kind));
    expect(kinds.has("FIXED_BUSY_SLOT")).toBe(true);
    expect(kinds.has("NO_WORK_AFTER")).toBe(true);
    expect(kinds.has("MAX_CONTINUOUS")).toBe(true);
    expect(kinds.has("HARD_DEADLINE")).toBe(true);
    expect(res.hasRepairableConflicts).toBe(true);
    expect(res.choices && res.choices.length).toBeGreaterThanOrEqual(2);

    // Ensure recommended spread option respects hard constraints
    const spreadChoice = res.choices!.find((c) => c.optionId === "opt-spread");
    expect(spreadChoice).toBeDefined();
    const spreadScheduled = spreadChoice!.operations[0];
    if (spreadScheduled.kind === "SCHEDULE_ACTION") {
      const startAt = localDateTimeToISO(
        spreadScheduled.date,
        spreadScheduled.startHour,
        spreadScheduled.startMinute ?? 0,
        TZ,
      );
      const startMin = minuteOfDayInTimezone(startAt, TZ);
      expect(startMin + spreadScheduled.durationMinutes).toBeLessThanOrEqual(22 * 60);
      expect(spreadScheduled.durationMinutes).toBeLessThanOrEqual(45);
    }
  });
});
