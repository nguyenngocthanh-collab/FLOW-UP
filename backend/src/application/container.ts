import { randomUUID } from "node:crypto";
import type { DatabaseConnection } from "../infrastructure/database/sqlite.ts";
import {
  AIOrchestrationService,
  GeminiAIProvider,
  SqliteAIProposalRepository,
  GoalDiscoveryContextReader,
  GoalDiscoveryOutputValidator,
  GoalProposalDomainApplier,
  AIUsageLimiter
} from "../modules/ai-orchestration/index.ts";
import type { AIProvider } from "../modules/ai-orchestration/ai-orchestration.repository";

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
          const comparable = record !== null && measurement.targetValue !== null;
          return {
            measurementId: measurement.id,
            currentValue: record?.value ?? null,
            targetValue: measurement.targetValue,
            progressValue: null,
            calculationStatus: comparable
              ? ("RULE_NOT_CONFIGURED" as const)
              : ("INSUFFICIENT_DATA" as const),
            calculationContext: {
              unit: measurement.unit,
              latestRecordedAt: record?.recordedAt ?? null,
              reason: !record
                ? "No value has been recorded."
                : measurement.targetValue === null
                  ? "No target is defined."
                  : "Target direction is undefined; no percentage is inferred."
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
    calculateMeasurement() {
      return {
        measurementId: "",
        currentValue: 0,
        targetValue: 0,
        progressValue: null,
        calculationStatus: "RULE_NOT_CONFIGURED",
        calculationContext: {}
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
        completionValue: total ? (completed / total) * 100 : null,
        calculationStatus: total ? ("CALCULATED" as const) : ("NOT_APPLICABLE" as const),
        calculationContext: {
          rule: "completed active Actions / total active Actions",
          metric: "ACTION_COMPLETION"
        }
      };
    },

    calculateGoal(input: unknown) {
      const typed = (input ?? {}) as { goalId?: string };
      return {
        goalId: typed.goalId ?? "",
        progressValue: null,
        calculationStatus: "RULE_NOT_CONFIGURED",
        contributingSources: [],
        calculationContext: {}
      };
    },

    aggregateChildGoals() {
      return {
        goalId: "",
        progressValue: null,
        calculationStatus: "RULE_NOT_CONFIGURED",
        contributingSources: [],
        calculationContext: {}
      };
    },

    compareMeasurement() {
      return {
        difference: null,
        comparisonStatus: "RULE_NOT_CONFIGURED",
        progressValue: null
      };
    },

    combineStatuses() {
      return "RULE_NOT_CONFIGURED";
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
  const aiService = new AIOrchestrationService(
    new GoalDiscoveryContextReader(),
    aiConfig.provider ??
      new GeminiAIProvider(aiConfig.apiKey, aiConfig.model, aiConfig.timeoutMs),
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

  return {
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
    repositories: {
      workspace: workspaceRepo,
      goal: goalRepo,
      milestone: milestoneRepo,
      action: actionRepo,
      planning: planningRepo
    }
  };
}
