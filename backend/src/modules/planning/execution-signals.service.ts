import type { ActionRepository } from "../action/action.repository.ts";
import type { Action } from "../action/action.types.ts";
import type { Milestone } from "../milestone/milestone.types.ts";
import type {
  ExecutionSignal,
  ExecutionSignalType,
  SqliteAgentRepository,
} from "../../infrastructure/repositories/sqlite-agent.repository.ts";

export interface SignalBehavioralSummary {
  windowDays: number;
  postponedCount: number;
  repeatPostponedActionIds: string[];
  completedOnTimeCount: number;
  completedLateCount: number;
  completionRatio: number | null;
  avgDurationRatio: number | null; // actual / estimated (>1 means tasks take longer than estimated)
  durationCalibrationFactor: number; // median of 30d actual/estimated clamped [0.75, 1.80] when sampleCount >= 3
  durationSampleCount: number;
  milestoneCompletedCount: number;
  milestoneMissedCount: number;
  recentFeedback: Array<{ sentiment: "OVERLOADED" | "BALANCED" | "UNDERLOADED"; note?: string; createdAt: string }>;
  signals: ExecutionSignal[];
}

export function computeDurationCalibration(ratios: number[]): {
  factor: number;
  sampleCount: number;
  active: boolean;
} {
  const valid = ratios.filter((r) => typeof r === "number" && Number.isFinite(r) && r > 0);
  const sampleCount = valid.length;
  if (sampleCount < 3) {
    return { factor: 1, sampleCount, active: false };
  }
  const sorted = [...valid].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  const median =
    sorted.length % 2 === 1 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
  const clamped = Math.max(0.75, Math.min(1.8, median));
  return {
    factor: Number(clamped.toFixed(2)),
    sampleCount,
    active: true,
  };
}

export class ExecutionSignalsService {
  constructor(
    private readonly agentRepo: SqliteAgentRepository,
    private readonly actionRepo?: ActionRepository,
  ) {}

  record(input: {
    userId: string;
    workspaceId: string;
    actionId?: string | null;
    goalId?: string | null;
    signalType: ExecutionSignalType;
    metadata?: Record<string, unknown>;
    createdAt?: string;
  }): ExecutionSignal {
    return this.agentRepo.recordSignal(input);
  }

  recordUserLoadFeedback(
    userId: string,
    workspaceId: string,
    sentiment: "OVERLOADED" | "BALANCED" | "UNDERLOADED",
    note?: string,
  ): ExecutionSignal {
    return this.agentRepo.recordSignal({
      userId,
      workspaceId,
      signalType: "USER_LOAD_FEEDBACK",
      metadata: { sentiment, ...(note ? { note } : {}) },
    });
  }

  async summarizeWindow(
    userId: string,
    workspaceId: string,
    actions: Action[],
    milestones: Milestone[] = [],
    windowDays = 21,
    now: Date = new Date(),
  ): Promise<SignalBehavioralSummary> {
    const sinceIso = new Date(now.getTime() - windowDays * 86400000).toISOString();
    const signals = this.agentRepo.listSignalsSince(userId, workspaceId, sinceIso);

    const postponeByAction = new Map<string, number>();
    let postponedCount = 0;
    let completedOnTimeCount = 0;
    let completedLateCount = 0;
    let milestoneCompletedCount = 0;
    let milestoneMissedCount = 0;
    const recentFeedback: SignalBehavioralSummary["recentFeedback"] = [];

    for (const sig of signals) {
      if (sig.signalType === "POSTPONED") {
        postponedCount++;
        if (sig.actionId) {
          postponeByAction.set(sig.actionId, (postponeByAction.get(sig.actionId) ?? 0) + 1);
        }
      } else if (sig.signalType === "COMPLETED_ON_TIME") {
        completedOnTimeCount++;
      } else if (sig.signalType === "COMPLETED_LATE") {
        completedLateCount++;
      } else if (sig.signalType === "MILESTONE_COMPLETED") {
        milestoneCompletedCount++;
      } else if (sig.signalType === "MILESTONE_MISSED") {
        milestoneMissedCount++;
      } else if (sig.signalType === "USER_LOAD_FEEDBACK") {
        const sentiment = sig.metadata.sentiment;
        if (sentiment === "OVERLOADED" || sentiment === "BALANCED" || sentiment === "UNDERLOADED") {
          recentFeedback.push({
            sentiment,
            note: typeof sig.metadata.note === "string" ? sig.metadata.note : undefined,
            createdAt: sig.createdAt,
          });
        }
      }
    }

    const repeatPostponedActionIds = [...postponeByAction.entries()]
      .filter(([, count]) => count >= 2)
      .map(([id]) => id);

    // Combine signal completions with recent persisted action states in window
    const todayStr = now.toISOString().slice(0, 10);
    const recentActions = actions.filter(
      (a) => !a.archivedAt && a.status !== "CANCELLED" && (a.updatedAt >= sinceIso || (a.dueDate && a.dueDate <= todayStr)),
    );
    const completedTotal = recentActions.filter((a) => a.status === "COMPLETED").length;
    const overdueOpen = recentActions.filter(
      (a) => a.status !== "COMPLETED" && a.dueDate !== null && a.dueDate < todayStr,
    ).length;
    const denominator = completedTotal + overdueOpen;
    const completionRatio = denominator >= 3 ? Number((completedTotal / denominator).toFixed(2)) : null;

    // Also inspect milestone slippage directly
    const dueMilestones = milestones.filter((m) => m.targetDate !== null && m.targetDate <= todayStr);
    const slippedMilestones = dueMilestones.filter((m) => m.status !== "COMPLETED").length;
    const completedMilestones = dueMilestones.filter((m) => m.status === "COMPLETED").length;
    milestoneCompletedCount = Math.max(milestoneCompletedCount, completedMilestones);
    milestoneMissedCount = Math.max(milestoneMissedCount, slippedMilestones);

    let avgDurationRatio: number | null = null;
    let durationCalibrationFactor = 1;
    let durationSampleCount = 0;
    if (this.actionRepo) {
      const execs = await this.actionRepo.listRecentExecutions(workspaceId, sinceIso);
      const windowRatios = execs
        .filter((e) => e.actualDurationMinutes && e.estimatedDurationMinutes && e.estimatedDurationMinutes > 0)
        .map((e) => e.actualDurationMinutes! / e.estimatedDurationMinutes!);
      if (windowRatios.length >= 2) {
        avgDurationRatio = Number((windowRatios.reduce((s, r) => s + r, 0) / windowRatios.length).toFixed(2));
      }

      const since30dIso = new Date(now.getTime() - 30 * 86400000).toISOString();
      const execs30d =
        windowDays === 30
          ? execs
          : await this.actionRepo.listRecentExecutions(workspaceId, since30dIso);
      const ratios30d = execs30d
        .filter((e) => e.actualDurationMinutes && e.estimatedDurationMinutes && e.estimatedDurationMinutes > 0)
        .map((e) => e.actualDurationMinutes! / e.estimatedDurationMinutes!);
      const cal = computeDurationCalibration(ratios30d);
      durationCalibrationFactor = cal.factor;
      durationSampleCount = cal.sampleCount;
    }

    return {
      windowDays,
      postponedCount,
      repeatPostponedActionIds,
      completedOnTimeCount,
      completedLateCount,
      completionRatio,
      avgDurationRatio,
      durationCalibrationFactor,
      durationSampleCount,
      milestoneCompletedCount,
      milestoneMissedCount,
      recentFeedback,
      signals,
    };
  }
}
