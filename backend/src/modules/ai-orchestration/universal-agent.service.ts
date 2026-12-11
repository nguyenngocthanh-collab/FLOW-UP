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
  WorkingMemoryState,
} from "../../infrastructure/repositories/sqlite-agent.repository.ts";
import type { AIUsageReservation } from "./ai-orchestration.repository.ts";
import { AdaptiveCapacityEngine, type CalibratedCapacitySnapshot } from "../planning/adaptive-capacity.ts";
import { ExecutionSignalsService } from "../planning/execution-signals.service.ts";
import { findConflictFreeSlots, simulateScheduleAndWorkload, type HypotheticalScheduleChanges } from "../planning/schedule-engine.ts";
import {
  DEFAULT_TIMEZONE,
  formatDateInTimezone,
  normalizeTimezone,
  timeStringInTimezone,
} from "../planning/timezone-utils.ts";
import { getAgentConfig } from "./agent-config.ts";
import {
  evaluateOperationBatch,
  executeAgentOperations,
  toolCallToOperations,
  undoAgentOperations,
  type AgentOperation,
  type AgentPreviewItem,
  type AgentReceiptItem,
  type PlanBlueprintMeta,
  type TradeOffChoice,
  type UndoRecord,
} from "./agent-operations.ts";
import { isRecord, scoreTitleMatch, validateAskUserArgs, type AskQuestionItem } from "./agent-schema.ts";
import { buildAgentSystemPrompt, type ScreenContextInput } from "./agent-system-prompt.ts";
import { AGENT_TOOL_DECLARATIONS, READ_ONLY_TOOL_NAMES } from "./agent-tools.ts";
import {
  LLMProviderError,
  createConfiguredLLMClient,
  type GroundedCitation,
  type LLMConversationMessage,
  type LLMJsonClient,
} from "./model-registry.ts";
import { ThinkingMemoryService } from "./thinking-memory.service.ts";
import { AgentTelemetryService } from "./agent-telemetry.service.ts";

export interface AgentChatTurnInput {
  message: string;
  sessionId?: string;
  history?: Array<{ role: "user" | "assistant"; text: string }>;
  answers?: Record<string, string>;
  originalPrompt?: string;
  intentHint?: "SCHEDULE_ADJUST" | "GOAL_PLAN";
  screenContext?: ScreenContextInput;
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
    milestones?: Array<{ title: string; targetDate?: string | null; completionCriteria?: string }>;
    measurements?: Array<{ label: string; valueType: string; unit?: string | null; targetValue?: unknown }>;
    actions?: Array<{ title: string; priority?: string; dueDate?: string | null; estimatedDurationMinutes?: number }>;
  };
  warnings?: string[];
  assumptions?: string[];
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
}

