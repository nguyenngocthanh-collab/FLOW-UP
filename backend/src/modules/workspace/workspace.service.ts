import { createWorkspaceError } from "./workspace.errors";
import type { GoalSummaryReader, WorkspaceRepository } from "./workspace.repository";
import type {
  AuthenticatedUserContext,
  CreateProjectInput,
  ListProjectsFilter,
  Project,
  ProjectOverview,
  UpdateProjectInput,
  Workspace,
  WorkspaceOverview,
  WorkspaceResult,
  WorkspaceService
} from "./workspace.types";
import {
  validateCreateProjectInput,
  validateUpdateProjectInput
} from "./workspace.validation";

function success<T>(data: T): WorkspaceResult<T> {
  return { success: true, data };
}

function failure<T>(
  code: Parameters<typeof createWorkspaceError>[0]
): WorkspaceResult<T> {
  return { success: false, error: createWorkspaceError(code) };
}

function isTrustedUser(
  user: AuthenticatedUserContext | null | undefined
): user is AuthenticatedUserContext {
  return Boolean(
    user &&
      user.isAuthenticated === true &&
      typeof user.userId === "string" &&
      user.userId.trim().length > 0
  );
}

function normalizePersistenceError<T>(
  error: unknown,
  fallback: Parameters<typeof createWorkspaceError>[0]
): WorkspaceResult<T> {
  const message =
    typeof error === "object" && error !== null && "message" in error
      ? String((error as { message: unknown }).message).toLowerCase()
      : "";

  if (message.includes("unique") || message.includes("duplicate")) {
    return failure("WORKSPACE_ALREADY_EXISTS");
  }

  return failure(fallback);
}

function logPersistenceDiagnostic(
  operation: string,
  repositoryMethod: string,
  error: unknown
): void {
  const err = error instanceof Error ? error : new Error(String(error));
  // Keep persistence details in backend logs only. Never include user input,
  // identifiers, credentials, or the exception in the API response.
  console.error("[workspace.persistence]", JSON.stringify({
    operation,
    repositoryMethod,
    errorClass: err.name,
    errorMessage: err.message,
    stack: err.stack
  }));
}

function cleanOptional(value: string | null | undefined): string | null | undefined {
  if (value === undefined) return undefined;
  if (value === null) return null;
  const trimmed = value.trim();
  return trimmed ? trimmed : null;
}

