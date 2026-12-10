import type { Action } from "../action/action.types.ts";
import type { ScheduleEntry as Schedule } from "../planning/planning.types.ts";

export interface CapacitySettings {
  dailyCapacityMinutes: number; // default 360 (6h productive capacity)
  workStartHour: number; // default 8
  workEndHour: number; // default 21
  maxContinuousMinutes: number; // default 90
  bufferMinutes: number; // default 15
  lang?: "vi" | "en";
}

export interface DailyLoadMetrics {
  date: string;
  scheduledMinutes: number;
  dueUnscheduledMinutes: number;
  totalLoadMinutes: number;
  capacityMinutes: number;
  loadRatio: number; // 0.0 -> 2.0+
  longestStreakMinutes: number;
  riskLevel: "HEALTHY" | "TIGHT" | "OVERLOADED";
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

export interface SmartScheduleAnalysis {
  generatedAt: string;
  settings: Required<Omit<CapacitySettings, "lang">>;
  dailyLoads: DailyLoadMetrics[];
  burnoutScore: number; // 0-100
  burnoutLevel: "LOW" | "MODERATE" | "HIGH";
  overdueCount: number;
  unscheduledCount: number;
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

function pad(n: number): string {
  return String(n).padStart(2, "0");
}

function toLocalDateKey(d: Date): string {
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

function addDays(baseDate: string, days: number): string {
  const d = new Date(`${baseDate}T12:00:00`);
  d.setDate(d.getDate() + days);
  return toLocalDateKey(d);
}

function durationOfSchedule(s: Schedule): number {
  const diff = (Date.parse(s.endAt) - Date.parse(s.startAt)) / 60000;
  return Number.isFinite(diff) && diff > 0 ? Math.round(diff) : 0;
}

function minuteOfLocalDay(iso: string): number {
  const d = new Date(iso);
  return d.getHours() * 60 + d.getMinutes();
}

function makeISO(dateStr: string, minutesFromMidnight: number): string {
  const h = Math.floor(minutesFromMidnight / 60);
  const m = minutesFromMidnight % 60;
  return new Date(`${dateStr}T${pad(h)}:${pad(m)}:00`).toISOString();
}

function computeLongestStreak(intervals: Array<{ start: number; end: number }>): number {
  if (!intervals.length) return 0;
  const sorted = [...intervals].sort((a, b) => a.start - b.start);
  let longest = 0;
  let curStart = sorted[0].start;
  let curEnd = sorted[0].end;
  for (let i = 1; i < sorted.length; i++) {
    // Blocks separated by <= 5 min count as continuous work without real break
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

export function analyzeAndPlanSchedule(
  actions: Action[],
  schedules: Schedule[],
  rawSettings: Partial<CapacitySettings> = {},
  todayStr = toLocalDateKey(new Date()),
): SmartScheduleAnalysis {
  const lang = rawSettings.lang ?? "vi";
  const vi = lang === "vi";
  const settings = {
    dailyCapacityMinutes: Math.max(60, Math.min(720, rawSettings.dailyCapacityMinutes ?? 360)),
    workStartHour: Math.max(5, Math.min(12, rawSettings.workStartHour ?? 8)),
    workEndHour: Math.max(15, Math.min(23, rawSettings.workEndHour ?? 21)),
    maxContinuousMinutes: Math.max(30, Math.min(180, rawSettings.maxContinuousMinutes ?? 90)),
    bufferMinutes: Math.max(5, Math.min(45, rawSettings.bufferMinutes ?? 15)),
  };

  const horizonDays = Array.from({ length: 7 }, (_, i) => addDays(todayStr, i));
  const openActions = actions.filter(
    (a) => !a.archivedAt && a.status !== "COMPLETED" && a.status !== "CANCELLED",
  );
  const actionMap = new Map(actions.map((a) => [a.id, a]));
  const scheduledActionIds = new Set(schedules.map((s) => s.actionId));

  // Build occupied intervals per day (minutes from midnight)
  const dayIntervals = new Map<string, Array<{ start: number; end: number; schedule?: Schedule }>>();
  for (const day of horizonDays) dayIntervals.set(day, []);

  for (const s of schedules) {
    const day = toLocalDateKey(new Date(s.startAt));
    const list = dayIntervals.get(day);
    if (list) {
      list.push({
        start: minuteOfLocalDay(s.startAt),
        end: Math.max(minuteOfLocalDay(s.startAt) + 15, minuteOfLocalDay(s.endAt)),
        schedule: s,
      });
    }
  }

  const dailyLoads: DailyLoadMetrics[] = horizonDays.map((date) => {
    const intervals = dayIntervals.get(date) ?? [];
    const scheduledMinutes = intervals.reduce((sum, iv) => sum + (iv.end - iv.start), 0);
    const dueUnscheduledMinutes = openActions
      .filter((a) => !scheduledActionIds.has(a.id) && (a.dueDate === date || a.scheduledDate === date))
      .reduce((sum, a) => sum + (a.estimatedDurationMinutes ?? 45), 0);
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

  const overdueActions = openActions.filter((a) => a.dueDate !== null && a.dueDate < todayStr);
  const unscheduledActions = openActions.filter((a) => !scheduledActionIds.has(a.id));

  // Burnout mathematical score (0-100):
  // 45% peak load pressure + 25% consecutive high-load days + 20% overdue debt + 10% continuous work blocks without break
  const peakRatio = Math.max(...dailyLoads.map((d) => d.loadRatio), 0);
  const highDays = dailyLoads.filter((d) => d.loadRatio >= 0.85).length;
  const maxStreak = Math.max(...dailyLoads.map((d) => d.longestStreakMinutes), 0);
  const peakComponent = Math.min(45, Math.max(0, (peakRatio - 0.5) * 60));
  const consecutiveComponent = Math.min(25, highDays * 7);
  const overdueComponent = Math.min(20, overdueActions.length * 5);
  const streakComponent = maxStreak > settings.maxContinuousMinutes ? Math.min(10, Math.round((maxStreak - settings.maxContinuousMinutes) / 10)) : 0;
  const burnoutScore = Math.min(100, Math.round(peakComponent + consecutiveComponent + overdueComponent + streakComponent));
  const burnoutLevel: SmartScheduleAnalysis["burnoutLevel"] =
    burnoutScore >= 65 ? "HIGH" : burnoutScore >= 35 ? "MODERATE" : "LOW";

  const warnings: string[] = [];
  const advice: string[] = [];
  const overloadedDays = dailyLoads.filter((d) => d.riskLevel === "OVERLOADED");
  if (overloadedDays.length > 0) {
    warnings.push(
      vi
        ? `Phát hiện ${overloadedDays.length} ngày vượt ngưỡng tải an toàn (>95% quỹ ${Math.round(settings.dailyCapacityMinutes / 60)}h/ngày): ${overloadedDays.map((d) => d.date).join(", ")}.`
        : `${overloadedDays.length} day(s) exceed safe capacity (>95% of ${Math.round(settings.dailyCapacityMinutes / 60)}h/day): ${overloadedDays.map((d) => d.date).join(", ")}.`,
    );
  }
  if (overdueActions.length > 0) {
    warnings.push(
      vi
        ? `Có ${overdueActions.length} công việc quá hạn chưa hoàn thành — cần ưu tiên xử lý hoặc dời lịch có chủ đích.`
        : `${overdueActions.length} overdue action(s) need attention or intentional rescheduling.`,
    );
  }
  if (maxStreak > settings.maxContinuousMinutes) {
    warnings.push(
      vi
        ? `Có chuỗi làm việc liên tục ${maxStreak} phút không nghỉ (vượt ngưỡng khuyến nghị ${settings.maxContinuousMinutes} phút).`
        : `Continuous work block of ${maxStreak}m detected (above ${settings.maxContinuousMinutes}m healthy limit).`,
    );
  }

  if (burnoutLevel === "LOW") {
    advice.push(
      vi
        ? "Nhịp tải 7 ngày tới đang ở vùng xanh an toàn — bạn còn dư địa để hoàn thành các việc ưu tiên cao mà không lo kiệt sức."
        : "Your 7-day workload is in the healthy zone — plenty of breathing room for high-priority work.",
    );
  } else if (burnoutLevel === "MODERATE") {
    advice.push(
      vi
        ? "Lịch tuần này khá sát tải. Nên giữ khoảng nghỉ 15 phút giữa các khối làm việc sâu và không nhận thêm việc gấp không cần thiết."
        : "Schedule is tight this week. Keep 15-minute buffers between deep work blocks.",
    );
  } else {
    advice.push(
      vi
        ? "Cảnh báo nguy cơ quá tải cao! Hãy duyệt đề xuất dời các việc mức Trung bình/Thấp sang ngày thoáng hơn bên dưới."
        : "High overload risk! Approve the suggested moves below to rebalance low/medium tasks.",
    );
  }

  // Sort unscheduled open actions by EDF + Priority score
  const rankedUnscheduled = [...unscheduledActions].sort((a, b) => {
    const aOverdue = a.dueDate && a.dueDate < todayStr ? 1 : 0;
    const bOverdue = b.dueDate && b.dueDate < todayStr ? 1 : 0;
    if (aOverdue !== bOverdue) return bOverdue - aOverdue;
    const aScore = (PRIORITY_WEIGHT[a.priority] ?? 200) - (a.dueDate ? Math.max(0, (Date.parse(`${a.dueDate}T12:00:00`) - Date.parse(`${todayStr}T12:00:00`)) / 86400000) * 15 : 150);
    const bScore = (PRIORITY_WEIGHT[b.priority] ?? 200) - (b.dueDate ? Math.max(0, (Date.parse(`${b.dueDate}T12:00:00`) - Date.parse(`${todayStr}T12:00:00`)) / 86400000) * 15 : 150);
    return bScore - aScore;
  });

  // Helper to find earliest conflict-free slot with buffer on a given day
  const simulatedIntervals = new Map<string, Array<{ start: number; end: number }>>();
  for (const day of horizonDays) {
    simulatedIntervals.set(
      day,
      (dayIntervals.get(day) ?? []).map((iv) => ({ start: iv.start, end: iv.end })),
    );
  }

  const nowDate = new Date();
  const currentMinuteToday = nowDate.getHours() * 60 + nowDate.getMinutes();

  function findSlotOnDay(date: string, duration: number, allowTight = false): { start: number; end: number } | null {
    const ivs = simulatedIntervals.get(date) ?? [];
    const used = ivs.reduce((sum, iv) => sum + (iv.end - iv.start), 0);
    const maxAllowed = allowTight ? settings.dailyCapacityMinutes : Math.round(settings.dailyCapacityMinutes * 0.85);
    if (used + duration > maxAllowed) return null;

    const minStart =
      date === todayStr
        ? Math.max(settings.workStartHour * 60, Math.ceil((currentMinuteToday + 15) / 15) * 15)
        : settings.workStartHour * 60;
    const maxEnd = settings.workEndHour * 60;
    const sorted = [...ivs].sort((a, b) => a.start - b.start);

    let cursor = minStart;
    for (const block of sorted) {
      if (block.end + settings.bufferMinutes <= cursor) continue;
      if (cursor + duration + settings.bufferMinutes <= block.start) {
        return { start: cursor, end: cursor + duration };
      }
      cursor = Math.max(cursor, block.end + settings.bufferMinutes);
    }
    if (cursor + duration <= maxEnd) {
      return { start: cursor, end: cursor + duration };
    }
    return null;
  }

  const proposedSchedules: ProposedScheduleSlot[] = [];
  for (const action of rankedUnscheduled.slice(0, 10)) {
    const duration = Math.max(20, Math.min(settings.maxContinuousMinutes, action.estimatedDurationMinutes ?? 45));
    const isUrgent = action.priority === "URGENT" || action.priority === "HIGH" || (action.dueDate !== null && action.dueDate <= todayStr);
    const preferredStartDate =
      action.scheduledDate && horizonDays.includes(action.scheduledDate)
        ? action.scheduledDate
        : todayStr;
    const candidateDays = [
      preferredStartDate,
      ...horizonDays.filter((d) => d !== preferredStartDate && d >= todayStr),
    ];

    let placed = false;
    for (const day of candidateDays) {
      const slot = findSlotOnDay(day, duration, isUrgent);
      if (slot) {
        simulatedIntervals.get(day)?.push(slot);
        const startAt = makeISO(day, slot.start);
        const endAt = makeISO(day, slot.end);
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
            action.dueDate && action.dueDate < todayStr
              ? vi
                ? `Việc quá hạn (${action.dueDate}) → ưu tiên xếp vào khung trống sớm nhất có đệm nghỉ ${settings.bufferMinutes}p.`
                : `Overdue (${action.dueDate}) → placed in earliest open slot with ${settings.bufferMinutes}m buffer.`
              : isUrgent
                ? vi
                  ? `Ưu tiên ${action.priority} → xếp khung tập trung sớm, giữ tải ngày trong ngưỡng an toàn.`
                  : `${action.priority} priority → scheduled early within safe daily capacity.`
                : vi
                  ? `Phân bổ vào ngày thoáng (${day}) để cân bằng tải tuần và tránh kiệt sức.`
                  : `Balanced onto lighter day (${day}) to prevent burnout.`,
        });
        placed = true;
        break;
      }
    }
    if (!placed && action.dueDate && action.dueDate < todayStr) {
      // Suggest shifting due date out to lightest day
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

  // Generate Smart Reschedule suggestions for overloaded days & overdue actions
  const rescheduleSuggestions: RescheduleSuggestion[] = [];
  const lightDays = [...dailyLoads]
    .filter((d) => d.date > todayStr && d.loadRatio < 0.7)
    .sort((a, b) => a.loadRatio - b.loadRatio);

  for (const dayMetric of overloadedDays) {
    const dayBlocks = (dayIntervals.get(dayMetric.date) ?? [])
      .filter((iv) => iv.schedule)
      .map((iv) => ({ iv, action: actionMap.get(iv.schedule!.actionId) }))
      .filter((entry) => entry.action && entry.action.status !== "COMPLETED" && (entry.action.priority === "LOW" || entry.action.priority === "MEDIUM"));

    for (const candidate of dayBlocks.slice(0, 2)) {
      const targetDay = lightDays[0];
      if (!targetDay || !candidate.iv.schedule || !candidate.action) break;
      const dur = Math.max(30, durationOfSchedule(candidate.iv.schedule));
      const slot = findSlotOnDay(targetDay.date, dur, false);
      if (slot) {
        simulatedIntervals.get(targetDay.date)?.push(slot);
        rescheduleSuggestions.push({
          id: `resched-${candidate.iv.schedule.id}`,
          kind: "MOVE_SCHEDULE",
          actionId: candidate.action.id,
          actionTitle: candidate.action.title,
          scheduleId: candidate.iv.schedule.id,
          fromDate: dayMetric.date,
          toDate: targetDay.date,
          proposedStartAt: makeISO(targetDay.date, slot.start),
          proposedEndAt: makeISO(targetDay.date, slot.end),
          reason: vi
            ? `Ngày ${dayMetric.date} đang tải ${Math.round(dayMetric.loadRatio * 100)}% → dời việc mức ${candidate.action.priority === "LOW" ? "Thấp" : "Trung bình"} sang ${targetDay.date} (${Math.round(targetDay.loadRatio * 100)}% tải).`
            : `${dayMetric.date} is at ${Math.round(dayMetric.loadRatio * 100)}% load → move ${candidate.action.priority.toLowerCase()} task to ${targetDay.date} (${Math.round(targetDay.loadRatio * 100)}% load).`,
        });
      }
    }
  }

  for (const overdue of overdueActions.slice(0, 4)) {
    const targetDay = dailyLoads.find((d) => d.loadRatio < 0.75) ?? dailyLoads[1] ?? dailyLoads[0];
    if (!targetDay) continue;
    rescheduleSuggestions.push({
      id: `due-${overdue.id}`,
      kind: "SHIFT_DUE_DATE",
      actionId: overdue.id,
      actionTitle: overdue.title,
      fromDate: overdue.dueDate!,
      toDate: targetDay.date,
      reason: vi
        ? `Quá hạn từ ${overdue.dueDate} → cập nhật hạn mới sang ${targetDay.date} để giảm áp lực tồn đọng và thực hiện dứt điểm.`
        : `Overdue since ${overdue.dueDate} → shift due date to ${targetDay.date} for a clean recovery.`,
    });
  }

  return {
    generatedAt: new Date().toISOString(),
    settings,
    dailyLoads,
    burnoutScore,
    burnoutLevel,
    overdueCount: overdueActions.length,
    unscheduledCount: unscheduledActions.length,
    warnings,
    advice,
    proposedSchedules,
    rescheduleSuggestions,
  };
}
