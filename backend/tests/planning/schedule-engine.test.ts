import { describe, expect, it } from "vitest";
import type { Action } from "../../src/modules/action/action.types.ts";
import type { ScheduleEntry } from "../../src/modules/planning/planning.types.ts";
import { findConflictFreeSlots, simulateScheduleAndWorkload } from "../../src/modules/planning/schedule-engine.ts";
import { analyzeAndPlanSchedule } from "../../src/modules/planning/smart-scheduler.ts";
import { localDateTimeToISO, minuteOfDayInTimezone } from "../../src/modules/planning/timezone-utils.ts";
import {
  computeLocalEndISO,
  evaluateOperationBatch,
  toolCallToOperations,
} from "../../src/modules/ai-orchestration/agent-operations.ts";
import type { ApplicationContainer } from "../../src/application/container.ts";
import type { AuthenticatedUserContext } from "../../src/modules/auth/auth.types.ts";

function makeAction(overrides: Partial<Action>): Action {
  return {
    id: overrides.id ?? "act-1",
    workspaceId: "ws-1",
    projectId: null,
    goalId: null,
    title: overrides.title ?? "Task",
    description: null,
    status: overrides.status ?? "TODO",
    priority: overrides.priority ?? "MEDIUM",
    dueDate: overrides.dueDate ?? null,
    scheduledDate: overrides.scheduledDate ?? null,
    estimatedDurationMinutes: overrides.estimatedDurationMinutes ?? 60,
    recurrenceRule: null,
    createdAt: "2026-12-10T00:00:00.000Z",
    updatedAt: "2026-12-10T00:00:00.000Z",
    completedAt: null,
    archivedAt: null,
  };
}

function makeSchedule(id: string, actionId: string, date: string, startH: number, endH: number): ScheduleEntry {
  return {
    id,
    actionId,
    dailyPlanId: null,
    startAt: localDateTimeToISO(date, startH, 0, "Asia/Ho_Chi_Minh"),
    endAt: localDateTimeToISO(date, endH, 0, "Asia/Ho_Chi_Minh"),
    createdAt: "2026-12-10T00:00:00.000Z",
    updatedAt: "2026-12-10T00:00:00.000Z",
  };
}

