import { randomUUID } from "node:crypto";
import type { ApplicationContainer } from "../../application/container.ts";
import type { AuthenticatedUserContext } from "../auth/auth.types.ts";
import type { Action } from "../action/action.types.ts";
import type { Goal } from "../goal/goal.types.ts";
import type { Milestone } from "../milestone/milestone.types.ts";
import type { ScheduleEntry } from "../planning/planning.types.ts";
import type { Project } from "../workspace/workspace.types.ts";
import type {
  AgentProposalOption,
  AgentTelemetryToolCall,
  SqliteAgentRepository,
  ThinkingRecord,
  WorkingMemoryState,
} from "../../infrastructure/repositories/sqlite-agent.repository.ts";
import type { AIUsageReservation } from "./ai-orchestration.repository.ts";
import { AdaptiveCapacityEngine, type CalibratedCapacitySnapshot } from "../planning/adaptive-capacity.ts";
import { ExecutionSignalsService } from "../planning/execution-signals.service.ts";
import { findConflictFreeSlots, simulateScheduleAndWorkload, type HypotheticalScheduleChanges } from "../planning/schedule-engine.ts";
import {
  DEFAULT_TIMEZONE,
  addDaysISO,
  formatDateInTimezone,
  localDateTimeToISO,
  minuteOfDayInTimezone,
  normalizeTimezone,
  timeStringInTimezone,
} from "../planning/timezone-utils.ts";
import { getAgentConfig, type AgentModelRole } from "./agent-config.ts";
import {
  deriveMutatedScopesFromUndo,
  evaluateOperationBatch,
  evaluatePlannedOperations,
  executeAgentOperations,
  filterProposalOperations,
  toolCallToOperations,
  undoAgentOperations,
  type AgentOperation,
  type AgentPreviewItem,
  type AgentReceiptItem,
  type ApproveProposalPlanFilter,
  type MutatedScope,
  type PlanBlueprintMeta,
  type TradeOffChoice,
  type UndoRecord,
} from "./agent-operations.ts";
import {
  buildAmbiguousDraftQuickReplies,
  buildEmotionalQuickReplies,
  detectAmbiguousShortInput,
  extractConstraintsFromText,
  formatConstraintsForPrompt,
  hasMeaningfulConstraints,
  mergeExtractedConstraints,
  parseDeclareConstraintsArgs,
  toHardConstraintsInput,
  type AgentQuickReply,
  type ExtractedConstraints,
  type HardConstraintsInput,
} from "./constraint-extractor.ts";
import {
  planScheduleDeterministic,
  rebalanceOverloadDeterministic,
  rescheduleRangeDeterministic,
} from "./deterministic-planners.ts";
import { routeAgentTurn, type AgentRouteKind } from "./agent-router.ts";
import { isRecord, scoreTitleMatch, validateAskUserArgs, type AskQuestionItem } from "./agent-schema.ts";
import { buildStaticSystemPrompt, type ScreenContextInput } from "./agent-system-prompt.ts";
import { getToolDeclarationsForRoute, getToolNamesForRoute, READ_ONLY_TOOL_NAMES } from "./agent-tools.ts";
import { buildTurnContextBlock, type AgentMentionRef } from "./context-builder.ts";
export type { AgentMentionRef, ApproveProposalPlanFilter, MutatedScope };
import {
  AgentModelRegistry,
  LLMProviderError,
  type GroundedCitation,
  type LLMConversationMessage,
  type LLMJsonClient,
} from "./model-registry.ts";
import { ThinkingMemoryService } from "./thinking-memory.service.ts";
import { AgentTelemetryService } from "./agent-telemetry.service.ts";
import {
  RECENT_HISTORY_WINDOW,
  SessionSummarizerService,
  buildBoundedHistoryMessages,
} from "./session-summarizer.service.ts";
import {
  getToolStatusLabel,
  isAgentDebugTraceEnabled,
  type AgentDebugTrace,
  type AgentTurnStreamOptions,
} from "./agent-stream.types.ts";

export interface AgentChatTurnInput {
  message: string;
  sessionId?: string;
  history?: Array<{ role: "user" | "assistant"; text: string }>;
  answers?: Record<string, string>;
  originalPrompt?: string;
  intentHint?: "SCHEDULE_ADJUST" | "GOAL_PLAN";
  screenContext?: ScreenContextInput;
  mentions?: AgentMentionRef[];
  timezone?: string;
  today?: string;
  lang?: "vi" | "en";
}

export interface AgentChatResponse {
  status: "OUT_OF_SCOPE" | "ASK_QUESTIONS" | "EXECUTED" | "NEEDS_CONFIRMATION" | "INFO";
  reply: string;
  intent: "SCHEDULE_ADJUST" | "GOAL_PLAN" | "WORKSPACE_SUMMARY" | "OUT_OF_SCOPE" | "UNIVERSAL";
  sessionId?: string;
  contextHint?: string;
  questions?: AskQuestionItem[];
  questionContext?: {
    originalPrompt: string;
    intent: "SCHEDULE_ADJUST" | "GOAL_PLAN";
  };
  receipt?: {
    summary: string;
    items: AgentReceiptItem[];
    undo: UndoRecord;
  };
  receiptId?: string;
  partialFailure?: boolean;
  confirmation?: {
    riskLevel: "MODERATE" | "HIGH";
    reason: string;
    primaryLabel: string;
    primaryOperations: AgentOperation[];
    lighterLabel?: string;
    lighterOperations?: AgentOperation[];
  };
  proposalId?: string;
  preview?: AgentPreviewItem[];
  choices?: TradeOffChoice[];
  planBlueprint?: PlanBlueprintMeta & {
    project?: { name: string; description?: string; deadline?: string | null };
    milestones?: Array<{ title: string; targetDate?: string | null; completionCriteria?: string }>;
    measurements?: Array<{ label: string; valueType: string; unit?: string | null; targetValue?: unknown }>;
    actions?: Array<{ title: string; priority?: string; dueDate?: string | null; estimatedDurationMinutes?: number }>;
  };
  warnings?: string[];
  assumptions?: string[];
  quickReplies?: AgentQuickReply[];
  extractedConstraints?: ExtractedConstraints;
  mutatedScopes?: MutatedScope[];
  debugTrace?: AgentDebugTrace;
  citations?: GroundedCitation[];
  memoryUpdates?: Array<{
    id?: string;
    kind: "USER_CONTEXT" | "ANALYSIS" | "DECISION";
    title: string;
    summary: string;
    status: string;
    impactLevel: "SOFT" | "COMMITTED";
  }>;
  capacitySummary?: {
    dailyCapacityMinutes: number;
    fatigueSignal: "NONE" | "MILD" | "HIGH";
    reasons: string[];
  };
}

interface WorkspaceReality {
  goals: Goal[];
  projects: Project[];
  milestones: Milestone[];
  actions: Action[];
  schedules: ScheduleEntry[];
  scheduleWindow: { startDate: string; endDate: string };
}

const TERMINAL_SUMMARY_TOOLS = new Set([
  "create_goal_tree",
  "delete_entity",
  "split_action",
  "save_thinking_record",
  "record_capacity_feedback",
  "plan_schedule",
  "reschedule_range",
  "rebalance_overload",
]);

const PLANNER_TOOL_NAMES = new Set([
  "plan_schedule",
  "reschedule_range",
  "rebalance_overload",
]);

const SCHEDULE_REPAIRABLE_OP_KINDS = new Set<AgentOperation["kind"]>([
  "SCHEDULE_ACTION",
  "CREATE_SCHEDULED_EVENT",
  "MOVE_SCHEDULE",
]);

function getMaxTurnsForRoute(route: AgentRouteKind, configuredMax: number): number {
  return Math.min(configuredMax, route === "PLANNER" ? 6 : 3);
}

function mergeHardConstraints(
  base: HardConstraintsInput,
  extra?: Partial<HardConstraintsInput>,
): HardConstraintsInput {
  if (!extra) return base;
  return {
    hardDeadlines: [...(base.hardDeadlines ?? []), ...(extra.hardDeadlines ?? [])],
    fixedBusySlots: [...(base.fixedBusySlots ?? []), ...(extra.fixedBusySlots ?? [])],
    maxDailyMinutes:
      base.maxDailyMinutes !== undefined && extra.maxDailyMinutes !== undefined
        ? Math.min(base.maxDailyMinutes, extra.maxDailyMinutes)
        : (extra.maxDailyMinutes ?? base.maxDailyMinutes),
    maxContinuousMinutes:
      base.maxContinuousMinutes !== undefined && extra.maxContinuousMinutes !== undefined
        ? Math.min(base.maxContinuousMinutes, extra.maxContinuousMinutes)
        : (extra.maxContinuousMinutes ?? base.maxContinuousMinutes),
    noWorkAfterMinute:
      base.noWorkAfterMinute !== undefined && extra.noWorkAfterMinute !== undefined
        ? Math.min(base.noWorkAfterMinute, extra.noWorkAfterMinute)
        : (extra.noWorkAfterMinute ?? base.noWorkAfterMinute),
    noWorkBeforeMinute:
      base.noWorkBeforeMinute !== undefined && extra.noWorkBeforeMinute !== undefined
        ? Math.max(base.noWorkBeforeMinute, extra.noWorkBeforeMinute)
        : (extra.noWorkBeforeMinute ?? base.noWorkBeforeMinute),
  };
}

function stableStringify(value: unknown): string {
  if (value === null || typeof value !== "object") {
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) {
    return `[${value.map((item) => stableStringify(item)).join(",")}]`;
  }
  const obj = value as Record<string, unknown>;
  const keys = Object.keys(obj).sort();
  return `{${keys.map((k) => `${JSON.stringify(k)}:${stableStringify(obj[k])}`).join(",")}}`;
}

async function loadWorkspaceReality(
  container: ApplicationContainer,
  user: AuthenticatedUserContext,
  today: string,
): Promise<WorkspaceReality> {
  const startDate = addDaysISO(today, -7);
  const endDate = addDaysISO(today, 60);
  const [goalsRes, projectsRes, milestonesRes, actionsRes, schedules] = await Promise.all([
    container.goalService.listGoals(user),
    container.workspaceService.listProjects(user),
    container.milestoneService.listMilestonesByWorkspace(user),
    container.actionService.listActions(user, {}),
    container.planningService.getSchedulesByDateRange(user, { startDate, endDate }),
  ]);

  return {
    goals: goalsRes.success ? goalsRes.data.filter((g) => !g.archivedAt && g.status !== "ARCHIVED") : [],
    projects: projectsRes.success ? projectsRes.data.filter((p) => !p.archivedAt && p.status !== "ARCHIVED") : [],
    milestones: milestonesRes.success ? milestonesRes.data : [],
    actions: actionsRes.success ? actionsRes.data.filter((a) => !a.archivedAt && a.status !== "CANCELLED") : [],
    schedules,
    scheduleWindow: { startDate, endDate },
  };
}

function updateWorkingMemory(
  wm: WorkingMemoryState,
  touched: Array<{ type: string; id: string; title: string }>,
): WorkingMemoryState {
  const now = new Date().toISOString();
  const next: WorkingMemoryState = {
    ...wm,
    recentEntities: [...(wm.recentEntities ?? [])],
  };
  for (const item of touched) {
    if (item.type === "goal") next.lastCreatedGoalId = item.id;
    if (item.type === "project") next.lastCreatedProjectId = item.id;
    if (item.type === "milestone") next.lastCreatedMilestoneId = item.id;
    if (item.type === "action") next.lastCreatedActionId = item.id;
    next.recentEntities = [
      { type: item.type, id: item.id, title: item.title, updatedAt: now },
      ...next.recentEntities.filter((e) => e.id !== item.id),
    ].slice(0, 12);
  }
  return next;
}

