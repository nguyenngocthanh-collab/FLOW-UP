import { afterAll, beforeAll, describe, expect, it } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createApp, type AppInstance } from "../../src/server/app.ts";
import type { LLMConversationMessage, LLMJsonClient, LLMToolTurnResult } from "../../src/modules/ai-orchestration/model-registry.ts";
import type { AuthenticatedUserContext } from "../../src/modules/auth/auth.types.ts";
import { computeDurationCalibration } from "../../src/modules/planning/execution-signals.service.ts";
import { applyDurationCalibration, simulateScheduleAndWorkload } from "../../src/modules/planning/schedule-engine.ts";
import { localDateTimeToISO } from "../../src/modules/planning/timezone-utils.ts";
import type { Action } from "../../src/modules/action/action.types.ts";

describe("Phase 5 — Rolling Summary, Editable Memory, Duration Calibration & Proactive Assistant", () => {
  let app: AppInstance;
  let dbPath: string;
  let user: AuthenticatedUserContext;
  let token: string;
  let workspaceId: string;
  let baseUrl: string;

  beforeAll(async () => {
    dbPath = path.join(os.tmpdir(), `flow-up-phase5-${Date.now()}.sqlite`);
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
      body: JSON.stringify({ email: "phase5@flow-up.vn", password: "password-1234" }),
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
      body: JSON.stringify({ name: "Phase 5 Workspace" }),
    });
    const wsJson = (await wsRes.json()) as { success: boolean; data: { id: string } };
    if (!wsJson.success) throw new Error("Workspace creation failed");
    workspaceId = wsJson.data.id;
    user = { ...regJson.data.user, workspaceId };
  });

  afterAll(async () => {
    await app?.container.universalAgentService.flushPendingSummaries();
    await app?.close();
    try {
      fs.unlinkSync(dbPath);
    } catch {
      /* ignore */
    }
  });

  async function apiRequest(method: string, urlPath: string, body?: unknown) {
    const res = await fetch(`${baseUrl}${urlPath}`, {
      method,
      headers: {
        authorization: `Bearer ${token}`,
        "x-workspace-id": workspaceId,
        ...(body !== undefined ? { "content-type": "application/json" } : {}),
      },
      ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
    });
    return {
      status: res.status,
      body: (await res.json()) as { success: boolean; data?: Record<string, unknown>; error?: { code: string; message: string } },
    };
  }

  it("summarizes asynchronously with thinkingBudget=0, adds 0ms main-turn latency, and bounds 25+ turn history <= 1500 tokens", async () => {
    let summarizerCalls = 0;
    let summarizerThinkingBudget: number | undefined;
    let summarizerToolsLen: number | undefined;

    const slowSummarizerClient: LLMJsonClient = {
      config: { provider: "gemini", model: "gemini-3.5-flash-lite", timeoutMs: 5000, thinkingBudget: 0 },
      isConfigured: () => true,
      generateJson: async () => {
        throw new Error("not used");
      },
      chatWithTools: async (params): Promise<LLMToolTurnResult> => {
        summarizerCalls++;
        summarizerThinkingBudget = params.thinkingBudget;
        summarizerToolsLen = params.tools.length;
        await new Promise((r) => setTimeout(r, 110));
        return {
          text: "- Mục tiêu chính: IELTS 7.5 trước tháng 8.\n- Ràng buộc: chỉ rảnh tối 20:00-22:00 T2-T6.",
          toolCalls: [],
          modelUsed: "gemini-3.5-flash-lite",
        };
      },
    };

    app.container.universalAgentService.setSummarizerClient(slowSummarizerClient);

    let capturedHistoryLengths: number[] = [];
    let lastTurnHistoryMessages: LLMConversationMessage[] = [];

    const mainClient: LLMJsonClient = {
      config: { provider: "gemini", model: "mock-main", timeoutMs: 5000, thinkingBudget: 0 },
      isConfigured: () => true,
      generateJson: async () => {
        throw new Error("not used");
      },
      chatWithTools: async (params): Promise<LLMToolTurnResult> => {
        // All messages except the final user message represent injected history
        const historyPart = params.messages.slice(0, -1);
        capturedHistoryLengths.push(historyPart.length);
        lastTurnHistoryMessages = historyPart;
        return {
          text: "Chào bạn, mình đã ghi nhận thông tin.",
          toolCalls: [],
          modelUsed: "mock-main",
        };
      },
    };

    const sessionId = "sess-phase5-long-25";
    const turnDurations: number[] = [];

    for (let i = 1; i <= 26; i++) {
      const t0 = Date.now();
      const res = await app.container.universalAgentService.handleTurn(
        user,
        {
          sessionId,
          message: `Xin chào lượt ${i}: nhắc lại mục tiêu IELTS 7.5 và giữ lịch học buổi tối ổn định nhé.`,
          lang: "vi",
          today: "2026-12-11",
          timezone: "Asia/Ho_Chi_Minh",
        },
        mainClient,
      );
      turnDurations.push(Date.now() - t0);
      expect(res.sessionId).toBe(sessionId);

      // Periodically allow the async summarizer to finish after turn 6, 12, 18, 24 without blocking handleTurn
      if (i % 6 === 0) {
        // Main turn must return well before the 110ms summarizer delay
        expect(turnDurations[turnDurations.length - 1]).toBeLessThan(80);
        await app.container.universalAgentService.flushPendingSummaries(sessionId);
      }
    }

    expect(summarizerCalls).toBeGreaterThanOrEqual(2);
    expect(summarizerThinkingBudget).toBe(0);
    expect(summarizerToolsLen).toBe(0);

    const session = app.container.agentRepository.getSession(user.userId, workspaceId, sessionId);
    expect(session?.workingMemory.rollingSummary).toContain("IELTS 7.5");
    expect(session?.workingMemory.summarizedMessageCount).toBeGreaterThanOrEqual(24);

    // On turn 26, history passed to LLM must have rollingSummary (1 msg) + <= 6 recent messages = <= 7 entries
    expect(lastTurnHistoryMessages.length).toBeLessThanOrEqual(7);
    expect(lastTurnHistoryMessages[0]).toMatchObject({ role: "user" });
    expect((lastTurnHistoryMessages[0] as { text: string }).text).toContain("[Tóm tắt hội thoại trước đó]");

    // Token bound check: <= 1500 tokens (~3.6 chars/token)
    const historyTokens = Math.ceil(JSON.stringify(lastTurnHistoryMessages).length / 3.6);
    expect(historyTokens).toBeLessThanOrEqual(1500);

    // Resilience check: failing summarizer must never fail main turn
    app.container.universalAgentService.setSummarizerClient({
      config: { provider: "gemini", model: "broken-sum", timeoutMs: 1000, thinkingBudget: 0 },
      isConfigured: () => true,
      generateJson: async () => {
        throw new Error("boom");
      },
      chatWithTools: async () => {
        throw new Error("Summarizer provider down");
      },
    });

    const resilientTurn = await app.container.universalAgentService.handleTurn(
      user,
      {
        sessionId: "sess-phase5-resilient",
        message: "Chào buổi sáng!",
        lang: "vi",
        today: "2026-12-11",
      },
      mainClient,
    );
    expect(resilientTurn.status).toBe("INFO");
    await app.container.universalAgentService.flushPendingSummaries("sess-phase5-resilient");
    app.container.universalAgentService.setSummarizerClient(undefined);
  });

  it("computes median durationCalibrationFactor clamped [0.75, 1.80] with >=3 samples in 30 days and applies it in schedule-engine & analyze_workload", async () => {
    // Unit checks on computeDurationCalibration
    expect(computeDurationCalibration([1.5, 1.6])).toEqual({ factor: 1, sampleCount: 2, active: false });
    expect(computeDurationCalibration([1.2, 1.4, 5.0])).toEqual({ factor: 1.4, sampleCount: 3, active: true });
    expect(computeDurationCalibration([2.5, 3.0, 2.2])).toEqual({ factor: 1.8, sampleCount: 3, active: true });
    expect(computeDurationCalibration([0.3, 0.5, 0.6])).toEqual({ factor: 0.75, sampleCount: 3, active: true });
    expect(applyDurationCalibration(40, 1.5)).toBe(60);

    // Integration with DB action_executions (3 recent + 1 stale > 30 days)
    const now = new Date("2026-12-11T10:00:00.000Z");
    const staleDate = new Date(now.getTime() - 40 * 86400000).toISOString();
    const recentDate = new Date(now.getTime() - 5 * 86400000).toISOString();

    const createdActions: Action[] = [];
    for (let i = 0; i < 4; i++) {
      const res = await app.container.actionService.createAction(user, {
        title: `Calibrated task ${i}`,
        priority: "MEDIUM",
        estimatedDurationMinutes: 40,
        dueDate: "2026-12-12",
      });
      if (!res.success) throw new Error("Action creation failed");
      createdActions.push(res.data);
    }

    // 3 recent executions: actual = 60m vs est = 40m (1.5x), 56m (1.4x), 64m (1.6x) => median = 1.5
    const actuals = [60, 56, 64, 200];
    for (let i = 0; i < 4; i++) {
      const a = createdActions[i];
      await app.container.repositories.action.saveExecution(a.id, {
        actualStartedAt: i === 3 ? staleDate : recentDate,
        actualCompletedAt: i === 3 ? staleDate : recentDate,
        actualDurationMinutes: actuals[i],
        executionNote: i === 3 ? "stale" : "recent",
      });
      if (i === 3) {
        // Force stale updated_at > 30d ago so 30d filter excludes it
        app.container.connection.db
          .prepare("UPDATE action_executions SET updated_at = ? WHERE action_id = ?")
          .run(staleDate, a.id);
      }
    }

    const capSnap = await app.container.adaptiveCapacityEngine.calibrate({
      userId: user.userId,
      workspaceId,
      actions: createdActions,
      lang: "vi",
      now,
      persist: true,
    });
    expect(capSnap.durationSampleCount).toBe(3);
    expect(capSnap.durationCalibrationFactor).toBe(1.5);

    // Apply directly in schedule-engine
    const openTask: Action = {
      ...createdActions[0],
      id: "unsched-cal",
      dueDate: "2026-12-11",
      scheduledDate: "2026-12-11",
      estimatedDurationMinutes: 40,
    };
    const sim = simulateScheduleAndWorkload(
      [openTask],
      [],
      {
        dailyCapacityMinutes: 360,
        durationCalibrationFactor: capSnap.durationCalibrationFactor,
        timeZone: "Asia/Ho_Chi_Minh",
        now,
      },
      "2026-12-11",
    );
    expect(sim.settings.durationCalibrationFactor).toBe(1.5);
    expect(sim.dailyLoads[0].dueUnscheduledMinutes).toBe(60);
    expect(sim.proposedSchedules[0].durationMinutes).toBe(60);

    // Verify analyze_workload tool exposes durationCalibrationFactor & durationSampleCount
    let toolResponseFactor: unknown;
    let toolResponseSamples: unknown;
    const workloadLlm: LLMJsonClient = {
      config: { provider: "gemini", model: "mock-workload", timeoutMs: 5000, thinkingBudget: 0 },
      isConfigured: () => true,
      generateJson: async () => {
        throw new Error("not used");
      },
      chatWithTools: async (params): Promise<LLMToolTurnResult> => {
        const last = params.messages[params.messages.length - 1];
        if (last.role === "tool") {
          const payload = last.results[0].response;
          toolResponseFactor = payload.durationCalibrationFactor;
          toolResponseSamples = payload.durationSampleCount;
          return { text: "Đã phân tích tải kèm hệ số thời lượng.", toolCalls: [], modelUsed: "mock-workload" };
        }
        return {
          toolCalls: [{ id: "tc-w1", name: "analyze_workload", args: { horizonDays: 3 } }],
          modelUsed: "mock-workload",
        };
      },
    };
    await app.container.universalAgentService.handleTurn(
      user,
      {
        message: "Phân tích tải công việc 3 ngày tới và cho biết mức độ quá tải",
        lang: "vi",
        today: "2026-12-11",
        timezone: "Asia/Ho_Chi_Minh",
      },
      workloadLlm,
    );
    expect(toolResponseFactor).toBe(1.5);
    expect(toolResponseSamples).toBe(3);
  });

  it("supports creating/editing/confirming/deleting durable memory and PATCH /api/ai/capacity validation & persistence", async () => {
    // 1. Create memory
    const created = await apiRequest("POST", "/api/ai/memory", {
      kind: "USER_CONTEXT",
      title: "Học tiếng Anh buổi tối",
      summary: "Chỉ học được sau 20h mỗi tối",
      revisitAfterDate: "2026-12-10",
    });
    expect(created.status).toBe(201);
    const recId = String(created.body.data?.id);
    expect(recId).toBeTruthy();

    // Reject blank title on PATCH
    const badMemPatch = await apiRequest("PATCH", `/api/ai/memory/${recId}`, { title: "   " });
    expect(badMemPatch.status).toBe(400);

    // Valid edit
    const updatedMem = await apiRequest("PATCH", `/api/ai/memory/${recId}`, {
      title: "Học tiếng Anh tối T2-T6",
      summary: "Học 20:00-21:30 các ngày trong tuần",
      revisitConditions: ["Nếu đổi ca làm việc"],
    });
    expect(updatedMem.status).toBe(200);
    expect(updatedMem.body.data?.title).toBe("Học tiếng Anh tối T2-T6");

    // 2. PATCH /api/ai/capacity validation errors
    const invalidHours = await apiRequest("PATCH", "/api/ai/capacity", {
      workStartHour: 14,
      workEndHour: 14,
    });
    expect(invalidHours.status).toBe(400);

    const invalidBusy = await apiRequest("PATCH", "/api/ai/capacity", {
      busyWindows: [{ daysOfWeek: [1], startMinute: 900, endMinute: 800, label: "Broken" }],
    });
    expect(invalidBusy.status).toBe(400);

    // 3. Valid PATCH /api/ai/capacity
    const capRes = await apiRequest("PATCH", "/api/ai/capacity", {
      baseDailyCapacityMinutes: 300,
      workStartHour: 9,
      workEndHour: 19,
      busyWindows: [{ daysOfWeek: [1, 3, 5], startMinute: 720, endMinute: 810, label: "Nghỉ trưa" }],
      lang: "vi",
    });
    expect(capRes.status).toBe(200);
    expect(capRes.body.data?.baselineMinutes).toBe(300);
    expect(capRes.body.data?.workStartHour).toBe(9);
    expect(capRes.body.data?.workEndHour).toBe(19);
    expect((capRes.body.data?.busyWindows as Array<{ label: string }>)?.[0]?.label).toBe("Nghỉ trưa");

    // Verify GET /api/ai/capacity reflects persisted constraints
    const getCap = await apiRequest("GET", "/api/ai/capacity?lang=vi");
    expect(getCap.status).toBe(200);
    expect(getCap.body.data?.baselineMinutes).toBe(300);
    expect((getCap.body.data?.busyWindows as Array<{ label: string }>)?.length).toBe(1);

    // Clean up created memory record so proactive test starts clean
    const delRes = await apiRequest("DELETE", `/api/ai/memory/${recId}`);
    expect(delRes.status).toBe(200);
  });

  it("evaluates proactive triggers deterministically, caches by stateFingerprint, invalidates on state change, and exposes GET /api/ai/proactive/briefing", async () => {
    // Isolate in a clean workspace
    const wsRes = await fetch(`${baseUrl}/api/workspaces`, {
      method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${token}` },
      body: JSON.stringify({ name: "Proactive Clean WS" }),
    });
    const wsJson = (await wsRes.json()) as { data: { id: string } };
    const cleanUser: AuthenticatedUserContext = { ...user, workspaceId: wsJson.data.id };

    let llmCalls = 0;
    const mockProactiveLlm: LLMJsonClient = {
      config: { provider: "gemini", model: "gemini-3.5-flash-lite", timeoutMs: 5000, thinkingBudget: 0 },
      isConfigured: () => true,
      generateJson: async <T>() => {
        llmCalls++;
        return {
          title: "Briefing từ AI chủ động",
          message: "Hôm nay có việc cần xử lý gọn.",
          highlights: ["Ưu tiên hoàn thành việc quan trọng trước 11h."],
        } as unknown as T;
      },
    };

    // 1. Quiet midday (14h, no tasks, no revisit) => hasBriefing: false, 0 LLM calls
    const quiet = await app.container.proactiveBriefingService.getBriefing(cleanUser, {
      lang: "vi",
      today: "2026-12-11",
      timezone: "Asia/Ho_Chi_Minh",
      localHour: 14,
      llmClient: mockProactiveLlm,
    });
    expect(quiet.hasBriefing).toBe(false);
    expect(quiet.triggers).toEqual([]);
    expect(llmCalls).toBe(0);

    // Create 1 open action due today -> triggers MORNING_BRIEFING at 08h
    await app.container.actionService.createAction(cleanUser, {
      title: "Viết báo cáo tuần",
      priority: "HIGH",
      dueDate: "2026-12-11",
      estimatedDurationMinutes: 60,
    });

    const morning1 = await app.container.proactiveBriefingService.getBriefing(cleanUser, {
      lang: "vi",
      today: "2026-12-11",
      timezone: "Asia/Ho_Chi_Minh",
      localHour: 8,
      llmClient: mockProactiveLlm,
    });
    expect(morning1.hasBriefing).toBe(true);
    expect(morning1.cached).toBe(false);
    expect(morning1.triggers).toContain("MORNING_BRIEFING");
    expect(morning1.title).toBe("Briefing từ AI chủ động");
    expect(morning1.actions.length).toBeGreaterThanOrEqual(2);
    expect(llmCalls).toBe(1);

    // Second call with unchanged state => cache hit, still 1 LLM call
    const morning2 = await app.container.proactiveBriefingService.getBriefing(cleanUser, {
      lang: "vi",
      today: "2026-12-11",
      timezone: "Asia/Ho_Chi_Minh",
      localHour: 9,
      llmClient: mockProactiveLlm,
    });
    expect(morning2.cached).toBe(true);
    expect(morning2.stateFingerprint).toBe(morning1.stateFingerprint);
    expect(llmCalls).toBe(1);

    // Evening wrap-up trigger at 20h
    const evening = await app.container.proactiveBriefingService.getBriefing(cleanUser, {
      lang: "vi",
      today: "2026-12-11",
      timezone: "Asia/Ho_Chi_Minh",
      localHour: 20,
      llmClient: mockProactiveLlm,
    });
    expect(evening.triggers).toContain("EVENING_WRAPUP");
    expect(evening.cached).toBe(false);
    expect(llmCalls).toBe(2);

    // Add 3 overdue actions + 1 revisit-due memory + heavy schedule to trigger OVERLOAD_WARNING, OVERDUE_ALERT, REVISIT_DUE
    for (let i = 1; i <= 3; i++) {
      await app.container.actionService.createAction(cleanUser, {
        title: `Overdue ${i}`,
        priority: "HIGH",
        dueDate: "2026-12-09",
        estimatedDurationMinutes: 120,
      });
    }
    const heavyAct = await app.container.actionService.createAction(cleanUser, {
      title: "Deep sprint today",
      priority: "URGENT",
      dueDate: "2026-12-11",
      estimatedDurationMinutes: 360,
    });
    if (heavyAct.success) {
      await app.container.planningService.createSchedule(cleanUser, {
        actionId: heavyAct.data.id,
        startAt: localDateTimeToISO("2026-12-11", 9, 0, "Asia/Ho_Chi_Minh"),
        endAt: localDateTimeToISO("2026-12-11", 15, 30, "Asia/Ho_Chi_Minh"),
        dailyPlanId: null,
      });
    }
    app.container.thinkingMemoryService.saveRecord(cleanUser, {
      kind: "DECISION",
      title: "Chốt stack MVP",
      summary: "Dùng SQLite trước khi scale",
      provenance: "USER_CONFIRMED",
      impactLevel: "COMMITTED",
      revisitAfterDate: "2026-12-10",
    });

    const alerted = await app.container.proactiveBriefingService.getBriefing(cleanUser, {
      lang: "vi",
      today: "2026-12-11",
      timezone: "Asia/Ho_Chi_Minh",
      localHour: 14,
      llmClient: mockProactiveLlm,
    });
    expect(alerted.hasBriefing).toBe(true);
    expect(alerted.tone).toBe("warning");
    expect(alerted.triggers).toEqual(
      expect.arrayContaining(["OVERLOAD_WARNING", "OVERDUE_ALERT", "REVISIT_DUE"]),
    );
    expect(alerted.revisitRecordIds?.length).toBe(1);
    expect(alerted.actions.length).toBeGreaterThanOrEqual(2);
    expect(alerted.actions.length).toBeLessThanOrEqual(3);
    expect(alerted.stateFingerprint).not.toBe(morning1.stateFingerprint);
    expect(llmCalls).toBe(3);

    // HTTP endpoint GET /api/ai/proactive/briefing
    const httpRes = await fetch(
      `${baseUrl}/api/ai/proactive/briefing?lang=vi&today=2026-12-11&timezone=Asia%2FHo_Chi_Minh&hour=14`,
      {
        headers: {
          authorization: `Bearer ${token}`,
          "x-workspace-id": cleanUser.workspaceId!,
        },
      },
    );
    expect(httpRes.status).toBe(200);
    const httpJson = (await httpRes.json()) as {
      success: boolean;
      data: { hasBriefing: boolean; triggers: string[]; cached: boolean };
    };
    expect(httpJson.success).toBe(true);
    expect(httpJson.data.hasBriefing).toBe(true);
    expect(httpJson.data.triggers).toContain("OVERLOAD_WARNING");
  });
});
