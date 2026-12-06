import { describe, expect, it, vi } from "vitest";
import { createGoalService } from "../../src/modules/goal/goal.service";
import type {
  GoalRepository,
  GoalWorkspaceAccess
} from "../../src/modules/goal/goal.repository";
import type { Goal } from "../../src/modules/goal/goal.types";

const user = {
  userId: "user-1",
  email: "user@example.com",
  isAuthenticated: true as const
};

const goal: Goal = {
  id: "goal-1",
  workspaceId: "workspace-1",
  title: "Complete FLOW-UP MVP",
  description: null,
  category: null,
  successCriteria: null,
  targetDate: null,
  status: "ACTIVE",
  priorityTier: "TIER_1",
  timeAllocationWeight: null,
  createdAt: "2026-11-17T00:00:00.000Z",
  updatedAt: "2026-11-17T00:00:00.000Z",
  archivedAt: null
};

function makeRepository(): GoalRepository {
  return {
    createGoal: vi.fn(async (_workspaceId, input) => ({
      ...goal,
      ...input,
      id: "goal-created",
      workspaceId: "workspace-1",
      title: input.title,
      description: input.description ?? null,
      category: input.category ?? null,
      successCriteria: input.successCriteria ?? null,
      targetDate: input.targetDate ?? null,
      status: input.status ?? "ACTIVE",
      priorityTier: input.priorityTier ?? "TIER_1",
      timeAllocationWeight: input.timeAllocationWeight ?? null
    })),
    findGoalById: vi.fn(async (id) => (id === "goal-1" ? goal : null)),
    listGoalsByWorkspaceId: vi.fn(async () => [goal]),
    updateGoal: vi.fn(async (_id, input) => ({
      ...goal,
      ...input,
      title: input.title ?? goal.title,
      description: input.description === undefined ? goal.description : input.description,
      targetDate: input.targetDate === undefined ? goal.targetDate : input.targetDate
    })),
    deleteGoal: vi.fn(async () => true)
  };
}

function makeWorkspaceAccess(): GoalWorkspaceAccess {
  return {
    getCurrentWorkspaceId: vi.fn(async () => "workspace-1")
  };
}

describe("B03 Goal service", () => {
  it("creates an independent top-level Goal in the authenticated Workspace", async () => {
    const repository = makeRepository();
    const service = createGoalService(repository, makeWorkspaceAccess());

    const result = await service.createGoal(user, {
      title: "  Complete FLOW-UP MVP  ",
      priorityTier: "TIER_2",
      timeAllocationWeight: 40,
      category: "Startup"
    });

    expect(result.success).toBe(true);
    expect(repository.createGoal).toHaveBeenCalledWith("workspace-1", {
      title: "Complete FLOW-UP MVP",
      description: null,
      category: "Startup",
      successCriteria: null,
      targetDate: null,
      status: "ACTIVE",
      priorityTier: "TIER_2",
      timeAllocationWeight: 40
    });
  });

  it("rejects attempts to nest Goals inside another Goal or Project", async () => {
    const repository = makeRepository();
    const service = createGoalService(repository, makeWorkspaceAccess());

    const nestedGoal = await service.createGoal(user, {
      title: "Child goal",
      parentGoalId: "goal-1"
    } as never);
    expect(nestedGoal).toMatchObject({
      success: false,
      error: { code: "GOAL_INVALID_HIERARCHY" }
    });

    const underProject = await service.createGoal(user, {
      title: "Project goal",
      projectId: "project-1"
    } as never);
    expect(underProject).toMatchObject({
      success: false,
      error: { code: "GOAL_INVALID_HIERARCHY" }
    });
  });

  it("rejects an invalid title", async () => {
    const repository = makeRepository();
    const service = createGoalService(repository, makeWorkspaceAccess());

    const result = await service.createGoal(user, { title: " " });

    expect(result).toMatchObject({
      success: false,
      error: { code: "GOAL_INVALID_TITLE" }
    });
    expect(repository.createGoal).not.toHaveBeenCalled();
  });

  it("rejects access to a Goal outside the current Workspace", async () => {
    const repository = makeRepository();
    repository.findGoalById = vi.fn(async () => ({
      ...goal,
      workspaceId: "workspace-other"
    }));
    const service = createGoalService(repository, makeWorkspaceAccess());

    const result = await service.getGoal(user, "goal-other");

    expect(result).toMatchObject({
      success: false,
      error: { code: "GOAL_ACCESS_DENIED" }
    });
  });

  it("rejects unauthenticated requests", async () => {
    const service = createGoalService(makeRepository(), makeWorkspaceAccess());

    const result = await service.listGoals({
      userId: "",
      email: null,
      isAuthenticated: true
    });

    expect(result).toMatchObject({
      success: false,
      error: { code: "GOAL_UNAUTHENTICATED" }
    });
  });
});