export class UniversalAgentService {
  private readonly capacityEngine: AdaptiveCapacityEngine;
  private readonly memoryService: ThinkingMemoryService;
  private readonly telemetryService: AgentTelemetryService;
  private readonly modelRegistry = new AgentModelRegistry();
  private readonly sessionSummarizer: SessionSummarizerService;

  constructor(
    private readonly container: ApplicationContainer,
    private readonly agentRepo: SqliteAgentRepository,
    private readonly signalsService: ExecutionSignalsService,
    private readonly usageLimiter?: AIUsageReservation,
  ) {
    this.capacityEngine = new AdaptiveCapacityEngine(agentRepo, signalsService);
    this.memoryService = new ThinkingMemoryService(agentRepo);
    this.telemetryService = new AgentTelemetryService(agentRepo);
    this.sessionSummarizer = new SessionSummarizerService(agentRepo, this.modelRegistry);
  }

  setSummarizerClient(client?: LLMJsonClient): void {
    this.sessionSummarizer.setClient(client);
  }

  async flushPendingSummaries(sessionId?: string): Promise<void> {
    await this.sessionSummarizer.flushPending(sessionId);
  }

  async handleTurn(
    user: AuthenticatedUserContext,
    input: AgentChatTurnInput,
    llmClient?: LLMJsonClient,
    streamOptions?: AgentTurnStreamOptions,
  ): Promise<AgentChatResponse> {
    const turnStartedAt = Date.now();
    const isStreaming = Boolean(streamOptions);
    let firstEventAt: number | null = null;
    const markFirstEvent = () => {
      if (isStreaming && firstEventAt === null) firstEventAt = Date.now();
    };
    const emitStatus = (step: string, label: string) => {
      markFirstEvent();
      streamOptions?.onStatus?.({ step, label });
    };
    const cfg = getAgentConfig();
    const requestId = randomUUID().slice(0, 8);
    const lang: "vi" | "en" = input.lang === "en" ? "en" : "vi";
    const vi = lang === "vi";
    const timeZone = normalizeTimezone(input.timezone ?? DEFAULT_TIMEZONE);
    const today =
      input.today && /^\d{4}-\d{2}-\d{2}$/.test(input.today)
        ? input.today
        : formatDateInTimezone(new Date(), timeZone);

    if (!user?.isAuthenticated || !user.userId || !user.workspaceId) {
      return {
        status: "INFO",
        intent: "UNIVERSAL",
        reply: vi
          ? "Vui lòng chọn hoặc mở một Không gian làm việc trước khi dùng Trợ lý AI."
          : "Please select or open a workspace before using the AI assistant.",
      };
    }

    const session = this.agentRepo.getOrCreateSession(
      user.userId,
      user.workspaceId,
      input.sessionId,
      input.message.slice(0, 60),
    );

    const hasAnswers = Boolean(input.answers && Object.keys(input.answers).length > 0);
    const userText = hasAnswers
      ? `${input.originalPrompt ? `[Original request: ${input.originalPrompt}]\n` : ""}User answers:\n${Object.entries(
          input.answers!,
        )
          .map(([k, v]) => `- ${k}: ${v}`)
          .join("\n")}`
      : input.message.trim();

    const routeDecision = routeAgentTurn({
      message: userText,
      hasAnswers,
      intentHint: input.intentHint,
      hasHistory: Boolean(input.sessionId || (Array.isArray(input.history) && input.history.length > 0)),
      screenContext: input.screenContext,
    });

    let activeRoute: AgentRouteKind = routeDecision.route;
    let activeRole: AgentModelRole = routeDecision.modelRole;
    if (input.mentions && input.mentions.length > 0 && activeRoute === "CHITCHAT_INFO") {
      activeRoute = "FAST_ACTION";
      activeRole = "fast_action";
    }
    let escalated = false;
    let activeClient: LLMJsonClient = llmClient ?? this.modelRegistry.getClient(activeRole);
    let activeRoleSpec = cfg.roles[activeRole];

    let modelUsed = activeClient.config.model || activeRoleSpec.model;
    let activeThinkingBudget = activeClient.config.thinkingBudget ?? activeRoleSpec.thinkingBudget;
    let inputTokens = 0;
    let outputTokens = 0;
    let cachedTokens = 0;
    let stepCount = 0;
    const toolCallsLog: AgentTelemetryToolCall[] = [];
    let toolValid = true;

    streamOptions?.onMeta?.({ requestId, sessionId: session.id, route: activeRoute, model: modelUsed });

    const finishTurn = (res: AgentChatResponse, statusOverride?: string): AgentChatResponse => {
      markFirstEvent();
      const ttftMs = firstEventAt === null ? null : firstEventAt - turnStartedAt;
      const totalLatencyMs = Date.now() - turnStartedAt;
      if (isAgentDebugTraceEnabled()) {
        res.debugTrace = {
          requestId,
          route: activeRoute,
          model: modelUsed,
          thinkingBudget: activeThinkingBudget,
          ttftMs,
          totalLatencyMs,
          inputTokens,
          outputTokens,
          cachedTokens,
          stepCount,
          escalated,
          toolsCalled: toolCallsLog.map((t) => ({
            name: t.name,
            durationMs: t.durationMs,
            cached: Boolean(t.cached),
            ok: t.ok,
          })),
        };
      }
      this.telemetryService.recordTurn({
        requestId,
        sessionId: res.sessionId ?? session.id,
        userId: user.userId,
        workspaceId: user.workspaceId!,
        receiptId: res.receiptId ?? null,
        route: activeRoute,
        model: modelUsed,
        thinkingBudget: activeThinkingBudget,
        ttftMs,
        totalLatencyMs,
        inputTokens,
        outputTokens,
        cachedTokens,
        stepCount,
        toolCalls: toolCallsLog,
        toolValid,
        escalated,
        status: statusOverride ?? res.status,
      });
      if (
        statusOverride !== "EMPTY_INPUT" &&
        statusOverride !== "RATE_LIMITED" &&
        statusOverride !== "UNCONFIGURED"
      ) {
        this.sessionSummarizer.scheduleIfNeeded({
          userId: user.userId,
          workspaceId: user.workspaceId!,
          sessionId: res.sessionId ?? session.id,
          lang,
          allowRealNetwork: !llmClient,
        });
      }
      return res;
    };

    if (!userText) {
      return finishTurn({
        status: "INFO",
        intent: "UNIVERSAL",
        sessionId: session.id,
        reply: vi ? "Bạn hãy nhập điều muốn trao đổi hoặc thực hiện nhé." : "Please enter what you would like to discuss or do.",
      }, "EMPTY_INPUT");
    }

    if (this.usageLimiter && !this.usageLimiter.reserve(user.userId)) {
      return finishTurn({
        status: "INFO",
        intent: "UNIVERSAL",
        sessionId: session.id,
        reply: vi
          ? "Bạn đã chạm giới hạn lượt gọi AI hôm nay. Bạn vẫn có thể thao tác thủ công trên Lịch và Mục tiêu hoặc thử lại sau."
          : "You have reached today's AI usage limit. You can continue manually or try again tomorrow.",
      }, "RATE_LIMITED");
    }

    if (!activeClient.isConfigured() || typeof activeClient.chatWithTools !== "function") {
      return finishTurn({
        status: "INFO",
        intent: "UNIVERSAL",
        sessionId: session.id,
        reply: vi
          ? "Trợ lý AI chưa sẵn sàng vì chưa cấu hình khóa API (GEMINI_API_KEY / AI_API_KEY) trên máy chủ. Bạn vẫn có thể lập mục tiêu, xếp lịch và dùng Smart Schedule thủ công bình thường."
          : "AI assistant is unavailable because no server API key (GEMINI_API_KEY / AI_API_KEY) is configured. You can still manage goals and schedules manually.",
        warnings: [vi ? "Thiếu cấu hình nhà cung cấp LLM." : "LLM provider is not configured."],
      }, "UNCONFIGURED");
    }

    // Load conversation history (rollingSummary + 6 most recent messages)
    const dbHistory = this.agentRepo.listMessages(session.id, RECENT_HISTORY_WINDOW);
    const rawRecent =
      dbHistory.length > 0
        ? dbHistory.map((m) => ({ role: m.role, text: m.contentText }))
        : Array.isArray(input.history)
          ? input.history.map((h) => ({ role: h.role, text: h.text }))
          : [];
    const mergedHistory: LLMConversationMessage[] = buildBoundedHistoryMessages({
      rollingSummary: session.workingMemory.rollingSummary,
      recentMessages: rawRecent,
      lang,
    });

    // Count consecutive ask rounds in current session
    let askRoundsInSession = 0;
    for (let i = dbHistory.length - 1; i >= 0; i--) {
      const m = dbHistory[i];
      if (m.role === "assistant") {
        const payload = m.payload as { status?: string } | null;
        if (payload?.status === "ASK_QUESTIONS") askRoundsInSession++;
        else break;
      }
    }

    // Persist incoming raw user message (never persist <workspace_context>)
    this.agentRepo.appendMessage(session.id, "user", userText);

    // Lazy workspace/capacity loader: skipped on CHITCHAT_INFO unless needed by tool or escalation
    const wsState: {
      reality: WorkspaceReality | null;
      capacity: CalibratedCapacitySnapshot | null;
    } = { reality: null, capacity: null };
    let relevantMemory: ThinkingRecord[] = [];
    let actionMap = new Map<string, Action>();
    let scheduleMap = new Map<string, ScheduleEntry>();
    let goalMap = new Map<string, Goal>();
    let projectMap = new Map<string, Project>();
    let milestoneMap = new Map<string, Milestone>();

    const ensureWorkspaceLoaded = async (): Promise<{
      reality: WorkspaceReality;
      capacity: CalibratedCapacitySnapshot;
    }> => {
      if (wsState.reality && wsState.capacity) {
        return { reality: wsState.reality, capacity: wsState.capacity };
      }
      const loadedReality = await loadWorkspaceReality(this.container, user, today);
      const loadedCapacity = await this.capacityEngine.calibrate({
        userId: user.userId,
        workspaceId: user.workspaceId!,
        actions: loadedReality.actions,
        milestones: loadedReality.milestones,
        lang,
        persist: true,
      });
      wsState.reality = loadedReality;
      wsState.capacity = loadedCapacity;
      relevantMemory = this.memoryService.searchRelevantContext(user, {
        query: userText,
        today,
        limit: 6,
      });
      actionMap = new Map(loadedReality.actions.map((a) => [a.id, a]));
      scheduleMap = new Map(loadedReality.schedules.map((s) => [s.id, s]));
      goalMap = new Map(loadedReality.goals.map((g) => [g.id, g]));
      projectMap = new Map(loadedReality.projects.map((p) => [p.id, p]));
      milestoneMap = new Map(loadedReality.milestones.map((m) => [m.id, m]));
      return { reality: loadedReality, capacity: loadedCapacity };
    };

    if (activeRoute !== "CHITCHAT_INFO") {
      await ensureWorkspaceLoaded();
    }

    const buildCapacitySummary = (): AgentChatResponse["capacitySummary"] | undefined =>
      wsState.capacity
        ? {
            dailyCapacityMinutes: wsState.capacity.dailyCapacityMinutes,
            fatigueSignal: wsState.capacity.fatigueSignal,
            reasons: wsState.capacity.calibrationReasons,
          }
        : undefined;

    const turnContextBlock =
      activeRoute === "CHITCHAT_INFO" || !wsState.reality || !wsState.capacity
        ? buildTurnContextBlock({
            lang,
            today,
            timezone: timeZone,
            minimal: true,
            screenContext: input.screenContext,
          })
        : buildTurnContextBlock({
            lang,
            today,
            timezone: timeZone,
            screenContext: input.screenContext,
            mentions: input.mentions,
            capacity: wsState.capacity,
            workingMemory: session.workingMemory,
            relevantMemory,
            goals: wsState.reality.goals,
            projects: wsState.reality.projects,
            milestones: wsState.reality.milestones,
            actions: wsState.reality.actions,
            schedules: wsState.reality.schedules,
            workspaceCounts: {
              goals: wsState.reality.goals.length,
              projects: wsState.reality.projects.length,
              openActions: wsState.reality.actions.filter((a) => a.status !== "COMPLETED").length,
              overdueActions: wsState.reality.actions.filter(
                (a) => a.dueDate !== null && a.dueDate < today && a.status !== "COMPLETED",
              ).length,
              schedulesUpcoming: wsState.reality.schedules.length,
            },
            askRoundsInSession,
          });

    let activeSystemPrompt = buildStaticSystemPrompt(lang, activeRoute);
    let activeTools = getToolDeclarationsForRoute(activeRoute);
    let allowedToolNames = getToolNamesForRoute(activeRoute);

    const escalateToPlanner = async (): Promise<void> => {
      if (activeRoute === "PLANNER" && escalated) return;
      activeRoute = "PLANNER";
      activeRole = "planner";
      escalated = true;
      activeRoleSpec = cfg.roles.planner;
      activeTools = getToolDeclarationsForRoute("PLANNER");
      allowedToolNames = getToolNamesForRoute("PLANNER");
      activeSystemPrompt = buildStaticSystemPrompt(lang, "PLANNER");
      if (!llmClient) {
        activeClient = this.modelRegistry.getClient("planner");
        modelUsed = activeClient.config.model || activeRoleSpec.model;
        activeThinkingBudget = activeClient.config.thinkingBudget ?? activeRoleSpec.thinkingBudget;
      }
      await ensureWorkspaceLoaded();
    };

    let turnConstraints = extractConstraintsFromText(userText, { today, timeZone });
    let constraintsDeclaredByTool = false;
    const ambiguousMeta = detectAmbiguousShortInput(userText, {
      hasAnswers,
      hasHistory: Boolean(input.sessionId || (Array.isArray(input.history) && input.history.length > 0)),
      routeSignals: routeDecision.signals,
    });

    const constraintsHint =
      userText.length > 100 && hasMeaningfulConstraints(turnConstraints) && activeRoute !== "CHITCHAT_INFO"
        ? formatConstraintsForPrompt(turnConstraints)
        : "";

    const conversation: LLMConversationMessage[] = [
      ...mergedHistory,
      {
        role: "user",
        text: constraintsHint ? `${turnContextBlock}\n${constraintsHint}\n\n${userText}` : `${turnContextBlock}\n\n${userText}`,
      },
    ];

    const stagedOps: AgentOperation[] = [];
    const collectedCitations: GroundedCitation[] = [];
    const loopAssumptions: string[] = [];
    let plannerProvidedChoices: TradeOffChoice[] = [];
    const readToolCache = new Map<string, Record<string, unknown>>();
    const readInFlight = new Map<string, Promise<Record<string, unknown>>>();
    let askQuestionsPayload: { reply?: string; questions: AskQuestionItem[] } | null = null;
    let finalAssistantText = "";
    let repairCount = 0;
    let webLookupCount = 0;
    let summaryOnlyNextTurn = false;
    let selfRepairUsed = false;
    let pendingRepairReplace = false;
    let previousAssistantText = "";
    let preflightEval:
      | { opCount: number; result: Awaited<ReturnType<typeof evaluateOperationBatch>> }
      | null = null;

    for (let turn = 0; turn < getMaxTurnsForRoute(activeRoute, cfg.maxAgentTurns); turn++) {
      const t0 = Date.now();
      stepCount++;
      const maxTurnsForCurrentRoute = getMaxTurnsForRoute(activeRoute, cfg.maxAgentTurns);
      let llmTurn;
      if (streamOptions?.signal?.aborted) {
        return finishTurn({
          status: "INFO",
          intent: "UNIVERSAL",
          sessionId: session.id,
          reply: vi ? "Đã dừng theo yêu cầu." : "Stopped by request.",
        }, "ABORTED");
      }
      if (turn === 0) emitStatus("thinking", vi ? "Đang suy nghĩ..." : "Thinking...");
      try {
        const chatParams = {
          systemPrompt: activeSystemPrompt,
          messages: conversation,
          tools: summaryOnlyNextTurn ? [] : activeTools,
          maxOutputTokens: activeRoleSpec.maxOutputTokens,
          thinkingBudget: activeThinkingBudget,
        };
        if (streamOptions && typeof activeClient.chatWithToolsStream === "function") {
          llmTurn = await activeClient.chatWithToolsStream(chatParams, {
            signal: streamOptions.signal,
            onTextDelta: (text) => {
              markFirstEvent();
              streamOptions.onTextDelta?.(text);
            },
          });
        } else {
          llmTurn = await activeClient.chatWithTools!(chatParams);
          if (streamOptions && llmTurn.text && llmTurn.toolCalls.length === 0) {
            markFirstEvent();
            streamOptions.onTextDelta?.(llmTurn.text);
          }
        }
      } catch (err) {
        if (streamOptions?.signal?.aborted) {
          return finishTurn({
            status: "INFO",
            intent: "UNIVERSAL",
            sessionId: session.id,
            reply: vi ? "Đã dừng theo yêu cầu." : "Stopped by request.",
          }, "ABORTED");
        }
        const classified =
          err instanceof LLMProviderError
            ? err
            : new LLMProviderError("AI_PROVIDER_ERROR", err instanceof Error ? err.message : "AI call failed", undefined, err);
        console.error("[UniversalAgentError]", JSON.stringify({ requestId, turn, code: classified.code, message: classified.message }));
        const errReply = vi
          ? `Không thể hoàn thành yêu cầu AI (${classified.code}: ${classified.message}). Vui lòng thử lại hoặc thực hiện thủ công.`
          : `Unable to complete AI request (${classified.code}: ${classified.message}). Please retry or continue manually.`;
        this.agentRepo.appendMessage(session.id, "assistant", errReply, { status: "INFO", errorCode: classified.code });
        return finishTurn({
          status: "INFO",
          intent: "UNIVERSAL",
          sessionId: session.id,
          reply: errReply,
          warnings: [classified.message],
        }, classified.code);
      }

      modelUsed = llmTurn.modelUsed || modelUsed;
      if (llmTurn.usage) {
        inputTokens += llmTurn.usage.inputTokens ?? 0;
        outputTokens += llmTurn.usage.outputTokens ?? 0;
        cachedTokens += llmTurn.usage.cachedTokens ?? 0;
      }

      if (cfg.debug) {
        console.info(
          "[UniversalAgentTurn]",
          JSON.stringify({
            requestId,
            turn,
            route: activeRoute,
            model: llmTurn.modelUsed,
            latencyMs: Date.now() - t0,
            toolCalls: llmTurn.toolCalls.map((c) => c.name),
            finishReason: llmTurn.finishReason,
          }),
        );
      }

      if (!llmTurn.toolCalls || llmTurn.toolCalls.length === 0) {
        const candidateText = llmTurn.text?.trim() || "";
        // Server-enforced 1-round Auto Self-Repair if staged schedule ops have repairable conflicts
        if (
          stagedOps.length > 0 &&
          !selfRepairUsed &&
          !pendingRepairReplace &&
          turn + 1 < maxTurnsForCurrentRoute &&
          activeRoute === "PLANNER"
        ) {
          const { reality: repairReality, capacity: repairCap } = await ensureWorkspaceLoaded();
          const repairCheck = evaluatePlannedOperations(stagedOps, {
            today,
            timeZone,
            lang,
            capacity: repairCap,
            actions: repairReality.actions,
            schedules: repairReality.schedules,
            goals: repairReality.goals,
            projects: repairReality.projects,
            milestones: repairReality.milestones,
            hardConstraints: toHardConstraintsInput(turnConstraints),
            assumptions: loopAssumptions,
            isAmbiguousShort: ambiguousMeta.isAmbiguousShort,
          });
          if (repairCheck.valid && repairCheck.hasRepairableConflicts) {
            selfRepairUsed = true;
            pendingRepairReplace = true;
            previousAssistantText = candidateText;

            const mergedBusy = [
              ...(repairCap.busyWindows ?? []),
              ...(turnConstraints.fixedBusySlots
                .filter((s) => !s.date && s.daysOfWeek && s.daysOfWeek.length > 0)
                .map((s) => ({
                  daysOfWeek: s.daysOfWeek!,
                  startMinute: s.startMinute,
                  endMinute: s.endMinute,
                  label: s.label,
                }))),
            ];
            const nowForRepair =
              today === formatDateInTimezone(new Date(), timeZone)
                ? new Date()
                : new Date(localDateTimeToISO(today, repairCap.workStartHour, 0, timeZone));
            const topFreeSlots = findConflictFreeSlots(repairReality.actions, repairReality.schedules, {
              startDate: today,
              endDate: addDaysISO(today, 6),
              durationMinutes: Math.min(60, turnConstraints.maxContinuousMinutes ?? 60),
              settings: {
                dailyCapacityMinutes: Math.min(
                  repairCap.dailyCapacityMinutes,
                  turnConstraints.maxDailyMinutes ?? repairCap.dailyCapacityMinutes,
                ),
                workStartHour:
                  turnConstraints.noWorkBeforeMinute !== undefined
                    ? Math.max(repairCap.workStartHour, Math.ceil(turnConstraints.noWorkBeforeMinute / 60))
                    : repairCap.workStartHour,
                workEndHour:
                  turnConstraints.noWorkAfterMinute !== undefined
                    ? Math.min(repairCap.workEndHour, Math.floor(turnConstraints.noWorkAfterMinute / 60))
                    : repairCap.workEndHour,
                maxContinuousMinutes: Math.min(
                  repairCap.maxContinuousMinutes,
                  turnConstraints.maxContinuousMinutes ?? repairCap.maxContinuousMinutes,
                ),
                bufferMinutes: repairCap.bufferMinutes,
                busyWindows: mergedBusy,
                timeZone,
                now: nowForRepair,
              },
              maxResults: 5,
            }).filter((slot) => {
              const min = minuteOfDayInTimezone(slot.startAt, timeZone);
              if (turnConstraints.noWorkAfterMinute !== undefined && min + slot.durationMinutes > turnConstraints.noWorkAfterMinute) {
                return false;
              }
              if (turnConstraints.noWorkBeforeMinute !== undefined && min < turnConstraints.noWorkBeforeMinute) {
                return false;
              }
              return true;
            });

            if (candidateText) {
              conversation.push({ role: "assistant", text: candidateText });
            }
            const conflictLines = [
              ...repairCheck.conflicts.map(
                (c) => `- ${c.existingActionTitle} (${timeStringInTimezone(c.existingStartAt, timeZone)}-${timeStringInTimezone(c.existingEndAt, timeZone)}) vs ${c.incomingTitle}`,
              ),
              ...repairCheck.hardConstraintViolations.map((v) => `- ${v.message}`),
            ];
            const slotLines = topFreeSlots.map((s) => `${s.date} ${s.startLocal}-${s.endLocal}`);
            conversation.push({
              role: "user",
              text: `[AUTO_SELF_REPAIR] Server validation found repairable schedule/constraint conflicts:\n${conflictLines.join("\n")}\nTop conflict-free slots: ${slotLines.join(" | ") || "none in 7d"}.\nPlease adjust the conflicting schedule operation(s) once into conflict-free slots, or reply concisely without calling tools if the user explicitly wants to review trade-off options.`,
            });
            continue;
          }
        }

        finalAssistantText = candidateText || previousAssistantText;
        break;
      }
      summaryOnlyNextTurn = false;

      conversation.push({
        role: "assistant",
        text: llmTurn.text,
        toolCalls: llmTurn.toolCalls,
        rawParts: llmTurn.rawParts,
      });

      for (const tc of llmTurn.toolCalls) {
        emitStatus(tc.name, getToolStatusLabel(tc.name, lang));
      }

      // Auto-escalate if current non-PLANNER route calls an out-of-subset tool or a complex multi-tool batch
      // NEVER escalate EMOTIONAL_SUPPORT out of its hard mutation-free guardrail.
      if (activeRoute !== "PLANNER" && activeRoute !== "EMOTIONAL_SUPPORT") {
        const hasOutOfSubsetTool = llmTurn.toolCalls.some((tc) => !allowedToolNames.has(tc.name));
        const isComplexBatch = activeRoute === "FAST_ACTION" && llmTurn.toolCalls.length > 2;
        if (hasOutOfSubsetTool || isComplexBatch) {
          await escalateToPlanner();
        }
      }

      // Ensure workspace reality is loaded if any tool needs it (non-get_saved_context, non-ask_user, non-declare_constraints)
      const needsWorkspaceForTools = llmTurn.toolCalls.some(
        (tc) => tc.name !== "ask_user" && tc.name !== "get_saved_context" && tc.name !== "declare_constraints",
      );
      if (needsWorkspaceForTools) {
        await ensureWorkspaceLoaded();
      }

      const orderedResults: Array<{ id: string; name: string; response: Record<string, unknown> } | null> =
        new Array(llmTurn.toolCalls.length).fill(null);
      const orderedLogs: Array<AgentTelemetryToolCall | null> = new Array(llmTurn.toolCalls.length).fill(null);

      let stopLoopForAsk = false;
      let hitUnrecoverableRepair = false;
      let hasReadToolInTurn = false;
      let hasWriteErrorInTurn = false;
      const turnScheduleReplacers: AgentOperation[] = [];
      const turnNonScheduleOps: AgentOperation[] = [];

      // Prepare parallel read tool invocations while keeping exact order
      const readTasks: Array<Promise<void>> = [];

      for (let i = 0; i < llmTurn.toolCalls.length; i++) {
        const tc = llmTurn.toolCalls[i];

        if (tc.name === "ask_user") {
          const tcStart = Date.now();
          const parsedAsk = validateAskUserArgs(tc.args);
          if (!parsedAsk.valid) {
            repairCount++;
            toolValid = false;
            hasWriteErrorInTurn = true;
            orderedLogs[i] = { name: tc.name, durationMs: Date.now() - tcStart, cached: false, ok: false };
            orderedResults[i] = {
              id: tc.id,
              name: tc.name,
              response: { error: `Invalid ask_user arguments: ${parsedAsk.errors.join("; ")}` },
            };
            if (repairCount > cfg.maxRepairAttempts) hitUnrecoverableRepair = true;
            continue;
          }
          orderedLogs[i] = { name: tc.name, durationMs: Date.now() - tcStart, cached: false, ok: true };
          askQuestionsPayload = parsedAsk.value;
          stopLoopForAsk = true;
          orderedResults[i] = { id: tc.id, name: tc.name, response: { handedToUser: true } };
          continue;
        }

        if (tc.name === "declare_constraints") {
          const tcStart = Date.now();
          const declared = parseDeclareConstraintsArgs(tc.args);
          turnConstraints = mergeExtractedConstraints(turnConstraints, declared);
          constraintsDeclaredByTool = true;
          readToolCache.clear();
          orderedLogs[i] = { name: tc.name, durationMs: Date.now() - tcStart, cached: false, ok: true };
          orderedResults[i] = {
            id: tc.id,
            name: tc.name,
            response: {
              accepted: true,
              constraints: turnConstraints,
            },
          };
          continue;
        }

        // Hard lock on EMOTIONAL_SUPPORT: never allow task/schedule mutations
        if (
          activeRoute === "EMOTIONAL_SUPPORT" &&
          !READ_ONLY_TOOL_NAMES.has(tc.name) &&
          tc.name !== "save_thinking_record" &&
          tc.name !== "record_capacity_feedback"
        ) {
          const tcStart = Date.now();
          orderedLogs[i] = { name: tc.name, durationMs: Date.now() - tcStart, cached: false, ok: false };
          orderedResults[i] = {
            id: tc.id,
            name: tc.name,
            response: {
              blocked: true,
              reason:
                "EMOTIONAL_SUPPORT_NO_MUTATION: Auto-modifying or deleting tasks/schedules is forbidden on emotional support turns. Validate feelings and offer gentle quick-reply choices.",
            },
          };
          continue;
        }

        if (READ_ONLY_TOOL_NAMES.has(tc.name)) {
          hasReadToolInTurn = true;
          const cacheKey = `${tc.name}:${stableStringify(tc.args)}`;
          const cached = readToolCache.get(cacheKey);
          if (cached) {
            const readOk = !(typeof cached.error === "string" && cached.error.length > 0);
            orderedLogs[i] = { name: tc.name, durationMs: 0, cached: true, ok: readOk };
            orderedResults[i] = { id: tc.id, name: tc.name, response: cached };
            continue;
          }

          // Reserve web_lookup single-hop slot synchronously before parallel await
          let webLookupBlocked = false;
          if (tc.name === "web_lookup_reference") {
            if (webLookupCount >= 1) {
              webLookupBlocked = true;
            } else {
              webLookupCount++;
            }
          }

          const task = (async () => {
            const tcStart = Date.now();
            if (webLookupBlocked) {
              const blockedRes = {
                available: false,
                reason:
                  "SINGLE_HOP_LIMIT_REACHED: Web lookup is capped at 1 call per turn. Use gathered context and state clear assumptions instead.",
              };
              orderedLogs[i] = { name: tc.name, durationMs: Date.now() - tcStart, cached: false, ok: true };
              orderedResults[i] = { id: tc.id, name: tc.name, response: blockedRes };
              return;
            }

            let inFlight = readInFlight.get(cacheKey);
            let wasCoalesced = Boolean(inFlight);
            if (!inFlight) {
              inFlight = this.executeReadTool(tc.name, tc.args, {
                user,
                reality: wsState.reality,
                capacity: wsState.capacity,
                today,
                timeZone,
                lang,
                actionMap,
                goalMap,
                projectMap,
                milestoneMap,
                scheduleMap,
                hardConstraints: toHardConstraintsInput(turnConstraints),
                llmClient: activeClient,
                onCitations: (citations) => collectedCitations.push(...citations),
                onAssumption: (msg) => loopAssumptions.push(msg),
              }).then((res) => {
                const ok = !(typeof res.error === "string" && res.error.length > 0);
                if (ok && tc.name !== "web_lookup_reference" && tc.name !== "simulate_changes") {
                  readToolCache.set(cacheKey, res);
                }
                readInFlight.delete(cacheKey);
                return res;
              }, (err) => {
                readInFlight.delete(cacheKey);
                throw err;
              });
              readInFlight.set(cacheKey, inFlight);
            }

            const readResult = await inFlight;
            const readOk = !(typeof readResult.error === "string" && readResult.error.length > 0);
            orderedLogs[i] = {
              name: tc.name,
              durationMs: wasCoalesced ? 0 : Date.now() - tcStart,
              cached: wasCoalesced,
              ok: readOk,
            };
            orderedResults[i] = { id: tc.id, name: tc.name, response: readResult };
          })();
          readTasks.push(task);
          continue;
        }

        // Deterministic Planner tools (plan_schedule, reschedule_range, rebalance_overload)
        if (PLANNER_TOOL_NAMES.has(tc.name)) {
          const tcStart = Date.now();
          const { reality: pReality, capacity: pCap } = await ensureWorkspaceLoaded();
          const plannerCtx = {
            today,
            timeZone,
            lang,
            capacity: pCap,
            actions: pReality.actions,
            schedules: pReality.schedules,
            hardConstraints: toHardConstraintsInput(turnConstraints),
          };
          const args = isRecord(tc.args) ? tc.args : {};
          const dryRun = Boolean(args.dryRun);

          if (tc.name === "plan_schedule") {
            const planned = planScheduleDeterministic(plannerCtx, {
              actionIds: Array.isArray(args.actionIds) ? (args.actionIds as string[]) : undefined,
              filter:
                args.filter === "overdue" || args.filter === "unscheduled_high" || args.filter === "all_unscheduled"
                  ? args.filter
                  : undefined,
              startDate: typeof args.startDate === "string" ? args.startDate : undefined,
              endDate: typeof args.endDate === "string" ? args.endDate : undefined,
              preference:
                args.preference === "morning" || args.preference === "afternoon" || args.preference === "spread"
                  ? args.preference
                  : undefined,
            });
            if (!dryRun && planned.operations.length > 0) {
              if (pendingRepairReplace) {
                turnScheduleReplacers.push(...planned.operations);
              } else {
                stagedOps.push(...planned.operations);
              }
            }
            if (planned.unfitActions.length > 0) {
              loopAssumptions.push(planned.summary);
            }
            orderedLogs[i] = { name: tc.name, durationMs: Date.now() - tcStart, cached: false, ok: true };
            orderedResults[i] = {
              id: tc.id,
              name: tc.name,
              response: {
                staged: !dryRun && planned.operations.length > 0,
                scheduledCount: planned.scheduled.length,
                unfitCount: planned.unfitActions.length,
                shortfallMinutes: planned.shortfallMinutes,
                scheduled: planned.scheduled,
                unfitActions: planned.unfitActions,
                summary: planned.summary,
              },
            };
            continue;
          }

          if (tc.name === "reschedule_range") {
            const fromDate = typeof args.fromDate === "string" ? args.fromDate : today;
            const resched = rescheduleRangeDeterministic(plannerCtx, {
              fromDate,
              fromEndDate: typeof args.fromEndDate === "string" ? args.fromEndDate : undefined,
              toDate: typeof args.toDate === "string" ? args.toDate : undefined,
              strategy:
                args.strategy === "move_all_spread" ||
                args.strategy === "keep_urgent_move_rest" ||
                args.strategy === "defer_low_medium"
                  ? args.strategy
                  : undefined,
            });
            if (!dryRun && resched.operations.length > 0) {
              if (pendingRepairReplace) {
                turnScheduleReplacers.push(...resched.operations);
              } else {
                stagedOps.push(...resched.operations);
              }
              if (resched.targetDateOverloaded && resched.alternatives.length > 0) {
                plannerProvidedChoices = resched.alternatives;
              }
            }
            orderedLogs[i] = { name: tc.name, durationMs: Date.now() - tcStart, cached: false, ok: true };
            orderedResults[i] = {
              id: tc.id,
              name: tc.name,
              response: {
                staged: !dryRun && resched.operations.length > 0,
                movedCount: resched.movedCount,
                keptCount: resched.keptCount,
                unfitCount: resched.unfitCount,
                targetDateOverloaded: resched.targetDateOverloaded,
                targetOverloadMinutes: resched.targetOverloadMinutes,
                warnings: resched.warnings,
                alternativesCount: resched.alternatives.length,
                summary: resched.summary,
              },
            };
            continue;
          }

          // rebalance_overload
          const rebalanced = rebalanceOverloadDeterministic(plannerCtx, {
            startDate: typeof args.startDate === "string" ? args.startDate : undefined,
            horizonDays: typeof args.horizonDays === "number" ? args.horizonDays : undefined,
          });
          if (!dryRun && rebalanced.choices.length > 0) {
            const rec = rebalanced.choices.find((c) => c.isRecommended) ?? rebalanced.choices[0];
            if (pendingRepairReplace) {
              turnScheduleReplacers.push(...rec.operations);
            } else {
              stagedOps.push(...rec.operations);
            }
            plannerProvidedChoices = rebalanced.choices;
          }
          orderedLogs[i] = { name: tc.name, durationMs: Date.now() - tcStart, cached: false, ok: true };
          orderedResults[i] = {
            id: tc.id,
            name: tc.name,
            response: {
              staged: !dryRun && rebalanced.choices.length > 0,
              hasOverload: rebalanced.hasOverload,
              overloadedDays: rebalanced.overloadedDays,
              totalDeficitMinutes: rebalanced.totalDeficitMinutes,
              choices: rebalanced.choices.map((c) => ({
                optionId: c.optionId,
                label: c.label,
                impactSummary: c.impactSummary,
                isRecommended: c.isRecommended,
              })),
              summary: rebalanced.summary,
            },
          };
          continue;
        }

        // Standard Write tool -> convert & validate strictly; feed errors back into repair loop
        const tcStart = Date.now();
        const converted = toolCallToOperations(tc.name, tc.args, {
          timeZone,
          today,
          schedulesById: scheduleMap,
          actionsById: actionMap,
        });
        if (!converted.valid) {
          repairCount++;
          toolValid = false;
          hasWriteErrorInTurn = true;
          orderedLogs[i] = { name: tc.name, durationMs: Date.now() - tcStart, cached: false, ok: false };
          orderedResults[i] = {
            id: tc.id,
            name: tc.name,
            response: {
              error: `Schema validation failed (repair attempt ${repairCount}/${cfg.maxRepairAttempts}): ${converted.errors.join("; ")}`,
            },
          };
          if (repairCount > cfg.maxRepairAttempts) {
            hitUnrecoverableRepair = true;
          }
          continue;
        }

        orderedLogs[i] = { name: tc.name, durationMs: Date.now() - tcStart, cached: false, ok: true };
        if (pendingRepairReplace) {
          for (const op of converted.operations) {
            if (SCHEDULE_REPAIRABLE_OP_KINDS.has(op.kind)) {
              turnScheduleReplacers.push(op);
            } else {
              turnNonScheduleOps.push(op);
            }
          }
        } else {
          stagedOps.push(...converted.operations);
        }
        orderedResults[i] = {
          id: tc.id,
          name: tc.name,
          response: {
            staged: true,
            operationCount: converted.operations.length,
            note: "Operations staged for server-side safety evaluation and execution/confirmation.",
          },
        };
      }

      if (pendingRepairReplace) {
        if (turnScheduleReplacers.length > 0) {
          const preserved = stagedOps.filter((op) => !SCHEDULE_REPAIRABLE_OP_KINDS.has(op.kind));
          stagedOps.length = 0;
          stagedOps.push(...preserved, ...turnScheduleReplacers, ...turnNonScheduleOps);
          preflightEval = null;
        } else if (turnNonScheduleOps.length > 0) {
          stagedOps.push(...turnNonScheduleOps);
        }
        pendingRepairReplace = false;
      }

      if (readTasks.length > 0) {
        await Promise.all(readTasks);
      }

      const toolResults = orderedResults.filter(
        (r): r is { id: string; name: string; response: Record<string, unknown> } => r !== null,
      );
      for (const log of orderedLogs) {
        if (log) toolCallsLog.push(log);
      }

      // Penultimate turn wrap-up hint
      if (turn === maxTurnsForCurrentRoute - 2 && toolResults.length > 0 && !stopLoopForAsk && !hitUnrecoverableRepair) {
        const lastRes = toolResults[toolResults.length - 1];
        lastRes.response = {
          ...lastRes.response,
          wrapUpHint:
            "FINAL_TURN_NEXT: Next step is your final turn. Commit remaining valid operations or deliver a concise final summary without extra lookups.",
        };
      }

      conversation.push({ role: "tool", results: toolResults });

      if (hitUnrecoverableRepair) {
        const repairErr = vi
          ? "AI tạo tham số thao tác không hợp lệ sau nhiều lần tự sửa. Vui lòng diễn đạt lại yêu cầu cụ thể hơn."
          : "AI produced invalid operation arguments after repair attempts. Please rephrase your request.";
        this.agentRepo.appendMessage(session.id, "assistant", repairErr, { status: "INFO", errorCode: "AI_TOOL_REPAIR_EXHAUSTED" });
        return finishTurn({
          status: "INFO",
          intent: "UNIVERSAL",
          sessionId: session.id,
          reply: repairErr,
          warnings: [repairErr],
        }, "REPAIR_EXHAUSTED");
      }

      if (hasWriteErrorInTurn && activeRoute !== "PLANNER" && activeRoute !== "EMOTIONAL_SUPPORT") {
        await escalateToPlanner();
      }

      if (stopLoopForAsk) {
        break;
      }

      // Single-Turn Fast Write on FAST_ACTION: avoid extra Turn 1 LLM confirmation call on valid LOW-risk writes
      const hadOnlyValidWrites =
        !hasReadToolInTurn && !hasWriteErrorInTurn && stagedOps.length > 0;
      if (activeRoute === "FAST_ACTION" && !escalated && hadOnlyValidWrites) {
        const { reality: loadedReality, capacity: loadedCap } = await ensureWorkspaceLoaded();
        const evalAssumptions = [
          ...loopAssumptions,
          ...(ambiguousMeta.isAmbiguousShort ? ambiguousMeta.defaultAssumptions : []),
        ];
        const evalResult = await evaluateOperationBatch(this.container, user, stagedOps, {
          today,
          timeZone,
          lang,
          capacity: loadedCap,
          actions: loadedReality.actions,
          schedules: loadedReality.schedules,
          goals: loadedReality.goals,
          projects: loadedReality.projects,
          milestones: loadedReality.milestones,
          hardConstraints: toHardConstraintsInput(turnConstraints),
          assumptions: evalAssumptions,
          isAmbiguousShort: ambiguousMeta.isAmbiguousShort,
        });

        if (!evalResult.valid) {
          preflightEval = { opCount: stagedOps.length, result: evalResult };
          break;
        }

        const isCleanAmbiguousPreview =
          ambiguousMeta.isAmbiguousShort &&
          evalResult.requiresConfirmation &&
          !evalResult.hasConflicts &&
          !evalResult.hasOverload &&
          evalResult.hardConstraintViolations.length === 0 &&
          evalResult.deadlineViolations.length === 0 &&
          evalResult.warnings.length === 0;

        if (
          isCleanAmbiguousPreview ||
          (!evalResult.requiresConfirmation &&
            evalResult.riskLevel === "LOW" &&
            evalResult.warnings.length === 0)
        ) {
          preflightEval = { opCount: stagedOps.length, result: evalResult };
          if (llmTurn.text?.trim()) {
            finalAssistantText = llmTurn.text.trim();
          }
          break;
        }

        // Needs confirmation / overload / conflict -> auto-escalate to PLANNER in the same turn
        await escalateToPlanner();
        selfRepairUsed = true;
        if (toolResults.length > 0) {
          const suggestedSlots =
            evalResult.hasRepairableConflicts
              ? findConflictFreeSlots(loadedReality.actions, loadedReality.schedules, {
                  startDate: today,
                  endDate: addDaysISO(today, 6),
                  durationMinutes: 60,
                  settings: {
                    dailyCapacityMinutes: loadedCap.dailyCapacityMinutes,
                    workStartHour: loadedCap.workStartHour,
                    workEndHour: loadedCap.workEndHour,
                    maxContinuousMinutes: loadedCap.maxContinuousMinutes,
                    bufferMinutes: loadedCap.bufferMinutes,
                    busyWindows: loadedCap.busyWindows,
                    timeZone,
                  },
                  maxResults: 5,
                }).map((s) => `${s.date} ${s.startLocal}-${s.endLocal}`)
              : undefined;

          toolResults[toolResults.length - 1].response = {
            ...toolResults[toolResults.length - 1].response,
            requiresConfirmation: true,
            warnings: evalResult.warnings,
            reasons: evalResult.reasons,
            ...(suggestedSlots && suggestedSlots.length > 0 ? { suggestedFreeSlots: suggestedSlots } : {}),
          };
        }
      }

      if (
        !hasReadToolInTurn &&
        !hasWriteErrorInTurn &&
        llmTurn.toolCalls.length > 0 &&
        llmTurn.toolCalls.every((tc) => TERMINAL_SUMMARY_TOOLS.has(tc.name))
      ) {
        summaryOnlyNextTurn = true;
      }
    }

    const effectiveAssumptions = Array.from(
      new Set([
        ...loopAssumptions,
        ...(ambiguousMeta.isAmbiguousShort && stagedOps.some((o) => o.kind !== "SAVE_THINKING_RECORD" && o.kind !== "RECORD_CAPACITY_FEEDBACK")
          ? ambiguousMeta.defaultAssumptions
          : []),
      ]),
    );
    const shouldExposeConstraints =
      (userText.length > 100 || constraintsDeclaredByTool) && hasMeaningfulConstraints(turnConstraints);

    // Case A: ask_user triggered
    if (askQuestionsPayload) {
      const reply =
        askQuestionsPayload.reply ||
        (vi ? "Cho tôi thêm nhanh vài thông tin để xử lý sát thực tế:" : "A few quick details so I can tailor this accurately:");
      const res: AgentChatResponse = {
        status: "ASK_QUESTIONS",
        intent: "GOAL_PLAN",
        sessionId: session.id,
        reply,
        questions: askQuestionsPayload.questions,
        questionContext: {
          originalPrompt: input.originalPrompt || input.message,
          intent: input.intentHint ?? "GOAL_PLAN",
        },
        ...(shouldExposeConstraints ? { extractedConstraints: turnConstraints } : {}),
        capacitySummary: buildCapacitySummary(),
      };
      this.agentRepo.appendMessage(session.id, "assistant", reply, res);
      return finishTurn(res, "ASK_QUESTIONS");
    }

    // Case B: Write operations staged -> deterministic server-side evaluation
    if (stagedOps.length > 0) {
      emitStatus("evaluating", vi ? "Đang kiểm tra xung đột lịch..." : "Checking schedule conflicts...");
      const { reality: loadedReality, capacity: loadedCap } = await ensureWorkspaceLoaded();
      const evalResult =
        preflightEval && preflightEval.opCount === stagedOps.length
          ? preflightEval.result
          : await evaluateOperationBatch(this.container, user, stagedOps, {
              today,
              timeZone,
              lang,
              capacity: loadedCap,
              actions: loadedReality.actions,
              schedules: loadedReality.schedules,
              goals: loadedReality.goals,
              projects: loadedReality.projects,
              milestones: loadedReality.milestones,
              hardConstraints: toHardConstraintsInput(turnConstraints),
              assumptions: effectiveAssumptions,
              isAmbiguousShort: ambiguousMeta.isAmbiguousShort,
            });

      if (!evalResult.valid) {
        toolValid = false;
        const errReply = vi
          ? `Không thể thực hiện thay đổi: ${evalResult.validationErrors.join("; ")}`
          : `Cannot apply changes: ${evalResult.validationErrors.join("; ")}`;
        this.agentRepo.appendMessage(session.id, "assistant", errReply, { status: "INFO" });
        return finishTurn({
          status: "INFO",
          intent: "UNIVERSAL",
          sessionId: session.id,
          reply: errReply,
          warnings: evalResult.validationErrors,
          ...(shouldExposeConstraints ? { extractedConstraints: turnConstraints } : {}),
        }, "VALIDATION_ERROR");
      }

      const treeOp = stagedOps.find((o): o is Extract<AgentOperation, { kind: "CREATE_GOAL_TREE" }> => o.kind === "CREATE_GOAL_TREE");
      const effectiveTreeOp = evalResult.primaryOperations.find(
        (o): o is Extract<AgentOperation, { kind: "CREATE_GOAL_TREE" }> => o.kind === "CREATE_GOAL_TREE",
      ) ?? treeOp;

      const planBlueprint = effectiveTreeOp
        ? {
            title: effectiveTreeOp.meta?.title ?? effectiveTreeOp.goal.title,
            rationale: effectiveTreeOp.meta?.rationale,
            expectedOutcome: effectiveTreeOp.meta?.expectedOutcome,
            estimatedResources: effectiveTreeOp.meta?.estimatedResources,
            estimatedCosts: effectiveTreeOp.meta?.estimatedCosts,
            risks: effectiveTreeOp.meta?.risks,
            assumptions: Array.from(new Set([...(effectiveTreeOp.meta?.assumptions ?? []), ...effectiveAssumptions])),
            project: effectiveTreeOp.project,
            milestones: effectiveTreeOp.milestones,
            measurements: effectiveTreeOp.measurements,
            actions: effectiveTreeOp.actions,
          }
        : undefined;

      const mergedChoices =
        evalResult.choices && evalResult.choices.length > 0
          ? evalResult.choices
          : plannerProvidedChoices.length >= 2
            ? plannerProvidedChoices
            : undefined;
      const mustConfirm = evalResult.requiresConfirmation || Boolean(mergedChoices && mergedChoices.length >= 2);

      if (mustConfirm) {
        const proposalOptions: AgentProposalOption[] =
          mergedChoices && mergedChoices.length > 0
            ? mergedChoices.map((c) => ({
                optionId: c.optionId,
                label: c.label,
                rationale: c.rationale,
                impactSummary: c.impactSummary,
                isRecommended: c.isRecommended,
                operations: c.operations,
              }))
            : [
                {
                  optionId: "opt-primary",
                  label: evalResult.primaryLabel,
                  rationale: evalResult.reasons.join(" "),
                  isRecommended: !evalResult.lighterOperations,
                  operations: evalResult.primaryOperations,
                },
                ...(evalResult.lighterOperations && evalResult.lighterLabel
                  ? [
                      {
                        optionId: "opt-lighter",
                        label: evalResult.lighterLabel,
                        rationale: vi ? "Phương án giảm tải an toàn hơn." : "Safer lighter-load option.",
                        isRecommended: true,
                        operations: evalResult.lighterOperations,
                      },
                    ]
                  : []),
              ];

        const proposal = this.agentRepo.createProposal({
          sessionId: session.id,
          userId: user.userId,
          workspaceId: user.workspaceId,
          kind: treeOp ? "PLAN_PROPOSAL" : "OPERATION_CONFIRMATION",
          riskLevel: evalResult.riskLevel === "LOW" ? "MODERATE" : evalResult.riskLevel,
          title: treeOp?.goal.title ?? evalResult.primaryLabel,
          summary: finalAssistantText || evalResult.reasons.join(" "),
          impact: { preview: evalResult.preview, warnings: evalResult.warnings },
          options: proposalOptions,
        });

        const reply =
          finalAssistantText ||
          (vi
            ? `Vui lòng xem trước và xác nhận ${evalResult.preview.length} thay đổi sau:`
            : `Please review and confirm these ${evalResult.preview.length} change(s):`);

        const quickReplies =
          activeRoute === "EMOTIONAL_SUPPORT"
            ? buildEmotionalQuickReplies(lang, loadedReality.actions.some((a) => a.status !== "COMPLETED" && a.dueDate === today))
            : ambiguousMeta.isAmbiguousShort
              ? buildAmbiguousDraftQuickReplies(lang)
              : undefined;

        const res: AgentChatResponse = {
          status: "NEEDS_CONFIRMATION",
          intent: treeOp ? "GOAL_PLAN" : "SCHEDULE_ADJUST",
          sessionId: session.id,
          reply,
          proposalId: proposal.id,
          preview: evalResult.preview,
          choices: mergedChoices,
          planBlueprint,
          warnings: evalResult.warnings.length ? evalResult.warnings : undefined,
          assumptions: effectiveAssumptions.length ? effectiveAssumptions : undefined,
          ...(quickReplies ? { quickReplies } : {}),
          ...(shouldExposeConstraints ? { extractedConstraints: turnConstraints } : {}),
          citations: collectedCitations.length ? collectedCitations : undefined,
          capacitySummary: buildCapacitySummary(),
          confirmation: {
            riskLevel: evalResult.riskLevel === "HIGH" ? "HIGH" : "MODERATE",
            reason: evalResult.reasons.join(" "),
            primaryLabel: evalResult.primaryLabel,
            primaryOperations: evalResult.primaryOperations,
            ...(evalResult.lighterLabel && evalResult.lighterOperations
              ? {
                  lighterLabel: evalResult.lighterLabel,
                  lighterOperations: evalResult.lighterOperations,
                }
              : {}),
          },
        };
        this.agentRepo.appendMessage(session.id, "assistant", reply, res);
        return finishTurn(res, "NEEDS_CONFIRMATION");
      }

      // LOW risk -> execute immediately with persisted receipt + 1-click Undo
      const executed = await executeAgentOperations(this.container, user, evalResult.primaryOperations, lang, {
        timeZone,
        sessionId: session.id,
        agentRepo: this.agentRepo,
      });

      if (executed.touchedEntities.length > 0) {
        const nextWm = updateWorkingMemory(session.workingMemory, executed.touchedEntities);
        this.agentRepo.updateSessionMeta(user.userId, user.workspaceId, session.id, { workingMemory: nextWm });
      }

      const memoryUpdates = evalResult.primaryOperations
        .filter((o): o is Extract<AgentOperation, { kind: "SAVE_THINKING_RECORD" }> => o.kind === "SAVE_THINKING_RECORD")
        .map((m) => ({
          kind: m.recordKind,
          title: m.title,
          summary: m.summary,
          status: m.impactLevel === "COMMITTED" ? "CONFIRMED" : "DRAFT_INFERRED",
          impactLevel: m.impactLevel,
        }));

      const hasFailures = executed.failedCount > 0;
      const partialSummary =
        executed.failedCount === 0
          ? vi
            ? `Đã áp dụng ${executed.succeededCount} thay đổi`
            : `Applied ${executed.succeededCount} change(s)`
          : vi
            ? `Đã thực hiện ${executed.succeededCount} mục, ${executed.failedCount} mục thất bại`
            : `Completed ${executed.succeededCount} item(s), ${executed.failedCount} failed`;

      const synthesizedFastReply = (() => {
        const labels = executed.items
          .filter((item) => item.success)
          .map((item) => (item.detail ? `${item.label} (${item.detail})` : item.label));
        return labels.length > 0 ? `${partialSummary}: ${labels.join("; ")}.` : partialSummary;
      })();

      const reply =
        executed.succeededCount === 0
          ? vi
            ? `Không thể thực hiện thay đổi nào: ${executed.items.map((i) => i.error).filter(Boolean).join("; ")}`
            : `No changes succeeded: ${executed.items.map((i) => i.error).filter(Boolean).join("; ")}`
          : hasFailures
            ? `${finalAssistantText ? `${finalAssistantText}\n\n` : ""}${partialSummary}.`
            : finalAssistantText || synthesizedFastReply;

      const res: AgentChatResponse = {
        status: hasFailures ? "INFO" : "EXECUTED",
        intent: "UNIVERSAL",
        sessionId: session.id,
        reply,
        partialFailure: hasFailures || undefined,
        receiptId: executed.receiptId,
        mutatedScopes: executed.mutatedScopes.length ? executed.mutatedScopes : undefined,
        receipt:
          executed.succeededCount > 0
            ? {
                summary: partialSummary,
                items: executed.items,
                undo: executed.undo,
              }
            : undefined,
        warnings: hasFailures
          ? executed.items.filter((i) => !i.success && i.error).map((i) => `${i.label}: ${i.error}`)
          : undefined,
        assumptions: effectiveAssumptions.length ? effectiveAssumptions : undefined,
        ...(activeRoute === "EMOTIONAL_SUPPORT"
          ? {
              quickReplies: buildEmotionalQuickReplies(
                lang,
                loadedReality.actions.some((a) => a.status !== "COMPLETED" && a.dueDate === today),
              ),
            }
          : {}),
        ...(shouldExposeConstraints ? { extractedConstraints: turnConstraints } : {}),
        citations: collectedCitations.length ? collectedCitations : undefined,
        memoryUpdates: memoryUpdates.length ? memoryUpdates : undefined,
        capacitySummary: buildCapacitySummary(),
      };
      this.agentRepo.appendMessage(session.id, "assistant", reply, res);
      return finishTurn(res, hasFailures ? "PARTIAL_FAILURE" : "EXECUTED");
    }

    // Case C: Pure reasoning / analysis / advice / natural response
    const reply =
      finalAssistantText ||
      (vi
        ? "Tôi đã xem xét ngữ cảnh hiện tại. Bạn muốn tôi phân tích thêm phương án hay chuyển thành hành động cụ thể không?"
        : "I've reviewed your current context. Would you like me to compare options further or turn this into actions?");
    const emotionalQuickReplies =
      activeRoute === "EMOTIONAL_SUPPORT"
        ? buildEmotionalQuickReplies(
            lang,
            Boolean(wsState.reality?.actions.some((a) => a.status !== "COMPLETED" && a.dueDate === today)),
          )
        : undefined;
    const res: AgentChatResponse = {
      status: "INFO",
      intent: "UNIVERSAL",
      sessionId: session.id,
      reply,
      assumptions: effectiveAssumptions.length ? effectiveAssumptions : undefined,
      ...(emotionalQuickReplies ? { quickReplies: emotionalQuickReplies } : {}),
      ...(shouldExposeConstraints ? { extractedConstraints: turnConstraints } : {}),
      citations: collectedCitations.length ? collectedCitations : undefined,
      capacitySummary: buildCapacitySummary(),
    };
    this.agentRepo.appendMessage(session.id, "assistant", reply, res);
    return finishTurn(res, "INFO");
  }

