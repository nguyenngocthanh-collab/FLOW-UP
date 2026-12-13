import { randomUUID } from "node:crypto";
import type { DatabaseConnection } from "../infrastructure/database/sqlite.ts";
import {
  AIOrchestrationService,
  GeminiAIProvider,
  SqliteAIProposalRepository,
  GoalDiscoveryContextReader,
  GoalDiscoveryOutputValidator,
  GoalProposalDomainApplier,
  AIUsageLimiter,
  ResilientAIProvider,
  isUsageLimitEnabled
} from "../modules/ai-orchestration/index.ts";
import type { AIProvider } from "../modules/ai-orchestration/ai-orchestration.repository";
import { SqliteAgentRepository } from "../infrastructure/repositories/sqlite-agent.repository.ts";
import { ExecutionSignalsService } from "../modules/planning/execution-signals.service.ts";
import { AdaptiveCapacityEngine } from "../modules/planning/adaptive-capacity.ts";
import { ThinkingMemoryService } from "../modules/ai-orchestration/thinking-memory.service.ts";
import { UniversalAgentService } from "../modules/ai-orchestration/universal-agent.service.ts";
import { ProactiveBriefingService } from "../modules/ai-orchestration/proactive-briefing.service.ts";

import {
  SqliteWorkspaceRepository,
  SqliteGoalRepository,
  SqliteMilestoneRepository,
  SqliteActionRepository,
  SqlitePlanningRepository
} from "../infrastructure/repositories/index.ts";

import {
  createAuthProvider,
  createTokenVerifier,
  type AuthConfig,
  type TokenVerifier
} from "../infrastructure/auth/index.ts";

import {
  createAuthenticationService,
  type AuthenticationService
} from "../modules/auth/index.ts";

import {
  createAuthenticationApiService,
  type AuthenticationApiService
} from "../modules/auth/auth.service.ts";

import {
  createWorkspaceService,
  type WorkspaceService,
  type GoalSummaryReader
} from "../modules/workspace/index.ts";

import {
  createGoalService,
  type GoalService,
  type GoalWorkspaceAccess
} from "../modules/goal/index.ts";

import {
  createMilestoneService,
  type MilestoneService,
  type MilestoneParentAccess
} from "../modules/milestone/index.ts";

import {
  createActionService,
  type ActionService,
  type ActionParentAccess
} from "../modules/action/index.ts";

import {
  PlanningService,
  PlanningError,
  type ActionAccess,
  type PlanningAccess,
  type PlanningProposalApproval,
  type PlanningRules
} from "../modules/planning/index.ts";

import {
  ProgressService,
  ProgressError,
  type ProgressRules,
  type ProgressSourceAccess
} from "../modules/progress/index.ts";
import {
  MeasurementError,
  MeasurementService,
  MVPMeasurementRules
} from "../modules/measurement/index.ts";
import { SqliteMeasurementRepository } from "../infrastructure/repositories/sqlite-measurement.repository.ts";

export interface ApplicationContainer {
  connection: DatabaseConnection;
  authService: AuthenticationService;
  authApiService: AuthenticationApiService;
  tokenVerifier: TokenVerifier;
  workspaceService: WorkspaceService;
  goalService: GoalService;
  milestoneService: MilestoneService;
  actionService: ActionService;
  planningService: PlanningService;
  progressService: ProgressService;
  measurementService: MeasurementService;
  aiService: AIOrchestrationService;
  agentRepository: SqliteAgentRepository;
  executionSignalsService: ExecutionSignalsService;
  adaptiveCapacityEngine: AdaptiveCapacityEngine;
  thinkingMemoryService: ThinkingMemoryService;
  universalAgentService: UniversalAgentService;
  proactiveBriefingService: ProactiveBriefingService;
  repositories: {
    workspace: SqliteWorkspaceRepository;
    goal: SqliteGoalRepository;
    milestone: SqliteMilestoneRepository;
    action: SqliteActionRepository;
    planning: SqlitePlanningRepository;
  };
}

export interface ContainerConfig {
  auth?: AuthConfig;
  ai?: {
    apiKey?: string;
    model?: string;
    timeoutMs?: number;
    perUserDaily?: number;
    globalDaily?: number;
    provider?: AIProvider;
    enableFallback?: boolean;
  };
}

