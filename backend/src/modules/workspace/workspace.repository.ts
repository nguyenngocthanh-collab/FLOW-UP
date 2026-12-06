import type {
  CreateProjectInput,
  ListProjectsFilter,
  Project,
  UpdateProjectInput,
  Workspace
} from "./workspace.types";

/**
 * D01 persistence boundary.
 */
export interface WorkspaceRepository {
  getOrCreatePersonalWorkspace(userId: string): Promise<Workspace>;
  findWorkspaceByUserId(userId: string): Promise<Workspace | null>;
  findWorkspaceById(workspaceId: string): Promise<Workspace | null>;
  listWorkspacesByUserId(userId: string): Promise<Workspace[]>;
  createWorkspace(userId: string, name: string): Promise<Workspace>;
  deleteWorkspace(workspaceId: string, userId: string): Promise<boolean>;

  createProject(
    workspaceId: string,
    input: CreateProjectInput
  ): Promise<Project>;

  findProjectById(projectId: string): Promise<Project | null>;
  listProjectsByWorkspaceId(
    workspaceId: string,
    filter?: ListProjectsFilter
  ): Promise<Project[]>;

  updateProject(
    projectId: string,
    input: UpdateProjectInput
  ): Promise<Project>;

  deleteProject(projectId: string): Promise<boolean>;
}

/**
 * B03 read-only boundary for Workspace overview & Project -> Goal verification.
 */
export interface GoalSummaryReader {
  getGoalCount(workspaceId: string): Promise<number>;
  validateGoalInWorkspace(workspaceId: string, goalId: string): Promise<boolean>;
}
