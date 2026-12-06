import type { AuthenticatedUserContext } from "../auth/auth.types";

export type { AuthenticatedUserContext };

export type ProjectStatus = "ACTIVE" | "ON_HOLD" | "COMPLETED" | "CANCELLED" | "ARCHIVED";

export interface Workspace {
  id: string;
  userId: string;
  name: string;
  createdAt: string;
  updatedAt: string;
}

export interface Project {
  id: string;
  workspaceId: string;
  goalId: string | null;
  name: string;
  description: string | null;
  status: ProjectStatus;
  startDate: string | null;
  deadline: string | null;
  createdAt: string;
  updatedAt: string;
  archivedAt: string | null;
}

export interface CreateProjectInput {
  name: string;
  description?: string | null;
  goalId?: string | null;
  status?: ProjectStatus;
  startDate?: string | null;
  deadline?: string | null;
}

export interface UpdateProjectInput {
  name?: string;
  description?: string | null;
  goalId?: string | null;
  status?: ProjectStatus;
  startDate?: string | null;
  deadline?: string | null;
  archivedAt?: string | null;
}

export interface ListProjectsFilter {
  goalId?: string | null;
  status?: ProjectStatus;
  includeArchived?: boolean;
}

export interface WorkspaceGoalSummary {
  goalCount: number;
}

export interface ProjectSummary {
  project: Project;
}

export interface WorkspaceOverview {
  workspace: Workspace;
  projects: Project[];
  goalSummary: WorkspaceGoalSummary | null;
}

export interface ProjectOverview {
  project: Project;
  goalSummary: { goalId: string | null } | null;
}

export type WorkspaceErrorCode =
  | "WORKSPACE_NOT_FOUND"
  | "WORKSPACE_ALREADY_EXISTS"
  | "WORKSPACE_ACCESS_DENIED"
  | "WORKSPACE_INITIALIZATION_FAILED"
  | "WORKSPACE_INVALID_OWNER"
  | "WORKSPACE_INVALID_NAME"
  | "PROJECT_NOT_FOUND"
  | "PROJECT_ACCESS_DENIED"
  | "PROJECT_INVALID_NAME"
  | "PROJECT_INVALID_INPUT"
  | "PROJECT_INVALID_GOAL"
  | "PROJECT_CREATION_FAILED"
  | "PROJECT_UPDATE_FAILED"
  | "WORKSPACE_PROVIDER_ERROR"
  | "WORKSPACE_UNKNOWN_ERROR"
  | "WORKSPACE_UNAUTHENTICATED";

export interface WorkspaceError {
  code: WorkspaceErrorCode;
  message: string;
}

export type WorkspaceResult<T> =
  | { success: true; data: T }
  | { success: false; error: WorkspaceError };

export interface WorkspaceService {
  listWorkspaces(user: AuthenticatedUserContext): Promise<WorkspaceResult<Workspace[]>>;
  createWorkspace(user: AuthenticatedUserContext, name: string): Promise<WorkspaceResult<Workspace>>;
  deleteWorkspace(user: AuthenticatedUserContext, workspaceId: string): Promise<WorkspaceResult<boolean>>;
  initializePersonalWorkspace(
    user: AuthenticatedUserContext
  ): Promise<WorkspaceResult<Workspace>>;

  getCurrentWorkspace(
    user: AuthenticatedUserContext
  ): Promise<WorkspaceResult<Workspace>>;

  getWorkspaceOverview(
    user: AuthenticatedUserContext
  ): Promise<WorkspaceResult<WorkspaceOverview>>;

  createProject(
    user: AuthenticatedUserContext,
    input: CreateProjectInput
  ): Promise<WorkspaceResult<Project>>;

  getProject(
    user: AuthenticatedUserContext,
    projectId: string
  ): Promise<WorkspaceResult<Project>>;

  listProjects(
    user: AuthenticatedUserContext,
    filter?: ListProjectsFilter
  ): Promise<WorkspaceResult<Project[]>>;

  updateProject(
    user: AuthenticatedUserContext,
    projectId: string,
    input: UpdateProjectInput
  ): Promise<WorkspaceResult<Project>>;

  archiveProject(
    user: AuthenticatedUserContext,
    projectId: string
  ): Promise<WorkspaceResult<Project>>;

  deleteProject(
    user: AuthenticatedUserContext,
    projectId: string
  ): Promise<WorkspaceResult<boolean>>;

  getProjectOverview(
    user: AuthenticatedUserContext,
    projectId: string
  ): Promise<WorkspaceResult<ProjectOverview>>;

  validateWorkspaceOwnership(
    user: AuthenticatedUserContext,
    workspaceId: string
  ): Promise<WorkspaceResult<boolean>>;

  validateProjectOwnership(
    user: AuthenticatedUserContext,
    projectId: string
  ): Promise<WorkspaceResult<boolean>>;
}
