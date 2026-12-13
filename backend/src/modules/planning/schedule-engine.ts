import type { Action, ActionPriority } from "../action/action.types.ts";
import type { ScheduleEntry as Schedule } from "./planning.types.ts";
import type { BusyWindow } from "../../infrastructure/repositories/sqlite-agent.repository.ts";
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
} from "./timezone-utils.ts";

export interface ScheduleEngineSettings {
  dailyCapacityMinutes: number;
  workStartHour: number;
  workEndHour: number;
  maxContinuousMinutes: number;
  bufferMinutes: number;
  durationCalibrationFactor?: number;
  horizonDays?: number;
  timeZone?: string;
  now?: Date;
  busyWindows?: BusyWindow[];
  goalPriorityByGoalId?: Map<string, string>;
  lang?: "vi" | "en";
}

export interface HypotheticalScheduleChanges {
  addSchedules?: Array<{
    actionId?: string;
    title?: string;
    startAt: string;
    endAt: string;
    priority?: ActionPriority;
  }>;
  moveSchedules?: Array<{
    scheduleId: string;
    toStartAt: string;
    toEndAt: string;
  }>;
  removeScheduleIds?: string[];
  shiftDueDates?: Array<{
    actionId: string;
    toDate: string;
  }>;
  newActions?: Array<{
    title: string;
    priority?: ActionPriority;
    dueDate?: string | null;
    scheduledDate?: string | null;
    estimatedDurationMinutes: number;
  }>;
}

export interface DailyLoadMetrics {
  date: string;
  scheduledMinutes: number;
  dueUnscheduledMinutes: number;
  totalLoadMinutes: number;
  capacityMinutes: number;
  loadRatio: number;
  longestStreakMinutes: number;
  riskLevel: "HEALTHY" | "TIGHT" | "OVERLOADED";
}

export interface ScheduleConflictInfo {
  existingScheduleId: string;
  existingActionId: string;
  existingActionTitle: string;
  existingPriority: ActionPriority;
  existingStartAt: string;
  existingEndAt: string;
  incomingTitle: string;
  incomingStartAt: string;
  incomingEndAt: string;
  conflictKind?: "SCHEDULE" | "BUSY_WINDOW" | "INTRA_BATCH";
}

export interface FreeSlot {
  date: string;
  startAt: string;
  endAt: string;
  startLocal: string;
  endLocal: string;
  durationMinutes: number;
  dayLoadRatio: number;
}

export interface ProposedScheduleSlot {
  id: string;
  actionId: string;
  actionTitle: string;
  priority: string;
  date: string;
  startAt: string;
  endAt: string;
  durationMinutes: number;
  reason: string;
}

export interface RescheduleSuggestion {
  id: string;
  kind: "MOVE_SCHEDULE" | "SHIFT_DUE_DATE";
  actionId: string;
  actionTitle: string;
  scheduleId?: string;
  fromDate: string;
  toDate: string;
  proposedStartAt?: string;
  proposedEndAt?: string;
  reason: string;
}

export interface ScheduleSimulationResult {
  generatedAt: string;
  timeZone: string;
  today: string;
  settings: {
    dailyCapacityMinutes: number;
    workStartHour: number;
    workEndHour: number;
    maxContinuousMinutes: number;
    bufferMinutes: number;
    durationCalibrationFactor: number;
  };
  dailyLoads: DailyLoadMetrics[];
  burnoutScore: number;
  burnoutLevel: "LOW" | "MODERATE" | "HIGH";
  overdueCount: number;
  unscheduledCount: number;
  overloadedDays: DailyLoadMetrics[];
  conflicts: ScheduleConflictInfo[];
  warnings: string[];
  advice: string[];
  proposedSchedules: ProposedScheduleSlot[];
  rescheduleSuggestions: RescheduleSuggestion[];
}

const PRIORITY_WEIGHT: Record<string, number> = {
  URGENT: 400,
  HIGH: 300,
  MEDIUM: 200,
  LOW: 100,
};

function clamp(n: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, Math.round(n)));
}

export function applyDurationCalibration(
  estimatedMinutes: number | null | undefined,
  factor?: number,
  fallbackMinutes = 45,
): number {
  const base =
    typeof estimatedMinutes === "number" && Number.isFinite(estimatedMinutes) && estimatedMinutes > 0
      ? estimatedMinutes
      : fallbackMinutes;
  const safeFactor =
    typeof factor === "number" && Number.isFinite(factor)
      ? Math.max(0.75, Math.min(1.8, factor))
      : 1;
  return Math.max(15, Math.round(base * safeFactor));
}