async function loadWorkspaceReality(
  container: ApplicationContainer,
  user: AuthenticatedUserContext,
): Promise<WorkspaceReality> {
  const [goalsRes, projectsRes, milestonesRes, actionsRes, schedules] = await Promise.all([
    container.goalService.listGoals(user),
    container.workspaceService.listProjects(user),
    container.milestoneService.listMilestonesByWorkspace(user),
    container.actionService.listActions(user, {}),
    container.planningService.getSchedulesByDateRange(user, { startDate: "0001-01-01", endDate: "9999-12-31" }),
  ]);

  return {
    goals: goalsRes.success ? goalsRes.data.filter((g) => !g.archivedAt && g.status !== "ARCHIVED") : [],
    projects: projectsRes.success ? projectsRes.data.filter((p) => !p.archivedAt && p.status !== "ARCHIVED") : [],
    milestones: milestonesRes.success ? milestonesRes.data : [],
    actions: actionsRes.success ? actionsRes.data.filter((a) => !a.archivedAt && a.status !== "CANCELLED") : [],
    schedules,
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

  constructor(
    private readonly container: ApplicationContainer,
    private readonly agentRepo: SqliteAgentRepository,
    private readonly signalsService: ExecutionSignalsService,
    private readonly usageLimiter?: AIUsageReservation,
  ) {
    this.capacityEngine = new AdaptiveCapacityEngine(agentRepo, signalsService);
    this.memoryService = new ThinkingMemoryService(agentRepo);
    this.telemetryService = new AgentTelemetryService(agentRepo);
  }

  async handleTurn(
    user: AuthenticatedUserContext,
    input: AgentChatTurnInput,
    llmClient: LLMJsonClient = createConfiguredLLMClient(),
  ): Promise<AgentChatResponse> {
    const turnStartedAt = Date.now();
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

    let modelUsed = llmClient.config.model || cfg.primaryModel;
    let inputTokens = 0;
    let outputTokens = 0;
    let cachedTokens = 0;
    let stepCount = 0;
    const toolCallsLog: AgentTelemetryToolCall[] = [];
    let toolValid = true;

    const finishTurn = (res: AgentChatResponse, statusOverride?: string): AgentChatResponse => {
      this.telemetryService.recordTurn({
        requestId,
        sessionId: res.sessionId ?? session.id,
        userId: user.userId,
        workspaceId: user.workspaceId!,
        receiptId: res.receiptId ?? null,
        route: "PLANNER",
        model: modelUsed,
        thinkingBudget: llmClient.config.thinkingBudget ?? cfg.thinkingBudget,
        ttftMs: null,
        totalLatencyMs: Date.now() - turnStartedAt,
        inputTokens,
        outputTokens,
        cachedTokens,
        stepCount,
        toolCalls: toolCallsLog,
        toolValid,
        escalated: false,
        status: statusOverride ?? res.status,
      });
      return res;
    };

    const userText =
      input.answers && Object.keys(input.answers).length > 0
        ? `${input.originalPrompt ? `[Original request: ${input.originalPrompt}]\n` : ""}User answers:\n${Object.entries(input.answers)
            .map(([k, v]) => `- ${k}: ${v}`)
            .join("\n")}`
        : input.message.trim();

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

    if (!llmClient.isConfigured() || typeof llmClient.chatWithTools !== "function") {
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

    // Load real workspace + calibrated capacity + memory + conversation history
    const reality = await loadWorkspaceReality(this.container, user);
    const capacity = await this.capacityEngine.calibrate({
      userId: user.userId,
      workspaceId: user.workspaceId,
      actions: reality.actions,
      milestones: reality.milestones,
      lang,
      persist: true,
    });
    const relevantMemory = this.memoryService.searchRelevantContext(user, {
      query: userText,
      today,
      limit: 6,
    });

    const dbHistory = this.agentRepo.listMessages(session.id, cfg.maxHistoryMessages);
    const mergedHistory: LLMConversationMessage[] = [];
    if (dbHistory.length > 0) {
      for (const m of dbHistory) {
        if (m.role === "user" || m.role === "assistant") {
          mergedHistory.push({ role: m.role, text: m.contentText });
        } else if (m.role === "system" && m.contentText.trim()) {
          mergedHistory.push({ role: "user", text: `[System] ${m.contentText.trim()}` });
        }
      }
    } else if (Array.isArray(input.history)) {
      for (const h of input.history.slice(-cfg.maxHistoryMessages)) {
        if ((h.role === "user" || h.role === "assistant") && h.text?.trim()) {
          mergedHistory.push({ role: h.role, text: h.text.trim() });
        }
      }
    }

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

    // Persist incoming user message
    this.agentRepo.appendMessage(session.id, "user", userText);

    const overdueActions = reality.actions.filter((a) => a.dueDate !== null && a.dueDate < today && a.status !== "COMPLETED");
    const systemPrompt = buildAgentSystemPrompt({
      lang,
      today,
      timezone: timeZone,
      screenContext: input.screenContext,
      capacity,
      workingMemory: session.workingMemory,
      relevantMemory,
      workspaceCounts: {
        goals: reality.goals.length,
        projects: reality.projects.length,
        openActions: reality.actions.filter((a) => a.status !== "COMPLETED").length,
        overdueActions: overdueActions.length,
        schedulesUpcoming: reality.schedules.length,
      },
      askRoundsInSession,
    });

    const conversation: LLMConversationMessage[] = [...mergedHistory, { role: "user", text: userText }];
    const actionMap = new Map(reality.actions.map((a) => [a.id, a]));
    const scheduleMap = new Map(reality.schedules.map((s) => [s.id, s]));
    const goalMap = new Map(reality.goals.map((g) => [g.id, g]));
    const projectMap = new Map(reality.projects.map((p) => [p.id, p]));
    const milestoneMap = new Map(reality.milestones.map((m) => [m.id, m]));

    const stagedOps: AgentOperation[] = [];
    const collectedCitations: GroundedCitation[] = [];
    const loopAssumptions: string[] = [];
    let askQuestionsPayload: { reply?: string; questions: AskQuestionItem[] } | null = null;
    let finalAssistantText = "";
    let repairCount = 0;
    let webLookupCount = 0;

    for (let turn = 0; turn < cfg.maxAgentTurns; turn++) {
      const t0 = Date.now();
      stepCount++;
      let llmTurn;
      try {
        llmTurn = await llmClient.chatWithTools({
          systemPrompt,
          messages: conversation,
          tools: AGENT_TOOL_DECLARATIONS,
          maxOutputTokens: cfg.maxOutputTokens,
          thinkingBudget: cfg.thinkingBudget,
        });
      } catch (err) {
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
            model: llmTurn.modelUsed,
            latencyMs: Date.now() - t0,
            toolCalls: llmTurn.toolCalls.map((c) => c.name),
            finishReason: llmTurn.finishReason,
          }),
        );
      }

      if (!llmTurn.toolCalls || llmTurn.toolCalls.length === 0) {
        finalAssistantText = llmTurn.text?.trim() || "";
        break;
      }

      conversation.push({
        role: "assistant",
        text: llmTurn.text,
        toolCalls: llmTurn.toolCalls,
        rawParts: llmTurn.rawParts,
      });

      const toolResults: Array<{ id: string; name: string; response: Record<string, unknown> }> = [];
      let stopLoopForAsk = false;
      let hitUnrecoverableRepair = false;

      for (const tc of llmTurn.toolCalls) {
        if (tc.name === "ask_user") {
          const tcStart = Date.now();
          const parsedAsk = validateAskUserArgs(tc.args);
          if (!parsedAsk.valid) {
            repairCount++;
            toolValid = false;
            toolCallsLog.push({ name: tc.name, durationMs: Date.now() - tcStart, cached: false, ok: false });
            toolResults.push({
              id: tc.id,
              name: tc.name,
              response: { error: `Invalid ask_user arguments: ${parsedAsk.errors.join("; ")}` },
            });
            if (repairCount > cfg.maxRepairAttempts) hitUnrecoverableRepair = true;
            continue;
          }
          toolCallsLog.push({ name: tc.name, durationMs: Date.now() - tcStart, cached: false, ok: true });
          askQuestionsPayload = parsedAsk.value;
          stopLoopForAsk = true;
          toolResults.push({ id: tc.id, name: tc.name, response: { handedToUser: true } });
          continue;
        }

        if (READ_ONLY_TOOL_NAMES.has(tc.name)) {
          const tcStart = Date.now();
          const readResult = await this.executeReadTool(tc.name, tc.args, {
            user,
            reality,
            capacity,
            today,
            timeZone,
            lang,
            actionMap,
            goalMap,
            projectMap,
            milestoneMap,
            llmClient,
            webLookupCount,
            onWebLookup: (citations) => {
              webLookupCount++;
              collectedCitations.push(...citations);
            },
            onAssumption: (msg) => loopAssumptions.push(msg),
          });
          const readOk = !(typeof readResult.error === "string" && readResult.error.length > 0);
          toolCallsLog.push({ name: tc.name, durationMs: Date.now() - tcStart, cached: false, ok: readOk });
          toolResults.push({ id: tc.id, name: tc.name, response: readResult });
          continue;
        }

        // Write tool → convert & validate strictly; feed errors back into repair loop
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
          toolCallsLog.push({ name: tc.name, durationMs: Date.now() - tcStart, cached: false, ok: false });
          toolResults.push({
            id: tc.id,
            name: tc.name,
            response: {
              error: `Schema validation failed (repair attempt ${repairCount}/${cfg.maxRepairAttempts}): ${converted.errors.join("; ")}`,
            },
          });
          if (repairCount > cfg.maxRepairAttempts) {
            hitUnrecoverableRepair = true;
          }
          continue;
        }

        toolCallsLog.push({ name: tc.name, durationMs: Date.now() - tcStart, cached: false, ok: true });
        stagedOps.push(...converted.operations);
        toolResults.push({
          id: tc.id,
          name: tc.name,
          response: {
            staged: true,
            operationCount: converted.operations.length,
            note: "Operations staged for server-side safety evaluation and execution/confirmation.",
          },
        });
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

      if (stopLoopForAsk) {
        break;
      }
    }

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
        capacitySummary: {
          dailyCapacityMinutes: capacity.dailyCapacityMinutes,
          fatigueSignal: capacity.fatigueSignal,
          reasons: capacity.calibrationReasons,
        },
      };
      this.agentRepo.appendMessage(session.id, "assistant", reply, res);
      return finishTurn(res, "ASK_QUESTIONS");
    }

    // Case B: Write operations staged → deterministic server-side evaluation
    if (stagedOps.length > 0) {
      const evalResult = await evaluateOperationBatch(this.container, user, stagedOps, {
        today,
        timeZone,
        lang,
        capacity,
        actions: reality.actions,
        schedules: reality.schedules,
        goals: reality.goals,
        projects: reality.projects,
        milestones: reality.milestones,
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
        }, "VALIDATION_ERROR");
      }

      const treeOp = stagedOps.find((o): o is Extract<AgentOperation, { kind: "CREATE_GOAL_TREE" }> => o.kind === "CREATE_GOAL_TREE");
      const planBlueprint = treeOp
        ? {
            title: treeOp.meta?.title ?? treeOp.goal.title,
            rationale: treeOp.meta?.rationale,
            expectedOutcome: treeOp.meta?.expectedOutcome,
            estimatedResources: treeOp.meta?.estimatedResources,
            estimatedCosts: treeOp.meta?.estimatedCosts,
            risks: treeOp.meta?.risks,
            assumptions: [...(treeOp.meta?.assumptions ?? []), ...loopAssumptions],
            milestones: treeOp.milestones,
            measurements: treeOp.measurements,
            actions: treeOp.actions,
          }
        : undefined;

      if (evalResult.requiresConfirmation) {
        const proposalOptions: AgentProposalOption[] =
          evalResult.choices && evalResult.choices.length > 0
            ? evalResult.choices.map((c) => ({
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
          riskLevel: evalResult.riskLevel,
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

        const res: AgentChatResponse = {
          status: "NEEDS_CONFIRMATION",
          intent: treeOp ? "GOAL_PLAN" : "SCHEDULE_ADJUST",
          sessionId: session.id,
          reply,
          proposalId: proposal.id,
          preview: evalResult.preview,
          choices: evalResult.choices,
          planBlueprint,
          warnings: evalResult.warnings.length ? evalResult.warnings : undefined,
          assumptions: loopAssumptions.length ? loopAssumptions : undefined,
          citations: collectedCitations.length ? collectedCitations : undefined,
          capacitySummary: {
            dailyCapacityMinutes: capacity.dailyCapacityMinutes,
            fatigueSignal: capacity.fatigueSignal,
            reasons: capacity.calibrationReasons,
          },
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

      // LOW risk → execute immediately with persisted receipt + 1-click Undo
      const executed = await executeAgentOperations(this.container, user, stagedOps, lang, {
        timeZone,
        sessionId: session.id,
        agentRepo: this.agentRepo,
      });

      if (executed.touchedEntities.length > 0) {
        const nextWm = updateWorkingMemory(session.workingMemory, executed.touchedEntities);
        this.agentRepo.updateSessionMeta(user.userId, user.workspaceId, session.id, { workingMemory: nextWm });
      }

      const memoryUpdates = stagedOps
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

      const reply =
        executed.succeededCount === 0
          ? vi
            ? `Không thể thực hiện thay đổi nào: ${executed.items.map((i) => i.error).filter(Boolean).join("; ")}`
            : `No changes succeeded: ${executed.items.map((i) => i.error).filter(Boolean).join("; ")}`
          : hasFailures
            ? `${finalAssistantText ? `${finalAssistantText}\n\n` : ""}${partialSummary}.`
            : finalAssistantText || partialSummary;

      const res: AgentChatResponse = {
        status: hasFailures ? "INFO" : "EXECUTED",
        intent: "UNIVERSAL",
        sessionId: session.id,
        reply,
        partialFailure: hasFailures || undefined,
        receiptId: executed.receiptId,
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
        assumptions: loopAssumptions.length ? loopAssumptions : undefined,
        citations: collectedCitations.length ? collectedCitations : undefined,
        memoryUpdates: memoryUpdates.length ? memoryUpdates : undefined,
        capacitySummary: {
          dailyCapacityMinutes: capacity.dailyCapacityMinutes,
          fatigueSignal: capacity.fatigueSignal,
          reasons: capacity.calibrationReasons,
        },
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
    const res: AgentChatResponse = {
      status: "INFO",
      intent: "UNIVERSAL",
      sessionId: session.id,
      reply,
      assumptions: loopAssumptions.length ? loopAssumptions : undefined,
      citations: collectedCitations.length ? collectedCitations : undefined,
      capacitySummary: {
        dailyCapacityMinutes: capacity.dailyCapacityMinutes,
        fatigueSignal: capacity.fatigueSignal,
        reasons: capacity.calibrationReasons,
      },
    };
    this.agentRepo.appendMessage(session.id, "assistant", reply, res);
    return finishTurn(res, "INFO");
  }

  private async executeReadTool(
    name: string,
    rawArgs: Record<string, unknown>,
    ctx: {
      user: AuthenticatedUserContext;
      reality: WorkspaceReality;
      capacity: CalibratedCapacitySnapshot;
      today: string;
      timeZone: string;
      lang: "vi" | "en";
      actionMap: Map<string, Action>;
      goalMap: Map<string, Goal>;
      projectMap: Map<string, Project>;
      milestoneMap: Map<string, Milestone>;
      llmClient: LLMJsonClient;
      webLookupCount: number;
      onWebLookup: (citations: GroundedCitation[]) => void;
      onAssumption: (msg: string) => void;
    },
  ): Promise<Record<string, unknown>> {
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
      const entries = ctx.reality.schedules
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

    if (name === "get_saved_context") {
      const query = typeof rawArgs.query === "string" ? rawArgs.query : undefined;
      const kinds = Array.isArray(rawArgs.kinds) ? (rawArgs.kinds as Array<"USER_CONTEXT" | "ANALYSIS" | "DECISION">) : undefined;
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
      if (ctx.webLookupCount >= 1) {
        return {
          available: false,
          reason: "SINGLE_HOP_LIMIT_REACHED: Web lookup is capped at 1 call per turn. Use gathered context and state clear assumptions instead.",
        };
      }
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
      ctx.onWebLookup(res.citations);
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

    return { error: `Unknown read tool: ${name}` };
  }

  async approveProposal(
    user: AuthenticatedUserContext,
    proposalId: string,
    input: { optionId?: string; operations?: AgentOperation[]; lang?: "vi" | "en"; timeZone?: string },
  ): Promise<{
    proposalId: string;
    receiptId?: string;
    summary: string;
    items: AgentReceiptItem[];
    undo: UndoRecord;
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
    const opsToRun = (chosenOption?.operations ?? []) as AgentOperation[];
    if (!opsToRun.length) throw new Error("No operations found on selected option.");

    const lang = input.lang === "en" ? "en" : "vi";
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
      partialFailure: executed.failedCount > 0 || undefined,
    };
  }

  rejectProposal(user: AuthenticatedUserContext, proposalId: string): boolean {
    if (!user.workspaceId) return false;
    const existing = this.agentRepo.getProposal(user.userId, user.workspaceId, proposalId);
    if (!existing || existing.status !== "PENDING") return false;
    const updated = this.agentRepo.updateProposalStatus(user.userId, user.workspaceId, proposalId, "REJECTED");
    if (updated?.sessionId) {
      this.agentRepo.appendMessage(
        updated.sessionId,
        "system",
        `Người dùng đã từ chối đề xuất "${updated.title ?? updated.id}".`,
        {
          event: "PROPOSAL_REJECTED",
          proposalId: updated.id,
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
