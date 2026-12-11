import { afterAll, beforeAll, describe, expect, it } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createApp, type AppInstance } from "../../src/server/app.ts";
import { routeAgentTurn } from "../../src/modules/ai-orchestration/agent-router.ts";
import {
  buildStaticSystemPrompt,
} from "../../src/modules/ai-orchestration/agent-system-prompt.ts";
import {
  AGENT_TOOL_DECLARATIONS,
  getToolDeclarationsForRoute,
} from "../../src/modules/ai-orchestration/agent-tools.ts";
import {
  build14DayCalendarLines,
  buildTurnContextBlock,
  resolveWeekdayLabel,
} from "../../src/modules/ai-orchestration/context-builder.ts";
import type {
  LLMConversationMessage,
  LLMJsonClient,
  LLMToolDeclaration,
  LLMToolTurnResult,
} from "../../src/modules/ai-orchestration/model-registry.ts";
import type { AuthenticatedUserContext } from "../../src/modules/auth/auth.types.ts";
import { localDateTimeToISO } from "../../src/modules/planning/timezone-utils.ts";

function createRecordingLLM(
  steps: Array<
    (params: {
      systemPrompt: string;
      messages: LLMConversationMessage[];
      tools: LLMToolDeclaration[];
      turnIndex: number;
    }) => Promise<LLMToolTurnResult> | LLMToolTurnResult
  >,
): { client: LLMJsonClient; calls: Array<{ systemPrompt: string; tools: LLMToolDeclaration[]; messages: LLMConversationMessage[] }> } {
  let idx = 0;
  const calls: Array<{ systemPrompt: string; tools: LLMToolDeclaration[]; messages: LLMConversationMessage[] }> = [];
  const client: LLMJsonClient = {
    config: { provider: "gemini", model: "phase1-test-model", timeoutMs: 5000, thinkingBudget: 0 },
    isConfigured: () => true,
    generateJson: async () => {
      throw new Error("generateJson unused");
    },
    chatWithTools: async ({ systemPrompt, messages, tools }) => {
      calls.push({ systemPrompt, tools, messages });
      const fn = steps[idx++];
      if (!fn) return { text: "Done.", toolCalls: [], modelUsed: "phase1-test-model" };
      return fn({ systemPrompt, messages, tools, turnIndex: idx - 1 });
    },
  };
  return { client, calls };
}

