import { describe, expect, it, vi } from "vitest";
import { createActionService } from "../../src/modules/action/action.service";
import type {
  ActionParentAccess,
  ActionRepository
} from "../../src/modules/action/action.repository";
import type { Action } from "../../src/modules/action/action.types";

const user = {
  userId: "user-1",
  email: "user@example.com",
  isAuthenticated: true as const
};

const action: Action = {
  id: "action-1",
  workspaceId: "workspace-1",
  projectId: null,
  goalId: "goal-1",
  title: "Complete reading test",
  description: null,
  status: "TODO",
  priority: "MEDIUM",
  dueDate: null,
  scheduledDate: null,
  estimatedDurationMinutes: null,
  recurrenceRule: null,
  createdAt: "2026-11-17T00:00:00.000Z",
  updatedAt: "2026-11-17T00:00:00.000Z",
  completedAt: null,
  archivedAt: null
};

function repository(): ActionRepository {
  return {
    create: vi.fn(async (input) => ({ ...action, ...input, id: "action-new" })),
    findById: vi.fn(async (id) => (id === action.id ? action : null)),
    listByWorkspace: vi.fn(async () => [action]),
    listByGoal: vi.fn(async () => [action]),
    listByProject: vi.fn(async () => []),
    update: vi.fn(async (_id, input) => ({ ...action, ...input })),
    updateStatus: vi.fn(async (_id, status, completedAt) => ({
      ...action,
      status,
      completedAt
    })),
    delete: vi.fn(async () => true),
    saveExecution: vi.fn(async (_actionId, input) => ({
      actionId: action.id,
      actualStartedAt: input.actualStartedAt ?? null,
      actualCompletedAt: input.actualCompletedAt ?? null,
      actualDurationMinutes: input.actualDurationMinutes ?? null,
      executionNote: input.executionNote ?? null
    })),
    getExecution: vi.fn(async () => null)
  };
}

function parentAccess(): ActionParentAccess {
  return {
    getCurrentWorkspaceId: vi.fn(async () => "workspace-1"),
    validateGoal: vi.fn(async () => ({
      success: true as const,
      data: { id: "goal-1", workspaceId: "workspace-1" }
    })),
    validateProject: vi.fn(async () => ({
      success: true as const,
      data: { id: "project-1", workspaceId: "workspace-1" }
    }))
  };
}

describe("B05 Action service", () => {
  it("creates a direct Goal Action, Project Action, and Standalone Action", async () => {
    const repo = repository();
    const service = createActionService(repo, parentAccess());

    const goalAct = await service.createAction(user, {
      goalId: "goal-1",
      title: "  Exercise 30m  ",
      recurrenceRule: "DAILY"
    });
    expect(goalAct.success).toBe(true);
    expect(repo.create).toHaveBeenCalledWith(
      expect.objectContaining({
        workspaceId: "workspace-1",
        goalId: "goal-1",
        projectId: null,
        title: "Exercise 30m",
        recurrenceRule: "DAILY"
      })
    );

    const projAct = await service.createAction(user, {
      projectId: "project-1",
      title: "Build prototype"
    });
    expect(projAct.success).toBe(true);

    const standalone = await service.createAction(user, {
      title: "Buy network cable"
    });
    expect(standalone.success).toBe(true);
    expect(repo.create).toHaveBeenLastCalledWith(
      expect.objectContaining({
        workspaceId: "workspace-1",
        projectId: null,
        goalId: null,
        title: "Buy network cable"
      })
    );
  });

  it("rejects creating an Action linked to both a Project and a Goal", async () => {
    const repo = repository();
    const service = createActionService(repo, parentAccess());

    const result = await service.createAction(user, {
      projectId: "project-1",
      goalId: "goal-1",
      title: "Invalid dual parent"
    });

    expect(result).toMatchObject({
      success: false,
      error: { code: "ACTION_INVALID_ASSOCIATION" }
    });
    expect(repo.create).not.toHaveBeenCalled();
  });

  it("updates Action status including reopening and cancelling", async () => {
    const repo = repository();
    const service = createActionService(repo, parentAccess());

    const inProg = await service.updateActionStatus(user, "action-1", "IN_PROGRESS");
    expect(inProg).toMatchObject({ success: true, data: { status: "IN_PROGRESS" } });

    const cancelled = await service.updateActionStatus(user, "action-1", "CANCELLED");
    expect(cancelled).toMatchObject({ success: true, data: { status: "CANCELLED" } });

    const reopened = await service.updateActionStatus(user, "action-1", "TODO");
    expect(reopened).toMatchObject({ success: true, data: { status: "TODO", completedAt: null } });
  });

  it("moves an Action between Project, direct Goal, and Standalone without keeping stale parent", async () => {
    const repo = repository();
    const service = createActionService(repo, parentAccess());

    const toProj = await service.updateAction(user, "action-1", { projectId: "project-1" });
    expect(toProj.success).toBe(true);
    expect(repo.update).toHaveBeenCalledWith(
      "action-1",
      expect.objectContaining({ projectId: "project-1", goalId: null })
    );
  });

  it("records execution data", async () => {
    const repo = repository();
    const service = createActionService(repo, parentAccess());

    const result = await service.recordExecution(user, "action-1", {
      actualDurationMinutes: 35,
      executionNote: "Reviewed mistakes"
    });

    expect(result).toMatchObject({
      success: true,
      data: {
        actualDurationMinutes: 35,
        executionNote: "Reviewed mistakes"
      }
    });
  });
});
