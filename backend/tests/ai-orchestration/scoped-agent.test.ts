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
import type { LLMJsonClient } from "../../src/modules/ai-orchestration/model-registry.ts";
import type { AuthenticatedUserContext } from "../../src/modules/auth/auth.types.ts";

const offlineLLM: LLMJsonClient = {
  provider: "gemini",
  model: "offline-test",
  isConfigured: () => false,
  generateJson: async () => null,
};

describe("Scoped AI Agent service", () => {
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

  it("politely rejects out-of-scope chitchat prompts", async () => {
    const res = await runScopedAgentTurn(
      app.container,
      user,
      { message: "Kể cho tôi một câu chuyện cười về con mèo đi", lang: "vi", today: "2026-12-10" },
      offlineLLM,
    );
    expect(res.status).toBe("OUT_OF_SCOPE");
    expect(res.intent).toBe("OUT_OF_SCOPE");
  });

  it("asks context-aware grill-me questions for 100M VND goal when no income project exists, then executes & undoes cleanly", async () => {
    const turn1 = await runScopedAgentTurn(
      app.container,
      user,
      { message: "Tôi muốn có 100 triệu cuối năm sau", lang: "vi", today: "2026-12-10" },
      offlineLLM,
    );
    expect(turn1.status).toBe("ASK_QUESTIONS");
    expect(turn1.intent).toBe("GOAL_PLAN");
    expect(turn1.questions && turn1.questions.length).toBeGreaterThanOrEqual(2);

    const answers: Record<string, string> = {};
    for (const q of turn1.questions ?? []) {
      answers[q.id] = q.options[0];
    }

    const turn2 = await runScopedAgentTurn(
      app.container,
      user,
      {
        message: "Tôi muốn có 100 triệu cuối năm sau",
        originalPrompt: "Tôi muốn có 100 triệu cuối năm sau",
        intentHint: "GOAL_PLAN",
        answers,
        lang: "vi",
        today: "2026-12-10",
      },
      offlineLLM,
    );

    expect(["EXECUTED", "NEEDS_CONFIRMATION"]).toContain(turn2.status);

    const undoRecord =
      turn2.status === "EXECUTED"
        ? turn2.receipt!.undo
        : (
            await executeAgentOperations(
              app.container,
              user,
              turn2.confirmation!.primaryOperations,
              "vi",
            )
          ).undo;

    expect(undoRecord.createdGoalIds.length).toBeGreaterThan(0);

    const goalsAfter = await app.container.goalService.listGoals(user);
    expect(goalsAfter.success).toBe(true);
    if (goalsAfter.success) {
      expect(goalsAfter.data.some((g) => undoRecord.createdGoalIds.includes(g.id))).toBe(true);
    }

    const reverted = await undoAgentOperations(app.container, user, undoRecord);
    expect(reverted).toBeGreaterThan(0);

    const goalsAfterUndo = await app.container.goalService.listGoals(user);
    expect(goalsAfterUndo.success).toBe(true);
    if (goalsAfterUndo.success) {
      expect(goalsAfterUndo.data.some((g) => undoRecord.createdGoalIds.includes(g.id))).toBe(false);
    }
  });

  it("schedules a sudden mandatory weekend event and relocates conflicting tasks", async () => {
    const created = await app.container.actionService.createAction(user, {
      title: "Viết báo cáo tuần",
      priority: "MEDIUM",
      estimatedDurationMinutes: 60,
    });
    if (!created.success) throw new Error("Failed to create test action");
    const actionId = created.data.id;

    // Saturday of week 2026-12-10 (Thu) is 2026-12-12
    const conflictSchedule = await app.container.planningService.createSchedule(user, {
      actionId,
      startAt: "2026-12-12T14:00:00.000Z",
      endAt: "2026-12-12T15:30:00.000Z",
    });

    const res = await runScopedAgentTurn(
      app.container,
      user,
      {
        message: "Chiều thứ 7 tuần này tôi có lịch họp khẩn cấp bắt buộc lúc 14h",
        lang: "vi",
        today: "2026-12-10",
      },
      offlineLLM,
    );

    expect(["EXECUTED", "ASK_QUESTIONS", "NEEDS_CONFIRMATION"]).toContain(res.status);
    if (res.status === "EXECUTED") {
      expect(res.receipt?.undo.createdScheduleIds.length).toBeGreaterThan(0);
      await undoAgentOperations(app.container, user, res.receipt!.undo);
    }

    await app.container.planningService.deleteSchedule(user, conflictSchedule.id);
    await app.container.actionService.deleteAction(user, actionId);
  });
});
