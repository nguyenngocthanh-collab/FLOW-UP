import type {
  BusyWindow,
  SqliteAgentRepository,
  ThinkingRecord,
  UserCapacityProfile,
} from "../../infrastructure/repositories/sqlite-agent.repository.ts";
import type { Action } from "../action/action.types.ts";
import type { Milestone } from "../milestone/milestone.types.ts";
import type { ExecutionSignalsService, SignalBehavioralSummary } from "./execution-signals.service.ts";

export const HUMAN_BASELINE_CAPACITY = {
  dailyCapacityMinutes: 360, // 6h focused productive capacity per day
  workStartHour: 8,
  workEndHour: 21,
  maxContinuousMinutes: 90,
  bufferMinutes: 15,
} as const;

const MIN_DAILY_CAPACITY = 120;
const MAX_DAILY_CAPACITY = 540;

export interface CalibratedCapacitySnapshot {
  dailyCapacityMinutes: number;
  baselineMinutes: number;
  workStartHour: number;
  workEndHour: number;
  maxContinuousMinutes: number;
  bufferMinutes: number;
  busyWindows: BusyWindow[];
  fatigueSignal: "NONE" | "MILD" | "HIGH";
  durationCalibrationFactor: number;
  durationSampleCount: number;
  calibrationReasons: string[];
  signalSummary: SignalBehavioralSummary;
}

function clamp(n: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, Math.round(n)));
}

function extractContextAdjustments(
  records: ThinkingRecord[],
): { explicitDailyMinutes?: number; workStartHour?: number; workEndHour?: number; busyWindows: BusyWindow[]; notes: string[] } {
  let explicitDailyMinutes: number | undefined;
  let workStartHour: number | undefined;
  let workEndHour: number | undefined;
  const busyWindows: BusyWindow[] = [];
  const notes: string[] = [];

  for (const r of records) {
    if (r.kind !== "USER_CONTEXT" || r.status === "ARCHIVED" || r.status === "SUPERSEDED") continue;
    const body = r.body ?? {};
    if (typeof body.dailyCapacityMinutes === "number" && Number.isFinite(body.dailyCapacityMinutes)) {
      explicitDailyMinutes = clamp(body.dailyCapacityMinutes, 60, 720);
      notes.push(`Ngữ cảnh đã lưu "${r.title}": ${explicitDailyMinutes} phút/ngày`);
    }
    if (typeof body.workStartHour === "number" && Number.isFinite(body.workStartHour)) {
      workStartHour = clamp(body.workStartHour, 5, 14);
    }
    if (typeof body.workEndHour === "number" && Number.isFinite(body.workEndHour)) {
      workEndHour = clamp(body.workEndHour, 14, 23);
    }
    if (Array.isArray(body.busyWindows)) {
      for (const bw of body.busyWindows) {
        if (
          bw &&
          typeof bw === "object" &&
          Array.isArray((bw as BusyWindow).daysOfWeek) &&
          typeof (bw as BusyWindow).startMinute === "number" &&
          typeof (bw as BusyWindow).endMinute === "number"
        ) {
          busyWindows.push(bw as BusyWindow);
        }
      }
    }
  }

  return { explicitDailyMinutes, workStartHour, workEndHour, busyWindows, notes };
}

export class AdaptiveCapacityEngine {
  constructor(
    private readonly agentRepo: SqliteAgentRepository,
    private readonly signalsService: ExecutionSignalsService,
  ) {}

  getOrInitProfile(userId: string, workspaceId: string): UserCapacityProfile {
    const existing = this.agentRepo.getCapacityProfile(userId, workspaceId);
    if (existing) return existing;
    return this.agentRepo.upsertCapacityProfile({
      userId,
      workspaceId,
      dailyCapacityMinutes: HUMAN_BASELINE_CAPACITY.dailyCapacityMinutes,
      workStartHour: HUMAN_BASELINE_CAPACITY.workStartHour,
      workEndHour: HUMAN_BASELINE_CAPACITY.workEndHour,
      maxContinuousMinutes: HUMAN_BASELINE_CAPACITY.maxContinuousMinutes,
      bufferMinutes: HUMAN_BASELINE_CAPACITY.bufferMinutes,
      busyWindows: [],
      calibrationMeta: {
        baseDailyCapacityMinutes: HUMAN_BASELINE_CAPACITY.dailyCapacityMinutes,
        fatigueSignal: "NONE",
        reasons: [],
      },
    });
  }

