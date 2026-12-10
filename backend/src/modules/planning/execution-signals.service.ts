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
  milestoneCompletedCount: number;
  milestoneMissedCount: number;
  recentFeedback: Array<{ sentiment: "OVERLOADED" | "BALANCED" | "UNDERLOADED"; note?: string; createdAt: string }>;
  signals: ExecutionSignal[];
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
    if (this.actionRepo) {
      const execs = await this.actionRepo.listRecentExecutions(workspaceId, sinceIso);
      const ratios = execs
        .filter((e) => e.actualDurationMinutes && e.estimatedDurationMinutes && e.estimatedDurationMinutes > 0)
        .map((e) => e.actualDurationMinutes! / e.estimatedDurationMinutes!);
      if (ratios.length >= 2) {
        avgDurationRatio = Number((ratios.reduce((s, r) => s + r, 0) / ratios.length).toFixed(2));
      }
    }

    return {
      windowDays,
      postponedCount,
      repeatPostponedActionIds,
      completedOnTimeCount,
      completedLateCount,
      completionRatio,
      avgDurationRatio,
      milestoneCompletedCount,
      milestoneMissedCount,
      recentFeedback,
      signals,
    };
  }
}
