import type { WorkspaceError, WorkspaceErrorCode } from "./workspace.types";

const ERROR_MESSAGES: Record<WorkspaceErrorCode, string> = {
  WORKSPACE_NOT_FOUND: "Workspace not found.",
  WORKSPACE_ALREADY_EXISTS: "Workspace already exists.",
  WORKSPACE_ACCESS_DENIED: "You do not have access to this Workspace.",
  WORKSPACE_INITIALIZATION_FAILED: "Could not initialize Workspace.",
  WORKSPACE_INVALID_OWNER: "Workspace owner identity is invalid.",
  WORKSPACE_INVALID_NAME: "Workspace name is required and must be 80 characters or fewer.",
  PROJECT_NOT_FOUND: "Project not found.",
  PROJECT_ACCESS_DENIED: "You do not have access to this Project.",
  PROJECT_INVALID_NAME: "Project name is required and must be 120 characters or fewer.",
  PROJECT_INVALID_INPUT: "Project input is invalid.",
  PROJECT_INVALID_GOAL: "The referenced Goal does not exist in this workspace.",
  PROJECT_CREATION_FAILED: "Could not create Project.",
  PROJECT_UPDATE_FAILED: "Could not update Project.",
  WORKSPACE_PROVIDER_ERROR: "Storage error while accessing Workspace or Project.",
  WORKSPACE_UNKNOWN_ERROR: "An unexpected error occurred.",
  WORKSPACE_UNAUTHENTICATED: "Authentication is required."
};

export function createWorkspaceError(code: WorkspaceErrorCode): WorkspaceError {
  return { code, message: ERROR_MESSAGES[code] };
}