function computeLongestStreak(intervals: Array<{ start: number; end: number }>): number {
  if (!intervals.length) return 0;
  const sorted = [...intervals].sort((a, b) => a.start - b.start);
  let longest = 0;
  let curStart = sorted[0].start;
  let curEnd = sorted[0].end;
  for (let i = 1; i < sorted.length; i++) {
    if (sorted[i].start <= curEnd + 5) {
      curEnd = Math.max(curEnd, sorted[i].end);
    } else {
      longest = Math.max(longest, curEnd - curStart);
      curStart = sorted[i].start;
      curEnd = sorted[i].end;
    }
  }
  return Math.max(longest, curEnd - curStart);
}

interface DayInterval {
  start: number;
  end: number;
  isBusyWindow?: boolean;
  schedule?: Schedule;
  syntheticTitle?: string;
  syntheticPriority?: ActionPriority;
}

export function simulateScheduleAndWorkload(
  rawActions: Action[],
  rawSchedules: Schedule[],
  rawSettings: Partial<ScheduleEngineSettings> = {},
  todayStr?: string,
  hypothetical?: HypotheticalScheduleChanges,
): ScheduleSimulationResult {
  const timeZone = normalizeTimezone(rawSettings.timeZone ?? DEFAULT_TIMEZONE);
  const nowDate = rawSettings.now ?? new Date();
  const today = todayStr && /^\d{4}-\d{2}-\d{2}$/.test(todayStr)
    ? todayStr
    : formatDateInTimezone(nowDate, timeZone);
  const lang = rawSettings.lang ?? "vi";
  const vi = lang === "vi";
  const horizonCount = clamp(rawSettings.horizonDays ?? 7, 3, 28);

  const rawDurationFactor = rawSettings.durationCalibrationFactor;
  const durationCalibrationFactor =
    typeof rawDurationFactor === "number" && Number.isFinite(rawDurationFactor)
      ? Number(Math.max(0.75, Math.min(1.8, rawDurationFactor)).toFixed(2))
      : 1;

  const settings = {
    dailyCapacityMinutes: clamp(rawSettings.dailyCapacityMinutes ?? 360, 60, 720),
    workStartHour: clamp(rawSettings.workStartHour ?? 8, 5, 14),
    workEndHour: clamp(rawSettings.workEndHour ?? 21, 14, 23),
    maxContinuousMinutes: clamp(rawSettings.maxContinuousMinutes ?? 90, 30, 180),
    bufferMinutes: clamp(rawSettings.bufferMinutes ?? 15, 5, 45),
    durationCalibrationFactor,
  };

  // Clone actions & apply hypothetical due-date shifts or synthetic new actions
  const shiftMap = new Map<string, string>();
  for (const s of hypothetical?.shiftDueDates ?? []) {
    shiftMap.set(s.actionId, s.toDate);
  }
  const actions: Action[] = rawActions.map((a) => {
    const shifted = shiftMap.get(a.id);
    return shifted ? { ...a, dueDate: shifted, scheduledDate: shifted } : a;
  });
  for (let i = 0; i < (hypothetical?.newActions ?? []).length; i++) {
    const na = hypothetical!.newActions![i];
    actions.push({
      id: `hyp-action-${i}`,
      workspaceId: "hyp",
      projectId: null,
      goalId: null,
      title: na.title,
      description: null,
      status: "TODO",
      priority: na.priority ?? "MEDIUM",
      dueDate: na.dueDate ?? null,
      scheduledDate: na.scheduledDate ?? na.dueDate ?? null,
      estimatedDurationMinutes: na.estimatedDurationMinutes,
      recurrenceRule: null,
      createdAt: nowDate.toISOString(),
      updatedAt: nowDate.toISOString(),
      completedAt: null,
      archivedAt: null,
    });
  }

  // Apply hypothetical schedule removals & moves
  const removedIds = new Set(hypothetical?.removeScheduleIds ?? []);
  const moveMap = new Map<string, { startAt: string; endAt: string }>();
  for (const m of hypothetical?.moveSchedules ?? []) {
    moveMap.set(m.scheduleId, { startAt: m.toStartAt, endAt: m.toEndAt });
  }

  const baseSchedules: Schedule[] = [];
  for (const s of rawSchedules) {
    if (removedIds.has(s.id)) continue;
    const moved = moveMap.get(s.id);
    if (moved) {
      baseSchedules.push({ ...s, startAt: moved.startAt, endAt: moved.endAt });
    } else {
      baseSchedules.push(s);
    }
  }

  const actionMap = new Map(actions.map((a) => [a.id, a]));
  const conflicts: ScheduleConflictInfo[] = [];
  const movedIds = new Set(moveMap.keys());
  const addList = hypothetical?.addSchedules ?? [];
  const moveList = hypothetical?.moveSchedules ?? [];

  const checkBusyWindows = (
    incomingTitle: string,
    startIso: string,
    endIso: string,
    startMs: number,
    endMs: number,
  ) => {
    const busyWindows = rawSettings.busyWindows ?? [];
    if (busyWindows.length === 0) return;
    const startDay = formatDateInTimezone(new Date(startMs), timeZone);
    const endDay = formatDateInTimezone(new Date(endMs), timeZone);
    const daysToCheck = startDay === endDay ? [startDay] : [startDay, endDay];
    for (const day of daysToCheck) {
      const dow = weekdayOfDate(day);
      for (let bwIdx = 0; bwIdx < busyWindows.length; bwIdx++) {
        const bw = busyWindows[bwIdx];
        if (!bw.daysOfWeek.includes(dow)) continue;
        const bwStartIso = localDateTimeToISO(
          day,
          Math.floor(bw.startMinute / 60),
          bw.startMinute % 60,
          timeZone,
        );
        const endDayOffset = Math.floor(bw.endMinute / 1440);
        const endRem = ((bw.endMinute % 1440) + 1440) % 1440;
        const bwEndDate = endDayOffset === 0 ? day : addDaysISO(day, endDayOffset);
        const bwEndIso = localDateTimeToISO(bwEndDate, Math.floor(endRem / 60), endRem % 60, timeZone);
        const bwStartMs = Date.parse(bwStartIso);
        const bwEndMs = Date.parse(bwEndIso);
        if (bwStartMs < endMs && bwEndMs > startMs) {
          conflicts.push({
            existingScheduleId: `busy-${day}-${bwIdx}`,
            existingActionId: "",
            existingActionTitle: bw.label || (vi ? "Khung giờ bận cố định" : "Fixed busy window"),
            existingPriority: "URGENT",
            existingStartAt: bwStartIso,
            existingEndAt: bwEndIso,
            incomingTitle,
            incomingStartAt: startIso,
            incomingEndAt: endIso,
            conflictKind: "BUSY_WINDOW",
          });
        }
      }
    }
  };

  // Detect conflicts caused by hypothetical additions against surviving schedules & busy windows
  for (let i = 0; i < addList.length; i++) {
    const add = addList[i];
    const addStart = Date.parse(add.startAt);
    const addEnd = Date.parse(add.endAt);
    if (!Number.isFinite(addStart) || !Number.isFinite(addEnd)) continue;
    const addTitle = add.title ?? (vi ? "Sự kiện mới" : "New event");

    for (const s of baseSchedules) {
      const sStart = Date.parse(s.startAt);
      const sEnd = Date.parse(s.endAt);
      if (sStart < addEnd && sEnd > addStart) {
        const act = actionMap.get(s.actionId);
        conflicts.push({
          existingScheduleId: s.id,
          existingActionId: s.actionId,
          existingActionTitle: act?.title ?? (vi ? "Công việc đã xếp" : "Scheduled task"),
          existingPriority: act?.priority ?? "MEDIUM",
          existingStartAt: s.startAt,
          existingEndAt: s.endAt,
          incomingTitle: addTitle,
          incomingStartAt: add.startAt,
          incomingEndAt: add.endAt,
          conflictKind: movedIds.has(s.id) ? "INTRA_BATCH" : "SCHEDULE",
        });
      }
    }

    // Intra-batch collisions among addSchedules
    for (let j = i + 1; j < addList.length; j++) {
      const other = addList[j];
      const oStart = Date.parse(other.startAt);
      const oEnd = Date.parse(other.endAt);
      if (!Number.isFinite(oStart) || !Number.isFinite(oEnd)) continue;
      if (addStart < oEnd && addEnd > oStart) {
        conflicts.push({
          existingScheduleId: `intra-batch-add-${i}`,
          existingActionId: add.actionId ?? "",
          existingActionTitle: addTitle,
          existingPriority: add.priority ?? "MEDIUM",
          existingStartAt: add.startAt,
          existingEndAt: add.endAt,
          incomingTitle: other.title ?? (vi ? "Sự kiện mới" : "New event"),
          incomingStartAt: other.startAt,
          incomingEndAt: other.endAt,
          conflictKind: "INTRA_BATCH",
        });
      }
    }

    checkBusyWindows(addTitle, add.startAt, add.endAt, addStart, addEnd);
  }

  // Detect conflicts caused by hypothetical moves against unmoved schedules, other moves, and busy windows
  for (let i = 0; i < moveList.length; i++) {
    const mv = moveList[i];
    const mvStart = Date.parse(mv.toStartAt);
    const mvEnd = Date.parse(mv.toEndAt);
    if (!Number.isFinite(mvStart) || !Number.isFinite(mvEnd)) continue;
    const mvAct = actionMap.get(rawSchedules.find((r) => r.id === mv.scheduleId)?.actionId ?? "");
    const mvTitle = mvAct?.title ?? (vi ? "Công việc đã dời" : "Moved task");

    for (const s of baseSchedules) {
      if (s.id === mv.scheduleId || movedIds.has(s.id)) continue;
      const sStart = Date.parse(s.startAt);
      const sEnd = Date.parse(s.endAt);
      if (sStart < mvEnd && sEnd > mvStart) {
        const act = actionMap.get(s.actionId);
        conflicts.push({
          existingScheduleId: s.id,
          existingActionId: s.actionId,
          existingActionTitle: act?.title ?? "Scheduled task",
          existingPriority: act?.priority ?? "MEDIUM",
          existingStartAt: s.startAt,
          existingEndAt: s.endAt,
          incomingTitle: mvTitle,
          incomingStartAt: mv.toStartAt,
          incomingEndAt: mv.toEndAt,
          conflictKind: "SCHEDULE",
        });
      }
    }

    // Intra-batch collisions among moveSchedules
    for (let j = i + 1; j < moveList.length; j++) {
      const other = moveList[j];
      if (other.scheduleId === mv.scheduleId) continue;
      const oStart = Date.parse(other.toStartAt);
      const oEnd = Date.parse(other.toEndAt);
      if (!Number.isFinite(oStart) || !Number.isFinite(oEnd)) continue;
      if (mvStart < oEnd && mvEnd > oStart) {
        const otherAct = actionMap.get(rawSchedules.find((r) => r.id === other.scheduleId)?.actionId ?? "");
        conflicts.push({
          existingScheduleId: mv.scheduleId,
          existingActionId: mvAct?.id ?? "",
          existingActionTitle: mvTitle,
          existingPriority: mvAct?.priority ?? "MEDIUM",
          existingStartAt: mv.toStartAt,
          existingEndAt: mv.toEndAt,
          incomingTitle: otherAct?.title ?? (vi ? "Công việc đã dời" : "Moved task"),
          incomingStartAt: other.toStartAt,
          incomingEndAt: other.toEndAt,
          conflictKind: "INTRA_BATCH",
        });
      }
    }

    checkBusyWindows(mvTitle, mv.toStartAt, mv.toEndAt, mvStart, mvEnd);
  }

  const horizonDays = Array.from({ length: horizonCount }, (_, i) => addDaysISO(today, i));
  const openActions = actions.filter(
    (a) => !a.archivedAt && a.status !== "COMPLETED" && a.status !== "CANCELLED",
  );
  const scheduledActionIds = new Set(baseSchedules.map((s) => s.actionId));
  for (const add of hypothetical?.addSchedules ?? []) {
    if (add.actionId) scheduledActionIds.add(add.actionId);
  }

  const dayWorkIntervals = new Map<string, DayInterval[]>();
  const dayBlockedIntervals = new Map<string, DayInterval[]>();
  for (const day of horizonDays) {
    dayWorkIntervals.set(day, []);
    const dow = weekdayOfDate(day);
    const blocked: DayInterval[] = [];
    for (const bw of rawSettings.busyWindows ?? []) {
      if (bw.daysOfWeek.includes(dow)) {
        blocked.push({
          start: bw.startMinute,
          end: bw.endMinute,
          isBusyWindow: true,
          syntheticTitle: bw.label,
        });
      }
    }
    dayBlockedIntervals.set(day, blocked);
  }

  for (const s of baseSchedules) {
    const day = formatDateInTimezone(new Date(s.startAt), timeZone);
    const list = dayWorkIntervals.get(day);
    if (list) {
      const start = minuteOfDayInTimezone(s.startAt, timeZone);
      const end = Math.max(start + 15, minuteOfDayInTimezone(s.endAt, timeZone));
      list.push({ start, end, schedule: s });
    }
  }

  for (const add of hypothetical?.addSchedules ?? []) {
    const day = formatDateInTimezone(new Date(add.startAt), timeZone);
    const list = dayWorkIntervals.get(day);
    if (list) {
      const start = minuteOfDayInTimezone(add.startAt, timeZone);
      const end = Math.max(start + 15, minuteOfDayInTimezone(add.endAt, timeZone));
      list.push({
        start,
        end,
        syntheticTitle: add.title,
        syntheticPriority: add.priority ?? "MEDIUM",
      });
    }
  }

  const dailyLoads: DailyLoadMetrics[] = horizonDays.map((date) => {
    const intervals = dayWorkIntervals.get(date) ?? [];
    const scheduledMinutes = intervals.reduce((sum, iv) => sum + (iv.end - iv.start), 0);
    const dueUnscheduledMinutes = openActions
      .filter((a) => !scheduledActionIds.has(a.id) && (a.dueDate === date || a.scheduledDate === date))
      .reduce((sum, a) => sum + applyDurationCalibration(a.estimatedDurationMinutes, durationCalibrationFactor, 45), 0);
    const totalLoadMinutes = scheduledMinutes + dueUnscheduledMinutes;
    const loadRatio = Number((totalLoadMinutes / settings.dailyCapacityMinutes).toFixed(2));
    const longestStreakMinutes = computeLongestStreak(intervals);
    const riskLevel: DailyLoadMetrics["riskLevel"] =
      loadRatio > 0.95 || longestStreakMinutes > settings.maxContinuousMinutes * 1.4
        ? "OVERLOADED"
        : loadRatio >= 0.75
          ? "TIGHT"
          : "HEALTHY";
    return {
      date,
      scheduledMinutes,
      dueUnscheduledMinutes,
      totalLoadMinutes,
      capacityMinutes: settings.dailyCapacityMinutes,
      loadRatio,
      longestStreakMinutes,
      riskLevel,
    };
  });

  const overdueActions = openActions.filter((a) => a.dueDate !== null && a.dueDate < today);
  const unscheduledActions = openActions.filter((a) => !scheduledActionIds.has(a.id));

  const peakRatio = Math.max(...dailyLoads.map((d) => d.loadRatio), 0);
  const highDays = dailyLoads.filter((d) => d.loadRatio >= 0.85).length;
  const maxStreak = Math.max(...dailyLoads.map((d) => d.longestStreakMinutes), 0);
  const peakComponent = Math.min(45, Math.max(0, (peakRatio - 0.5) * 60));
  const consecutiveComponent = Math.min(25, highDays * 7);
  const overdueComponent = Math.min(20, overdueActions.length * 5);
  const streakComponent =
    maxStreak > settings.maxContinuousMinutes
      ? Math.min(10, Math.round((maxStreak - settings.maxContinuousMinutes) / 10))
      : 0;
  const burnoutScore = Math.min(
    100,
    Math.round(peakComponent + consecutiveComponent + overdueComponent + streakComponent),
  );
  const burnoutLevel: ScheduleSimulationResult["burnoutLevel"] =
    burnoutScore >= 65 ? "HIGH" : burnoutScore >= 35 ? "MODERATE" : "LOW";

  const warnings: string[] = [];
  const advice: string[] = [];
  const overloadedDays = dailyLoads.filter((d) => d.riskLevel === "OVERLOADED");
  if (overloadedDays.length > 0) {
    warnings.push(
      vi
        ? `Phát hiện ${overloadedDays.length} ngày vượt ngưỡng tải an toàn (>95% quỹ ${Math.round((settings.dailyCapacityMinutes / 60) * 10) / 10}h/ngày): ${overloadedDays.map((d) => `${d.date} (${Math.round(d.loadRatio * 100)}%)`).join(", ")}.`
        : `${overloadedDays.length} day(s) exceed safe capacity (>95% of ${Math.round((settings.dailyCapacityMinutes / 60) * 10) / 10}h/day): ${overloadedDays.map((d) => `${d.date} (${Math.round(d.loadRatio * 100)}%)`).join(", ")}.`,
    );
  }
  if (conflicts.length > 0) {
    warnings.push(
      vi
        ? `Phát hiện ${conflicts.length} xung đột khung giờ với lịch đã xếp sẵn.`
        : `Detected ${conflicts.length} time conflict(s) with existing scheduled work.`,
    );
  }
  if (overdueActions.length > 0) {
    warnings.push(
      vi
        ? `Có ${overdueActions.length} công việc quá hạn chưa hoàn thành.`
        : `${overdueActions.length} overdue action(s) pending.`,
    );
  }
  if (maxStreak > settings.maxContinuousMinutes) {
    warnings.push(
      vi
        ? `Có chuỗi làm việc liên tục ${maxStreak} phút không nghỉ (vượt ngưỡng ${settings.maxContinuousMinutes} phút).`
        : `Continuous work block of ${maxStreak}m detected (above ${settings.maxContinuousMinutes}m healthy limit).`,
    );
  }

  if (burnoutLevel === "LOW" && overloadedDays.length === 0) {
    advice.push(
      vi
        ? `Nhịp tải ${horizonCount} ngày tới đang ở vùng an toàn — còn dư địa cho việc ưu tiên cao.`
        : `Your ${horizonCount}-day workload is in the healthy zone.`,
    );
  } else if (burnoutLevel === "MODERATE") {
    advice.push(
      vi
        ? `Lịch khá sát tải. Nên giữ đệm nghỉ ${settings.bufferMinutes} phút giữa các khối làm việc.`
        : `Schedule is tight. Keep ${settings.bufferMinutes}-minute buffers between blocks.`,
    );
  } else {
    advice.push(
      vi
        ? "Nguy cơ quá tải cao! Nên dời việc ưu tiên Thấp/Trung bình sang ngày thoáng hơn hoặc giãn hạn."
        : "High overload risk! Rebalance low/medium tasks onto lighter days or extend deadlines.",
    );
  }

  // Sort unscheduled open actions by Overdue + EDF + Priority + Goal Tier
  const rankedUnscheduled = [...unscheduledActions].sort((a, b) => {
    const aOverdue = a.dueDate && a.dueDate < today ? 1 : 0;
    const bOverdue = b.dueDate && b.dueDate < today ? 1 : 0;
    if (aOverdue !== bOverdue) return bOverdue - aOverdue;
    const aGoalTier = a.goalId && rawSettings.goalPriorityByGoalId?.get(a.goalId) === "TIER_1" ? 40 : 0;
    const bGoalTier = b.goalId && rawSettings.goalPriorityByGoalId?.get(b.goalId) === "TIER_1" ? 40 : 0;
    const aDuePenalty = a.dueDate ? Math.max(0, diffDaysISO(today, a.dueDate)) * 15 : 150;
    const bDuePenalty = b.dueDate ? Math.max(0, diffDaysISO(today, b.dueDate)) * 15 : 150;
    const aScore = (PRIORITY_WEIGHT[a.priority] ?? 200) + aGoalTier - aDuePenalty;
    const bScore = (PRIORITY_WEIGHT[b.priority] ?? 200) + bGoalTier - bDuePenalty;
    return bScore - aScore;
  });

  const simulatedIntervals = new Map<string, Array<{ start: number; end: number; isBusy?: boolean }>>();
  for (const day of horizonDays) {
    const work = (dayWorkIntervals.get(day) ?? []).map((iv) => ({ start: iv.start, end: iv.end, isBusy: false }));
    const blocked = (dayBlockedIntervals.get(day) ?? []).map((iv) => ({ start: iv.start, end: iv.end, isBusy: true }));
    simulatedIntervals.set(day, [...work, ...blocked]);
  }

  const currentMinuteToday = minuteOfDayInTimezone(nowDate.toISOString(), timeZone);

  function findSlotOnDay(
    date: string,
    duration: number,
    allowTight = false,
    preferredWindow?: { startHour?: number; endHour?: number },
  ): { start: number; end: number } | null {
    const ivs = simulatedIntervals.get(date) ?? [];
    const usedWork = ivs.filter((iv) => !iv.isBusy).reduce((sum, iv) => sum + (iv.end - iv.start), 0);
    const maxAllowed = allowTight ? settings.dailyCapacityMinutes : Math.round(settings.dailyCapacityMinutes * 0.85);
    if (usedWork + duration > maxAllowed) return null;

    const windowStart = clamp(preferredWindow?.startHour ?? settings.workStartHour, settings.workStartHour, settings.workEndHour - 1) * 60;
    const windowEnd = clamp(preferredWindow?.endHour ?? settings.workEndHour, settings.workStartHour + 1, settings.workEndHour) * 60;

    const minStart =
      date === today
        ? Math.max(windowStart, Math.ceil((currentMinuteToday + 15) / 15) * 15)
        : windowStart;
    const sorted = [...ivs].sort((a, b) => a.start - b.start);

    let cursor = minStart;
    for (const block of sorted) {
      if (block.end + settings.bufferMinutes <= cursor) continue;
      if (cursor + duration + settings.bufferMinutes <= block.start) {
        if (cursor + duration <= windowEnd) {
          return { start: cursor, end: cursor + duration };
        }
        return null;
      }
      cursor = Math.max(cursor, block.end + settings.bufferMinutes);
    }
    if (cursor + duration <= windowEnd) {
      return { start: cursor, end: cursor + duration };
    }
    return null;
  }

  const proposedSchedules: ProposedScheduleSlot[] = [];
  for (const action of rankedUnscheduled.slice(0, 12)) {
    const duration = Math.max(
      20,
      Math.min(
        settings.maxContinuousMinutes,
        applyDurationCalibration(action.estimatedDurationMinutes, durationCalibrationFactor, 45),
      ),
    );
    const isUrgent =
      action.priority === "URGENT" || action.priority === "HIGH" || (action.dueDate !== null && action.dueDate <= today);
    const preferredStartDate =
      action.scheduledDate && horizonDays.includes(action.scheduledDate)
        ? action.scheduledDate
        : today;
    const candidateDays = [
      preferredStartDate,
      ...horizonDays.filter((d) => d !== preferredStartDate && d >= today),
    ];

    let placed = false;
    for (const day of candidateDays) {
      const slot = findSlotOnDay(day, duration, isUrgent);
      if (slot) {
        simulatedIntervals.get(day)?.push({ start: slot.start, end: slot.end, isBusy: false });
        const startAt = localDateTimeToISO(day, Math.floor(slot.start / 60), slot.start % 60, timeZone);
        const endAt = localDateTimeToISO(day, Math.floor(slot.end / 60), slot.end % 60, timeZone);
        proposedSchedules.push({
          id: `prop-${action.id}`,
          actionId: action.id,
          actionTitle: action.title,
          priority: action.priority,
          date: day,
          startAt,
          endAt,
          durationMinutes: duration,
          reason:
            action.dueDate && action.dueDate < today
              ? vi
                ? `Việc quá hạn (${action.dueDate}) → xếp vào khung trống sớm nhất có đệm nghỉ ${settings.bufferMinutes}p.`
                : `Overdue (${action.dueDate}) → placed in earliest open slot with ${settings.bufferMinutes}m buffer.`
              : isUrgent
                ? vi
                  ? `Ưu tiên ${action.priority} → xếp khung tập trung sớm, giữ tải ngày an toàn.`
                  : `${action.priority} priority → scheduled early within safe daily capacity.`
                : vi
                  ? `Phân bổ vào ngày thoáng (${day}) để cân bằng tải.`
                  : `Balanced onto lighter day (${day}).`,
        });
        placed = true;
        break;
      }
    }
    if (!placed && action.dueDate && action.dueDate < today) {
      const lightest = [...dailyLoads].sort((a, b) => a.loadRatio - b.loadRatio)[0];
      if (lightest) {
        advice.push(
          vi
            ? `Công việc "${action.title}" chưa tìm được khung trống an toàn — cân nhắc chia nhỏ hoặc dời sang ${lightest.date}.`
            : `"${action.title}" has no safe slot — consider splitting or deferring to ${lightest.date}.`,
        );
      }
    }
  }

  // Generate conflict-free reschedule suggestions for overloaded days & overdue actions
  const rescheduleSuggestions: RescheduleSuggestion[] = [];
  const lightDays = [...dailyLoads]
    .filter((d) => d.date > today && d.loadRatio < 0.75)
    .sort((a, b) => a.loadRatio - b.loadRatio);

  for (const dayMetric of overloadedDays) {
    const dayBlocks = (dayWorkIntervals.get(dayMetric.date) ?? [])
      .filter((iv) => iv.schedule)
      .map((iv) => ({ iv, action: actionMap.get(iv.schedule!.actionId) }))
      .filter(
        (entry) =>
          entry.action &&
          entry.action.status !== "COMPLETED" &&
          (entry.action.priority === "LOW" || entry.action.priority === "MEDIUM"),
      );

    for (const candidate of dayBlocks.slice(0, 3)) {
      if (!candidate.iv.schedule || !candidate.action) continue;
      const dur = Math.max(30, candidate.iv.end - candidate.iv.start);
      for (const targetDay of lightDays) {
        const slot = findSlotOnDay(targetDay.date, dur, false);
        if (slot) {
          simulatedIntervals.get(targetDay.date)?.push({ start: slot.start, end: slot.end, isBusy: false });
          rescheduleSuggestions.push({
            id: `resched-${candidate.iv.schedule.id}`,
            kind: "MOVE_SCHEDULE",
            actionId: candidate.action.id,
            actionTitle: candidate.action.title,
            scheduleId: candidate.iv.schedule.id,
            fromDate: dayMetric.date,
            toDate: targetDay.date,
            proposedStartAt: localDateTimeToISO(targetDay.date, Math.floor(slot.start / 60), slot.start % 60, timeZone),
            proposedEndAt: localDateTimeToISO(targetDay.date, Math.floor(slot.end / 60), slot.end % 60, timeZone),
            reason: vi
              ? `Ngày ${dayMetric.date} đang tải ${Math.round(dayMetric.loadRatio * 100)}% → dời sang ${targetDay.date} (${Math.round(targetDay.loadRatio * 100)}% tải).`
              : `${dayMetric.date} is at ${Math.round(dayMetric.loadRatio * 100)}% load → move to ${targetDay.date} (${Math.round(targetDay.loadRatio * 100)}% load).`,
          });
          break;
        }
      }
    }
  }

  for (const overdue of overdueActions.slice(0, 4)) {
    const targetDay = dailyLoads.find((d) => d.date >= today && d.loadRatio < 0.75) ?? dailyLoads[1] ?? dailyLoads[0];
    if (!targetDay) continue;
    rescheduleSuggestions.push({
      id: `due-${overdue.id}`,
      kind: "SHIFT_DUE_DATE",
      actionId: overdue.id,
      actionTitle: overdue.title,
      fromDate: overdue.dueDate!,
      toDate: targetDay.date,
      reason: vi
        ? `Quá hạn từ ${overdue.dueDate} → cập nhật hạn mới sang ${targetDay.date} để giảm áp lực tồn đọng.`
        : `Overdue since ${overdue.dueDate} → shift due date to ${targetDay.date}.`,
    });
  }

  return {
    generatedAt: nowDate.toISOString(),
    timeZone,
    today,
    settings,
    dailyLoads,
    burnoutScore,
    burnoutLevel,
    overdueCount: overdueActions.length,
    unscheduledCount: unscheduledActions.length,
    overloadedDays,
    conflicts,
    warnings,
    advice,
    proposedSchedules,
    rescheduleSuggestions,
  };
}