  private async executeReadTool(
    name: string,
    rawArgs: Record<string, unknown>,
    ctx: {
      user: AuthenticatedUserContext;
      reality: WorkspaceReality | null;
      capacity: CalibratedCapacitySnapshot | null;
      today: string;
      timeZone: string;
      lang: "vi" | "en";
      actionMap: Map<string, Action>;
      goalMap: Map<string, Goal>;
      projectMap: Map<string, Project>;
      milestoneMap: Map<string, Milestone>;
      scheduleMap: Map<string, ScheduleEntry>;
      hardConstraints: HardConstraintsInput;
      llmClient: LLMJsonClient;
      onCitations: (citations: GroundedCitation[]) => void;
      onAssumption: (msg: string) => void;
    },
  ): Promise<Record<string, unknown>> {
    if (name === "get_saved_context") {
      const query = typeof rawArgs.query === "string" ? rawArgs.query : undefined;
      const kinds = Array.isArray(rawArgs.kinds)
        ? (rawArgs.kinds as Array<"USER_CONTEXT" | "ANALYSIS" | "DECISION">)
        : undefined;
      const records = this.memoryService.searchRelevantContext(ctx.user, { query, kinds, today: ctx.today, limit: 10 });
      return {
        records: records.map((r) => ({
          id: r.id,
          kind: r.kind,
          title: r.title,
          summary: r.summary,
          status: r.status,
          provenance: r.provenance,
          revisitConditions: r.revisitConditions,
          revisitAfterDate: r.revisitAfterDate,
          updatedAt: r.updatedAt,
        })),
      };
    }

    if (name === "web_lookup_reference") {
      const query = typeof rawArgs.query === "string" ? rawArgs.query.trim() : "";
      if (!query) return { available: false, reason: "Query is required." };
      if (typeof ctx.llmClient.groundedLookup !== "function") {
        ctx.onAssumption(
          ctx.lang === "vi"
            ? `Chưa tra cứu được web cho "${query}" — dùng ước lượng tham khảo.`
            : `Web lookup unavailable for "${query}" — using estimated benchmark.`,
        );
        return { available: false, reason: "PROVIDER_UNSUPPORTED" };
      }
      const res = await ctx.llmClient.groundedLookup(query, ctx.lang);
      ctx.onCitations(res.citations);
      if (!res.available) {
        ctx.onAssumption(
          ctx.lang === "vi"
            ? `Tra cứu ngoài không khả dụng (${res.reason ?? "offline"}) cho "${query}" — đã gắn nhãn giả định.`
            : `External lookup unavailable (${res.reason ?? "offline"}) for "${query}" — labeled as assumption.`,
        );
      }
      return {
        available: res.available,
        summary: res.summary ?? null,
        citations: res.citations,
        reason: res.reason ?? null,
      };
    }

    if (!ctx.reality || !ctx.capacity) {
      return { error: "Workspace context not loaded." };
    }

    if (name === "get_workspace_overview") {
      const includeCompleted = Boolean(rawArgs.includeCompleted);
      const actions = includeCompleted
        ? ctx.reality.actions
        : ctx.reality.actions.filter((a) => a.status !== "COMPLETED");
      return {
        today: ctx.today,
        timeZone: ctx.timeZone,
        goals: ctx.reality.goals.slice(0, 20).map((g) => ({
          id: g.id,
          title: g.title,
          priorityTier: g.priorityTier,
          targetDate: g.targetDate,
          status: g.status,
        })),
        projects: ctx.reality.projects.slice(0, 20).map((p) => ({
          id: p.id,
          name: p.name,
          goalId: p.goalId,
          deadline: p.deadline,
        })),
        milestones: ctx.reality.milestones.slice(0, 30).map((m) => ({
          id: m.id,
          title: m.title,
          goalId: m.goalId,
          projectId: m.projectId,
          targetDate: m.targetDate,
          status: m.status,
        })),
        actions: actions.slice(0, 50).map((a) => ({
          id: a.id,
          title: a.title,
          priority: a.priority,
          status: a.status,
          dueDate: a.dueDate,
          scheduledDate: a.scheduledDate,
          estimatedDurationMinutes: a.estimatedDurationMinutes,
          goalId: a.goalId,
          projectId: a.projectId,
        })),
        schedules: ctx.reality.schedules.slice(0, 50).map((s) => ({
          id: s.id,
          actionId: s.actionId,
          actionTitle: ctx.actionMap.get(s.actionId)?.title ?? null,
          date: formatDateInTimezone(new Date(s.startAt), ctx.timeZone),
          startLocal: timeStringInTimezone(s.startAt, ctx.timeZone),
          endLocal: timeStringInTimezone(s.endAt, ctx.timeZone),
          startAt: s.startAt,
          endAt: s.endAt,
        })),
      };
    }

    if (name === "search_entities") {
      const query = typeof rawArgs.query === "string" ? rawArgs.query.trim() : "";
      const types = Array.isArray(rawArgs.types) ? (rawArgs.types as string[]) : ["goal", "project", "milestone", "action"];
      const includeCompleted = Boolean(rawArgs.includeCompleted);
      const matches: Array<{ type: string; id: string; title: string; score: number; meta?: Record<string, unknown> }> = [];

      if (types.includes("goal")) {
        for (const g of ctx.reality.goals) {
          const score = scoreTitleMatch(query, g.title, g.description);
          if (score >= 0.35) matches.push({ type: "goal", id: g.id, title: g.title, score, meta: { targetDate: g.targetDate } });
        }
      }
      if (types.includes("project")) {
        for (const p of ctx.reality.projects) {
          const score = scoreTitleMatch(query, p.name, p.description);
          if (score >= 0.35) matches.push({ type: "project", id: p.id, title: p.name, score, meta: { deadline: p.deadline } });
        }
      }
      if (types.includes("milestone")) {
        for (const m of ctx.reality.milestones) {
          if (!includeCompleted && m.status === "COMPLETED") continue;
          const score = scoreTitleMatch(query, m.title, m.description);
          if (score >= 0.35) matches.push({ type: "milestone", id: m.id, title: m.title, score, meta: { targetDate: m.targetDate } });
        }
      }
      if (types.includes("action")) {
        for (const a of ctx.reality.actions) {
          if (!includeCompleted && a.status === "COMPLETED") continue;
          const score = scoreTitleMatch(query, a.title, a.description);
          if (score >= 0.35) {
            matches.push({
              type: "action",
              id: a.id,
              title: a.title,
              score,
              meta: { priority: a.priority, dueDate: a.dueDate, status: a.status },
            });
          }
        }
      }
      matches.sort((a, b) => b.score - a.score);
      return { query, matches: matches.slice(0, 15) };
    }

    if (name === "get_entity") {
      const type = rawArgs.type;
      const id = typeof rawArgs.id === "string" ? rawArgs.id : "";
      if (type === "goal") return { entity: ctx.goalMap.get(id) ?? null };
      if (type === "project") return { entity: ctx.projectMap.get(id) ?? null };
      if (type === "milestone") return { entity: ctx.milestoneMap.get(id) ?? null };
      if (type === "action") return { entity: ctx.actionMap.get(id) ?? null };
      return { error: "Unsupported entity type" };
    }

    if (name === "get_schedule") {
      const startDate = typeof rawArgs.startDate === "string" ? rawArgs.startDate : ctx.today;
      const endDate = typeof rawArgs.endDate === "string" ? rawArgs.endDate : ctx.today;
      const outOfWindow =
        startDate < ctx.reality.scheduleWindow.startDate || endDate > ctx.reality.scheduleWindow.endDate;
      const sourceSchedules = outOfWindow
        ? await this.container.planningService.getSchedulesByDateRange(ctx.user, { startDate, endDate })
        : ctx.reality.schedules;
      const entries = sourceSchedules
        .filter((s) => {
          const d = formatDateInTimezone(new Date(s.startAt), ctx.timeZone);
          return d >= startDate && d <= endDate;
        })
        .map((s) => {
          const act = ctx.actionMap.get(s.actionId);
          return {
            scheduleId: s.id,
            actionId: s.actionId,
            actionTitle: act?.title ?? "Action",
            priority: act?.priority ?? "MEDIUM",
            date: formatDateInTimezone(new Date(s.startAt), ctx.timeZone),
            startLocal: timeStringInTimezone(s.startAt, ctx.timeZone),
            endLocal: timeStringInTimezone(s.endAt, ctx.timeZone),
            startAt: s.startAt,
            endAt: s.endAt,
          };
        });
      return { startDate, endDate, timeZone: ctx.timeZone, schedules: entries };
    }

    if (name === "analyze_workload") {
      const startDate = typeof rawArgs.startDate === "string" && /^\d{4}-\d{2}-\d{2}$/.test(rawArgs.startDate)
        ? rawArgs.startDate
        : ctx.today;
      const horizonDays = typeof rawArgs.horizonDays === "number" ? rawArgs.horizonDays : 7;
      const hypothetical = isRecord(rawArgs.hypotheticalChanges)
        ? (rawArgs.hypotheticalChanges as HypotheticalScheduleChanges)
        : undefined;

      const sim = simulateScheduleAndWorkload(
        ctx.reality.actions,
        ctx.reality.schedules,
        {
          dailyCapacityMinutes: ctx.capacity.dailyCapacityMinutes,
          workStartHour: ctx.capacity.workStartHour,
          workEndHour: ctx.capacity.workEndHour,
          maxContinuousMinutes: ctx.capacity.maxContinuousMinutes,
          bufferMinutes: ctx.capacity.bufferMinutes,
          busyWindows: ctx.capacity.busyWindows,
          durationCalibrationFactor: ctx.capacity.durationCalibrationFactor,
          horizonDays,
          timeZone: ctx.timeZone,
          lang: ctx.lang,
        },
        startDate,
        hypothetical,
      );
      return {
        today: sim.today,
        timeZone: sim.timeZone,
        calibratedDailyCapacityMinutes: ctx.capacity.dailyCapacityMinutes,
        durationCalibrationFactor: ctx.capacity.durationCalibrationFactor,
        durationSampleCount: ctx.capacity.durationSampleCount,
        fatigueSignal: ctx.capacity.fatigueSignal,
        burnoutScore: sim.burnoutScore,
        burnoutLevel: sim.burnoutLevel,
        overdueCount: sim.overdueCount,
        unscheduledCount: sim.unscheduledCount,
        conflicts: sim.conflicts,
        overloadedDays: sim.overloadedDays,
        dailyLoads: sim.dailyLoads,
        warnings: sim.warnings,
        advice: sim.advice,
        rescheduleSuggestions: sim.rescheduleSuggestions.slice(0, 8),
        proposedSchedules: sim.proposedSchedules.slice(0, 8),
      };
    }

    if (name === "find_free_slots") {
      const startDate = typeof rawArgs.startDate === "string" ? rawArgs.startDate : ctx.today;
      const endDate = typeof rawArgs.endDate === "string" ? rawArgs.endDate : ctx.today;
      const durationMinutes = typeof rawArgs.durationMinutes === "number" ? rawArgs.durationMinutes : 60;
      const slots = findConflictFreeSlots(ctx.reality.actions, ctx.reality.schedules, {
        startDate,
        endDate,
        durationMinutes,
        preferredStartHour: typeof rawArgs.preferredStartHour === "number" ? rawArgs.preferredStartHour : undefined,
        preferredEndHour: typeof rawArgs.preferredEndHour === "number" ? rawArgs.preferredEndHour : undefined,
        settings: {
          dailyCapacityMinutes: ctx.capacity.dailyCapacityMinutes,
          workStartHour: ctx.capacity.workStartHour,
          workEndHour: ctx.capacity.workEndHour,
          maxContinuousMinutes: ctx.capacity.maxContinuousMinutes,
          bufferMinutes: ctx.capacity.bufferMinutes,
          busyWindows: ctx.capacity.busyWindows,
          timeZone: ctx.timeZone,
        },
      });
      return { slots };
    }

    if (name === "simulate_changes") {
      const rawOps = Array.isArray(rawArgs.operations) ? rawArgs.operations : [];
      if (rawOps.length === 0) {
        return { error: "simulate_changes requires a non-empty operations array." };
      }

      const simOps: AgentOperation[] = [];
      const convErrors: string[] = [];
      for (const entry of rawOps) {
        if (!isRecord(entry)) {
          convErrors.push("Each entry in simulate_changes.operations must be an object.");
          continue;
        }
        const toolName =
          typeof entry.tool === "string"
            ? entry.tool
            : typeof entry.name === "string"
              ? entry.name
              : "";
        const toolArgs = isRecord(entry.args) ? entry.args : {};
        if (!toolName) {
          convErrors.push("Each simulate_changes item requires tool name.");
          continue;
        }
        const converted = toolCallToOperations(toolName, toolArgs, {
          timeZone: ctx.timeZone,
          today: ctx.today,
          schedulesById: ctx.scheduleMap,
          actionsById: ctx.actionMap,
        });
        if (!converted.valid) {
          convErrors.push(...converted.errors);
        } else {
          simOps.push(...converted.operations);
        }
      }

      if (convErrors.length > 0) {
        return { valid: false, errors: convErrors };
      }

      const parsedExtra = isRecord(rawArgs.hardConstraints)
        ? parseDeclareConstraintsArgs(rawArgs.hardConstraints)
        : undefined;
      const mergedHc = mergeHardConstraints(
        ctx.hardConstraints,
        parsedExtra
          ? {
              hardDeadlines: parsedExtra.hardDeadlines,
              fixedBusySlots: parsedExtra.fixedBusySlots,
              maxDailyMinutes: parsedExtra.maxDailyMinutes,
              maxContinuousMinutes: parsedExtra.maxContinuousMinutes,
              noWorkAfterMinute: parsedExtra.noWorkAfterMinute,
              noWorkBeforeMinute: parsedExtra.noWorkBeforeMinute,
            }
          : undefined,
      );

      const evalRes = evaluatePlannedOperations(simOps, {
        today: ctx.today,
        timeZone: ctx.timeZone,
        lang: ctx.lang,
        capacity: ctx.capacity,
        actions: ctx.reality.actions,
        schedules: ctx.reality.schedules,
        goals: ctx.reality.goals,
        projects: ctx.reality.projects,
        milestones: ctx.reality.milestones,
        hardConstraints: mergedHc,
      });

      const suggestedFreeSlots = evalRes.hasRepairableConflicts
        ? findConflictFreeSlots(ctx.reality.actions, ctx.reality.schedules, {
            startDate: ctx.today,
            endDate: addDaysISO(ctx.today, 6),
            durationMinutes: Math.min(60, mergedHc.maxContinuousMinutes ?? 60),
            settings: {
              dailyCapacityMinutes: Math.min(
                ctx.capacity.dailyCapacityMinutes,
                mergedHc.maxDailyMinutes ?? ctx.capacity.dailyCapacityMinutes,
              ),
              workStartHour:
                mergedHc.noWorkBeforeMinute !== undefined
                  ? Math.max(ctx.capacity.workStartHour, Math.ceil(mergedHc.noWorkBeforeMinute / 60))
                  : ctx.capacity.workStartHour,
              workEndHour:
                mergedHc.noWorkAfterMinute !== undefined
                  ? Math.min(ctx.capacity.workEndHour, Math.floor(mergedHc.noWorkAfterMinute / 60))
                  : ctx.capacity.workEndHour,
              maxContinuousMinutes: Math.min(
                ctx.capacity.maxContinuousMinutes,
                mergedHc.maxContinuousMinutes ?? ctx.capacity.maxContinuousMinutes,
              ),
              bufferMinutes: ctx.capacity.bufferMinutes,
              busyWindows: ctx.capacity.busyWindows,
              timeZone: ctx.timeZone,
            },
            maxResults: 5,
          }).map((s) => ({ date: s.date, startLocal: s.startLocal, endLocal: s.endLocal, startAt: s.startAt }))
        : [];

      return {
        valid: evalRes.valid,
        validationErrors: evalRes.validationErrors,
        riskLevel: evalRes.riskLevel,
        requiresConfirmation: evalRes.requiresConfirmation,
        hasConflicts: evalRes.hasConflicts,
        hasOverload: evalRes.hasOverload,
        overloadDeficitMinutes: evalRes.overloadDeficitMinutes,
        conflicts: evalRes.conflicts,
        overloadedDays: evalRes.overloadedDays,
        deadlineViolations: evalRes.deadlineViolations,
        hardConstraintViolations: evalRes.hardConstraintViolations,
        warnings: evalRes.warnings,
        reasons: evalRes.reasons,
        suggestedFreeSlots,
        choicesSummary: (evalRes.choices ?? []).map((c) => ({
          optionId: c.optionId,
          label: c.label,
          impactSummary: c.impactSummary,
          isRecommended: c.isRecommended,
        })),
      };
    }

    return { error: `Unknown read tool: ${name}` };
  }