export function createWorkspaceService(
  repository: WorkspaceRepository,
  goalReader?: GoalSummaryReader
): WorkspaceService {
  async function resolveWorkspace(
    user: AuthenticatedUserContext
  ): Promise<WorkspaceResult<Workspace>> {
    if (!isTrustedUser(user)) return failure("WORKSPACE_UNAUTHENTICATED");

    try {
      const workspace = user.workspaceId
        ? await repository.findWorkspaceById(user.workspaceId)
        : await repository.findWorkspaceByUserId(user.userId);
      if (workspace && workspace.userId !== user.userId) {
        return failure("WORKSPACE_ACCESS_DENIED");
      }
      return workspace ? success(workspace) : failure("WORKSPACE_NOT_FOUND");
    } catch (error) {
      logPersistenceDiagnostic(
        "resolveWorkspace",
        user.workspaceId ? "repository.findWorkspaceById" : "repository.findWorkspaceByUserId",
        error
      );
      return normalizePersistenceError(error, "WORKSPACE_PROVIDER_ERROR");
    }
  }

  async function resolveOwnedProject(
    user: AuthenticatedUserContext,
    projectId: string
  ): Promise<WorkspaceResult<Project>> {
    if (!isTrustedUser(user)) return failure("WORKSPACE_UNAUTHENTICATED");
    if (!projectId || !projectId.trim()) return failure("PROJECT_NOT_FOUND");

    let repositoryMethod = "repository.findProjectById";
    try {
      const project = await repository.findProjectById(projectId);
      if (!project) return failure("PROJECT_NOT_FOUND");

      repositoryMethod = user.workspaceId
        ? "repository.findWorkspaceById"
        : "repository.findWorkspaceByUserId";
      const workspace = user.workspaceId
        ? await repository.findWorkspaceById(user.workspaceId)
        : await repository.findWorkspaceByUserId(user.userId);
      if (!workspace) return failure("WORKSPACE_NOT_FOUND");
      if (workspace.userId !== user.userId) return failure("WORKSPACE_ACCESS_DENIED");

      if (project.workspaceId !== workspace.id) {
        return failure("PROJECT_ACCESS_DENIED");
      }

      return success(project);
    } catch (error) {
      logPersistenceDiagnostic("resolveOwnedProject", repositoryMethod, error);
      return normalizePersistenceError(error, "WORKSPACE_PROVIDER_ERROR");
    }
  }

  async function validateGoalPlacement(
    workspaceId: string,
    goalId: string | null | undefined
  ): Promise<boolean> {
    if (!goalId) return true;
    if (!goalReader) return true;
    return goalReader.validateGoalInWorkspace(workspaceId, goalId);
  }

  return {
    async listWorkspaces(user) {
      if (!isTrustedUser(user)) return failure("WORKSPACE_UNAUTHENTICATED");
      try {
        return success(await repository.listWorkspacesByUserId(user.userId));
      } catch (error) {
        return normalizePersistenceError(error, "WORKSPACE_PROVIDER_ERROR");
      }
    },

    async createWorkspace(user, name) {
      if (!isTrustedUser(user)) return failure("WORKSPACE_UNAUTHENTICATED");
      const normalizedName = typeof name === "string" ? name.trim() : "";
      if (!normalizedName || normalizedName.length > 80) {
        return failure("WORKSPACE_INVALID_NAME");
      }
      try {
        return success(await repository.createWorkspace(user.userId, normalizedName));
      } catch (error) {
        return normalizePersistenceError(error, "WORKSPACE_PROVIDER_ERROR");
      }
    },

    async deleteWorkspace(user, workspaceId) {
      if (!isTrustedUser(user)) return failure("WORKSPACE_UNAUTHENTICATED");
      if (!workspaceId?.trim()) return failure("WORKSPACE_NOT_FOUND");
      try {
        const workspace = await repository.findWorkspaceById(workspaceId);
        if (!workspace) return failure("WORKSPACE_NOT_FOUND");
        if (workspace.userId !== user.userId) return failure("WORKSPACE_ACCESS_DENIED");
        return success(await repository.deleteWorkspace(workspaceId, user.userId));
      } catch (error) {
        return normalizePersistenceError(error, "WORKSPACE_PROVIDER_ERROR");
      }
    },

    async initializePersonalWorkspace(user) {
      if (!isTrustedUser(user)) return failure("WORKSPACE_UNAUTHENTICATED");

      try {
        const workspace = await repository.getOrCreatePersonalWorkspace(user.userId);
        if (workspace.userId !== user.userId) {
          return failure("WORKSPACE_INVALID_OWNER");
        }
        return success(workspace);
      } catch (error) {
        return normalizePersistenceError(error, "WORKSPACE_INITIALIZATION_FAILED");
      }
    },

    async getCurrentWorkspace(user) {
      return resolveWorkspace(user);
    },

    async getWorkspaceOverview(user): Promise<WorkspaceResult<WorkspaceOverview>> {
      const workspaceResult = await resolveWorkspace(user);
      if (!workspaceResult.success) return workspaceResult;

      let repositoryMethod = "repository.listProjectsByWorkspaceId";
      try {
        const projects = await repository.listProjectsByWorkspaceId(
          workspaceResult.data.id
        );

        let goalSummary: WorkspaceOverview["goalSummary"] = null;
        if (goalReader) {
          repositoryMethod = "goalReader.getGoalCount";
          goalSummary = {
            goalCount: await goalReader.getGoalCount(workspaceResult.data.id)
          };
        }

        return success({
          workspace: workspaceResult.data,
          projects,
          goalSummary
        });
      } catch (error) {
        logPersistenceDiagnostic("getWorkspaceOverview", repositoryMethod, error);
        return normalizePersistenceError(error, "WORKSPACE_PROVIDER_ERROR");
      }
    },

    async createProject(user, input: CreateProjectInput) {
      if (!isTrustedUser(user)) return failure("WORKSPACE_UNAUTHENTICATED");

      const validation = validateCreateProjectInput(input);
      if (!validation.valid) {
        return failure(validation.code ?? "PROJECT_INVALID_INPUT");
      }

      const workspaceResult = await resolveWorkspace(user);
      if (!workspaceResult.success) return workspaceResult;

      const goalId = input.goalId?.trim() ? input.goalId.trim() : null;
      const validGoal = await validateGoalPlacement(workspaceResult.data.id, goalId);
      if (!validGoal) {
        return failure("PROJECT_INVALID_GOAL");
      }

      try {
        const project = await repository.createProject(workspaceResult.data.id, {
          name: input.name.trim(),
          description: cleanOptional(input.description) ?? null,
          goalId,
          status: input.status ?? "ACTIVE",
          startDate: cleanOptional(input.startDate) ?? null,
          deadline: cleanOptional(input.deadline) ?? null
        });

        if (project.workspaceId !== workspaceResult.data.id) {
          return failure("WORKSPACE_PROVIDER_ERROR");
        }

        return success(project);
      } catch (error) {
        return normalizePersistenceError(error, "PROJECT_CREATION_FAILED");
      }
    },

    async getProject(user, projectId) {
      return resolveOwnedProject(user, projectId);
    },

    async listProjects(user, filter: ListProjectsFilter = {}) {
      const workspaceResult = await resolveWorkspace(user);
      if (!workspaceResult.success) return workspaceResult;

      try {
        const projects = await repository.listProjectsByWorkspaceId(
          workspaceResult.data.id,
          filter
        );

        return success(
          [...projects].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
        );
      } catch (error) {
        return normalizePersistenceError(error, "WORKSPACE_PROVIDER_ERROR");
      }
    },

    async updateProject(user, projectId, input: UpdateProjectInput) {
      const ownedProject = await resolveOwnedProject(user, projectId);
      if (!ownedProject.success) return ownedProject;

      const validation = validateUpdateProjectInput(input);
      if (!validation.valid) {
        return failure(validation.code ?? "PROJECT_INVALID_INPUT");
      }

      if (input.goalId !== undefined && input.goalId !== null) {
        const validGoal = await validateGoalPlacement(
          ownedProject.data.workspaceId,
          input.goalId.trim()
        );
        if (!validGoal) {
          return failure("PROJECT_INVALID_GOAL");
        }
      }

      const nextStart =
        input.startDate !== undefined
          ? cleanOptional(input.startDate) ?? null
          : ownedProject.data.startDate;
      const nextDeadline =
        input.deadline !== undefined
          ? cleanOptional(input.deadline) ?? null
          : ownedProject.data.deadline;
      if (nextStart && nextDeadline && Date.parse(nextDeadline) < Date.parse(nextStart)) {
        return failure("PROJECT_INVALID_INPUT");
      }

      const safeInput: UpdateProjectInput = {};
      if (input.name !== undefined) safeInput.name = input.name.trim();
      if (input.description !== undefined) safeInput.description = cleanOptional(input.description);
      if (input.goalId !== undefined) safeInput.goalId = cleanOptional(input.goalId);
      if (input.startDate !== undefined) safeInput.startDate = cleanOptional(input.startDate);
      if (input.deadline !== undefined) safeInput.deadline = cleanOptional(input.deadline);
      if (input.status !== undefined) {
        safeInput.status = input.status;
        if (input.status === "ARCHIVED" && !ownedProject.data.archivedAt) {
          safeInput.archivedAt = new Date().toISOString();
        } else if (input.status !== "ARCHIVED" && ownedProject.data.archivedAt) {
          safeInput.archivedAt = null;
        }
      }

      try {
        const updated = await repository.updateProject(projectId, safeInput);

        if (
          updated.id !== ownedProject.data.id ||
          updated.workspaceId !== ownedProject.data.workspaceId
        ) {
          return failure("PROJECT_UPDATE_FAILED");
        }

        return success(updated);
      } catch (error) {
        return normalizePersistenceError(error, "PROJECT_UPDATE_FAILED");
      }
    },

    async archiveProject(user, projectId) {
      const ownedProject = await resolveOwnedProject(user, projectId);
      if (!ownedProject.success) return ownedProject;
      try {
        const updated = await repository.updateProject(projectId, {
          status: "ARCHIVED",
          archivedAt: new Date().toISOString()
        });
        return success(updated);
      } catch (error) {
        return normalizePersistenceError(error, "PROJECT_UPDATE_FAILED");
      }
    },

    async deleteProject(user, projectId) {
      const ownedProject = await resolveOwnedProject(user, projectId);
      if (!ownedProject.success) return ownedProject;
      try {
        const deleted = await repository.deleteProject(projectId);
        return success(deleted);
      } catch (error) {
        return normalizePersistenceError(error, "WORKSPACE_PROVIDER_ERROR");
      }
    },

    async getProjectOverview(user, projectId): Promise<WorkspaceResult<ProjectOverview>> {
      const projectResult = await resolveOwnedProject(user, projectId);
      if (!projectResult.success) return projectResult;

      return success({
        project: projectResult.data,
        goalSummary: { goalId: projectResult.data.goalId }
      });
    },

    async validateWorkspaceOwnership(user, workspaceId) {
      if (!isTrustedUser(user)) return failure("WORKSPACE_UNAUTHENTICATED");

      const workspaceResult = await resolveWorkspace(user);
      if (!workspaceResult.success) return workspaceResult;

      if (workspaceResult.data.id !== workspaceId) {
        return failure("WORKSPACE_ACCESS_DENIED");
      }

      return success(true);
    },

    async validateProjectOwnership(user, projectId) {
      const result = await resolveOwnedProject(user, projectId);
      if (!result.success) return result;
      return success(true);
    }
  };
}