export function createApplicationContainer(
  connection: DatabaseConnection,
  config: ContainerConfig = {}
): ApplicationContainer {
  // 1. Repositories
  const workspaceRepo = new SqliteWorkspaceRepository(connection);
  const goalRepo = new SqliteGoalRepository(connection);
  const milestoneRepo = new SqliteMilestoneRepository(connection);
  const actionRepo = new SqliteActionRepository(connection);
  const planningRepo = new SqlitePlanningRepository(connection);
  const measurementRepo = new SqliteMeasurementRepository(connection);

  // 2. Auth & Token Verifier
  const authConfig: AuthConfig = config.auth ?? {};
  const authProvider = createAuthProvider(authConfig);

  const authService = createAuthenticationService(authProvider);
  const authApiService = createAuthenticationApiService(authProvider);

  const tokenVerifier = createTokenVerifier({
    supabaseUrl: authConfig.supabaseUrl,
    supabaseKey: authConfig.supabaseAnonKey,
    devMode: authConfig.devMode ?? false
  });

  // 3. B02 Workspace & Project Service
  const goalSummaryReader: GoalSummaryReader = {
    async getGoalCount(workspaceId: string): Promise<number> {
      return goalRepo.countGoalsInWorkspace(workspaceId);
    },

    async validateGoalInWorkspace(workspaceId: string, goalId: string): Promise<boolean> {
      const goal = await goalRepo.findGoalById(goalId);
      return Boolean(goal && goal.workspaceId === workspaceId && goal.archivedAt === null);
    }
  };

  const workspaceService = createWorkspaceService(workspaceRepo, goalSummaryReader);

  // 4. B03 Goal Service
  const goalWorkspaceAccess: GoalWorkspaceAccess = {
    async getCurrentWorkspaceId(
      userId: string,
      selectedWorkspaceId?: string
    ): Promise<string | null> {
      const ws = selectedWorkspaceId
        ? await workspaceRepo.findWorkspaceById(selectedWorkspaceId)
        : await workspaceRepo.findWorkspaceByUserId(userId);
      if (ws && ws.userId !== userId) return null;
      return ws?.id ?? null;
    }
  };

  const goalService = createGoalService(goalRepo, goalWorkspaceAccess);

  // 5. B04 Milestone Service (supports Goal OR Project parent)
  const milestoneParentAccess: MilestoneParentAccess = {
    async getCurrentWorkspaceId(user) {
      return goalWorkspaceAccess.getCurrentWorkspaceId(user.userId, user.workspaceId);
    },

    async getGoalForUser(user, goalId) {
      const res = await goalService.getGoal(user, goalId);
      if (!res.success) {
        return { success: false, error: res.error };
      }
      return {
        success: true,
        data: {
          id: res.data.id,
          workspaceId: res.data.workspaceId,
          status: res.data.status,
          archivedAt: res.data.archivedAt
        }
      };
    },

    async getProjectForUser(user, projectId) {
      const res = await workspaceService.getProject(user, projectId);
      if (!res.success) {
        return { success: false, error: res.error };
      }
      return {
        success: true,
        data: {
          id: res.data.id,
          workspaceId: res.data.workspaceId,
          status: res.data.status,
          archivedAt: res.data.archivedAt
        }
      };
    }
  };

  const milestoneService = createMilestoneService(
    milestoneRepo,
    milestoneParentAccess
  );

  // 6. B05 Action Service (supports Project Action, Direct Goal Action, or Standalone Action)
  const actionParentAccess: ActionParentAccess = {
    async getCurrentWorkspaceId(user) {
      return goalWorkspaceAccess.getCurrentWorkspaceId(user.userId, user.workspaceId);
    },

    async validateGoal(user, goalId) {
      const res = await goalService.getGoal(user, goalId);
      if (!res.success) {
        return { success: false, error: res.error };
      }
      return {
        success: true,
        data: { id: res.data.id, workspaceId: res.data.workspaceId }
      };
    },

    async validateProject(user, projectId) {
      const res = await workspaceService.getProject(user, projectId);
      if (!res.success) {
        return { success: false, error: res.error };
      }
      return {
        success: true,
        data: { id: res.data.id, workspaceId: res.data.workspaceId }
      };
    }
  };

  const actionService = createActionService(actionRepo, actionParentAccess);

  // 7. B07 Planning Service
  const actionAccess: ActionAccess = {
    async assertCanAccessAction(user, actionId) {
      const res = await actionService.getAction(user, actionId);
      if (!res.success) {
        throw new PlanningError(
          "SCHEDULE_ACCESS_DENIED",
          "Cannot access the referenced Action."
        );
      }
    }
  };

  const planningAccess: PlanningAccess = {
    async assertCanAccessDailyPlan(user, plan) {
      if (plan.userId !== user.userId) {
        throw new PlanningError(
          "DAILY_PLAN_ACCESS_DENIED",
          "Access denied to the specified Daily Plan."
        );
      }
    },

    async assertCanAccessSchedule(user, schedule) {
      await actionAccess.assertCanAccessAction(user, schedule.actionId);

      if (schedule.dailyPlanId) {
        const plan = await planningRepo.getDailyPlan(schedule.dailyPlanId);
        if (plan && plan.userId !== user.userId) {
          throw new PlanningError(
            "SCHEDULE_ACCESS_DENIED",
            "Schedule belongs to another user's Daily Plan."
          );
        }
      }
    }
  };

  const planningRules: PlanningRules = {
    async assertScheduleAllowed({ userId, startAt, endAt, excludeScheduleId }) {
      const start = Date.parse(startAt);
      const end = Date.parse(endAt);

      if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start) {
        throw new PlanningError(
          "SCHEDULE_INVALID_TIME_RANGE",
          "Schedule end time must be after start time."
        );
      }
      const overlaps = await planningRepo.findOverlappingSchedules(
        userId,
        startAt,
        endAt,
        excludeScheduleId
      );
      if (overlaps.length) {
        throw new PlanningError(
          "SCHEDULE_CONFLICT",
          "This time overlaps another scheduled Action. Choose a different time."
        );
      }
    },

    assertScheduleMatchesPlanDate({ startAt, dailyPlan }) {
      if (!startAt.startsWith(dailyPlan.date)) {
        throw new PlanningError(
          "SCHEDULE_INVALID_RELATIONSHIP",
          "Schedule start time must match the Daily Plan date."
        );
      }
    }
  };

  const proposalApproval: PlanningProposalApproval = {
    async assertApprovedByUser(user, proposalId) {
      if (!user || !user.userId || !proposalId) {
        throw new PlanningError(
          "PLANNING_APPROVAL_REQUIRED",
          "Proposal approval verification failed."
        );
      }
    }
  };

  const planningService = new PlanningService(
    planningRepo,
    actionAccess,
    planningAccess,
    planningRules,
    proposalApproval
  );

  // 8. B08 Progress Service
  const progressSources: ProgressSourceAccess = {
    async assertCanAccessGoal(user, goalId) {
      const res = await goalService.getGoal(user, goalId);
      if (!res.success) {
        throw new ProgressError(
          "PROGRESS_ACCESS_DENIED",
          "Access denied to the specified Goal."
        );
      }
    },

    async getMeasurementProgressInputs() {
      return [];
    },

    async getActionProgressInput(_user, goalId) {
      const goal = await goalRepo.findGoalById(goalId);
      const directActions = await actionRepo.listByGoal(goalId);
      const projects = goal
        ? await workspaceRepo.listProjectsByWorkspaceId(goal.workspaceId, { goalId })
        : [];
      const projectActions = (
        await Promise.all(projects.map((project) => actionRepo.listByProject(project.id)))
      ).flat();

      return {
        goalId,
        actions: [...directActions, ...projectActions]
      };
    },

    async getChildGoalIds() {
      // Child goals are obsolete in the restructured domain model.
      return [];
    },

    async getGoalProgressInputs(_user, goalId) {
      const goal = await goalRepo.findGoalById(goalId);
      const projects = goal
        ? await workspaceRepo.listProjectsByWorkspaceId(goal.workspaceId, { goalId })
        : [];

      const directActions = await actionRepo.listByGoal(goalId);
      const projectActionLists = await Promise.all(
        projects.map((project) => actionRepo.listByProject(project.id))
      );
      const allActions = [...directActions, ...projectActionLists.flat()].filter(
        (action) => !action.archivedAt && action.status !== "CANCELLED"
      );
      const completedActionCount = allActions.filter(
        (action) => action.status === "COMPLETED"
      ).length;

      const directMilestones = await milestoneRepo.listMilestonesByGoal(goalId);
      const projectMilestoneLists = await Promise.all(
        projects.map((project) => milestoneRepo.listMilestonesByProject(project.id))
      );
      const allMilestones = [...directMilestones, ...projectMilestoneLists.flat()];
      const completedMilestoneCount = allMilestones.filter(
        (m) => m.status === "COMPLETED"
      ).length;

      const definitions = await measurementRepo.listMeasurementsByGoal(goalId, false);
      const measurementResults = await Promise.all(
        definitions.map(async (measurement) => {
          const record =
            (await measurementRepo.listRecords(measurement.id, { limit: 1 }))[0] ?? null;
          let progressValue: number | null = null;
          let calculationStatus: "CALCULATED" | "INSUFFICIENT_DATA" | "NOT_APPLICABLE" = "INSUFFICIENT_DATA";
          let reason = "No value has been recorded.";

          if (!record) {
            calculationStatus = "INSUFFICIENT_DATA";
            reason = "No value has been recorded.";
          } else if (measurement.targetValue === null) {
            calculationStatus = "INSUFFICIENT_DATA";
            reason = "No target is defined.";
          } else if (measurement.valueType === "NUMBER") {
            const cur = Number(record.value);
            const target = Number(measurement.targetValue);
            if (Number.isFinite(cur) && Number.isFinite(target) && target > 0) {
              progressValue = Math.max(0, Math.min(100, Math.round((cur / target) * 1000) / 10));
              calculationStatus = "CALCULATED";
              reason = "Calculated from latest numeric record against target.";
            } else {
              calculationStatus = "NOT_APPLICABLE";
              reason = "Target must be greater than zero for numeric percentage.";
            }
          } else if (measurement.valueType === "BOOLEAN") {
            progressValue = Boolean(record.value) === Boolean(measurement.targetValue) ? 100 : 0;
            calculationStatus = "CALCULATED";
            reason = "Matched boolean record against target.";
          } else {
            calculationStatus = "NOT_APPLICABLE";
            reason = "Qualitative text measurement.";
          }

          return {
            measurementId: measurement.id,
            currentValue: record?.value ?? null,
            targetValue: measurement.targetValue,
            progressValue,
            calculationStatus,
            calculationContext: {
              unit: measurement.unit,
              latestRecordedAt: record?.recordedAt ?? null,
              reason
            }
          };
        })
      );

      return {
        measurementResults,
        actionResult: {
          goalId,
          totalActions: allActions.length,
          completedActions: completedActionCount,
          incompleteActions: allActions.length - completedActionCount,
          completionValue: allActions.length
            ? (completedActionCount / allActions.length) * 100
            : null,
          calculationStatus: allActions.length
            ? ("CALCULATED" as const)
            : ("NOT_APPLICABLE" as const),
          calculationContext: {
            note: "Completed active Actions (direct + project Actions) divided by total active Actions; this is execution completion, not Goal outcome progress."
          }
        },
        milestoneResult: {
          totalMilestones: allMilestones.length,
          completedMilestones: completedMilestoneCount,
          completionValue: allMilestones.length
            ? (completedMilestoneCount / allMilestones.length) * 100
            : null
        },
        projectSummary: {
          totalProjects: projects.length,
          completedProjects: projects.filter((p) => p.status === "COMPLETED").length,
          activeProjects: projects.filter((p) => p.status === "ACTIVE").length
        },
        childGoalResults: []
      };
    }
  };

  const progressRules: ProgressRules = {
    calculateMeasurement(rawInput: unknown) {
      const input = (rawInput ?? {}) as {
        measurementId: string;
        currentValue: unknown;
        targetValue: unknown | null;
        unit: string | null;
        valueType: string;
      };
      if (input.currentValue === null || input.currentValue === undefined || input.targetValue === null) {
        return {
          measurementId: input.measurementId,
          currentValue: input.currentValue,
          targetValue: input.targetValue,
          progressValue: null,
          calculationStatus: "INSUFFICIENT_DATA",
          calculationContext: { unit: input.unit }
        };
      }
      if (input.valueType === "NUMBER") {
        const cur = Number(input.currentValue);
        const target = Number(input.targetValue);
        if (Number.isFinite(cur) && Number.isFinite(target) && target > 0) {
          return {
            measurementId: input.measurementId,
            currentValue: cur,
            targetValue: target,
            progressValue: Math.max(0, Math.min(100, Math.round((cur / target) * 1000) / 10)),
            calculationStatus: "CALCULATED",
            calculationContext: { unit: input.unit }
          };
        }
      }
      if (input.valueType === "BOOLEAN") {
        return {
          measurementId: input.measurementId,
          currentValue: Boolean(input.currentValue),
          targetValue: Boolean(input.targetValue),
          progressValue: Boolean(input.currentValue) === Boolean(input.targetValue) ? 100 : 0,
          calculationStatus: "CALCULATED",
          calculationContext: {}
        };
      }
      return {
        measurementId: input.measurementId,
        currentValue: input.currentValue,
        targetValue: input.targetValue,
        progressValue: null,
        calculationStatus: "NOT_APPLICABLE",
        calculationContext: { unit: input.unit }
      };
    },

    calculateActionCompletion(input: unknown) {
      const typed = (input ?? {}) as {
        goalId?: string;
        actions?: Array<{ status?: string; archived?: boolean; archivedAt?: string | null }>;
      };
      const actions = (typed.actions ?? []).filter(
        (action) => !action.archived && !action.archivedAt && action.status !== "CANCELLED"
      );
      const total = actions.length;
      const completed = actions.filter((action) => action.status === "COMPLETED").length;
      return {
        goalId: typed.goalId ?? "",
        totalActions: total,
        completedActions: completed,
        incompleteActions: total - completed,
        completionValue: total ? Math.round((completed / total) * 1000) / 10 : null,
        calculationStatus: total ? ("CALCULATED" as const) : ("NOT_APPLICABLE" as const),
        calculationContext: {
          rule: "completed active Actions / total active Actions",
          metric: "ACTION_COMPLETION"
        }
      };
    },

    calculateGoal(rawInput: unknown) {
      const input = (rawInput ?? {}) as {
        goalId: string;
        measurementResults: Array<{ calculationStatus: string; progressValue: number | null }>;
        actionResult: { completionValue: number | null } | null;
        context?: Record<string, unknown>;
      };
      const calculatedMeasures = input.measurementResults.filter(
        (m) => m.calculationStatus === "CALCULATED" && typeof m.progressValue === "number"
      );
      const measureAvg = calculatedMeasures.length
        ? calculatedMeasures.reduce((sum, m) => sum + (m.progressValue ?? 0), 0) / calculatedMeasures.length
        : null;

      const milestoneResult = (input.context?.milestoneResult ?? null) as {
        totalMilestones?: number;
        completionValue?: number | null;
      } | null;
      const milestonePct =
        milestoneResult && (milestoneResult.totalMilestones ?? 0) > 0 && typeof milestoneResult.completionValue === "number"
          ? milestoneResult.completionValue
          : null;

      const actionPct =
        input.actionResult && typeof input.actionResult.completionValue === "number"
          ? input.actionResult.completionValue
          : null;

      if (measureAvg !== null && milestonePct !== null) {
        return {
          goalId: input.goalId,
          progressValue: Math.round((measureAvg * 0.6 + milestonePct * 0.4) * 10) / 10,
          calculationStatus: "CALCULATED",
          contributingSources: ["MEASUREMENTS", "MILESTONES"],
          calculationContext: { formula: "60% KPI + 40% Milestones" }
        };
      }
      if (measureAvg !== null) {
        return {
          goalId: input.goalId,
          progressValue: Math.round(measureAvg * 10) / 10,
          calculationStatus: "CALCULATED",
          contributingSources: ["MEASUREMENTS"],
          calculationContext: { formula: "KPI average" }
        };
      }
      if (milestonePct !== null) {
        return {
          goalId: input.goalId,
          progressValue: Math.round(milestonePct * 10) / 10,
          calculationStatus: "CALCULATED",
          contributingSources: ["MILESTONES"],
          calculationContext: { formula: "Milestones completion" }
        };
      }
      if (actionPct !== null) {
        return {
          goalId: input.goalId,
          progressValue: Math.round(actionPct * 10) / 10,
          calculationStatus: "CALCULATED",
          contributingSources: ["ACTIONS_FALLBACK"],
          calculationContext: { formula: "Actions completion fallback" }
        };
      }
      return {
        goalId: input.goalId,
        progressValue: null,
        calculationStatus: "INSUFFICIENT_DATA",
        contributingSources: [],
        calculationContext: { formula: "No KPI, milestones, or actions yet" }
      };
    },

    aggregateChildGoals() {
      return {
        goalId: "",
        progressValue: null,
        calculationStatus: "NOT_APPLICABLE",
        contributingSources: [],
        calculationContext: {}
      };
    },

    compareMeasurement(rawInput: unknown) {
      const input = (rawInput ?? {}) as {
        valueType?: string;
        currentValue?: unknown;
        targetValue?: unknown;
      };
      if (input.valueType === "NUMBER" && typeof input.currentValue === "number" && typeof input.targetValue === "number" && input.targetValue > 0) {
        const diff = input.targetValue - input.currentValue;
        return {
          difference: diff,
          comparisonStatus: diff <= 0 ? "TARGET_MET" : "IN_PROGRESS",
          progressValue: Math.max(0, Math.min(100, Math.round((input.currentValue / input.targetValue) * 1000) / 10))
        };
      }
      return {
        difference: null,
        comparisonStatus: "NOT_APPLICABLE",
        progressValue: null
      };
    },

    combineStatuses(statuses) {
      if (statuses.includes("CALCULATED")) return "CALCULATED";
      if (statuses.includes("INSUFFICIENT_DATA")) return "INSUFFICIENT_DATA";
      return "NOT_APPLICABLE";
    }
  };

  const progressService = new ProgressService(progressSources, progressRules);

  const measurementService = new MeasurementService(
    measurementRepo,
    {
      async assertCanAccessGoal(user, goalId) {
        const result = await goalService.getGoal(user, goalId);
        if (!result.success) {
          throw new MeasurementError("MEASUREMENT_ACCESS_DENIED", "Goal is not accessible.");
        }
      }
    },
    new MVPMeasurementRules()
  );

  const aiConfig = config.ai ?? {};
  const baseProvider =
    aiConfig.provider ??
    new GeminiAIProvider(aiConfig.apiKey, aiConfig.model, aiConfig.timeoutMs);
  const aiProvider =
    !aiConfig.provider && aiConfig.enableFallback
      ? new ResilientAIProvider(baseProvider)
      : baseProvider;
  const aiService = new AIOrchestrationService(
    new GoalDiscoveryContextReader(),
    aiProvider,
    new GoalDiscoveryOutputValidator(18),
    new SqliteAIProposalRepository(connection),
    new GoalProposalDomainApplier({
      workspaceService,
      goalService,
      milestoneService,
      actionService,
      measurementService
    }),
    {
      validation: { maxInputLength: 4000, maxContextBytes: 12000, maxProposalItems: 18 },
      now: () => new Date().toISOString(),
      createProposalId: randomUUID,
      proposalPersistenceEnabled: true
    },
    new AIUsageLimiter(connection, aiConfig.perUserDaily ?? 12, aiConfig.globalDaily ?? 90)
  );

  const agentRepository = new SqliteAgentRepository(connection);
  const executionSignalsService = new ExecutionSignalsService(agentRepository, actionRepo);
  const adaptiveCapacityEngine = new AdaptiveCapacityEngine(agentRepository, executionSignalsService);
  const thinkingMemoryService = new ThinkingMemoryService(agentRepository);
  const agentUsageLimiter = new AIUsageLimiter(
    connection,
    Number(process.env.AI_AGENT_DAILY_USER_LIMIT || 60),
    Number(process.env.AI_AGENT_DAILY_GLOBAL_LIMIT || 300),
    isUsageLimitEnabled(),
  );

  const container: ApplicationContainer = {
    connection,
    authService,
    authApiService,
    tokenVerifier,
    workspaceService,
    goalService,
    milestoneService,
    actionService,
    planningService,
    progressService,
    measurementService,
    aiService,
    agentRepository,
    executionSignalsService,
    adaptiveCapacityEngine,
    thinkingMemoryService,
    universalAgentService: null as unknown as UniversalAgentService,
    proactiveBriefingService: null as unknown as ProactiveBriefingService,
    repositories: {
      workspace: workspaceRepo,
      goal: goalRepo,
      milestone: milestoneRepo,
      action: actionRepo,
      planning: planningRepo
    }
  };
  container.universalAgentService = new UniversalAgentService(
    container,
    agentRepository,
    executionSignalsService,
    agentUsageLimiter,
  );
  container.proactiveBriefingService = new ProactiveBriefingService(container);
  return container;
}