  async approveProposal(
    user: AuthenticatedUserContext,
    proposalId: string,
    input: {
      optionId?: string;
      selectedOperationIndices?: number[];
      planFilter?: ApproveProposalPlanFilter;
      /** @deprecated Ignored on server for security (BUG-5). */
      operations?: AgentOperation[];
      lang?: "vi" | "en";
      timeZone?: string;
    },
  ): Promise<{
    proposalId: string;
    receiptId?: string;
    summary: string;
    items: AgentReceiptItem[];
    undo: UndoRecord;
    mutatedScopes: MutatedScope[];
    partialFailure?: boolean;
  }> {
    if (!user.workspaceId) throw new Error("Workspace context is required.");
    const proposal = this.agentRepo.getProposal(user.userId, user.workspaceId, proposalId);
    if (!proposal) throw new Error("Proposal not found.");
    if (proposal.status !== "PENDING") throw new Error(`Proposal already ${proposal.status}.`);

    // Always resolve operations from server-persisted proposal options; ignore raw client `input.operations`.
    void input.operations;
    const chosenOption = input.optionId
      ? proposal.options.find((o) => o.optionId === input.optionId)
      : proposal.options[0];
    if (input.optionId && !chosenOption) {
      throw new Error(`Proposal option "${input.optionId}" not found.`);
    }
    const baseOps = (chosenOption?.operations ?? []) as AgentOperation[];
    if (!baseOps.length) throw new Error("No operations found on selected option.");

    const lang = input.lang === "en" ? "en" : "vi";
    const opsToRun = filterProposalOperations(baseOps, {
      selectedOperationIndices: input.selectedOperationIndices,
      planFilter: input.planFilter,
      lang,
    });
    const timeZone = normalizeTimezone(input.timeZone ?? DEFAULT_TIMEZONE);
    const executed = await executeAgentOperations(this.container, user, opsToRun, lang, {
      timeZone,
      sessionId: proposal.sessionId,
      proposalId: proposal.id,
      agentRepo: this.agentRepo,
    });

    const nextStatus = executed.succeededCount > 0 ? "APPROVED" : "FAILED";
    this.agentRepo.updateProposalStatus(user.userId, user.workspaceId, proposal.id, nextStatus, chosenOption?.optionId ?? null);

    if (proposal.sessionId && executed.touchedEntities.length > 0) {
      const sess = this.agentRepo.getSession(user.userId, user.workspaceId, proposal.sessionId);
      if (sess) {
        this.agentRepo.updateSessionMeta(user.userId, user.workspaceId, proposal.sessionId, {
          workingMemory: updateWorkingMemory(sess.workingMemory, executed.touchedEntities),
        });
      }
    }

    const vi = lang === "vi";
    const summary =
      executed.failedCount === 0
        ? vi ? `Đã áp dụng ${executed.succeededCount} thay đổi` : `Applied ${executed.succeededCount} change(s)`
        : vi
          ? `Áp dụng ${executed.succeededCount} mục, ${executed.failedCount} mục thất bại`
          : `Applied ${executed.succeededCount}, failed ${executed.failedCount}`;

    if (executed.succeededCount > 0 && proposal.sessionId) {
      const optionLabel = chosenOption?.label ?? chosenOption?.optionId ?? "default";
      const systemNote = vi
        ? `Người dùng đã duyệt phương án "${optionLabel}" cho đề xuất "${proposal.title ?? proposal.id}": ${summary}.`
        : `User approved option "${optionLabel}" for proposal "${proposal.title ?? proposal.id}": ${summary}.`;
      this.agentRepo.appendMessage(proposal.sessionId, "system", systemNote, {
        event: "PROPOSAL_APPROVED",
        proposalId: proposal.id,
        optionId: chosenOption?.optionId ?? null,
        receiptId: executed.receiptId ?? null,
      });
      if (executed.receiptId) {
        this.telemetryService.attachReceiptToLatestSessionTelemetry(
          user.userId,
          user.workspaceId,
          proposal.sessionId,
          executed.receiptId,
        );
      }
    }

    return {
      proposalId: proposal.id,
      receiptId: executed.receiptId,
      summary,
      items: executed.items,
      undo: executed.undo,
      mutatedScopes: executed.mutatedScopes,
      partialFailure: executed.failedCount > 0 || undefined,
    };
  }