  updateProfileConstraints(
    userId: string,
    workspaceId: string,
    patch: {
      baseDailyCapacityMinutes?: number;
      workStartHour?: number;
      workEndHour?: number;
      maxContinuousMinutes?: number;
      bufferMinutes?: number;
      busyWindows?: BusyWindow[];
    },
  ): UserCapacityProfile {
    const profile = this.getOrInitProfile(userId, workspaceId);
    const nextBase =
      typeof patch.baseDailyCapacityMinutes === "number" && Number.isFinite(patch.baseDailyCapacityMinutes)
        ? clamp(patch.baseDailyCapacityMinutes, 60, 720)
        : (profile.calibrationMeta.baseDailyCapacityMinutes ?? HUMAN_BASELINE_CAPACITY.dailyCapacityMinutes);
    const nextStart =
      typeof patch.workStartHour === "number" && Number.isFinite(patch.workStartHour)
        ? clamp(patch.workStartHour, 5, 14)
        : profile.workStartHour;
    const rawEnd =
      typeof patch.workEndHour === "number" && Number.isFinite(patch.workEndHour)
        ? clamp(patch.workEndHour, 14, 23)
        : profile.workEndHour;
    if (rawEnd <= nextStart) {
      throw new Error("workEndHour must be greater than workStartHour.");
    }
    const nextMaxCont =
      typeof patch.maxContinuousMinutes === "number" && Number.isFinite(patch.maxContinuousMinutes)
        ? clamp(patch.maxContinuousMinutes, 30, 180)
        : profile.maxContinuousMinutes;
    const nextBuffer =
      typeof patch.bufferMinutes === "number" && Number.isFinite(patch.bufferMinutes)
        ? clamp(patch.bufferMinutes, 5, 45)
        : profile.bufferMinutes;
    const nextBusyWindows = patch.busyWindows !== undefined ? patch.busyWindows : profile.busyWindows;

    return this.agentRepo.upsertCapacityProfile({
      userId,
      workspaceId,
      dailyCapacityMinutes: nextBase,
      workStartHour: nextStart,
      workEndHour: rawEnd,
      maxContinuousMinutes: nextMaxCont,
      bufferMinutes: nextBuffer,
      busyWindows: nextBusyWindows,
      calibrationMeta: {
        ...profile.calibrationMeta,
        baseDailyCapacityMinutes: nextBase,
      },
    });
  }

