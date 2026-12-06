import { createMilestoneError } from "./milestone.errors";
import type {
  AuthenticatedUserContext,
  CreateMilestoneInput,
  Milestone,
  MilestoneResult,
  UpdateMilestoneInput
} from "./milestone.types";
import type {
  MilestoneParentAccess,
  MilestoneRepository
} from "./milestone.repository";
import {
  validateCreateMilestoneInput,
  validateUpdateMilestoneInput
} from "./milestone.validation";

function success<T>(data: T): MilestoneResult<T> {
  return { success: true, data };
}

function failure<T>(
  code: Parameters<typeof createMilestoneError>[0]
): MilestoneResult<T> {
  return { success: false, error: createMilestoneError(code) };
}

function isAuthenticated(
  user: AuthenticatedUserContext | null | undefined
): user is AuthenticatedUserContext {
  return Boolean(
    user &&
      user.isAuthenticated === true &&
      typeof user.userId === "string" &&
      user.userId.trim().length > 0
  );
}

function cleanOptional(value: string | null | undefined): string | null | undefined {
  if (value === undefined) return undefined;
  if (value === null) return null;
  const trimmed = value.trim();
  return trimmed ? trimmed : null;
}

export interface MilestoneService {
  createMilestone(
    user: AuthenticatedUserContext,
    input: CreateMilestoneInput
  ): Promise<MilestoneResult<Milestone>>;

  getMilestone(
    user: AuthenticatedUserContext,
    milestoneId: string
  ): Promise<MilestoneResult<Milestone>>;

  listMilestonesByWorkspace(
    user: AuthenticatedUserContext
  ): Promise<MilestoneResult<Milestone[]>>;

  listMilestonesByGoal(
    user: AuthenticatedUserContext,
    goalId: string
  ): Promise<MilestoneResult<Milestone[]>>;

  listMilestonesByProject(
    user: AuthenticatedUserContext,
    projectId: string
  ): Promise<MilestoneResult<Milestone[]>>;

  updateMilestone(
    user: AuthenticatedUserContext,
    milestoneId: string,
    input: UpdateMilestoneInput
  ): Promise<MilestoneResult<Milestone>>;

  completeMilestone(
    user: AuthenticatedUserContext,
    milestoneId: string
  ): Promise<MilestoneResult<Milestone>>;

  reopenMilestone(
    user: AuthenticatedUserContext,
    milestoneId: string
  ): Promise<MilestoneResult<Milestone>>;

  deleteMilestone(
    user: AuthenticatedUserContext,
    milestoneId: string
  ): Promise<MilestoneResult<boolean>>;
}