  rejectProposal(user: AuthenticatedUserContext, proposalId: string, reason?: string): boolean {
    if (!user.workspaceId) return false;
    const existing = this.agentRepo.getProposal(user.userId, user.workspaceId, proposalId);
    if (!existing || existing.status !== "PENDING") return false;
    const updated = this.agentRepo.updateProposalStatus(user.userId, user.workspaceId, proposalId, "REJECTED");
    const trimmedReason = typeof reason === "string" ? reason.trim().slice(0, 500) : "";
    if (updated?.sessionId) {
      const contentText = trimmedReason
        ? `Người dùng đã từ chối đề xuất "${updated.title ?? updated.id}" với lý do: ${trimmedReason}.`
        : `Người dùng đã từ chối đề xuất "${updated.title ?? updated.id}".`;
      this.agentRepo.appendMessage(
        updated.sessionId,
        "system",
        contentText,
        {
          event: "PROPOSAL_REJECTED",
          proposalId: updated.id,
          ...(trimmedReason ? { reason: trimmedReason } : {}),
        },
      );
    }
    return Boolean(updated);
  }

  async undoByReceiptId(user: AuthenticatedUserContext, receiptId: string): Promise<number> {
    if (!user.workspaceId) throw new Error("Workspace context is required.");
    const receipt = this.agentRepo.getReceipt(user.userId, user.workspaceId, receiptId);
    if (!receipt) throw new Error("Receipt not found.");
    if (receipt.revertedAt) return 0; // Idempotent already reverted
    const reverted = await undoAgentOperations(this.container, user, receipt.undoPayload as UndoRecord, this.agentRepo);
    this.agentRepo.markReceiptReverted(user.userId, user.workspaceId, receipt.id);
    this.telemetryService.markUndoneByReceipt(user.userId, user.workspaceId, receipt.id);
    return reverted;
  }
}
