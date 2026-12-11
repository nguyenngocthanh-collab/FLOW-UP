import type { Action } from "../action/action.types.ts";
import type { CalibratedCapacitySnapshot } from "../planning/adaptive-capacity.ts";
import type { ScheduleEntry } from "../planning/planning.types.ts";
import {
  findConflictFreeSlots,
  simulateScheduleAndWorkload,
  type FreeSlot,
} from "../planning/schedule-engine.ts";
import {
  addDaysISO,
  diffDaysISO,
  formatDateInTimezone,
  localDateTimeToISO,
  minuteOfDayInTimezone,
  normalizeTimezone,
  timeStringInTimezone,
  weekdayOfDate,
} from "../planning/timezone-utils.ts";
import type { BusyWindow } from "../../infrastructure/repositories/sqlite-agent.repository.ts";
import {
  computeLocalEndISO,
  type AgentOperation,
  type TradeOffChoice,
} from "./agent-operations.ts";
import type { HardConstraintsInput } from "./constraint-extractor.ts";

export interface DeterministicPlannerContext {
  today: string;
  timeZone: string;
  lang: "vi" | "en";
  capacity: CalibratedCapacitySnapshot;
  actions: Action[];
  schedules: ScheduleEntry[];
  hardConstraints?: HardConstraintsInput;
}

export interface PlanScheduleParams {
  actionIds?: string[];
  filter?: "overdue" | "unscheduled_high" | "all_unscheduled";
  startDate?: string;
  endDate?: string;
  preference?: "morning" | "afternoon" | "spread";
  maxActions?: number;
}

export interface PlanScheduleResult {
  scheduled: Array<{
    actionId: string;
    title: string;
    date: string;
    startLocal: string;
    endLocal: string;
    durationMinutes: number;
  }>;
  unfitActions: Array<{
    actionId: string;
    title: string;
    durationMinutes: number;
    reason: string;
  }>;
  shortfallMinutes: number;
  operations: AgentOperation[];
  summary: string;
}

export interface RescheduleRangeParams {
  fromDate: string;
  fromEndDate?: string;
  toDate?: string;
  strategy?: "move_all_spread" | "keep_urgent_move_rest" | "defer_low_medium";
  horizonDays?: number;
}

export interface RescheduleRangeResult {
  fromDate: string;
  fromEndDate: string;
  toDate?: string;
  strategy: "move_all_spread" | "keep_urgent_move_rest" | "defer_low_medium";
  movedCount: number;
  keptCount: number;
  unfitCount: number;
  targetDateOverloaded: boolean;
  targetOverloadMinutes: number;
  operations: AgentOperation[];
  alternatives: TradeOffChoice[];
  warnings: string[];
  summary: string;
}

export interface RebalanceOverloadResult {
  hasOverload: boolean;
  overloadedDays: Array<{ date: string; loadRatio: number; totalLoadMinutes: number; capacityMinutes: number }>;
  totalDeficitMinutes: number;
  choices: TradeOffChoice[];
  summary: string;
}

const PRIORITY_WEIGHT: Record<string, number> = {
  URGENT: 400,
  HIGH: 300,
  MEDIUM: 200,
  LOW: 100,
};