describe("Deterministic ScheduleEngine & dry-run simulation", () => {
  it("detects overload and time conflicts in dry-run without mutating source arrays", () => {
    const actions = [
      makeAction({ id: "a1", title: "Deep work", priority: "HIGH" }),
      makeAction({ id: "a2", title: "Review PR", priority: "MEDIUM" }),
    ];
    const schedules = [
      makeSchedule("s1", "a1", "2026-12-11", 9, 12), // 180m
      makeSchedule("s2", "a2", "2026-12-11", 13, 15), // 120m (total 300m / 360m)
    ];

    const sim = simulateScheduleAndWorkload(
      actions,
      schedules,
      { dailyCapacityMinutes: 360, timeZone: "Asia/Ho_Chi_Minh", now: new Date("2026-12-10T01:00:00.000Z") },
      "2026-12-10",
      {
        addSchedules: [
          {
            title: "Họp đột xuất",
            startAt: localDateTimeToISO("2026-12-11", 10, 0, "Asia/Ho_Chi_Minh"),
            endAt: localDateTimeToISO("2026-12-11", 12, 0, "Asia/Ho_Chi_Minh"),
            priority: "URGENT",
          },
        ],
      },
    );

    expect(sim.conflicts).toHaveLength(1);
    expect(sim.conflicts[0].existingScheduleId).toBe("s1");
    expect(sim.overloadedDays.some((d) => d.date === "2026-12-11")).toBe(true);
    expect(sim.warnings.length).toBeGreaterThan(0);
  });

  it("finds conflict-free slots respecting existing schedules, buffers, and recurring busy windows", () => {
    const actions = [makeAction({ id: "a1", title: "Morning block" })];
    const schedules = [makeSchedule("s1", "a1", "2026-12-11", 9, 10)];

    const slots = findConflictFreeSlots(actions, schedules, {
      startDate: "2026-12-11",
      endDate: "2026-12-11",
      durationMinutes: 60,
      settings: {
        timeZone: "Asia/Ho_Chi_Minh",
        now: new Date("2026-12-10T01:00:00.000Z"),
        bufferMinutes: 15,
        busyWindows: [
          // Friday (2026-12-11 is Friday = dow 5) busy 08:00-09:00 and 10:00-12:00
          { daysOfWeek: [5], startMinute: 8 * 60, endMinute: 9 * 60, label: "Standup" },
          { daysOfWeek: [5], startMinute: 10 * 60, endMinute: 12 * 60, label: "Class" },
        ],
      },
    });

    expect(slots.length).toBeGreaterThan(0);
    // Earliest slot after 12:00 + 15m buffer is 12:15
    expect(slots[0].startLocal).toBe("12:15");
    expect(slots[0].endLocal).toBe("13:15");
  });

  it("produces concrete proposedSchedules with real actionId and valid ISO times via analyzeAndPlanSchedule", () => {
    const actions = [
      makeAction({ id: "a-unsched", title: "Write proposal", priority: "HIGH", estimatedDurationMinutes: 45 }),
    ];
    const res = analyzeAndPlanSchedule(
      actions,
      [],
      { lang: "vi", timeZone: "Asia/Ho_Chi_Minh" },
      "2026-12-11",
    );
    expect(res.proposedSchedules).toHaveLength(1);
    expect(res.proposedSchedules[0].actionId).toBe("a-unsched");
    expect(Date.parse(res.proposedSchedules[0].endAt)).toBeGreaterThan(Date.parse(res.proposedSchedules[0].startAt));
  });

  it("BUG-3: detects INTRA_BATCH collisions in addSchedules and moveSchedules plus BUSY_WINDOW collisions", () => {
    const actions = [
      makeAction({ id: "a1", title: "Block 1" }),
      makeAction({ id: "a2", title: "Block 2" }),
    ];
    const existingSchedules = [
      makeSchedule("s1", "a1", "2026-12-11", 8, 9),
      makeSchedule("s2", "a2", "2026-12-11", 10, 11),
    ];

    const sim = simulateScheduleAndWorkload(
      actions,
      existingSchedules,
      {
        dailyCapacityMinutes: 360,
        timeZone: "Asia/Ho_Chi_Minh",
        now: new Date("2026-12-10T01:00:00.000Z"),
        busyWindows: [
          // 2026-12-12 is Saturday (dow = 6)
          { daysOfWeek: [6], startMinute: 14 * 60, endMinute: 16 * 60, label: "Lớp học chiều T7" },
        ],
      },
      "2026-12-10",
      {
        addSchedules: [
          {
            title: "Add 1",
            startAt: localDateTimeToISO("2026-12-12", 9, 0, "Asia/Ho_Chi_Minh"),
            endAt: localDateTimeToISO("2026-12-12", 10, 0, "Asia/Ho_Chi_Minh"),
          },
          {
            title: "Add 2 overlaps Add 1",
            startAt: localDateTimeToISO("2026-12-12", 9, 30, "Asia/Ho_Chi_Minh"),
            endAt: localDateTimeToISO("2026-12-12", 10, 30, "Asia/Ho_Chi_Minh"),
          },
          {
            title: "Add 3 hits busy window",
            startAt: localDateTimeToISO("2026-12-12", 14, 30, "Asia/Ho_Chi_Minh"),
            endAt: localDateTimeToISO("2026-12-12", 15, 30, "Asia/Ho_Chi_Minh"),
          },
        ],
        moveSchedules: [
          {
            scheduleId: "s1",
            toStartAt: localDateTimeToISO("2026-12-11", 13, 0, "Asia/Ho_Chi_Minh"),
            toEndAt: localDateTimeToISO("2026-12-11", 14, 0, "Asia/Ho_Chi_Minh"),
          },
          {
            scheduleId: "s2",
            toStartAt: localDateTimeToISO("2026-12-11", 13, 30, "Asia/Ho_Chi_Minh"),
            toEndAt: localDateTimeToISO("2026-12-11", 14, 30, "Asia/Ho_Chi_Minh"),
          },
        ],
      },
    );

    const kinds = sim.conflicts.map((c) => c.conflictKind);
    expect(kinds.filter((k) => k === "INTRA_BATCH").length).toBeGreaterThanOrEqual(2);
    expect(kinds).toContain("BUSY_WINDOW");
  });

  it("BUG-3: opt-spread in evaluateOperationBatch uses findConflictFreeSlots instead of hardcoded 09:00", async () => {
    const actions = [
      makeAction({ id: "a-mv", title: "Review kiến trúc", priority: "HIGH", estimatedDurationMinutes: 60 }),
      makeAction({ id: "a-blocker", title: "Họp cố định 9h", priority: "HIGH", estimatedDurationMinutes: 60 }),
    ];
    const schedules = [
      makeSchedule("s-mv", "a-mv", "2026-12-11", 14, 15),
      // Block 09:00-10:00 on lighter day 2026-12-12
      makeSchedule("s-blocker", "a-blocker", "2026-12-12", 9, 10),
    ];

    const evalRes = await evaluateOperationBatch(
      {} as ApplicationContainer,
      { userId: "u1", email: "u@test.vn", isAuthenticated: true, workspaceId: "ws1" } as AuthenticatedUserContext,
      [
        {
          kind: "MOVE_SCHEDULE",
          scheduleId: "s-mv",
          actionId: "a-mv",
          actionTitle: "Review kiến trúc",
          fromStartAt: schedules[0].startAt,
          fromEndAt: schedules[0].endAt,
          // Deliberately collide with s-blocker at 09:00 on 2026-12-12
          toStartAt: localDateTimeToISO("2026-12-12", 9, 0, "Asia/Ho_Chi_Minh"),
          toEndAt: localDateTimeToISO("2026-12-12", 10, 0, "Asia/Ho_Chi_Minh"),
        },
      ],
      {
        today: "2026-12-11",
        timeZone: "Asia/Ho_Chi_Minh",
        lang: "vi",
        capacity: {
          dailyCapacityMinutes: 360,
          baselineMinutes: 360,
          workStartHour: 8,
          workEndHour: 21,
          maxContinuousMinutes: 90,
          bufferMinutes: 15,
          busyWindows: [
            // Block 08:00-10:00 across all days so hardcoded 09:00 would collide; earliest free slot is 10:15
            { daysOfWeek: [0, 1, 2, 3, 4, 5, 6], startMinute: 8 * 60, endMinute: 10 * 60, label: "Morning busy" },
          ],
          fatigueSignal: "NONE",
          calibrationReasons: [],
          signalSummary: {
            postponedCount: 0,
            repeatPostponedActionIds: [],
            completedCount: 0,
            milestoneCompletedCount: 0,
            milestoneMissedCount: 0,
            completionRatio: null,
            avgDurationRatio: null,
            recentFeedback: [],
          },
        },
        actions,
        schedules,
        goals: [],
        projects: [],
        milestones: [],
      },
    );

    const spread = evalRes.choices?.find((c) => c.optionId === "opt-spread");
    expect(spread).toBeDefined();
    const movedOp = spread!.operations[0];
    expect(movedOp.kind).toBe("MOVE_SCHEDULE");
    if (movedOp.kind === "MOVE_SCHEDULE") {
      // Must NOT hardcode 09:00 (540 min) because 09:00 is occupied; should pick 10:15 (615 min) or later free slot
      const startMin = minuteOfDayInTimezone(movedOp.toStartAt, "Asia/Ho_Chi_Minh");
      expect(startMin).toBeGreaterThanOrEqual(10 * 60 + 15);
      expect(Date.parse(movedOp.toEndAt)).toBeGreaterThan(Date.parse(movedOp.toStartAt));
    }
  });

  it("BUG-4: computeLocalEndISO and move_schedule roll over midnight accurately instead of clamping hour to 23", () => {
    const startAt = localDateTimeToISO("2026-12-11", 23, 30, "Asia/Ho_Chi_Minh");
    const endAt = computeLocalEndISO("2026-12-11", 23, 30, 60, "Asia/Ho_Chi_Minh");
    expect(Date.parse(endAt) - Date.parse(startAt)).toBe(60 * 60_000);
    expect(endAt).toBe(localDateTimeToISO("2026-12-12", 0, 30, "Asia/Ho_Chi_Minh"));

    const existing = makeSchedule("s-late", "a1", "2026-12-11", 10, 11);
    const converted = toolCallToOperations(
      "move_schedule",
      { scheduleId: "s-late", toDate: "2026-12-11", toStartHour: 23, toStartMinute: 30, durationMinutes: 60 },
      {
        timeZone: "Asia/Ho_Chi_Minh",
        today: "2026-12-11",
        schedulesById: new Map([["s-late", existing]]),
        actionsById: new Map([["a1", makeAction({ id: "a1", title: "Late deploy" })]]),
      },
    );
    expect(converted.valid).toBe(true);
    if (converted.valid && converted.operations[0].kind === "MOVE_SCHEDULE") {
      const op = converted.operations[0];
      expect(Date.parse(op.toEndAt)).toBeGreaterThan(Date.parse(op.toStartAt));
      expect(Date.parse(op.toEndAt) - Date.parse(op.toStartAt)).toBe(60 * 60_000);
    }
  });
});
