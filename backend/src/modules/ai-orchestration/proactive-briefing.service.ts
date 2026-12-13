import { createHash } from "node:crypto";
import type { ApplicationContainer } from "../../application/container.ts";
import type { AuthenticatedUserContext } from "../auth/auth.types.ts";
import { simulateScheduleAndWorkload } from "../planning/schedule-engine.ts";
import {
  DEFAULT_TIMEZONE,
  addDaysISO,
  formatDateInTimezone,
  normalizeTimezone,
} from "../planning/timezone-utils.ts";
import { AgentModelRegistry, type LLMJsonClient } from "./model-registry.ts";

export type ProactiveTriggerKind =
  | "MORNING_BRIEFING"
  | "EVENING_WRAPUP"
  | "OVERLOAD_WARNING"
  | "OVERDUE_ALERT"
  | "REVISIT_DUE";

export interface ProactiveBriefingAction {
  id: string;
  label: string;
  prompt: string;
}

export interface ProactiveBriefingResult {
  hasBriefing: boolean;
  stateFingerprint: string;
  cached: boolean;
  generatedAt: string;
  triggers: ProactiveTriggerKind[];
  tone: "info" | "warning";
  title: string;
  message: string;
  highlights: string[];
  actions: ProactiveBriefingAction[];
  revisitRecordIds?: string[];
}

interface CacheEntry {
  fingerprint: string;
  briefing: ProactiveBriefingResult;
  expiresAt: number;
}

const CACHE_TTL_MS = 6 * 60 * 60 * 1000;
const MAX_CACHE_ENTRIES = 200;

function resolveLocalHour(now: Date, timeZone: string, overrideHour?: number): number {
  if (typeof overrideHour === "number" && Number.isFinite(overrideHour)) {
    return Math.max(0, Math.min(23, Math.trunc(overrideHour)));
  }
  const formatted = new Intl.DateTimeFormat("en-US", {
    timeZone,
    hour: "2-digit",
    hour12: false,
  }).format(now);
  const parsed = Number(formatted);
  if (!Number.isFinite(parsed)) return now.getHours();
  return parsed === 24 ? 0 : Math.max(0, Math.min(23, parsed));
}

export class ProactiveBriefingService {
  private readonly cache = new Map<string, CacheEntry>();
  private customClient?: LLMJsonClient;

  constructor(
    private readonly container: ApplicationContainer,
    private readonly modelRegistry: AgentModelRegistry = new AgentModelRegistry(),
  ) {}

  setClient(client?: LLMJsonClient): void {
    this.customClient = client;
  }

  clearCache(workspaceId?: string): void {
    if (!workspaceId) {
      this.cache.clear();
      return;
    }
    for (const key of this.cache.keys()) {
      if (key.endsWith(`:${workspaceId}`)) {
        this.cache.delete(key);
      }
    }
  }