  async calibrate(params: {
    userId: string;
    workspaceId: string;
    actions: Action[];
    milestones?: Milestone[];
    lang?: "vi" | "en";
    now?: Date;
    persist?: boolean;
  }): Promise<CalibratedCapacitySnapshot> {
    const vi = (params.lang ?? "vi") === "vi";
    const profile = this.getOrInitProfile(params.userId, params.workspaceId);
    const signalSummary = await this.signalsService.summarizeWindow(
      params.userId,
      params.workspaceId,
      params.actions,
      params.milestones ?? [],
      21,
      params.now,
    );

    const contextRecords = this.agentRepo.listThinkingRecords(params.userId, params.workspaceId, {
      kinds: ["USER_CONTEXT"],
      statuses: ["CONFIRMED", "DRAFT_INFERRED"],
      limit: 30,
    });
    const ctxAdj = extractContextAdjustments(contextRecords);

    const baseDailyCapacityMinutes =
      profile.calibrationMeta.baseDailyCapacityMinutes ?? HUMAN_BASELINE_CAPACITY.dailyCapacityMinutes;
    let effectiveMinutes = ctxAdj.explicitDailyMinutes ?? baseDailyCapacityMinutes;
    const workStartHour = ctxAdj.workStartHour ?? profile.workStartHour;
    const workEndHour = ctxAdj.workEndHour ?? profile.workEndHour;
    const busyWindows = [...profile.busyWindows, ...ctxAdj.busyWindows];
    const reasons: string[] = [...ctxAdj.notes];

    let fatigueScore = 0;

    // Source 1: Direct user feedback
    const latestFeedback = signalSummary.recentFeedback[0];
    if (latestFeedback) {
      if (latestFeedback.sentiment === "OVERLOADED") {
        fatigueScore += 2;
        effectiveMinutes = clamp(effectiveMinutes * 0.85, MIN_DAILY_CAPACITY, MAX_DAILY_CAPACITY);
        reasons.push(
          vi
            ? "Phản hồi gần đây cho thấy bạn đang quá tải → giảm nhẹ ngưỡng tải ~15% để bảo vệ nhịp hồi phục."
            : "Recent user feedback indicated overload → eased daily capacity by ~15%.",
        );
      } else if (latestFeedback.sentiment === "UNDERLOADED") {
        effectiveMinutes = clamp(effectiveMinutes * 1.1, MIN_DAILY_CAPACITY, MAX_DAILY_CAPACITY);
        reasons.push(
          vi
            ? "Phản hồi cho thấy bạn còn dư sức → nâng nhẹ ngưỡng tải +10%."
            : "User feedback indicated spare capacity → increased daily target by +10%.",
        );
      }
    }

    // Source 2: Milestone & tracking velocity
    if (signalSummary.milestoneMissedCount >= 2 && signalSummary.milestoneCompletedCount === 0) {
      fatigueScore += 1;
      reasons.push(
        vi
          ? `Có ${signalSummary.milestoneMissedCount} cột mốc trễ hạn gần đây → cần giữ lịch thoáng hơn.`
          : `${signalSummary.milestoneMissedCount} recent milestone(s) slipped → keeping extra buffer.`,
      );
    }

    // Source 3: Implicit execution signals (repeated postpones, falling completion, duration overrun)
    if (signalSummary.postponedCount >= 3 || signalSummary.repeatPostponedActionIds.length >= 1) {
      fatigueScore += 2;
      reasons.push(
        vi
          ? `Phát hiện ${signalSummary.postponedCount} lần dời lịch (${signalSummary.repeatPostponedActionIds.length} việc bị dời lặp lại) — dấu hiệu lịch đang dày hơn sức thực tế.`
          : `Detected ${signalSummary.postponedCount} postponements (${signalSummary.repeatPostponedActionIds.length} repeated) — implicit sign of over-commitment.`,
      );
    }

    if (signalSummary.completionRatio !== null && signalSummary.completionRatio < 0.6) {
      fatigueScore += 1;
      reasons.push(
        vi
          ? `Tỷ lệ hoàn thành gần đây đạt ${Math.round(signalSummary.completionRatio * 100)}% (<60%).`
          : `Recent completion rate is ${Math.round(signalSummary.completionRatio * 100)}% (<60%).`,
      );
    }

    if (signalSummary.avgDurationRatio !== null && signalSummary.avgDurationRatio > 1.3) {
      fatigueScore += 1;
      reasons.push(
        vi
          ? `Thời gian thực tế thường dài hơn dự kiến (${signalSummary.avgDurationRatio}x) → cần chừa thêm đệm.`
          : `Actual task duration averages ${signalSummary.avgDurationRatio}x estimate → adding breathing room.`,
      );
    }

    let fatigueSignal: "NONE" | "MILD" | "HIGH" = "NONE";
    if (fatigueScore >= 3) {
      fatigueSignal = "HIGH";
      if (!latestFeedback || latestFeedback.sentiment !== "OVERLOADED") {
        effectiveMinutes = clamp(effectiveMinutes * 0.85, MIN_DAILY_CAPACITY, MAX_DAILY_CAPACITY);
      }
    } else if (fatigueScore >= 1) {
      fatigueSignal = "MILD";
      if (!latestFeedback || latestFeedback.sentiment !== "OVERLOADED") {
        effectiveMinutes = clamp(effectiveMinutes * 0.92, MIN_DAILY_CAPACITY, MAX_DAILY_CAPACITY);
      }
    } else if (
      signalSummary.completionRatio !== null &&
      signalSummary.completionRatio >= 0.85 &&
      signalSummary.postponedCount === 0 &&
      (!latestFeedback || latestFeedback.sentiment !== "UNDERLOADED")
    ) {
      // Sustained comfortable surplus → gradual +10% upward calibration
      effectiveMinutes = clamp(effectiveMinutes * 1.1, MIN_DAILY_CAPACITY, MAX_DAILY_CAPACITY);
      reasons.push(
        vi
          ? `Hoàn thành đều ${Math.round(signalSummary.completionRatio * 100)}% không dời lịch → nâng nhẹ sức chứa khả dụng +10%.`
          : `Consistent ${Math.round(signalSummary.completionRatio * 100)}% completion with zero postpones → nudging capacity up +10%.`,
      );
    }

    const durationCalibrationFactor = signalSummary.durationCalibrationFactor;
    const durationSampleCount = signalSummary.durationSampleCount;
    if (durationSampleCount >= 3 && Math.abs(durationCalibrationFactor - 1) >= 0.05) {
      reasons.push(
        vi
          ? `Hiệu chỉnh thời lượng 30 ngày (${durationSampleCount} mẫu): hệ số ${durationCalibrationFactor}x so với ước tính.`
          : `30-day duration calibration (${durationSampleCount} samples): ${durationCalibrationFactor}x vs estimated duration.`,
      );
    }

    if (reasons.length === 0) {
      reasons.push(
        vi
          ? "Đang dùng ngưỡng chuẩn trung bình (6 giờ tập trung/ngày, tối đa 90 phút/phiên)."
          : "Using balanced human baseline (6h focused/day, 90m max continuous streak).",
      );
    }

    if (params.persist) {
      this.agentRepo.upsertCapacityProfile({
        userId: params.userId,
        workspaceId: params.workspaceId,
        dailyCapacityMinutes: effectiveMinutes,
        workStartHour,
        workEndHour,
        maxContinuousMinutes: profile.maxContinuousMinutes,
        bufferMinutes: profile.bufferMinutes,
        busyWindows: profile.busyWindows,
        calibrationMeta: {
          ...profile.calibrationMeta,
          baseDailyCapacityMinutes,
          lastCalibratedAt: (params.now ?? new Date()).toISOString(),
          fatigueSignal,
          durationCalibrationFactor,
          durationSampleCount,
          reasons,
        },
      });
    }

    return {
      dailyCapacityMinutes: effectiveMinutes,
      baselineMinutes: baseDailyCapacityMinutes,
      workStartHour,
      workEndHour,
      maxContinuousMinutes: profile.maxContinuousMinutes,
      bufferMinutes: profile.bufferMinutes,
      busyWindows,
      fatigueSignal,
      durationCalibrationFactor,
      durationSampleCount,
      calibrationReasons: reasons,
      signalSummary,
    };
  }
}
