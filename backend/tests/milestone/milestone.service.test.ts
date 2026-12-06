import { describe, expect, it, vi } from "vitest";
import { createMilestoneService } from "../../src/modules/milestone/milestone.service";
import type {
  MilestoneParentAccess,
  MilestoneRepository
} from "../../src/modules/milestone/milestone.repository";
import type { Milestone } from "../../src/modules/milestone/milestone.types";

const user = {
  userId: "user-1",
  email: "user@example.com",
  isAuthenticated: true as const
};

const milestone: Milestone = {
  id: "milestone-1",
  workspaceId: "workspace-1",
  goalId: "goal-1",
  projectId: null,
  title: "Reach Reading Band 6.0",
  description: null,
  completionCriteria: null,
  targetDate: null,
  status: "PENDING",
  createdAt: "2026-11-17T00:00:00.000Z",
  updatedAt: "2026-11-17T00:00:00.000Z",
  completedAt: null
};

function makeRepository(): MilestoneRepository {
  return {
    createMilestone: vi.fn(async (input) => ({
      ...milestone,
      ...input,
      id: "milestone-created"
    })),
    findMilestoneById: vi.fn(async (id) => (id === milestone.id ? milestone : null)),
    listMilestonesByWorkspace: vi.fn(async () => [milestone]),
    listMilestonesByGoal: vi.fn(async () => [milestone]),
    listMilestonesByProject: vi.fn(async () => []),
    updateMilestone: vi.fn(async (_id, input) => ({
      ...milestone,
      ...input,
      title: input.title ?? milestone.title,
      description:
        input.description === undefined ? milestone.description : input.description,
      targetDate:
        input.targetDate === undefined ? milestone.targetDate : input.targetDate
    })),
    completeMilestone: vi.fn(async (_id, completedAt) => ({
      ...milestone,
      status: "COMPLETED" as const,
      completedAt,
      updatedAt: completedAt
    })),
    reopenMilestone: vi.fn(async () => ({
      ...milestone,
      status: "PENDING" as const,
      completedAt: null
    })),
    deleteMilestone: vi.fn(async () => true)
  };
}

function makeParentAccess(): MilestoneParentAccess {
  return {
    getCurrentWorkspaceId: vi.fn(async () => "workspace-1"),
    getGoalForUser: vi.fn(async () => ({
      success: true as const,
      data: { id: "goal-1", workspaceId: "workspace-1", status: "ACTIVE", archivedAt: null }
    })),
    getProjectForUser: vi.fn(async () => ({
      success: true as const,
      data: { id: "project-1", workspaceId: "workspace-1", status: "ACTIVE", archivedAt: null }
    }))
  };
}

describe("B04 Milestone service", () => {
  it("creates a Milestone after validating its owning Goal", async () => {
    const repository = makeRepository();
    const parentAccess = makeParentAccess();
    const service = createMilestoneService(repository, parentAccess);

    const result = await service.createMilestone(user, {
      goalId: "goal-1",
      title: "  Reach Reading Band 6.0  "
    });

    expect(result.success).toBe(true);
    expect(parentAccess.getGoalForUser).toHaveBeenCalledWith(user, "goal-1");
    expect(repository.createMilestone).toHaveBeenCalledWith({
      workspaceId: "workspace-1",
      goalId: "goal-1",
      projectId: null,
      title: "Reach Reading Band 6.0",
      description: null,
      completionCriteria: null,
      targetDate: null
    });
  });

  it("creates a Milestone under a Project", async () => {
    const repository = makeRepository();
    const parentAccess = makeParentAccess();
    const service = createMilestoneService(repository, parentAccess);

    const result = await service.createMilestone(user, {
      projectId: "project-1",
      title: "MVP deployed",
      completionCriteria: "Live URL responds 200"
    });

    expect(result.success).toBe(true);
    expect(parentAccess.getProjectForUser).toHaveBeenCalledWith(user, "project-1");
    expect(repository.createMilestone).toHaveBeenCalledWith({
      workspaceId: "workspace-1",
      goalId: null,
      projectId: "project-1",
      title: "MVP deployed",
      description: null,
      completionCriteria: "Live URL responds 200",
      targetDate: null
    });
  });

  it("rejects creating a Milestone with both Goal and Project or with neither", async () => {
    const repository = makeRepository();
    const service = createMilestoneService(repository, makeParentAccess());

    const both = await service.createMilestone(user, {
      goalId: "goal-1",
      projectId: "project-1",
      title: "Invalid dual parent"
    });
    expect(both).toMatchObject({ success: false, error: { code: "MILESTONE_INVALID_PARENT" } });

    const neither = await service.createMilestone(user, {
      title: "Orphan milestone"
    });
    expect(neither).toMatchObject({ success: false, error: { code: "MILESTONE_INVALID_PARENT" } });
  });

  it("rejects creation when the Goal does not exist", async () => {
    const parentAccess = makeParentAccess();
    parentAccess.getGoalForUser = vi.fn(async () => ({
      success: false as const,
      error: { code: "GOAL_NOT_FOUND", message: "Not found" }
    }));
    const repository = makeRepository();
    const service = createMilestoneService(repository, parentAccess);

    const result = await service.createMilestone(user, {
      goalId: "missing-goal",
      title: "Milestone"
    });

    expect(result).toMatchObject({
      success: false,
      error: { code: "MILESTONE_GOAL_NOT_FOUND" }
    });
    expect(repository.createMilestone).not.toHaveBeenCalled();
  });

  it("completes and reopens a Milestone", async () => {
    const repository = makeRepository();
    const service = createMilestoneService(
      repository,
      makeParentAccess(),
      () => "2026-11-17T10:00:00.000Z"
    );

    const result = await service.completeMilestone(user, "milestone-1");
    expect(result).toMatchObject({
      success: true,
      data: { status: "COMPLETED", completedAt: "2026-11-17T10:00:00.000Z" }
    });

    repository.findMilestoneById = vi.fn(async () => ({
      ...milestone,
      status: "COMPLETED" as const,
      completedAt: "2026-11-17T10:00:00.000Z"
    }));
    const reopened = await service.reopenMilestone(user, "milestone-1");
    expect(reopened).toMatchObject({
      success: true,
      data: { status: "PENDING", completedAt: null }
    });
  });

  it("rejects unauthenticated access", async () => {
    const service = createMilestoneService(makeRepository(), makeParentAccess());

    const result = await service.listMilestonesByGoal(
      { userId: "", email: null, isAuthenticated: true },
      "goal-1"
    );

    expect(result).toMatchObject({
      success: false,
      error: { code: "MILESTONE_UNAUTHENTICATED" }
    });
  });
});