  async getBriefing(
    user: AuthenticatedUserContext,
    options?: {
      lang?: "vi" | "en";
      timezone?: string;
      today?: string;
      now?: Date;
      localHour?: number;
      llmClient?: LLMJsonClient;
      forceRefresh?: boolean;
    },
  ): Promise<ProactiveBriefingResult> {
    if (!user?.isAuthenticated || !user.userId || !user.workspaceId) {
      throw new Error("PROACTIVE_ACCESS_DENIED");
    }

    const lang: "vi" | "en" = options?.lang === "en" ? "en" : "vi";
    const vi = lang === "vi";
    const timeZone = normalizeTimezone(options?.timezone ?? DEFAULT_TIMEZONE);
    const now = options?.now ?? new Date();
    const today =
      options?.today && /^\d{4}-\d{2}-\d{2}$/.test(options.today)
        ? options.today
        : formatDateInTimezone(now, timeZone);
    const localHour = resolveLocalHour(now, timeZone, options?.localHour);
    const timeBucket =
      localHour >= 6 && localHour <= 11
        ? "MORNING"
        : localHour >= 18 && localHour <= 23
          ? "EVENING"
          : "MIDDAY";

    const [actionsRes, milestonesRes, schedules, thinkingRecords] = await Promise.all([
      this.container.actionService.listActions(user, {}),
      this.container.milestoneService.listMilestonesByWorkspace(user),
      this.container.planningService.getSchedulesByDateRange(user, {
        startDate: addDaysISO(today, -1),
        endDate: addDaysISO(today, 3),
      }),
      Promise.resolve(
        this.container.thinkingMemoryService.listRecords(user, {
          statuses: ["CONFIRMED", "DRAFT_INFERRED", "REVISIT_DUE"],
          limit: 50,
        }),
      ),
    ]);

    const actions = actionsRes.success ? actionsRes.data : [];
    const milestones = milestonesRes.success ? milestonesRes.data : [];

    const capacity = await this.container.adaptiveCapacityEngine.calibrate({
      userId: user.userId,
      workspaceId: user.workspaceId,
      actions,
      milestones,
      lang,
      now,
      persist: false,
    });

    const sim = simulateScheduleAndWorkload(
      actions,
      schedules,
      {
        dailyCapacityMinutes: capacity.dailyCapacityMinutes,
        workStartHour: capacity.workStartHour,
        workEndHour: capacity.workEndHour,
        maxContinuousMinutes: capacity.maxContinuousMinutes,
        bufferMinutes: capacity.bufferMinutes,
        busyWindows: capacity.busyWindows,
        durationCalibrationFactor: capacity.durationCalibrationFactor,
        horizonDays: 3,
        timeZone,
        now,
        lang,
      },
      today,
    );

    const openActions = actions.filter(
      (a) => !a.archivedAt && a.status !== "COMPLETED" && a.status !== "CANCELLED",
    );
    const todaySchedules = schedules.filter(
      (s) => formatDateInTimezone(new Date(s.startAt), timeZone) === today,
    );
    const completedTodayCount = actions.filter(
      (a) =>
        a.status === "COMPLETED" &&
        a.completedAt !== null &&
        formatDateInTimezone(new Date(a.completedAt), timeZone) === today,
    ).length;
    const overdueActions = openActions.filter((a) => a.dueDate !== null && a.dueDate < today);
    const revisitDueRecords = thinkingRecords.filter(
      (r) =>
        r.status === "REVISIT_DUE" ||
        (r.revisitAfterDate !== null && r.revisitAfterDate <= today),
    );
    const todayLoad = sim.dailyLoads.find((d) => d.date === today);

    const triggers: ProactiveTriggerKind[] = [];
    if (todayLoad?.riskLevel === "OVERLOADED") {
      triggers.push("OVERLOAD_WARNING");
    }
    if (overdueActions.length >= 3) {
      triggers.push("OVERDUE_ALERT");
    }
    if (revisitDueRecords.length > 0) {
      triggers.push("REVISIT_DUE");
    }
    if (timeBucket === "MORNING" && (openActions.length > 0 || todaySchedules.length > 0)) {
      triggers.push("MORNING_BRIEFING");
    }
    if (
      timeBucket === "EVENING" &&
      (openActions.length > 0 || todaySchedules.length > 0 || completedTodayCount > 0)
    ) {
      triggers.push("EVENING_WRAPUP");
    }

    const fingerprintInput = {
      lang,
      today,
      timeBucket,
      triggers,
      overdueIds: overdueActions.map((a) => a.id).sort(),
      todayLoad: todayLoad
        ? {
            total: todayLoad.totalLoadMinutes,
            cap: todayLoad.capacityMinutes,
            risk: todayLoad.riskLevel,
          }
        : null,
      todayScheduleSig: todaySchedules.map((s) => `${s.id}:${s.startAt}:${s.endAt}`).sort(),
      revisitDueIds: revisitDueRecords.map((r) => `${r.id}:${r.updatedAt}`).sort(),
      capacitySig: {
        cap: capacity.dailyCapacityMinutes,
        durFactor: capacity.durationCalibrationFactor,
        fatigue: capacity.fatigueSignal,
      },
    };
    const stateFingerprint = createHash("sha256")
      .update(JSON.stringify(fingerprintInput))
      .digest("hex")
      .slice(0, 16);

    if (triggers.length === 0) {
      return {
        hasBriefing: false,
        stateFingerprint,
        cached: false,
        generatedAt: now.toISOString(),
        triggers: [],
        tone: "info",
        title: "",
        message: "",
        highlights: [],
        actions: [],
      };
    }

    const cacheKey = `${user.userId}:${user.workspaceId}`;
    const existing = this.cache.get(cacheKey);
    if (
      !options?.forceRefresh &&
      existing &&
      existing.fingerprint === stateFingerprint &&
      existing.expiresAt > Date.now()
    ) {
      return {
        ...existing.briefing,
        cached: true,
      };
    }

    const tone: "info" | "warning" =
      triggers.includes("OVERLOAD_WARNING") || triggers.includes("OVERDUE_ALERT")
        ? "warning"
        : "info";

    const loadPct = todayLoad ? Math.round(todayLoad.loadRatio * 100) : 0;
    const dueTodayCount = openActions.filter(
      (a) => a.dueDate === today || a.scheduledDate === today,
    ).length;

    let title = vi ? "Gợi ý chủ động cho hôm nay" : "Proactive Daily Briefing";
    let message = "";
    const highlights: string[] = [];

    if (triggers.includes("OVERLOAD_WARNING") && todayLoad) {
      title = vi
        ? `Cảnh báo quá tải hôm nay (${loadPct}% sức chứa)`
        : `Overload alert today (${loadPct}% of capacity)`;
      message = vi
        ? `Tổng tải dự kiến ${todayLoad.totalLoadMinutes} phút vượt ngưỡng ${todayLoad.capacityMinutes} phút/ngày.`
        : `Planned workload is ${todayLoad.totalLoadMinutes}m vs ${todayLoad.capacityMinutes}m daily capacity.`;
      highlights.push(
        vi
          ? `Có thể dời bớt việc ưu tiên thấp sang ngày thoáng hơn để tránh kiệt sức.`
          : `Consider moving lower-priority work to lighter days.`,
      );
    } else if (triggers.includes("OVERDUE_ALERT")) {
      title = vi
        ? `Có ${overdueActions.length} công việc quá hạn cần xử lý`
        : `${overdueActions.length} overdue tasks need attention`;
      message = vi
        ? `Bạn đang có ${overdueActions.length} việc trễ hạn. Nên dồn lịch lại hoặc chốt lại thứ tự ưu tiên.`
        : `You have ${overdueActions.length} overdue tasks. Rebalancing or re-prioritizing is recommended.`;
    } else if (triggers.includes("MORNING_BRIEFING")) {
      title = vi ? "Điểm tin buổi sáng" : "Morning Focus Briefing";
      message = vi
        ? `Hôm nay bạn có ${todaySchedules.length} lịch đã xếp và ${dueTodayCount} việc đến hạn (tải ~${loadPct}%).`
        : `You have ${todaySchedules.length} scheduled block(s) and ${dueTodayCount} task(s) due today (~${loadPct}% load).`;
    } else if (triggers.includes("EVENING_WRAPUP")) {
      title = vi ? "Tổng kết cuối ngày" : "Evening Wrap-Up";
      message = vi
        ? `Hôm nay bạn đã xong ${completedTodayCount} việc và còn ${openActions.length} việc đang mở.`
        : `Today you completed ${completedTodayCount} task(s) with ${openActions.length} still open.`;
    } else if (triggers.includes("REVISIT_DUE")) {
      title = vi
        ? `Có ${revisitDueRecords.length} quyết định/ghi nhớ đến hạn xem lại`
        : `${revisitDueRecords.length} saved decision(s) due for review`;
      message = vi
        ? `Đã đến ngày rà soát lại "${revisitDueRecords[0].title}".`
        : `Time to revisit "${revisitDueRecords[0].title}".`;
    }

    if (overdueActions.length > 0 && !highlights.some((h) => h.includes("quá hạn") || h.includes("overdue"))) {
      highlights.push(
        vi
          ? `${overdueActions.length} việc quá hạn đang chờ xử lý.`
          : `${overdueActions.length} overdue task(s) pending.`,
      );
    }
    if (revisitDueRecords.length > 0) {
      highlights.push(
        vi
          ? `Đến hạn xem lại: "${revisitDueRecords[0].title}".`
          : `Revisit due: "${revisitDueRecords[0].title}".`,
      );
    }
    if (capacity.durationSampleCount >= 3 && Math.abs(capacity.durationCalibrationFactor - 1) >= 0.05) {
      highlights.push(
        vi
          ? `Hệ số thời lượng thực tế đang là ${capacity.durationCalibrationFactor}x (${capacity.durationSampleCount} mẫu).`
          : `Calibrated duration factor is ${capacity.durationCalibrationFactor}x (${capacity.durationSampleCount} samples).`,
      );
    }

    const briefActions: ProactiveBriefingAction[] = [];
    if (triggers.includes("OVERLOAD_WARNING")) {
      briefActions.push({
        id: "rebalance",
        label: vi ? "Giãn tải hôm nay" : "Rebalance today",
        prompt: vi
          ? `Phân tích tải ngày ${today} và đề xuất dời bớt việc ưu tiên thấp sang ngày thoáng hơn`
          : `Analyze workload for ${today} and suggest moving lower-priority tasks to lighter days`,
      });
    }
    if (triggers.includes("OVERDUE_ALERT")) {
      briefActions.push({
        id: "reschedule-overdue",
        label: vi ? "Dời việc quá hạn" : "Reschedule overdue",
        prompt: vi
          ? "Dời các việc quá hạn sang khung giờ trống phù hợp trong tuần này"
          : "Reschedule my overdue tasks into open conflict-free slots this week",
      });
    }
    if (triggers.includes("REVISIT_DUE") && revisitDueRecords[0]) {
      briefActions.push({
        id: "revisit-memory",
        label: vi ? "Xem lại quyết định" : "Review decision",
        prompt: vi
          ? `Hãy cùng tôi rà soát lại ghi nhớ "${revisitDueRecords[0].title}" (id: ${revisitDueRecords[0].id}) xem có cần điều chỉnh kế hoạch không`
          : `Help me revisit the saved record "${revisitDueRecords[0].title}" (id: ${revisitDueRecords[0].id}) and adjust plans if needed`,
      });
    }
    if (triggers.includes("MORNING_BRIEFING") && briefActions.length < 3) {
      briefActions.push({
        id: "plan-today",
        label: vi ? "Chốt lịch hôm nay" : "Plan today",
        prompt: vi
          ? `Tóm tắt ưu tiên hôm nay (${today}) và xếp lịch các việc quan trọng chưa có khung giờ`
          : `Summarize today's (${today}) priorities and schedule unscheduled important tasks`,
      });
    }
    if (triggers.includes("EVENING_WRAPUP") && briefActions.length < 3) {
      briefActions.push({
        id: "prep-tomorrow",
        label: vi ? "Chuẩn bị ngày mai" : "Prep tomorrow",
        prompt: vi
          ? "Tổng kết hôm nay và đề xuất kế hoạch nhẹ nhàng cho ngày mai"
          : "Wrap up today and suggest a balanced plan for tomorrow",
      });
    }
    if (briefActions.length < 2) {
      briefActions.push({
        id: "check-workload",
        label: vi ? "Kiểm tra tải tuần" : "Check weekly load",
        prompt: vi
          ? "Phân tích tải công việc 7 ngày tới và cảnh báo nếu có ngày quá tải"
          : "Analyze my 7-day workload and flag any overloaded days",
      });
    }

    const client = options?.llmClient ?? this.customClient ?? this.modelRegistry.getClient("proactive");
    if (client && client.isConfigured()) {
      try {
        const systemPrompt = vi
          ? "Bạn là trợ lý năng suất chủ động FLOW-UP. Dựa vào số liệu thật được cung cấp, viết tiêu đề ngắn (<= 70 ký tự), thông điệp 1-2 câu súc tích và tối đa 3 điểm nổi bật. Không bịa số liệu."
          : "You are FLOW-UP's proactive productivity assistant. Using only the provided facts, return a concise title (<= 70 chars), a 1-2 sentence message, and up to 3 brief highlights.";
        const userPrompt = JSON.stringify({
          lang,
          today,
          localHour,
          triggers,
          todayLoad,
          overdueCount: overdueActions.length,
          overdueTitles: overdueActions.slice(0, 4).map((a) => a.title),
          todayScheduledCount: todaySchedules.length,
          completedTodayCount,
          revisitDueTitles: revisitDueRecords.slice(0, 3).map((r) => r.title),
          durationCalibrationFactor: capacity.durationCalibrationFactor,
        });
        const schema = {
          type: "object",
          properties: {
            title: { type: "string" },
            message: { type: "string" },
            highlights: { type: "array", items: { type: "string" } },
          },
          required: ["title", "message"],
        };
        const generated = await client.generateJson<{
          title?: string;
          message?: string;
          highlights?: string[];
        }>(systemPrompt, userPrompt, schema);
        if (typeof generated?.title === "string" && generated.title.trim()) {
          title = generated.title.trim().slice(0, 120);
        }
        if (typeof generated?.message === "string" && generated.message.trim()) {
          message = generated.message.trim().slice(0, 400);
        }
        if (Array.isArray(generated?.highlights)) {
          const cleaned = generated.highlights
            .filter((h): h is string => typeof h === "string" && h.trim().length > 0)
            .map((h) => h.trim().slice(0, 180))
            .slice(0, 3);
          if (cleaned.length > 0) {
            highlights.splice(0, highlights.length, ...cleaned);
          }
        }
      } catch {
        // Keep deterministic base briefing if LLM fails
      }
    }

    const result: ProactiveBriefingResult = {
      hasBriefing: true,
      stateFingerprint,
      cached: false,
      generatedAt: now.toISOString(),
      triggers,
      tone,
      title,
      message,
      highlights: highlights.slice(0, 3),
      actions: briefActions.slice(0, 3),
      ...(revisitDueRecords.length > 0
        ? { revisitRecordIds: revisitDueRecords.map((r) => r.id) }
        : {}),
    };

    if (this.cache.size >= MAX_CACHE_ENTRIES) {
      const oldestKey = this.cache.keys().next().value;
      if (oldestKey) this.cache.delete(oldestKey);
    }
    this.cache.set(cacheKey, {
      fingerprint: stateFingerprint,
      briefing: result,
      expiresAt: Date.now() + CACHE_TTL_MS,
    });

    return result;
  }
}