export function findConflictFreeSlots(
  actions: Action[],
  schedules: Schedule[],
  params: {
    startDate: string;
    endDate: string;
    durationMinutes: number;
    preferredStartHour?: number;
    preferredEndHour?: number;
    settings?: Partial<ScheduleEngineSettings>;
    excludeScheduleId?: string;
    maxResults?: number;
  },
): FreeSlot[] {
  const timeZone = normalizeTimezone(params.settings?.timeZone ?? DEFAULT_TIMEZONE);
  const nowDate = params.settings?.now ?? new Date();
  const today = formatDateInTimezone(nowDate, timeZone);
  const dailyCapacityMinutes = clamp(params.settings?.dailyCapacityMinutes ?? 360, 60, 720);
  const workStartHour = clamp(params.settings?.workStartHour ?? 8, 5, 14);
  const workEndHour = clamp(params.settings?.workEndHour ?? 21, 14, 23);
  const bufferMinutes = clamp(params.settings?.bufferMinutes ?? 15, 5, 45);
  const duration = clamp(params.durationMinutes, 15, 240);
  const maxResults = params.maxResults ?? 10;

  const spanDays = Math.max(1, Math.min(28, diffDaysISO(params.startDate, params.endDate) + 1));
  const candidateDays = Array.from({ length: spanDays }, (_, i) => addDaysISO(params.startDate, i));
  const currentMinuteToday = minuteOfDayInTimezone(nowDate.toISOString(), timeZone);
  const activeSchedules = schedules.filter((s) => s.id !== params.excludeScheduleId);

  const sim = simulateScheduleAndWorkload(actions, activeSchedules, {
    ...params.settings,
    horizonDays: Math.max(7, spanDays),
    timeZone,
    now: nowDate,
  }, params.startDate);
  const loadByDate = new Map(sim.dailyLoads.map((d) => [d.date, d.loadRatio]));

  const slots: FreeSlot[] = [];
  for (const day of candidateDays) {
    if (slots.length >= maxResults) break;
    if (day < today) continue;

    const workIntervals: Array<{ start: number; end: number }> = [];
    for (const s of activeSchedules) {
      if (formatDateInTimezone(new Date(s.startAt), timeZone) === day) {
        const st = minuteOfDayInTimezone(s.startAt, timeZone);
        const en = Math.max(st + 15, minuteOfDayInTimezone(s.endAt, timeZone));
        workIntervals.push({ start: st, end: en });
      }
    }
    const usedWork = workIntervals.reduce((sum, iv) => sum + (iv.end - iv.start), 0);
    if (usedWork + duration > dailyCapacityMinutes) continue;

    const busyIntervals: Array<{ start: number; end: number }> = [];
    const dow = weekdayOfDate(day);
    for (const bw of params.settings?.busyWindows ?? []) {
      if (bw.daysOfWeek.includes(dow)) {
        busyIntervals.push({ start: bw.startMinute, end: bw.endMinute });
      }
    }

    const winStart = clamp(params.preferredStartHour ?? workStartHour, workStartHour, workEndHour - 1) * 60;
    const winEnd = clamp(params.preferredEndHour ?? workEndHour, workStartHour + 1, workEndHour) * 60;
    let cursor = day === today ? Math.max(winStart, Math.ceil((currentMinuteToday + 15) / 15) * 15) : winStart;
    const sorted = [...workIntervals, ...busyIntervals].sort((a, b) => a.start - b.start);

    for (const block of sorted) {
      if (block.end + bufferMinutes <= cursor) continue;
      if (cursor + duration + bufferMinutes <= block.start && cursor + duration <= winEnd) {
        const startAt = localDateTimeToISO(day, Math.floor(cursor / 60), cursor % 60, timeZone);
        const endAt = localDateTimeToISO(day, Math.floor((cursor + duration) / 60), (cursor + duration) % 60, timeZone);
        slots.push({
          date: day,
          startAt,
          endAt,
          startLocal: timeStringInTimezone(startAt, timeZone),
          endLocal: timeStringInTimezone(endAt, timeZone),
          durationMinutes: duration,
          dayLoadRatio: loadByDate.get(day) ?? Number((usedWork / dailyCapacityMinutes).toFixed(2)),
        });
        if (slots.length >= maxResults) break;
      }
      cursor = Math.max(cursor, block.end + bufferMinutes);
    }

    if (slots.length < maxResults && cursor + duration <= winEnd) {
      const startAt = localDateTimeToISO(day, Math.floor(cursor / 60), cursor % 60, timeZone);
      const endAt = localDateTimeToISO(day, Math.floor((cursor + duration) / 60), (cursor + duration) % 60, timeZone);
      slots.push({
        date: day,
        startAt,
        endAt,
        startLocal: timeStringInTimezone(startAt, timeZone),
        endLocal: timeStringInTimezone(endAt, timeZone),
        durationMinutes: duration,
        dayLoadRatio: loadByDate.get(day) ?? Number((usedWork / dailyCapacityMinutes).toFixed(2)),
      });
    }
  }

  return slots;
}
