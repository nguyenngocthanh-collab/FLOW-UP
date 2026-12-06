import type {
  AuthenticatedUserContext,
  Milestone,
  UpdateMilestoneInput
} from "./milestone.types";

export interface MilestoneRepository {
  createMilestone(input: {
    workspaceId: string;
    goalId: string | null;
    projectId: string | null;
    title: string;
    description: string | null;
    completionCriteria: string | null;
    targetDate: string | null;
  }): Promise<Milestone>;

  findMilestoneById(milestoneId: string): Promise<Milestone | null>;
  listMilestonesByWorkspace(workspaceId: string): Promise<Milestone[]>;
  listMilestonesByGoal(goalId: string): Promise<Milestone[]>;
  listMilestonesByProject(projectId: string): Promise<Milestone[]>;

  updateMilestone(
    milestoneId: string,
    input: UpdateMilestoneInput
  ): Promise<Milestone>;

  completeMilestone(
    milestoneId: string,
    completedAt: string
  ): Promise<Milestone>;

  reopenMilestone(milestoneId: string): Promise<Milestone>;

  deleteMilestone(milestoneId: string): Promise<boolean>;
}

/**
 * B02/B03 parent access adapter for Milestones.
 */
export interface MilestoneParentAccess {
  getCurrentWorkspaceId(user: AuthenticatedUserContext): Promise<string | null>;

  getGoalForUser(
    user: AuthenticatedUserContext,
    goalId: string
  ): Promise<
    | { success: true; data: { id: string; workspaceId: string; status?: string; archivedAt?: string | null } }
    | { success: false; error: { code: string; message: string } }
  >;

  getProjectForUser(
    user: AuthenticatedUserContext,
    projectId: string
  ): Promise<
    | { success: true; data: { id: string; workspaceId: string; status?: string; archivedAt?: string | null } }
    | { success: false; error: { code: string; message: string } }
  >;
}