describe("Phase 1: Rule-Based Router, Tool Subsetting, Context Builder & Fast-Path", () => {
  describe("routeAgentTurn", () => {
    it("classifies CHITCHAT_INFO, EMOTIONAL_SUPPORT, FAST_ACTION, and PLANNER accurately (accented, unaccented, EN)", () => {
      expect(routeAgentTurn({ message: "Cảm ơn nhé, bạn làm được gì?" }).route).toBe("CHITCHAT_INFO");
      expect(routeAgentTurn({ message: "Cho tôi xem tổng quan các mục tiêu hiện tại" }).route).toBe("CHITCHAT_INFO");
      expect(routeAgentTurn({ message: "xin chao ban" }).route).toBe("CHITCHAT_INFO");

      expect(routeAgentTurn({ message: "Hôm nay mình mệt rã rời và kiệt sức quá" }).route).toBe("EMOTIONAL_SUPPORT");
      expect(routeAgentTurn({ message: "Mình stress quá, sợ không kịp deadline mất" }).route).toBe("EMOTIONAL_SUPPORT");
      expect(routeAgentTurn({ message: "I feel overwhelmed and exhausted today" }).route).toBe("EMOTIONAL_SUPPORT");

      expect(routeAgentTurn({ message: "Đánh dấu hoàn thành việc Gửi báo cáo tuần" }).route).toBe("FAST_ACTION");
      expect(routeAgentTurn({ message: "danh dau hoan thanh viec gui bao cao" }).route).toBe("FAST_ACTION");
      expect(routeAgentTurn({ message: "Đặt lịch Họp chốt sprint lúc 10h sáng mai trong 45 phút" }).route).toBe("FAST_ACTION");
      expect(routeAgentTurn({ message: "Dời hạn việc Viết tài liệu sang 2026-12-16" }).route).toBe("FAST_ACTION");
      expect(routeAgentTurn({ message: "Hôm nay tôi có lịch gì?" }).route).toBe("FAST_ACTION");
      expect(routeAgentTurn({ message: "Chiều nay còn khung trống nào 60 phút không?" }).route).toBe("FAST_ACTION");
      expect(routeAgentTurn({ message: "@[Chinh phục TOEIC 800] hiện đang có những việc nào chưa xong?" }).route).toBe("FAST_ACTION");

      expect(routeAgentTurn({ message: "Xóa việc Nháp ghi chú cũ" }).route).toBe("PLANNER");
      expect(routeAgentTurn({ message: "Lùi tất cả việc hôm nay sang mai" }).route).toBe("PLANNER");
      expect(routeAgentTurn({ message: "Lập kế hoạch học IELTS 6.5 trong 3 tháng" }).route).toBe("PLANNER");
      expect(routeAgentTurn({ message: "Tách việc Xây dựng trang thanh toán thành 2 bước nhỏ" }).route).toBe("PLANNER");
      expect(routeAgentTurn({ message: "Tôi muốn giỏi tiếng Anh hơn" }).route).toBe("PLANNER");
      expect(routeAgentTurn({ message: "Có nên nhận thêm job freelance tuần này không?" }).route).toBe("PLANNER");
      expect(routeAgentTurn({ message: "Tạo việc A và dời lịch B sang thứ 6" }).route).toBe("PLANNER");
      expect(routeAgentTurn({ message: "a".repeat(165) }).route).toBe("PLANNER");
      expect(routeAgentTurn({ message: "ok", hasAnswers: true }).route).toBe("PLANNER");
      expect(routeAgentTurn({ message: "ok", intentHint: "GOAL_PLAN" }).route).toBe("PLANNER");
    });

    it("executes in <1ms per call on average", () => {
      const samples = [
        "Cảm ơn bạn",
        "Đánh dấu hoàn thành việc A",
        "Hôm nay mình mệt rã rời quá",
        "Lập kế hoạch học Rust trong 2 tháng tới với 1h mỗi ngày",
      ];
      const t0 = performance.now();
      for (let i = 0; i < 200; i++) {
        routeAgentTurn({ message: samples[i % samples.length] });
      }
      const elapsedMs = performance.now() - t0;
      expect(elapsedMs / 200).toBeLessThan(1);
    });
  });

  describe("getToolDeclarationsForRoute", () => {
    it("returns compact subsets per route and significantly reduces schema bytes vs PLANNER", () => {
      const chitchat = getToolDeclarationsForRoute("CHITCHAT_INFO");
      const emotional = getToolDeclarationsForRoute("EMOTIONAL_SUPPORT");
      const fast = getToolDeclarationsForRoute("FAST_ACTION");
      const planner = getToolDeclarationsForRoute("PLANNER");

      expect(chitchat.map((t) => t.name)).toEqual(["get_workspace_overview", "get_saved_context"]);
      expect(emotional.map((t) => t.name)).toEqual([
        "get_schedule",
        "analyze_workload",
        "find_free_slots",
        "save_thinking_record",
        "record_capacity_feedback",
      ]);
      expect(fast.length).toBe(13);
      expect(fast.some((t) => t.name === "get_entity")).toBe(true);
      expect(planner.length).toBe(AGENT_TOOL_DECLARATIONS.length);
      expect(JSON.stringify(fast).length).toBeLessThan(JSON.stringify(planner).length * 0.5);
    });
  });

  describe("buildStaticSystemPrompt & context-builder", () => {
    it("produces byte-identical static prompts with zero dynamic dates or counts", () => {
      const routes = ["CHITCHAT_INFO", "EMOTIONAL_SUPPORT", "FAST_ACTION", "PLANNER"] as const;
      for (const route of routes) {
        const a = buildStaticSystemPrompt("vi", route);
        const b = buildStaticSystemPrompt("vi", route);
        expect(a).toBe(b);
        expect(a).not.toMatch(/2026-\d{2}-\d{2}/);
        expect(a).not.toContain("Today is");
      }
    });

    it("computes 14-day calendar accurately across month-end, year-end, and leap-year Feb 29", () => {
      expect(resolveWeekdayLabel("2026-12-11", "vi")).toBe("T6");
      expect(resolveWeekdayLabel("2026-12-13", "vi")).toBe("CN");
      expect(resolveWeekdayLabel("2026-12-11", "en")).toBe("Fri");

      const yearEnd = build14DayCalendarLines("2026-12-25", "vi");
      expect(yearEnd).toContain("2026-12-31 (T5)");
      expect(yearEnd).toContain("2027-01-01 (T6)");
      expect(yearEnd).toContain("2027-01-07 (T5)");

      const leap = build14DayCalendarLines("2028-02-26", "vi");
      expect(leap).toContain("2028-02-28 (T2)");
      expect(leap).toContain("2028-02-29 (T3)");
      expect(leap).toContain("2028-03-01 (T4)");
    });

    it("hydrates selectedGoalId and selectedProjectId and enforces entity caps", () => {
      const goals = Array.from({ length: 15 }, (_, i) => ({
        id: `g-${i}`,
        workspaceId: "ws-1",
        title: `Goal ${i}`,
        description: null,
        category: null,
        successCriteria: null,
        targetDate: "2027-01-01",
        status: "ACTIVE" as const,
        priorityTier: "TIER_1" as const,
        timeAllocationWeight: null,
        createdAt: "2026-12-01T00:00:00Z",
        updatedAt: "2026-12-01T00:00:00Z",
        archivedAt: null,
      }));
      const projects = Array.from({ length: 15 }, (_, i) => ({
        id: `p-${i}`,
        workspaceId: "ws-1",
        goalId: i === 0 ? "g-0" : null,
        name: `Project ${i}`,
        description: null,
        status: "ACTIVE" as const,
        startDate: null,
        deadline: "2026-12-28",
        createdAt: "2026-12-01T00:00:00Z",
        updatedAt: "2026-12-01T00:00:00Z",
        archivedAt: null,
      }));
      const actions = [
        {
          id: "a-1",
          workspaceId: "ws-1",
          goalId: null,
          projectId: "p-0",
          milestoneId: null,
          title: "Task 1",
          description: null,
          status: "COMPLETED" as const,
          priority: "HIGH" as const,
          dueDate: "2026-12-12",
          scheduledDate: null,
          estimatedDurationMinutes: 30,
          actualDurationMinutes: null,
          recurrenceRule: null,
          parentActionId: null,
          orderIndex: 0,
          createdAt: "2026-12-01T00:00:00Z",
          updatedAt: "2026-12-01T00:00:00Z",
          completedAt: "2026-12-02T00:00:00Z",
          archivedAt: null,
        },
        {
          id: "a-2",
          workspaceId: "ws-1",
          goalId: "g-0",
          projectId: null,
          milestoneId: null,
          title: "Task 2",
          description: null,
          status: "TODO" as const,
          priority: "MEDIUM" as const,
          dueDate: "2026-12-13",
          scheduledDate: null,
          estimatedDurationMinutes: 45,
          actualDurationMinutes: null,
          recurrenceRule: null,
          parentActionId: null,
          orderIndex: 1,
          createdAt: "2026-12-01T00:00:00Z",
          updatedAt: "2026-12-01T00:00:00Z",
          completedAt: null,
          archivedAt: null,
        },
      ];

      const block = buildTurnContextBlock({
        lang: "vi",
        today: "2026-12-11",
        timezone: "Asia/Ho_Chi_Minh",
        nowTime: "09:30",
        screenContext: { page: "goals", selectedGoalId: "g-0", selectedProjectId: "p-0" },
        goals,
        projects,
        actions,
        workingMemory: {
          recentEntities: Array.from({ length: 10 }, (_, i) => ({
            type: "action",
            id: `a-${i}`,
            title: `Recent ${i}`,
            updatedAt: "2026-12-11T00:00:00Z",
          })),
        },
        relevantMemory: Array.from({ length: 8 }, (_, i) => ({
          id: `m-${i}`,
          userId: "u-1",
          workspaceId: "ws-1",
          kind: "USER_CONTEXT" as const,
          title: `Mem ${i}`,
          summary: "Note",
          body: {},
          status: "CONFIRMED" as const,
          provenance: "USER_CONFIRMED" as const,
          impactLevel: "SOFT" as const,
          revisitConditions: [],
          revisitAfterDate: null,
          supersededById: null,
          createdAt: "2026-12-01T00:00:00Z",
          updatedAt: "2026-12-01T00:00:00Z",
        })),
      });

      expect(block).toContain('selectedGoal=g-0 "Goal 0" [status=ACTIVE, tier=TIER_1, target=2027-01-01, openActions=1/2 (50% done)]');
      expect(block).toContain('selectedProject=p-0 "Project 0" [status=ACTIVE, goalId=g-0, deadline=2026-12-28, openActions=0/1 (100% done)]');
      expect(block).toContain("- g-11 |");
      expect(block).not.toContain("- g-12 |");
      expect(block).toContain("- p-11 |");
      expect(block).not.toContain("- p-12 |");
      expect(block).toContain("- action a-5");
      expect(block).not.toContain("- action a-6");
      expect(block).toContain("Mem 4:");
      expect(block).not.toContain("Mem 5:");

      const minimalBlock = buildTurnContextBlock({
        lang: "vi",
        today: "2026-12-11",
        timezone: "Asia/Ho_Chi_Minh",
        nowTime: "09:30",
        minimal: true,
        screenContext: { page: "dashboard" },
        goals,
      });
      expect(minimalBlock).not.toContain("ActiveGoals:");
      expect(minimalBlock).not.toContain("Calendar14d:");
      expect(minimalBlock).toContain("Screen: page=dashboard");
    });
  });

  describe("UniversalAgentService Phase 1 execution behavior", () => {
    let app: AppInstance;
    let dbPath: string;
    let user: AuthenticatedUserContext;

    beforeAll(async () => {
      dbPath = path.join(os.tmpdir(), `flow-up-phase1-${Date.now()}.sqlite`);
      app = createApp({
        dbPath,
        config: { auth: { devMode: true }, ai: { enableFallback: false } },
      });
      const reg = await app.container.authService.register({
        email: "phase1-test@flow-up.vn",
        password: "password-1234",
      });
      if (!reg.success || reg.data.status !== "authenticated") throw new Error("Register failed");
      const ws = await app.container.workspaceService.createWorkspace(reg.data.user, "Phase 1 Space");
      if (!ws.success) throw new Error("Workspace failed");
      user = { ...reg.data.user, workspaceId: ws.data.id };
    });

    afterAll(async () => {
      await app?.close();
      try {
        fs.unlinkSync(dbPath);
      } catch {
        /* ignore */
      }
    });

    it("CHITCHAT_INFO skips heavy workspace/capacity load and passes only 2 tools", async () => {
      const { client, calls } = createRecordingLLM([
        () => ({ text: "Chào bạn! Tôi có thể hỗ trợ bạn quản lý mục tiêu và lịch trình.", toolCalls: [], modelUsed: "phase1-test" }),
      ]);

      const res = await app.container.universalAgentService.handleTurn(
        user,
        { message: "Cảm ơn bạn nhiều nhé!", today: "2026-12-11", timezone: "Asia/Ho_Chi_Minh", lang: "vi" },
        client,
      );

      expect(res.status).toBe("INFO");
      expect(res.capacitySummary).toBeUndefined();
      expect(calls).toHaveLength(1);
      expect(calls[0].tools.map((t) => t.name)).toEqual(["get_workspace_overview", "get_saved_context"]);

      const telemetry = app.container.agentRepository.listTelemetry(user.workspaceId!, { limit: 1 })[0];
      expect(telemetry.route).toBe("CHITCHAT_INFO");
      expect(telemetry.stepCount).toBe(1);
    });

    it("Single-Turn Fast Write executes LOW-risk FAST_ACTION in 1 LLM call (no Turn 1 call)", async () => {
      const act = await app.container.actionService.createAction(user, {
        title: "Kiểm tra email khách hàng",
        priority: "LOW",
        dueDate: "2026-12-11",
      });
      if (!act.success) throw new Error("Action setup failed");

      const { client, calls } = createRecordingLLM([
        () => ({
          toolCalls: [{ id: "fast-1", name: "complete_action", args: { actionId: act.data.id } }],
          modelUsed: "phase1-test",
        }),
        () => {
          throw new Error("Should not call Turn 1 LLM on Single-Turn Fast Write");
        },
      ]);

      const res = await app.container.universalAgentService.handleTurn(
        user,
        { message: "Đánh dấu hoàn thành việc Kiểm tra email khách hàng", today: "2026-12-11", lang: "vi" },
        client,
      );

      expect(res.status).toBe("EXECUTED");
      expect(res.receipt?.items).toHaveLength(1);
      expect(calls).toHaveLength(1);
      expect(calls[0].tools.length).toBe(13);
      expect(res.reply).toBeTruthy();

      const telemetry = app.container.agentRepository.listTelemetry(user.workspaceId!, { limit: 1 })[0];
      expect(telemetry.route).toBe("FAST_ACTION");
      expect(telemetry.stepCount).toBe(1);
      expect(telemetry.escalated).toBe(false);

      await app.container.universalAgentService.undoByReceiptId(user, res.receiptId!);
      await app.container.actionService.deleteAction(user, act.data.id);
    });

    it("auto-escalates FAST_ACTION -> PLANNER on schedule conflict and preserves telemetry", async () => {
      const existing = await app.container.actionService.createAction(user, {
        title: "Code feature X",
        priority: "MEDIUM",
        estimatedDurationMinutes: 120,
      });
      if (!existing.success) throw new Error("Action setup failed");
      const sched = await app.container.planningService.createSchedule(user, {
        actionId: existing.data.id,
        startAt: localDateTimeToISO("2026-12-12", 14, 0, "Asia/Ho_Chi_Minh"),
        endAt: localDateTimeToISO("2026-12-12", 16, 0, "Asia/Ho_Chi_Minh"),
      });

      const { client, calls } = createRecordingLLM([
        () => ({
          toolCalls: [
            {
              id: "ev-1",
              name: "create_scheduled_event",
              args: { title: "Họp đối tác", date: "2026-12-12", startHour: 15, durationMinutes: 60, priority: "HIGH" },
            },
          ],
          modelUsed: "phase1-test",
        }),
        () => ({
          text: "Khung 15:00 ngày mai đang trùng lịch 'Code feature X'. Vui lòng chọn phương án.",
          toolCalls: [],
          modelUsed: "phase1-test",
        }),
      ]);

      const res = await app.container.universalAgentService.handleTurn(
        user,
        { message: "Đặt lịch Họp đối tác lúc 15h ngày mai 60 phút", today: "2026-12-11", timezone: "Asia/Ho_Chi_Minh", lang: "vi" },
        client,
      );

      expect(res.status).toBe("NEEDS_CONFIRMATION");
      expect(res.warnings?.length).toBeGreaterThan(0);
      expect(calls).toHaveLength(2);
      expect(calls[0].tools.length).toBe(13); // started on FAST_ACTION
      expect(calls[1].tools.length).toBe(AGENT_TOOL_DECLARATIONS.length); // escalated to PLANNER

      const telemetry = app.container.agentRepository.listTelemetry(user.workspaceId!, { limit: 1 })[0];
      expect(telemetry.route).toBe("PLANNER");
      expect(telemetry.escalated).toBe(true);

      await app.container.planningService.deleteSchedule(user, sched.id);
      await app.container.actionService.deleteAction(user, existing.data.id);
    });

    it("executes parallel read tools and caches duplicate read calls per turn", async () => {
      const act = await app.container.actionService.createAction(user, { title: "Đọc tài liệu thiết kế" });
      if (!act.success) throw new Error("Action setup failed");

      const { client } = createRecordingLLM([
        () => ({
          toolCalls: [
            { id: "r1", name: "search_entities", args: { query: "tai lieu", types: ["action"] } },
            { id: "r2", name: "search_entities", args: { types: ["action"], query: "tai lieu" } }, // same args, different key order
            { id: "r3", name: "get_entity", args: { type: "action", id: act.data.id } },
          ],
          modelUsed: "phase1-test",
        }),
        ({ messages }) => {
          const toolMsg = messages[messages.length - 1];
          expect(toolMsg.role).toBe("tool");
          if (toolMsg.role === "tool") {
            expect(toolMsg.results).toHaveLength(3);
            expect(toolMsg.results[0].id).toBe("r1");
            expect(toolMsg.results[1].id).toBe("r2");
            expect(toolMsg.results[2].id).toBe("r3");
          }
          return { text: "Đã kiểm tra xong.", toolCalls: [], modelUsed: "phase1-test" };
        },
      ]);

      const res = await app.container.universalAgentService.handleTurn(
        user,
        { message: "Tìm và kiểm tra chi tiết việc tài liệu thiết kế giúp tôi", today: "2026-12-11", lang: "vi" },
        client,
      );

      expect(res.status).toBe("INFO");
      const telemetry = app.container.agentRepository.listTelemetry(user.workspaceId!, { limit: 1 })[0];
      expect(telemetry.toolCalls).toHaveLength(3);
      expect(telemetry.toolCalls[1].cached).toBe(true);

      await app.container.actionService.deleteAction(user, act.data.id);
    });

    it("falls back to direct DB query when get_schedule requests dates outside [today-7, today+60]", async () => {
      const farAct = await app.container.actionService.createAction(user, {
        title: "Họp tổng kết quý 2",
        estimatedDurationMinutes: 60,
      });
      if (!farAct.success) throw new Error("Setup failed");
      const farSched = await app.container.planningService.createSchedule(user, {
        actionId: farAct.data.id,
        startAt: localDateTimeToISO("2027-04-15", 10, 0, "Asia/Ho_Chi_Minh"),
        endAt: localDateTimeToISO("2027-04-15", 11, 0, "Asia/Ho_Chi_Minh"),
      });

      let fetchedCount = 0;
      const { client } = createRecordingLLM([
        () => ({
          toolCalls: [{ id: "gs-1", name: "get_schedule", args: { startDate: "2027-04-15", endDate: "2027-04-15" } }],
          modelUsed: "phase1-test",
        }),
        ({ messages }) => {
          const toolMsg = messages[messages.length - 1];
          if (toolMsg.role === "tool") {
            const scheds = toolMsg.results[0].response.schedules as Array<{ actionTitle: string }>;
            fetchedCount = scheds.length;
            expect(scheds.some((s) => s.actionTitle === "Họp tổng kết quý 2")).toBe(true);
          }
          return { text: "Ngày 2027-04-15 bạn có lịch Họp tổng kết quý 2.", toolCalls: [], modelUsed: "phase1-test" };
        },
      ]);

      const res = await app.container.universalAgentService.handleTurn(
        user,
        { message: "Ngày 2027-04-15 tôi có lịch gì?", today: "2026-12-11", timezone: "Asia/Ho_Chi_Minh", lang: "vi" },
        client,
      );

      expect(res.status).toBe("INFO");
      expect(fetchedCount).toBe(1);

      await app.container.planningService.deleteSchedule(user, farSched.id);
      await app.container.actionService.deleteAction(user, farAct.data.id);
    });

    it("passes empty tools array on summary pass after terminal create_goal_tree call", async () => {
      const { client, calls } = createRecordingLLM([
        () => ({
          toolCalls: [
            {
              id: "tree-1",
              name: "create_goal_tree",
              args: {
                rationale: "Lộ trình gọn 30p mỗi ngày.",
                goal: { title: "Học TypeScript thực chiến", targetDate: "2027-02-01", priorityTier: "TIER_1" },
                actions: [{ title: "Làm bài tập Generics", priority: "HIGH", dueDate: "2026-12-12", estimatedDurationMinutes: 30 }],
              },
            },
          ],
          modelUsed: "phase1-test",
        }),
        () => ({ text: "Đã phác thảo lộ trình TypeScript. Vui lòng duyệt bản nháp.", toolCalls: [], modelUsed: "phase1-test" }),
      ]);

      const res = await app.container.universalAgentService.handleTurn(
        user,
        { message: "Lập kế hoạch học TypeScript thực chiến trong 2 tháng", today: "2026-12-11", lang: "vi" },
        client,
      );

      expect(res.status).toBe("NEEDS_CONFIRMATION");
      expect(calls).toHaveLength(2);
      expect(calls[0].tools.length).toBe(AGENT_TOOL_DECLARATIONS.length);
      expect(calls[1].tools).toEqual([]);
    });
  });
});