function mergeBusyWindows(capacity: CalibratedCapacitySnapshot, hc?: HardConstraintsInput): BusyWindow[] {
  const merged: BusyWindow[] = [...(capacity.busyWindows ?? [])];
  for (const slot of hc?.fixedBusySlots ?? []) {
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

function isSlotAllowedByHardConstraints(
  date: string,
  startMin: number,
  durationMinutes: number,
  hc: HardConstraintsInput | undefined,
  dayAddedMinutes: Map<string, number>,
): boolean {
  const endMin = startMin + durationMinutes;
  if (hc) {
    const dow = weekdayOfDate(date);
    for (const slot of hc.fixedBusySlots ?? []) {
      const matchesDay = slot.date ? slot.date === date : Boolean(slot.daysOfWeek?.includes(dow));
      if (matchesDay && slot.startMinute < endMin && slot.endMinute > startMin) {
        return false;
      }
    }
    if (hc.noWorkBeforeMinute !== undefined && startMin < hc.noWorkBeforeMinute) return false;
    if (hc.noWorkAfterMinute !== undefined && endMin > hc.noWorkAfterMinute) return false;
    if (hc.maxDailyMinutes !== undefined) {
      const alreadyAdded = dayAddedMinutes.get(date) ?? 0;
      if (alreadyAdded + durationMinutes > hc.maxDailyMinutes) return false;
    }
  }
  return true;
}

function createSlotNow(today: string, workStartHour: number, tz: string): Date {
  const sysToday = formatDateInTimezone(new Date(), tz);
  if (today === sysToday) return new Date();
  return new Date(localDateTimeToISO(today, workStartHour, 0, tz));
}

function pickSafeSlot(params: {
  actions: Action[];
  virtualSchedules: ScheduleEntry[];
  capacity: CalibratedCapacitySnapshot;
  hardConstraints?: HardConstraintsInput;
  dayAddedMinutes: Map<string, number>;
  candidateDays: string[];
  durationMinutes: number;
  today: string;
  timeZone: string;
  preferredStartHour?: number;
  preferredEndHour?: number;
  excludeScheduleId?: string;
}): FreeSlot | null {
  const tz = normalizeTimezone(params.timeZone);
  const hc = params.hardConstraints;
  const effectiveBusy = mergeBusyWindows(params.capacity, hc);
  const effectiveCap = Math.min(
    params.capacity.dailyCapacityMinutes,
    hc?.maxDailyMinutes ?? params.capacity.dailyCapacityMinutes,
  );
  const effectiveCont = Math.min(
    params.capacity.maxContinuousMinutes,
    hc?.maxContinuousMinutes ?? params.capacity.maxContinuousMinutes,
  );
  const workStart =
    hc?.noWorkBeforeMinute !== undefined
      ? Math.max(params.capacity.workStartHour, Math.ceil(hc.noWorkBeforeMinute / 60))
      : params.capacity.workStartHour;
  const workEnd =
    hc?.noWorkAfterMinute !== undefined
      ? Math.min(params.capacity.workEndHour, Math.floor(hc.noWorkAfterMinute / 60))
      : params.capacity.workEndHour;

  const safeWorkStart = Math.min(workStart, Math.max(5, workEnd - 1));
  const safeWorkEnd = Math.max(workEnd, safeWorkStart + 1);
  const nowForSlots = createSlotNow(params.today, safeWorkStart, tz);

  const settings = {
    dailyCapacityMinutes: effectiveCap,
    workStartHour: safeWorkStart,
    workEndHour: safeWorkEnd,
    maxContinuousMinutes: effectiveCont,
    bufferMinutes: params.capacity.bufferMinutes,
    busyWindows: effectiveBusy,
    timeZone: tz,
    now: nowForSlots,
  };

  for (const day of params.candidateDays) {
    const rawSlots = findConflictFreeSlots(params.actions, params.virtualSchedules, {
      startDate: day,
      endDate: day,
      durationMinutes: params.durationMinutes,
      preferredStartHour: params.preferredStartHour,
      preferredEndHour: params.preferredEndHour,
      settings,
      excludeScheduleId: params.excludeScheduleId,
      maxResults: 6,
    });
    for (const s of rawSlots) {
      const startMin = minuteOfDayInTimezone(s.startAt, tz);
      if (isSlotAllowedByHardConstraints(s.date, startMin, params.durationMinutes, hc, params.dayAddedMinutes)) {
        return s;
      }
    }
  }
  return null;
}

/**
 * Deterministically schedules open actions into conflict-free slots respecting capacity,
 * busy windows, hard constraints, and user time preference (`morning` | `afternoon` | `spread`).
 */
export function planScheduleDeterministic(
  ctx: DeterministicPlannerContext,
  params: PlanScheduleParams = {},
): PlanScheduleResult {
  const vi = ctx.lang === "vi";
  const tz = normalizeTimezone(ctx.timeZone);
  const startDate = params.startDate ?? ctx.today;
  const endDate = params.endDate ?? addDaysISO(startDate, 6);
  const preference = params.preference ?? "spread";
  const maxActions = Math.max(1, Math.min(15, params.maxActions ?? 10));

  const effectiveMaxCont = Math.min(
    ctx.capacity.maxContinuousMinutes,
    ctx.hardConstraints?.maxContinuousMinutes ?? ctx.capacity.maxContinuousMinutes,
  );
  const effectiveCap = Math.min(
    ctx.capacity.dailyCapacityMinutes,
    ctx.hardConstraints?.maxDailyMinutes ?? ctx.capacity.dailyCapacityMinutes,
  );

  const scheduledActionIds = new Set(ctx.schedules.map((s) => s.actionId));
  const openActions = ctx.actions.filter(
    (a) => !a.archivedAt && a.status !== "COMPLETED" && a.status !== "CANCELLED",
  );

  let targets: Action[];
  if (params.actionIds && params.actionIds.length > 0) {
    const idSet = new Set(params.actionIds);
    targets = openActions.filter((a) => idSet.has(a.id));
  } else if (params.filter === "overdue") {
    targets = openActions.filter((a) => !scheduledActionIds.has(a.id) && a.dueDate !== null && a.dueDate < ctx.today);
  } else if (params.filter === "unscheduled_high") {
    targets = openActions.filter(
      (a) => !scheduledActionIds.has(a.id) && (a.priority === "URGENT" || a.priority === "HIGH"),
    );
  } else {
    targets = openActions.filter((a) => !scheduledActionIds.has(a.id));
  }

  targets = [...targets]
    .sort((a, b) => {
      const aOver = a.dueDate && a.dueDate < ctx.today ? 1 : 0;
      const bOver = b.dueDate && b.dueDate < ctx.today ? 1 : 0;
      if (aOver !== bOver) return bOver - aOver;
      const pwDiff = (PRIORITY_WEIGHT[b.priority] ?? 200) - (PRIORITY_WEIGHT[a.priority] ?? 200);
      if (pwDiff !== 0) return pwDiff;
      return (a.dueDate ?? "9999-12-31").localeCompare(b.dueDate ?? "9999-12-31");
    })
    .slice(0, maxActions);

  const spanDays = Math.max(1, Math.min(28, diffDaysISO(startDate, endDate) + 1));
  const horizonDaysList = Array.from({ length: spanDays }, (_, i) => addDaysISO(startDate, i));

  const sim = simulateScheduleAndWorkload(
    ctx.actions,
    ctx.schedules,
    {
      dailyCapacityMinutes: effectiveCap,
      workStartHour: ctx.capacity.workStartHour,
      workEndHour: ctx.capacity.workEndHour,
      maxContinuousMinutes: effectiveMaxCont,
      bufferMinutes: ctx.capacity.bufferMinutes,
      busyWindows: mergeBusyWindows(ctx.capacity, ctx.hardConstraints),
      horizonDays: Math.max(7, spanDays),
      timeZone: tz,
      lang: ctx.lang,
    },
    startDate,
  );
  const loadByDate = new Map<string, number>();
  for (const d of sim.dailyLoads) {
    loadByDate.set(d.date, d.totalLoadMinutes);
  }

  const virtualSchedules = [...ctx.schedules];
  const dayAddedMinutes = new Map<string, number>();
  const scheduled: PlanScheduleResult["scheduled"] = [];
  const unfitActions: PlanScheduleResult["unfitActions"] = [];
  const operations: AgentOperation[] = [];

  for (const act of targets) {
    const rawDur = act.estimatedDurationMinutes ?? 45;
    const duration = Math.max(15, Math.min(effectiveMaxCont, rawDur));

    const validDaysForAct = horizonDaysList.filter((d) => {
      if (act.dueDate && act.dueDate >= startDate && d > act.dueDate) return false;
      return true;
    });
    const daysPool = validDaysForAct.length > 0 ? validDaysForAct : horizonDaysList;

    const orderedDays =
      preference === "spread"
        ? [...daysPool].sort((a, b) => (loadByDate.get(a) ?? 0) - (loadByDate.get(b) ?? 0))
        : daysPool;

    const prefRange =
      preference === "morning"
        ? { preferredStartHour: ctx.capacity.workStartHour, preferredEndHour: 12 }
        : preference === "afternoon"
          ? { preferredStartHour: 13, preferredEndHour: Math.min(18, ctx.capacity.workEndHour) }
          : {};

    let slot = pickSafeSlot({
      actions: ctx.actions,
      virtualSchedules,
      capacity: ctx.capacity,
      hardConstraints: ctx.hardConstraints,
      dayAddedMinutes,
      candidateDays: orderedDays,
      durationMinutes: duration,
      today: ctx.today,
      timeZone: tz,
      ...prefRange,
    });

    // Fallback to full day window if morning/afternoon window had no fit
    if (!slot && preference !== "spread") {
      slot = pickSafeSlot({
        actions: ctx.actions,
        virtualSchedules,
        capacity: ctx.capacity,
        hardConstraints: ctx.hardConstraints,
        dayAddedMinutes,
        candidateDays: orderedDays,
        durationMinutes: duration,
        today: ctx.today,
        timeZone: tz,
      });
    }

    if (slot) {
      const startMin = minuteOfDayInTimezone(slot.startAt, tz);
      virtualSchedules.push({
        id: `planned-${act.id}`,
        actionId: act.id,
        dailyPlanId: null,
        startAt: slot.startAt,
        endAt: slot.endAt,
        createdAt: slot.startAt,
        updatedAt: slot.startAt,
      });
      dayAddedMinutes.set(slot.date, (dayAddedMinutes.get(slot.date) ?? 0) + duration);
      loadByDate.set(slot.date, (loadByDate.get(slot.date) ?? 0) + duration);

      operations.push({
        kind: "SCHEDULE_ACTION",
        actionId: act.id,
        date: slot.date,
        startHour: Math.floor(startMin / 60),
        startMinute: startMin % 60,
        durationMinutes: duration,
      });
      scheduled.push({
        actionId: act.id,
        title: act.title,
        date: slot.date,
        startLocal: timeStringInTimezone(slot.startAt, tz),
        endLocal: timeStringInTimezone(slot.endAt, tz),
        durationMinutes: duration,
      });
    } else {
      unfitActions.push({
        actionId: act.id,
        title: act.title,
        durationMinutes: duration,
        reason: vi
          ? `Không đủ quỹ giờ/slot trống trong khoảng ${startDate}..${endDate} mà không gây quá tải hoặc trùng lịch.`
          : `Insufficient conflict-free capacity between ${startDate} and ${endDate}.`,
      });
    }
  }

  const shortfallMinutes = unfitActions.reduce((s, u) => s + u.durationMinutes, 0);
  const summary = vi
    ? `Đã tìm được khung trống cho ${scheduled.length}/${targets.length} việc${unfitActions.length > 0 ? ` (${unfitActions.length} việc chưa đủ quỹ giờ, thiếu ${shortfallMinutes}p)` : ""}.`
    : `Scheduled ${scheduled.length}/${targets.length} task(s)${unfitActions.length > 0 ? ` (${unfitActions.length} could not fit, shortfall ${shortfallMinutes}m)` : ""}.`;

  return { scheduled, unfitActions, shortfallMinutes, operations, summary };
}

/**
 * Deterministically reschedules schedules and due tasks from `[fromDate..fromEndDate]`
 * onto `toDate` or lightest conflict-free days according to `strategy`.
 * Reports target-day overload explicitly with 2 conflict-free alternatives.
 */
export function rescheduleRangeDeterministic(
  ctx: DeterministicPlannerContext,
  params: RescheduleRangeParams,
): RescheduleRangeResult {
  const vi = ctx.lang === "vi";
  const tz = normalizeTimezone(ctx.timeZone);
  const fromDate = params.fromDate;
  const fromEndDate = params.fromEndDate ?? fromDate;
  const strategy = params.strategy ?? "move_all_spread";
  const horizonDays = Math.max(5, Math.min(21, params.horizonDays ?? 10));

  const actionMap = new Map(ctx.actions.map((a) => [a.id, a]));
  const effectiveCap = Math.min(
    ctx.capacity.dailyCapacityMinutes,
    ctx.hardConstraints?.maxDailyMinutes ?? ctx.capacity.dailyCapacityMinutes,
  );
  const effectiveMaxCont = Math.min(
    ctx.capacity.maxContinuousMinutes,
    ctx.hardConstraints?.maxContinuousMinutes ?? ctx.capacity.maxContinuousMinutes,
  );

  const schedulesInRange = ctx.schedules.filter((s) => {
    const d = formatDateInTimezone(new Date(s.startAt), tz);
    return d >= fromDate && d <= fromEndDate;
  });

  const scheduledActionIds = new Set(ctx.schedules.map((s) => s.actionId));
  const dueOnlyInRange = ctx.actions.filter(
    (a) =>
      !a.archivedAt &&
      a.status !== "COMPLETED" &&
      a.status !== "CANCELLED" &&
      !scheduledActionIds.has(a.id) &&
      ((a.dueDate && a.dueDate >= fromDate && a.dueDate <= fromEndDate) ||
        (a.scheduledDate && a.scheduledDate >= fromDate && a.scheduledDate <= fromEndDate)),
  );

  const shouldMovePriority = (priority: Action["priority"]): boolean => {
    if (strategy === "move_all_spread") return true;
    if (strategy === "keep_urgent_move_rest") return priority !== "URGENT";
    return priority === "LOW" || priority === "MEDIUM";
  };

  const movableSchedules = schedulesInRange.filter((s) => {
    const act = actionMap.get(s.actionId);
    return shouldMovePriority(act?.priority ?? "MEDIUM");
  });
  const movableDueActions = dueOnlyInRange.filter((a) => shouldMovePriority(a.priority));

  const keptCount =
    (schedulesInRange.length - movableSchedules.length) +
    (dueOnlyInRange.length - movableDueActions.length);

  const searchStart = params.toDate && params.toDate >= ctx.today ? params.toDate : addDaysISO(fromEndDate, 1);
  const sim = simulateScheduleAndWorkload(
    ctx.actions,
    ctx.schedules,
    {
      dailyCapacityMinutes: effectiveCap,
      workStartHour: ctx.capacity.workStartHour,
      workEndHour: ctx.capacity.workEndHour,
      maxContinuousMinutes: effectiveMaxCont,
      bufferMinutes: ctx.capacity.bufferMinutes,
      busyWindows: mergeBusyWindows(ctx.capacity, ctx.hardConstraints),
      horizonDays,
      timeZone: tz,
      lang: ctx.lang,
    },
    ctx.today,
  );

  const loadByDate = new Map<string, number>();
  for (const d of sim.dailyLoads) {
    loadByDate.set(d.date, d.totalLoadMinutes);
  }

  const candidateDays = sim.dailyLoads
    .map((d) => d.date)
    .filter((d) => d >= ctx.today && !(d >= fromDate && d <= fromEndDate));
  if (params.toDate && !candidateDays.includes(params.toDate)) {
    candidateDays.unshift(params.toDate);
  }
  const lightestDays = [...candidateDays].sort((a, b) => (loadByDate.get(a) ?? 0) - (loadByDate.get(b) ?? 0));

  // Measure targetDate overload if toDate was explicitly requested
  const movingMinutesTotal =
    movableSchedules.reduce(
      (s, sc) => s + Math.max(15, Math.round((Date.parse(sc.endAt) - Date.parse(sc.startAt)) / 60000)),
      0,
    ) + movableDueActions.reduce((s, a) => s + (a.estimatedDurationMinutes ?? 45), 0);

  let targetDateOverloaded = false;
  let targetOverloadMinutes = 0;
  const warnings: string[] = [];
  if (params.toDate) {
    const existingTargetLoad = loadByDate.get(params.toDate) ?? 0;
    const projectedTargetLoad = existingTargetLoad + movingMinutesTotal;
    if (projectedTargetLoad > effectiveCap) {
      targetDateOverloaded = true;
      targetOverloadMinutes = projectedTargetLoad - effectiveCap;
      warnings.push(
        vi
          ? `Ngày đích ${params.toDate} sẽ quá tải (${projectedTargetLoad}/${effectiveCap}p, vượt ${targetOverloadMinutes}p).`
          : `Target date ${params.toDate} would overload (${projectedTargetLoad}/${effectiveCap}m, +${targetOverloadMinutes}m over cap).`,
      );
    }
  }

  const buildOpsForOrder = (orderedDays: string[], filterLowMedOnly = false): { ops: AgentOperation[]; moved: number; unfit: number } => {
    const ops: AgentOperation[] = [];
    const virtualSchedules = [...ctx.schedules];
    const dayAddedMinutes = new Map<string, number>();
    const localLoads = new Map(loadByDate);
    let moved = 0;
    let unfit = 0;

    const schedList = filterLowMedOnly
      ? schedulesInRange.filter((s) => {
          const p = actionMap.get(s.actionId)?.priority ?? "MEDIUM";
          return p === "LOW" || p === "MEDIUM";
        })
      : movableSchedules;

    const dueList = filterLowMedOnly
      ? dueOnlyInRange.filter((a) => a.priority === "LOW" || a.priority === "MEDIUM")
      : movableDueActions;

    for (const sched of schedList) {
      const act = actionMap.get(sched.actionId);
      const dur = Math.min(
        effectiveMaxCont,
        Math.max(15, Math.round((Date.parse(sched.endAt) - Date.parse(sched.startAt)) / 60000)),
      );
      const sortedDays = [...orderedDays].sort((a, b) => (localLoads.get(a) ?? 0) - (localLoads.get(b) ?? 0));
      const slot = pickSafeSlot({
        actions: ctx.actions,
        virtualSchedules,
        capacity: ctx.capacity,
        hardConstraints: ctx.hardConstraints,
        dayAddedMinutes,
        candidateDays: sortedDays,
        durationMinutes: dur,
        today: ctx.today,
        timeZone: tz,
        excludeScheduleId: sched.id,
      });
      if (slot) {
        const idx = virtualSchedules.findIndex((x) => x.id === sched.id);
        if (idx >= 0) {
          virtualSchedules[idx] = { ...virtualSchedules[idx], startAt: slot.startAt, endAt: slot.endAt };
        }
        dayAddedMinutes.set(slot.date, (dayAddedMinutes.get(slot.date) ?? 0) + dur);
        localLoads.set(slot.date, (localLoads.get(slot.date) ?? 0) + dur);
        ops.push({
          kind: "MOVE_SCHEDULE",
          scheduleId: sched.id,
          actionId: sched.actionId,
          actionTitle: act?.title ?? "Scheduled action",
          fromStartAt: sched.startAt,
          fromEndAt: sched.endAt,
          toStartAt: slot.startAt,
          toEndAt: slot.endAt,
        });
        moved++;
      } else {
        unfit++;
      }
    }

    for (const act of dueList) {
      const dur = act.estimatedDurationMinutes ?? 45;
      const bestDay =
        [...orderedDays].find((d) => (localLoads.get(d) ?? 0) + dur <= effectiveCap) ??
        [...orderedDays].sort((a, b) => (localLoads.get(a) ?? 0) - (localLoads.get(b) ?? 0))[0] ??
        searchStart;
      localLoads.set(bestDay, (localLoads.get(bestDay) ?? 0) + dur);
      ops.push({
        kind: "SHIFT_DUE_DATE",
        actionId: act.id,
        actionTitle: act.title,
        fromDueDate: act.dueDate,
        toDueDate: bestDay,
      });
      moved++;
    }

    return { ops, moved, unfit };
  };

  // Primary operations: respect toDate first when not overloaded; otherwise spread across lightestDays
  const primaryDayOrder =
    params.toDate && !targetDateOverloaded
      ? [params.toDate, ...lightestDays.filter((d) => d !== params.toDate)]
      : lightestDays;
  const primaryBuilt = buildOpsForOrder(primaryDayOrder);

  const alternatives: TradeOffChoice[] = [];
  if (targetDateOverloaded || primaryBuilt.ops.length > 0) {
    const spreadBuilt = buildOpsForOrder(lightestDays);
    if (spreadBuilt.ops.length > 0) {
      alternatives.push({
        optionId: "opt-spread-clean",
        label: vi ? "Dàn đều sang các ngày thoáng không xung đột" : "Spread cleanly onto lightest days",
        rationale: vi
          ? "Phân bổ vào các ngày còn dư sức chứa để tránh quá tải ngày đích."
          : "Distributes tasks onto days with spare capacity to avoid overloading target date.",
        impactSummary: vi
          ? `Dời ${spreadBuilt.moved} mục an toàn, 0 xung đột.`
          : `Relocates ${spreadBuilt.moved} item(s) with 0 conflicts.`,
        isRecommended: true,
        operations: spreadBuilt.ops,
      });
    }

    const deferLowBuilt = buildOpsForOrder(lightestDays, true);
    if (deferLowBuilt.ops.length > 0) {
      alternatives.push({
        optionId: "opt-defer-low-medium",
        label: vi ? "Chỉ dời việc ưu tiên Thấp/Trung bình, giữ việc Khẩn/Cao" : "Move Low/Medium only, keep High/Urgent",
        rationale: vi
          ? "Bảo toàn tiến độ các đầu việc quan trọng nhất, chỉ giãn tải việc nhẹ."
          : "Protects critical priorities while offloading flexible tasks.",
        impactSummary: vi
          ? `Dời ${deferLowBuilt.moved} việc nhẹ sang ngày thoáng.`
          : `Shifts ${deferLowBuilt.moved} flexible item(s) to lighter days.`,
        operations: deferLowBuilt.ops,
      });
    } else if (primaryBuilt.ops.length > 0 && params.toDate) {
      const keepFirstHalf = primaryBuilt.ops.slice(0, Math.max(1, Math.ceil(primaryBuilt.ops.length / 2)));
      alternatives.push({
        optionId: "opt-partial-move",
        label: vi ? `Chỉ chuyển ${keepFirstHalf.length} việc sang ${params.toDate}` : `Move only ${keepFirstHalf.length} item(s) to ${params.toDate}`,
        rationale: vi
          ? "Giữ ngày đích vừa ngưỡng sức chứa bằng cách giảm số lượng việc chuyển."
          : "Keeps target date within safe capacity by moving fewer items.",
        impactSummary: vi ? `Chuyển ${keepFirstHalf.length} mục ưu tiên.` : `Moves ${keepFirstHalf.length} priority item(s).`,
        operations: keepFirstHalf,
      });
    }
  }

  const summary = vi
    ? `Dời ${primaryBuilt.moved} mục từ ${fromDate}${fromEndDate !== fromDate ? `..${fromEndDate}` : ""} (giữ nguyên ${keptCount} mục)${warnings.length > 0 ? `. ${warnings[0]}` : "."}`
    : `Rescheduled ${primaryBuilt.moved} item(s) from ${fromDate} (kept ${keptCount})${warnings.length > 0 ? `. ${warnings[0]}` : "."}`;

  return {
    fromDate,
    fromEndDate,
    toDate: params.toDate,
    strategy,
    movedCount: primaryBuilt.moved,
    keptCount,
    unfitCount: primaryBuilt.unfit,
    targetDateOverloaded,
    targetOverloadMinutes,
    operations: primaryBuilt.ops,
    alternatives,
    warnings,
    summary,
  };
}

/**
 * Deterministically inspects overloaded days in the horizon and produces 2-3 conflict-free
 * TradeOffChoices (`defer_low`, `spread_all`, `split_or_next_week`).
 */
export function rebalanceOverloadDeterministic(
  ctx: DeterministicPlannerContext,
  params: { startDate?: string; horizonDays?: number } = {},
): RebalanceOverloadResult {
  const vi = ctx.lang === "vi";
  const tz = normalizeTimezone(ctx.timeZone);
  const startDate = params.startDate ?? ctx.today;
  const horizonDays = Math.max(5, Math.min(21, params.horizonDays ?? 10));

  const effectiveCap = Math.min(
    ctx.capacity.dailyCapacityMinutes,
    ctx.hardConstraints?.maxDailyMinutes ?? ctx.capacity.dailyCapacityMinutes,
  );
  const effectiveMaxCont = Math.min(
    ctx.capacity.maxContinuousMinutes,
    ctx.hardConstraints?.maxContinuousMinutes ?? ctx.capacity.maxContinuousMinutes,
  );

  const sim = simulateScheduleAndWorkload(
    ctx.actions,
    ctx.schedules,
    {
      dailyCapacityMinutes: effectiveCap,
      workStartHour: ctx.capacity.workStartHour,
      workEndHour: ctx.capacity.workEndHour,
      maxContinuousMinutes: effectiveMaxCont,
      bufferMinutes: ctx.capacity.bufferMinutes,
      busyWindows: mergeBusyWindows(ctx.capacity, ctx.hardConstraints),
      horizonDays,
      timeZone: tz,
      lang: ctx.lang,
    },
    startDate,
  );

  const overloadedDays = sim.overloadedDays.map((d) => ({
    date: d.date,
    loadRatio: d.loadRatio,
    totalLoadMinutes: d.totalLoadMinutes,
    capacityMinutes: d.capacityMinutes,
  }));
  const totalDeficitMinutes = overloadedDays.reduce(
    (s, d) => s + Math.max(0, d.totalLoadMinutes - d.capacityMinutes),
    0,
  );

  if (overloadedDays.length === 0) {
    return {
      hasOverload: false,
      overloadedDays: [],
      totalDeficitMinutes: 0,
      choices: [],
      summary: vi
        ? `Trong ${horizonDays} ngày tới không có ngày nào vượt ngưỡng tải (${Math.round(effectiveCap / 60 * 10) / 10}h/ngày).`
        : `No overloaded days detected in the next ${horizonDays} days.`,
    };
  }

  const overloadedDateSet = new Set(overloadedDays.map((d) => d.date));
  const actionMap = new Map(ctx.actions.map((a) => [a.id, a]));
  const scheduledActionIds = new Set(ctx.schedules.map((s) => s.actionId));

  const lightDays = sim.dailyLoads
    .filter((d) => d.date >= startDate && !overloadedDateSet.has(d.date) && d.loadRatio < 0.85)
    .sort((a, b) => a.loadRatio - b.loadRatio)
    .map((d) => d.date);

  const extendedDays = [
    ...lightDays,
    addDaysISO(startDate, horizonDays),
    addDaysISO(startDate, horizonDays + 1),
    addDaysISO(startDate, horizonDays + 2),
  ];

  const loadMap = new Map(sim.dailyLoads.map((d) => [d.date, d.totalLoadMinutes]));

  const buildChoiceOps = (mode: "defer_low" | "spread_all"): AgentOperation[] => {
    const ops: AgentOperation[] = [];
    const virtualSchedules = [...ctx.schedules];
    const dayAdded = new Map<string, number>();
    const localLoad = new Map(loadMap);

    for (const ov of overloadedDays) {
      let dayLoad = localLoad.get(ov.date) ?? ov.totalLoadMinutes;
      const targetMax = Math.round(effectiveCap * 0.9);

      // 1. Move scheduled items on overloaded day
      const dayScheds = ctx.schedules
        .filter((s) => formatDateInTimezone(new Date(s.startAt), tz) === ov.date)
        .map((s) => ({ s, act: actionMap.get(s.actionId) }))
        .filter((item) => {
          const prio = item.act?.priority ?? "MEDIUM";
          if (mode === "defer_low") return prio === "LOW" || prio === "MEDIUM";
          return prio !== "URGENT";
        })
        .sort((a, b) => (PRIORITY_WEIGHT[a.act?.priority ?? "MEDIUM"] ?? 200) - (PRIORITY_WEIGHT[b.act?.priority ?? "MEDIUM"] ?? 200));

      for (const item of dayScheds) {
        if (dayLoad <= targetMax) break;
        const dur = Math.min(
          effectiveMaxCont,
          Math.max(15, Math.round((Date.parse(item.s.endAt) - Date.parse(item.s.startAt)) / 60000)),
        );
        const targetPool = [...extendedDays].sort((a, b) => (localLoad.get(a) ?? 0) - (localLoad.get(b) ?? 0));
        const slot = pickSafeSlot({
          actions: ctx.actions,
          virtualSchedules,
          capacity: ctx.capacity,
          hardConstraints: ctx.hardConstraints,
          dayAddedMinutes: dayAdded,
          candidateDays: targetPool,
          durationMinutes: dur,
          today: ctx.today,
          timeZone: tz,
          excludeScheduleId: item.s.id,
        });
        if (slot) {
          const idx = virtualSchedules.findIndex((x) => x.id === item.s.id);
          if (idx >= 0) {
            virtualSchedules[idx] = { ...virtualSchedules[idx], startAt: slot.startAt, endAt: slot.endAt };
          }
          dayAdded.set(slot.date, (dayAdded.get(slot.date) ?? 0) + dur);
          localLoad.set(slot.date, (localLoad.get(slot.date) ?? 0) + dur);
          dayLoad -= dur;
          localLoad.set(ov.date, dayLoad);
          ops.push({
            kind: "MOVE_SCHEDULE",
            scheduleId: item.s.id,
            actionId: item.s.actionId,
            actionTitle: item.act?.title ?? "Scheduled action",
            fromStartAt: item.s.startAt,
            fromEndAt: item.s.endAt,
            toStartAt: slot.startAt,
            toEndAt: slot.endAt,
          });
        }
      }

      // 2. Shift due-date unscheduled actions on overloaded day
      const dueActs = ctx.actions
        .filter(
          (a) =>
            !a.archivedAt &&
            a.status !== "COMPLETED" &&
            a.status !== "CANCELLED" &&
            !scheduledActionIds.has(a.id) &&
            (a.dueDate === ov.date || a.scheduledDate === ov.date),
        )
        .filter((a) => (mode === "defer_low" ? a.priority === "LOW" || a.priority === "MEDIUM" : a.priority !== "URGENT"))
        .sort((a, b) => (PRIORITY_WEIGHT[a.priority] ?? 200) - (PRIORITY_WEIGHT[b.priority] ?? 200));

      for (const act of dueActs) {
        if (dayLoad <= targetMax) break;
        const dur = act.estimatedDurationMinutes ?? 45;
        const destDay =
          [...extendedDays].sort((a, b) => (localLoad.get(a) ?? 0) - (localLoad.get(b) ?? 0))[0] ??
          addDaysISO(ov.date, 2);
        localLoad.set(destDay, (localLoad.get(destDay) ?? 0) + dur);
        dayLoad -= dur;
        localLoad.set(ov.date, dayLoad);
        ops.push({
          kind: "SHIFT_DUE_DATE",
          actionId: act.id,
          actionTitle: act.title,
          fromDueDate: act.dueDate,
          toDueDate: destDay,
        });
      }
    }
    return ops;
  };

  const deferLowOps = buildChoiceOps("defer_low");
  const spreadAllOps = buildChoiceOps("spread_all");

  // 3rd choice: split heavy (>=90m) tasks on overloaded days, or shift non-urgent items into next week
  const splitOps: AgentOperation[] = [];
  const nextWeekDay = addDaysISO(startDate, 7);
  for (const ov of overloadedDays) {
    const heavyActions = ctx.actions.filter(
      (a) =>
        !a.archivedAt &&
        a.status !== "COMPLETED" &&
        a.status !== "CANCELLED" &&
        (a.dueDate === ov.date || a.scheduledDate === ov.date) &&
        (a.estimatedDurationMinutes ?? 0) >= 90,
    );
    for (const act of heavyActions.slice(0, 2)) {
      const half = Math.max(30, Math.round((act.estimatedDurationMinutes ?? 90) / 2));
      const altDay = lightDays[0] ?? addDaysISO(ov.date, 2);
      splitOps.push({
        kind: "SPLIT_ACTION",
        actionId: act.id,
        parts: [
          { title: `${act.title} (Phần 1)`, estimatedDurationMinutes: half, dueDate: ov.date, priority: act.priority },
          { title: `${act.title} (Phần 2)`, estimatedDurationMinutes: half, dueDate: altDay, priority: act.priority },
        ],
        archiveOriginal: true,
      });
    }
  }
  if (splitOps.length === 0) {
    const nonUrgent = ctx.actions.filter(
      (a) =>
        !a.archivedAt &&
        a.status !== "COMPLETED" &&
        a.status !== "CANCELLED" &&
        a.priority !== "URGENT" &&
        a.dueDate !== null &&
        overloadedDateSet.has(a.dueDate),
    );
    for (const [idx, act] of nonUrgent.slice(0, 4).entries()) {
      splitOps.push({
        kind: "SHIFT_DUE_DATE",
        actionId: act.id,
        actionTitle: act.title,
        fromDueDate: act.dueDate,
        toDueDate: addDaysISO(nextWeekDay, idx % 3),
      });
    }
  }

  const choices: TradeOffChoice[] = [];
  if (deferLowOps.length > 0) {
    choices.push({
      optionId: "opt-rebalance-defer-low",
      label: vi ? "Giữ việc Khẩn/Cao, dời việc nhẹ sang ngày thoáng" : "Keep High/Urgent, move lighter tasks",
      rationale: vi
        ? "Bảo vệ các đầu việc quan trọng nhất trong khi hạ tải các ngày đang đỏ."
        : "Protects top priorities while relieving overloaded days.",
      impactSummary: vi
        ? `Điều chỉnh ${deferLowOps.length} mục sang khung trống không xung đột.`
        : `Relocates ${deferLowOps.length} item(s) onto conflict-free lighter days.`,
      isRecommended: true,
      operations: deferLowOps,
    });
  }
  if (spreadAllOps.length > 0) {
    choices.push({
      optionId: "opt-rebalance-spread-all",
      label: vi ? "Dàn đều toàn bộ việc linh hoạt trong tuần" : "Spread all flexible work evenly",
      rationale: vi
        ? "Giảm đỉnh tải tối đa bằng cách chia đều cho mọi ngày thoáng."
        : "Minimizes peak daily load across all available days.",
      impactSummary: vi
        ? `Phân bổ lại ${spreadAllOps.length} lịch/hạn để cân bằng nhịp.`
        : `Rebalances ${spreadAllOps.length} schedule(s)/due date(s).`,
      isRecommended: choices.length === 0,
      operations: spreadAllOps,
    });
  }
  if (splitOps.length > 0) {
    choices.push({
      optionId: "opt-rebalance-split",
      label: vi ? "Chia nhỏ việc lớn / Giãn sang tuần sau" : "Split heavy tasks / Defer to next week",
      rationale: vi
        ? "Tách các đầu việc ≥90p thành phiên ngắn vừa sức hoặc chuyển bớt sang tuần kế tiếp."
        : "Breaks down ≥90m blocks or shifts lower-urgency work to next week.",
      impactSummary: vi
        ? `Xử lý ${splitOps.length} đầu việc lớn/linh hoạt.`
        : `Adjusts ${splitOps.length} heavy/flexible item(s).`,
      operations: splitOps,
    });
  }

  const summary = vi
    ? `Phát hiện ${overloadedDays.length} ngày quá tải (thiếu tổng ${totalDeficitMinutes}p). Đã tạo ${choices.length} phương án cân bằng không xung đột.`
    : `Found ${overloadedDays.length} overloaded day(s) (total deficit ${totalDeficitMinutes}m). Generated ${choices.length} conflict-free trade-off options.`;

  return {
    hasOverload: true,
    overloadedDays,
    totalDeficitMinutes,
    choices,
    summary,
  };
}