export function createMilestoneService(
  repository: MilestoneRepository,
  parentAccess: MilestoneParentAccess,
  now: () => string = () => new Date().toISOString()
): MilestoneService {
  async function validateGoal(
    user: AuthenticatedUserContext,
    goalId: string
  ): Promise<MilestoneResult<{ id: string; workspaceId: string }>> {
    try {
      const result = await parentAccess.getGoalForUser(user, goalId);
      if (result.success) {
        return success({ id: result.data.id, workspaceId: result.data.workspaceId });
      }
      if (result.error.code === "GOAL_NOT_FOUND") {
        return failure("MILESTONE_GOAL_NOT_FOUND");
      }
      if (result.error.code === "GOAL_ACCESS_DENIED") {
        return failure("MILESTONE_GOAL_ACCESS_DENIED");
      }
      return failure("MILESTONE_GOAL_INVALID");
    } catch {
      return failure("MILESTONE_PERSISTENCE_ERROR");
    }
  }

  async function validateProject(
    user: AuthenticatedUserContext,
    projectId: string
  ): Promise<MilestoneResult<{ id: string; workspaceId: string }>> {
    try {
      const result = await parentAccess.getProjectForUser(user, projectId);
      if (result.success) {
        return success({ id: result.data.id, workspaceId: result.data.workspaceId });
      }
      if (result.error.code === "PROJECT_NOT_FOUND") {
        return failure("MILESTONE_PROJECT_NOT_FOUND");
      }
      return failure("MILESTONE_PROJECT_ACCESS_DENIED");
    } catch {
      return failure("MILESTONE_PERSISTENCE_ERROR");
    }
  }

  async function resolveMilestone(
    user: AuthenticatedUserContext,
    milestoneId: string
  ): Promise<MilestoneResult<Milestone>> {
    if (!isAuthenticated(user)) return failure("MILESTONE_UNAUTHENTICATED");
    if (!milestoneId?.trim()) return failure("MILESTONE_NOT_FOUND");

    try {
      const milestone = await repository.findMilestoneById(milestoneId);
      if (!milestone) return failure("MILESTONE_NOT_FOUND");

      if (milestone.goalId) {
        const goalResult = await validateGoal(user, milestone.goalId);
        if (!goalResult.success) return goalResult;
      } else if (milestone.projectId) {
        const projectResult = await validateProject(user, milestone.projectId);
        if (!projectResult.success) return projectResult;
      } else {
        const wsId = await parentAccess.getCurrentWorkspaceId(user);
        if (!wsId || milestone.workspaceId !== wsId) {
          return failure("MILESTONE_ACCESS_DENIED");
        }
      }

      return success(milestone);
    } catch {
      return failure("MILESTONE_PERSISTENCE_ERROR");
    }
  }

  return {
    async createMilestone(user, input) {
      if (!isAuthenticated(user)) return failure("MILESTONE_UNAUTHENTICATED");

      const validation = validateCreateMilestoneInput(input);
      if (!validation.valid) {
        return failure(validation.code ?? "MILESTONE_INVALID_INPUT");
      }

      const goalId = input.goalId?.trim() || null;
      const projectId = input.projectId?.trim() || null;

      let workspaceId: string;
      if (goalId) {
        const goalResult = await validateGoal(user, goalId);
        if (!goalResult.success) return goalResult;
        workspaceId = goalResult.data.workspaceId;
      } else if (projectId) {
        const projectResult = await validateProject(user, projectId);
        if (!projectResult.success) return projectResult;
        workspaceId = projectResult.data.workspaceId;
      } else {
        return failure("MILESTONE_INVALID_PARENT");
      }

      try {
        const milestone = await repository.createMilestone({
          workspaceId,
          goalId,
          projectId,
          title: input.title.trim(),
          description: cleanOptional(input.description) ?? null,
          completionCriteria: cleanOptional(input.completionCriteria) ?? null,
          targetDate: cleanOptional(input.targetDate) ?? null
        });
        return success(milestone);
      } catch {
        return failure("MILESTONE_PERSISTENCE_ERROR");
      }
    },

    async getMilestone(user, milestoneId) {
      return resolveMilestone(user, milestoneId);
    },

    async listMilestonesByWorkspace(user) {
      if (!isAuthenticated(user)) return failure("MILESTONE_UNAUTHENTICATED");
      try {
        const wsId = await parentAccess.getCurrentWorkspaceId(user);
        if (!wsId) return failure("MILESTONE_ACCESS_DENIED");
        return success(await repository.listMilestonesByWorkspace(wsId));
      } catch {
        return failure("MILESTONE_PERSISTENCE_ERROR");
      }
    },

    async listMilestonesByGoal(user, goalId) {
      if (!isAuthenticated(user)) return failure("MILESTONE_UNAUTHENTICATED");
      if (!goalId?.trim()) return failure("MILESTONE_GOAL_NOT_FOUND");
      const goalResult = await validateGoal(user, goalId);
      if (!goalResult.success) return goalResult;
      try {
        return success(await repository.listMilestonesByGoal(goalId));
      } catch {
        return failure("MILESTONE_PERSISTENCE_ERROR");
      }
    },

    async listMilestonesByProject(user, projectId) {
      if (!isAuthenticated(user)) return failure("MILESTONE_UNAUTHENTICATED");
      if (!projectId?.trim()) return failure("MILESTONE_PROJECT_NOT_FOUND");
      const projectResult = await validateProject(user, projectId);
      if (!projectResult.success) return projectResult;
      try {
        return success(await repository.listMilestonesByProject(projectId));
      } catch {
        return failure("MILESTONE_PERSISTENCE_ERROR");
      }
    },

    async updateMilestone(user, milestoneId, input) {
      const existing = await resolveMilestone(user, milestoneId);
      if (!existing.success) return existing;

      const validation = validateUpdateMilestoneInput(input);
      if (!validation.valid) {
        return failure(validation.code ?? "MILESTONE_INVALID_INPUT");
      }

      const safeInput: UpdateMilestoneInput = {};
      if (input.title !== undefined) safeInput.title = input.title.trim();
      if (input.description !== undefined) safeInput.description = cleanOptional(input.description);
      if (input.completionCriteria !== undefined) {
        safeInput.completionCriteria = cleanOptional(input.completionCriteria);
      }
      if (input.targetDate !== undefined) safeInput.targetDate = cleanOptional(input.targetDate);

      // Handle parent reassignment (must remain strictly 1 parent: Goal OR Project)
      const parentChanged = input.goalId !== undefined || input.projectId !== undefined;
      if (parentChanged) {
        const nextGoalId =
          input.goalId !== undefined
            ? input.goalId?.trim() || null
            : input.projectId
              ? null
              : existing.data.goalId;
        const nextProjectId =
          input.projectId !== undefined
            ? input.projectId?.trim() || null
            : input.goalId
              ? null
              : existing.data.projectId;

        if ((nextGoalId && nextProjectId) || (!nextGoalId && !nextProjectId)) {
          return failure("MILESTONE_INVALID_PARENT");
        }
        if (nextGoalId) {
          const g = await validateGoal(user, nextGoalId);
          if (!g.success) return g;
        } else if (nextProjectId) {
          const pr = await validateProject(user, nextProjectId);
          if (!pr.success) return pr;
        }
        safeInput.goalId = nextGoalId;
        safeInput.projectId = nextProjectId;
      }

      try {
        const updated = await repository.updateMilestone(milestoneId, safeInput);
        return success(updated);
      } catch {
        return failure("MILESTONE_PERSISTENCE_ERROR");
      }
    },

    async completeMilestone(user, milestoneId) {
      const existing = await resolveMilestone(user, milestoneId);
      if (!existing.success) return existing;
      if (existing.data.status === "COMPLETED") {
        return failure("MILESTONE_ALREADY_COMPLETED");
      }

      try {
        const completed = await repository.completeMilestone(milestoneId, now());
        return success(completed);
      } catch {
        return failure("MILESTONE_PERSISTENCE_ERROR");
      }
    },

    async reopenMilestone(user, milestoneId) {
      const existing = await resolveMilestone(user, milestoneId);
      if (!existing.success) return existing;
      if (existing.data.status !== "COMPLETED") {
        return failure("MILESTONE_NOT_COMPLETED");
      }

      try {
        const reopened = await repository.reopenMilestone(milestoneId);
        return success(reopened);
      } catch {
        return failure("MILESTONE_PERSISTENCE_ERROR");
      }
    },

    async deleteMilestone(user, milestoneId) {
      const existing = await resolveMilestone(user, milestoneId);
      if (!existing.success) return existing;
      try {
        return success(await repository.deleteMilestone(milestoneId));
      } catch {
        return failure("MILESTONE_PERSISTENCE_ERROR");
      }
    }
  };
}
