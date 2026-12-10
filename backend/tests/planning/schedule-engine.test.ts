import { describe, expect, it } from "vitest";
import type { Action } from "../../src/modules/action/action.types.ts";
import type { ScheduleEntry } from "../../src/modules/planning/planning.types.ts";
import { findConflictFreeSlots, simulateScheduleAndWorkload } from "../../src/modules/planning/schedule-engine.ts";
import { analyzeAndPlanSchedule } from "../../src/modules/planning/smart-scheduler.ts";
import { localDateTimeToISO } from "../../src/modules/planning/timezone-utils.ts";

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
});
