import { afterAll, beforeAll, describe, expect, it } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createApp, type AppInstance } from "../../src/server/app.ts";
import { buildTurnContextBlock } from "../../src/modules/ai-orchestration/context-builder.ts";
import type { LLMJsonClient } from "../../src/modules/ai-orchestration/model-registry.ts";
import type { AuthenticatedUserContext } from "../../src/modules/auth/auth.types.ts";
import { localDateTimeToISO } from "../../src/modules/planning/timezone-utils.ts";

describe("Phase 4 Structured UX — @mention hydration, Partial Approval, Reject-with-Reason & mutatedScopes", () => {
  let app: AppInstance;
  let dbPath: string;
  let user: AuthenticatedUserContext;
  let token: string;
  let workspaceId: string;
  let baseUrl: string;

  beforeAll(async () => {
    dbPath = path.join(os.tmpdir(), `flow-up-phase4-${Date.now()}.sqlite`);
    app = createApp({
      dbPath,
      config: { auth: { devMode: true }, ai: { enableFallback: false } },
    });
    await new Promise<void>((resolve) => app.server.listen(0, "127.0.0.1", resolve));
    const port = (app.server.address() as { port: number }).port;
    baseUrl = `http://127.0.0.1:${port}`;
    const regRes = await fetch(`${baseUrl}/api/auth/register`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ email: "phase4@flow-up.vn", password: "password-1234" }),
    });
    const regJson = (await regRes.json()) as {
      success: boolean;
      data: { token: string; user: AuthenticatedUserContext };
    };
    if (!regJson.success || !regJson.data.token) throw new Error("Register failed");
    token = regJson.data.token;

    const wsRes = await fetch(`${baseUrl}/api/workspaces`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({ name: "Phase 4 Space" }),
    });
    const wsJson = (await wsRes.json()) as { success: boolean; data: { id: string } };
    if (!wsJson.success) throw new Error("Workspace failed");
    workspaceId = wsJson.data.id;
    user = { ...regJson.data.user, workspaceId };
  });

  afterAll(async () => {
    await app?.close();
    try {
      fs.unlinkSync(dbPath);
    } catch {
      /* ignore */
    }
  });

  async function postJson(urlPath: string, body: unknown) {
    const res = await fetch(`${baseUrl}${urlPath}`, {
      method: "POST",
      headers: {
        authorization: `Bearer ${token}`,
        "x-workspace-id": workspaceId,
        "content-type": "application/json",
      },
      body: JSON.stringify(body),
    });
    return {
      status: res.status,
      body: (await res.json()) as { success: boolean; data?: Record<string, unknown>; error?: { message: string } },
    };
  }

  it("hydrates MentionedEntities into <workspace_context> and upgrades CHITCHAT_INFO when mentions are present", async () => {
    const goal = await app.container.goalService.createGoal(user, { title: "IELTS 7.0", targetDate: "2027-05-01" });
    if (!goal.success) throw new Error("Goal setup failed");
    const proj = await app.container.workspaceService.createProject(user, {
      name: "Lộ trình Writing",
      goalId: goal.data.id,
      deadline: "2027-03-01",
    });
    if (!proj.success) throw new Error("Project setup failed");
    const ms = await app.container.milestoneService.createMilestone(user, {
      projectId: proj.data.id,
      title: "Xong 10 bài Task 2",
      targetDate: "2027-02-01",
    });
    const act = await app.container.actionService.createAction(user, {
      projectId: proj.data.id,
      title: "Viết Task 2 chủ đề Education",
      dueDate: "2026-12-12",
      estimatedDurationMinutes: 60,
    });
    if (!ms.success || !act.success) throw new Error("Child setup failed");

    const sched = await app.container.planningService.createSchedule(user, {
      actionId: act.data.id,
      startAt: localDateTimeToISO("2026-12-12", 19, 0, "Asia/Ho_Chi_Minh"),
      endAt: localDateTimeToISO("2026-12-12", 20, 0, "Asia/Ho_Chi_Minh"),
    });

    const ctxBlock = buildTurnContextBlock({
      lang: "vi",
      today: "2026-12-11",
      timezone: "Asia/Ho_Chi_Minh",
      mentions: [
        { entityType: "goal", entityId: goal.data.id, title: goal.data.title },
        { entityType: "action", entityId: act.data.id, title: act.data.title },
      ],
      goals: [goal.data],
      projects: [proj.data],
      milestones: [ms.data],
      actions: [act.data],
      schedules: [sched],
    });

    expect(ctxBlock).toContain("MentionedEntities:");
    expect(ctxBlock).toContain(`goal ${goal.data.id} "IELTS 7.0"`);
    expect(ctxBlock).toContain(`Lộ trình Writing`);
    expect(ctxBlock).toContain(`Xong 10 bài Task 2`);
    expect(ctxBlock).toContain(`Viết Task 2 chủ đề Education`);
    expect(ctxBlock).toContain("19:00-20:00");

    let seenPromptUserText = "";
    const llm: LLMJsonClient = {
      config: { provider: "gemini", model: "scripted-mention", timeoutMs: 5000, thinkingBudget: 0 },
      isConfigured: () => true,
      generateJson: async () => {
        throw new Error("unused");
      },
      chatWithTools: async ({ messages }) => {
        const last = messages[messages.length - 1];
        if (last.role === "user") seenPromptUserText = last.text;
        return { text: "Mục tiêu IELTS 7.0 đang có 1 việc đã xếp lịch tối mai.", toolCalls: [], modelUsed: "scripted-mention" };
      },
    };

    // Short greeting-like message that would route to CHITCHAT_INFO without mentions -> upgraded so mentions hydrate!
    const res = await app.container.universalAgentService.handleTurn(
      user,
      {
        message: "xem giúp tôi",
        today: "2026-12-11",
        timezone: "Asia/Ho_Chi_Minh",
        lang: "vi",
        mentions: [{ entityType: "goal", entityId: goal.data.id, title: goal.data.title }],
      },
      llm,
    );
    expect(res.status).toBe("INFO");
    expect(seenPromptUserText).toContain("MentionedEntities:");
    expect(seenPromptUserText).toContain("IELTS 7.0");

    await app.container.planningService.deleteSchedule(user, sched.id);
    await app.container.actionService.deleteAction(user, act.data.id);
    await app.container.milestoneService.deleteMilestone(user, ms.data.id);
    await app.container.workspaceService.deleteProject(user, proj.data.id);
    await app.container.goalService.deleteGoal(user, goal.data.id);
  });

  it("supports partial approval via selectedOperationIndices and planFilter while keeping SQLite XOR triggers valid", async () => {
    const a1 = await app.container.actionService.createAction(user, { title: "Việc giữ nguyên" });
    const a2 = await app.container.actionService.createAction(user, { title: "Việc cần xóa" });
    if (!a1.success || !a2.success) throw new Error("Setup failed");

    let step = 0;
    const llmBatch: LLMJsonClient = {
      config: { provider: "gemini", model: "scripted-partial", timeoutMs: 5000, thinkingBudget: 0 },
      isConfigured: () => true,
      generateJson: async () => {
        throw new Error("unused");
      },
      chatWithTools: async () => {
        step++;
        if (step === 1) {
          return {
            toolCalls: [
              { id: "d1", name: "delete_entity", args: { entityType: "action", id: a1.data.id } },
              { id: "d2", name: "delete_entity", args: { entityType: "action", id: a2.data.id } },
            ],
            modelUsed: "scripted-partial",
          };
        }
        return { text: "Chọn mục muốn xóa:", toolCalls: [], modelUsed: "scripted-partial" };
      },
    };

    const batchTurn = await app.container.universalAgentService.handleTurn(
      user,
      { message: "Xóa 2 việc", today: "2026-12-11", lang: "vi" },
      llmBatch,
    );
    expect(batchTurn.status).toBe("NEEDS_CONFIRMATION");
    expect(batchTurn.preview?.map((p) => p.opIndex)).toEqual([0, 1]);

    // Empty selection rejects cleanly
    const emptyApprove = await postJson(`/api/ai/agent/proposals/${batchTurn.proposalId}/approve`, {
      optionId: "opt-primary",
      selectedOperationIndices: [],
      lang: "vi",
    });
    expect(emptyApprove.status).toBe(400);

    // Partial selection [1] with forged operations ignored -> deletes only a2
    const partialApprove = await postJson(`/api/ai/agent/proposals/${batchTurn.proposalId}/approve`, {
      optionId: "opt-primary",
      selectedOperationIndices: [1],
      operations: [{ kind: "DELETE_ENTITY", entityType: "action", id: a1.data.id }],
      lang: "vi",
    });
    expect(partialApprove.status).toBe(200);
    expect(partialApprove.body.data?.mutatedScopes).toEqual(["actions"]);

    const remaining = await app.container.actionService.listActions(user, {});
    expect(remaining.success).toBe(true);
    if (remaining.success) {
      expect(remaining.data.some((a) => a.id === a1.data.id)).toBe(true);
      expect(remaining.data.some((a) => a.id === a2.data.id)).toBe(false);
    }

    // CREATE_GOAL_TREE partial approval with includeProject=false -> milestones & actions attach to goalId (SQLite XOR valid)
    let treeStep = 0;
    const llmTree: LLMJsonClient = {
      config: { provider: "gemini", model: "scripted-tree", timeoutMs: 5000, thinkingBudget: 0 },
      isConfigured: () => true,
      generateJson: async () => {
        throw new Error("unused");
      },
      chatWithTools: async () => {
        treeStep++;
        if (treeStep === 1) {
          return {
            toolCalls: [
              {
                id: "t1",
                name: "create_goal_tree",
                args: {
                  goal: { title: "Học Rust", targetDate: "2027-04-01", priorityTier: "TIER_1" },
                  project: { name: "Rust Book Project", deadline: "2027-03-01" },
                  milestones: [
                    { title: "Xong Ownership", targetDate: "2027-01-15" },
                    { title: "Xong Async", targetDate: "2027-02-15" },
                  ],
                  measurements: [{ label: "Chương đã đọc", valueType: "NUMBER", unit: "chương", targetValue: 20 }],
                  actions: [
                    { title: "Đọc chương 1-4", estimatedDurationMinutes: 45 },
                    { title: "Làm Rustlings", estimatedDurationMinutes: 45 },
                  ],
                },
              },
            ],
            modelUsed: "scripted-tree",
          };
        }
        return { text: "Chọn hạng mục trong kế hoạch:", toolCalls: [], modelUsed: "scripted-tree" };
      },
    };

    const treeTurn = await app.container.universalAgentService.handleTurn(
      user,
      { message: "Lập kế hoạch học Rust", today: "2026-12-11", lang: "vi" },
      llmTree,
    );
    expect(treeTurn.planBlueprint?.project?.name).toBe("Rust Book Project");

    const treeApprove = await postJson(`/api/ai/agent/proposals/${treeTurn.proposalId}/approve`, {
      optionId: "opt-primary",
      planFilter: {
        includeProject: false,
        milestoneIndices: [0],
        actionIndices: [1],
        measurementIndices: [],
      },
      lang: "vi",
    });
    expect(treeApprove.status).toBe(200);
    const undoPayload = treeApprove.body.data?.undo as {
      createdGoalIds: string[];
      createdProjectIds: string[];
      createdMilestoneIds: string[];
      createdActionIds: string[];
      createdMeasurementIds: string[];
    };
    expect(undoPayload.createdGoalIds).toHaveLength(1);
    expect(undoPayload.createdProjectIds).toHaveLength(0);
    expect(undoPayload.createdMilestoneIds).toHaveLength(1);
    expect(undoPayload.createdActionIds).toHaveLength(1);
    expect(undoPayload.createdMeasurementIds).toHaveLength(0);

    const createdMs = await app.container.milestoneService.getMilestone(user, undoPayload.createdMilestoneIds[0]);
    expect(createdMs.success && createdMs.data.goalId).toBe(undoPayload.createdGoalIds[0]);
    expect(createdMs.success && createdMs.data.projectId).toBeNull();

    const createdAct = await app.container.actionService.getAction(user, undoPayload.createdActionIds[0]);
    expect(createdAct.success && createdAct.data.goalId).toBe(undoPayload.createdGoalIds[0]);
    expect(createdAct.success && createdAct.data.projectId).toBeNull();

    // Undo endpoint also returns mutatedScopes
    const undoHttp = await postJson(`/api/ai/agent/receipts/${treeApprove.body.data?.receiptId}/undo`, {});
    expect(undoHttp.status).toBe(200);
    expect(undoHttp.body.data?.mutatedScopes).toEqual(expect.arrayContaining(["goals", "milestones", "actions"]));

    await app.container.actionService.deleteAction(user, a1.data.id);
    await app.container.actionService.deleteAction(user, a2.data.id);
  });

  it("persists rejection reason in agent_messages and returns mutatedScopes on direct execute", async () => {
    const a1 = await app.container.actionService.createAction(user, { title: "Việc test reject" });
    if (!a1.success) throw new Error("Setup failed");

    let step = 0;
    const llm: LLMJsonClient = {
      config: { provider: "gemini", model: "scripted-reject", timeoutMs: 5000, thinkingBudget: 0 },
      isConfigured: () => true,
      generateJson: async () => {
        throw new Error("unused");
      },
      chatWithTools: async () => {
        step++;
        if (step === 1) {
          return {
            toolCalls: [{ id: "d1", name: "delete_entity", args: { entityType: "action", id: a1.data.id } }],
            modelUsed: "scripted-reject",
          };
        }
        return { text: "Xác nhận xóa?", toolCalls: [], modelUsed: "scripted-reject" };
      },
    };

    const turn = await app.container.universalAgentService.handleTurn(
      user,
      { message: "Xóa việc test reject", today: "2026-12-11", lang: "vi" },
      llm,
    );
    const rejRes = await postJson(`/api/ai/agent/proposals/${turn.proposalId}/reject`, {
      reason: "Đổi ngày khác",
    });
    expect(rejRes.status).toBe(200);
    expect(rejRes.body.data?.reason).toBe("Đổi ngày khác");

    const msgs = app.container.agentRepository.listMessages(turn.sessionId!, 20);
    expect(msgs.some((m) => m.role === "system" && m.contentText.includes("Đổi ngày khác"))).toBe(true);

    // Direct execute returns mutatedScopes
    const execRes = await postJson("/api/ai/agent/execute", {
      operations: [{ kind: "COMPLETE_ACTION", actionId: a1.data.id }],
      lang: "vi",
    });
    expect(execRes.status).toBe(200);
    expect(execRes.body.data?.mutatedScopes).toEqual(["actions"]);

    await app.container.actionService.deleteAction(user, a1.data.id);
  });
});
