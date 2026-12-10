import { afterAll, beforeAll, describe, expect, it } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createApp, type AppInstance } from "../../src/server/app.ts";
import {
  executeAgentOperations,
  runScopedAgentTurn,
  undoAgentOperations,
} from "../../src/modules/ai-orchestration/scoped-agent.service.ts";
import type { LLMJsonClient, LLMToolTurnResult } from "../../src/modules/ai-orchestration/model-registry.ts";
import type { AuthenticatedUserContext } from "../../src/modules/auth/auth.types.ts";

const offlineLLM: LLMJsonClient = {
  config: { provider: "gemini", model: "offline-test", timeoutMs: 5000 },
  isConfigured: () => false,
  generateJson: async () => {
    throw new Error("Offline");
  },
  chatWithTools: async (): Promise<LLMToolTurnResult> => ({
    toolCalls: [],
    modelUsed: "offline-test",
  }),
};

describe("Universal Agent Bridge (scoped-agent compatibility)", () => {
  let app: AppInstance;
  let dbPath: string;
  let user: AuthenticatedUserContext;

  beforeAll(async () => {
    dbPath = path.join(os.tmpdir(), `flow-up-scoped-agent-${Date.now()}.sqlite`);
    app = createApp({
      dbPath,
      config: {
        auth: { devMode: true },
        ai: { enableFallback: true },
      },
    });
    const reg = await app.container.authService.register({
      email: "agent-test@flow-up.vn",
      password: "test-pass-123",
    });
    if (!reg.success || reg.data.status !== "authenticated") {
      throw new Error("Failed to register test user");
    }
    const baseUser: AuthenticatedUserContext = reg.data.user;
    const wsRes = await app.container.workspaceService.createWorkspace(baseUser, "Test Agent Space");
    if (!wsRes.success) throw new Error(`Failed to create test workspace: ${wsRes.error.code}`);
    user = { ...baseUser, workspaceId: wsRes.data.id };
  });

  afterAll(async () => {
    await app?.close();
    try {
      fs.unlinkSync(dbPath);
    } catch {
      /* ignore */
    }
  });

  it("reports honest unavailable message when LLM is unconfigured instead of faking templates", async () => {
    const res = await runScopedAgentTurn(
      app.container,
      user,
      { message: "Tôi muốn có 100 triệu cuối năm sau", lang: "vi", today: "2026-12-10" },
      offlineLLM,
    );
    expect(res.status).toBe("INFO");
    expect(res.reply).toMatch(/chưa cấu hình|unavailable/i);
    expect(res.questions).toBeUndefined();
  });

  it("executes CREATE_GOAL_TREE and undoes cleanly via owning services", async () => {
    const exec = await executeAgentOperations(
      app.container,
      user,
      [
        {
          kind: "CREATE_GOAL_TREE",
          goal: { title: "Launch FLOW-UP v2", targetDate: "2026-12-31", priorityTier: "TIER_1" },
          milestones: [{ title: "Beta ready", targetDate: "2026-12-20" }],
          measurements: [{ label: "Users", valueType: "NUMBER", unit: "users", targetValue: 100 }],
          actions: [{ title: "Ship agent loop", priority: "HIGH", estimatedDurationMinutes: 60 }],
        },
      ],
      "vi",
      { agentRepo: app.container.agentRepository },
    );

    expect(exec.succeededCount).toBe(4);
    expect(exec.failedCount).toBe(0);
    expect(exec.undo.createdGoalIds.length).toBe(1);

    const reverted = await undoAgentOperations(app.container, user, exec.undo, app.container.agentRepository);
    expect(reverted).toBeGreaterThanOrEqual(4);

    const goalsAfter = await app.container.goalService.listGoals(user);
    expect(goalsAfter.success).toBe(true);
    if (goalsAfter.success) {
      expect(goalsAfter.data.some((g) => exec.undo.createdGoalIds.includes(g.id))).toBe(false);
    }
  });
});
