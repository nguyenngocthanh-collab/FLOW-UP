import { afterAll, beforeAll, describe, expect, it } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createApp, type AppInstance } from "../../src/server/app.ts";
import {
  detectAmbiguousShortInput,
  extractConstraintsFromText,
} from "../../src/modules/ai-orchestration/constraint-extractor.ts";
import type {
  LLMConversationMessage,
  LLMJsonClient,
  LLMToolDeclaration,
  LLMToolTurnResult,
} from "../../src/modules/ai-orchestration/model-registry.ts";
import type { AuthenticatedUserContext } from "../../src/modules/auth/auth.types.ts";
import { localDateTimeToISO } from "../../src/modules/planning/timezone-utils.ts";

function createScriptedLLM(
  steps: Array<
    (params: {
      systemPrompt: string;
      messages: LLMConversationMessage[];
      tools: LLMToolDeclaration[];
      turnIndex: number;
    }) => Promise<LLMToolTurnResult> | LLMToolTurnResult
  >,
): { client: LLMJsonClient; calls: Array<{ messages: LLMConversationMessage[]; tools: LLMToolDeclaration[] }> } {
  let idx = 0;
  const calls: Array<{ messages: LLMConversationMessage[]; tools: LLMToolDeclaration[] }> = [];
  const client: LLMJsonClient = {
    config: { provider: "gemini", model: "phase2-scripted", timeoutMs: 5000, thinkingBudget: 0 },
    isConfigured: () => true,
    generateJson: async () => {
      throw new Error("generateJson unused");
    },
    chatWithTools: async ({ messages, tools }) => {
      calls.push({ messages: messages.map((m) => structuredClone(m)), tools });
      const fn = steps[idx++];
      if (!fn) return { text: "Đã xong.", toolCalls: [], modelUsed: "phase2-scripted" };
      return fn({ systemPrompt: "", messages, tools, turnIndex: idx - 1 });
    },
  };
  return { client, calls };
}

describe("Phase 2: Controlled Loop, Auto Self-Repair & Hard-Input Mastery", () => {
  let app: AppInstance;
  let dbPath: string;
  let user: AuthenticatedUserContext;
  const TODAY = "2026-12-11";
  const TZ = "Asia/Ho_Chi_Minh";

  beforeAll(async () => {
    dbPath = path.join(os.tmpdir(), `flow-up-phase2-${Date.now()}.sqlite`);
    app = createApp({
      dbPath,
      config: { auth: { devMode: true }, ai: { enableFallback: false } },
    });
    const reg = await app.container.authService.register({
      email: "phase2-test@flow-up.vn",
      password: "password-1234",
    });
    if (!reg.success || reg.data.status !== "authenticated") throw new Error("Register failed");
    const ws = await app.container.workspaceService.createWorkspace(reg.data.user, "Phase 2 Space");
    if (!ws.success) throw new Error("Workspace create failed");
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

  describe("Controlled Loop & Auto Self-Repair", () => {
    it("enforces max turns (6 for PLANNER, 3 for FAST_ACTION) and emits wrapUpHint on penultimate turn", async () => {
      const a = await app.container.actionService.createAction(user, { title: "Check loop cap" });
      if (!a.success) throw new Error("Action setup failed");

      // FAST_ACTION loop must stop at 3 turns max
      const fastLoop = createScriptedLLM(
        Array.from({ length: 8 }, () => ({ messages }: { messages: LLMConversationMessage[] }) => ({
          toolCalls: [{ id: `r-${messages.length}`, name: "get_entity", args: { type: "action", id: a.data.id } }],
          modelUsed: "phase2-scripted",
        })),
      );
      await app.container.universalAgentService.handleTurn(
        user,
        { message: "Tìm việc Check loop cap", today: TODAY, timezone: TZ, lang: "vi" },
        fastLoop.client,
      );
      expect(fastLoop.calls).toHaveLength(3);
      // Penultimate turn (turn 1 -> messages fed into turn 2) includes wrapUpHint
      const turn2Msgs = fastLoop.calls[2].messages;
      const lastToolMsg = turn2Msgs[turn2Msgs.length - 1];
      expect(lastToolMsg.role).toBe("tool");
      if (lastToolMsg.role === "tool") {
        expect(String(lastToolMsg.results[0].response.wrapUpHint)).toContain("FINAL_TURN_NEXT");
      }

      // PLANNER loop must stop at 6 turns max
      const plannerLoop = createScriptedLLM(
        Array.from({ length: 10 }, (_, idx) => () => ({
          toolCalls: [{ id: `p-${idx}`, name: "search_entities", args: { query: `q${idx}` } }],
          modelUsed: "phase2-scripted",
        })),
      );
      await app.container.universalAgentService.handleTurn(
        user,
        { message: "Lập kế hoạch học Rust chuyên sâu và kiểm tra toàn bộ tải lịch", today: TODAY, timezone: TZ, lang: "vi" },
        plannerLoop.client,
      );
      expect(plannerLoop.calls).toHaveLength(6);

      await app.container.actionService.deleteAction(user, a.data.id);
    });

    it("runs 1 round of server-enforced Auto Self-Repair to resolve schedule conflicts before response", async () => {
      const existing = await app.container.actionService.createAction(user, {
        title: "Họp định kỳ sáng mai",
        priority: "HIGH",
        estimatedDurationMinutes: 60,
      });
      if (!existing.success) throw new Error("Setup failed");
      const sched = await app.container.planningService.createSchedule(user, {
        actionId: existing.data.id,
        startAt: localDateTimeToISO("2026-12-12", 10, 0, TZ),
        endAt: localDateTimeToISO("2026-12-12", 11, 0, TZ),
      });

      const { client, calls } = createScriptedLLM([
        // Turn 0: LLM schedules a conflicting block at 10:00 on 2026-12-12 (note: PLANNER route via >160 chars or explicit plan keyword)
        () => ({
          toolCalls: [
            {
              id: "ev1",
              name: "create_scheduled_event",
              args: { title: "Code tính năng mới", date: "2026-12-12", startHour: 10, durationMinutes: 60, priority: "MEDIUM" },
            },
          ],
          modelUsed: "phase2-scripted",
        }),
        // Turn 1: LLM attempts to conclude -> server intercepts with [AUTO_SELF_REPAIR]
        () => ({ text: "Tôi đã xếp lúc 10:00 ngày mai.", toolCalls: [], modelUsed: "phase2-scripted" }),
        // Turn 2: Repair turn picks a conflict-free slot (14:00) from injected top 5 free slots
        ({ messages }) => {
          const repairPrompt = messages[messages.length - 1];
          expect(repairPrompt.role).toBe("user");
          expect(repairPrompt.text).toContain("[AUTO_SELF_REPAIR]");
          expect(repairPrompt.text).toContain("Họp định kỳ sáng mai");
          return {
            toolCalls: [
              {
                id: "ev1-fixed",
                name: "create_scheduled_event",
                args: { title: "Code tính năng mới", date: "2026-12-12", startHour: 14, durationMinutes: 60, priority: "MEDIUM" },
              },
            ],
            modelUsed: "phase2-scripted",
          };
        },
        // Turn 3: Final confirmation after repair
        () => ({ text: "Đã tự động dời sang 14:00 ngày mai để tránh trùng lịch.", toolCalls: [], modelUsed: "phase2-scripted" }),
      ]);

      const res = await app.container.universalAgentService.handleTurn(
        user,
        {
          message: "Lập kế hoạch xếp lịch cho việc Code tính năng mới 60 phút vào ngày mai cho hợp lý",
          today: TODAY,
          timezone: TZ,
          lang: "vi",
        },
        client,
      );

      expect(calls).toHaveLength(4);
      expect(res.status).toBe("EXECUTED");
      expect(res.warnings).toBeUndefined();
      expect(res.reply).toContain("14:00");

      await app.container.universalAgentService.undoByReceiptId(user, res.receiptId!);
      await app.container.planningService.deleteSchedule(user, sched.id);
      await app.container.actionService.deleteAction(user, existing.data.id);
    });
  });

  describe("Hard Input 1: Short Ambiguous Inputs (Propose-First + Preview Gate)", () => {
    it("detectAmbiguousShortInput distinguishes ambiguous short commands from explicit/coref commands", () => {
      expect(detectAmbiguousShortInput("lên lịch giúp tôi", { routeSignals: ["ambiguous_short_plan"] }).isAmbiguousShort).toBe(true);
      expect(detectAmbiguousShortInput("sắp xếp lại tuần này").isAmbiguousShort).toBe(true);
      expect(detectAmbiguousShortInput("đặt lịch chạy bộ").isAmbiguousShort).toBe(true);

      expect(detectAmbiguousShortInput("đặt lịch chạy bộ lúc 6h30 sáng mai").isAmbiguousShort).toBe(false);
      expect(detectAmbiguousShortInput("xong rồi").isAmbiguousShort).toBe(false);
      expect(detectAmbiguousShortInput("dời nó sang chiều mai", { hasHistory: true }).isAmbiguousShort).toBe(false);
      expect(detectAmbiguousShortInput("thêm KPI cho mục tiêu chạy bộ").isAmbiguousShort).toBe(false);
    });

    it("forces NEEDS_CONFIRMATION Preview Card (0 auto-execute) on short ambiguous drafts and attaches quickReplies", async () => {
      const { client } = createScriptedLLM([
        () => ({
          toolCalls: [
            {
              id: "ev-amb",
              name: "create_scheduled_event",
              args: { title: "Chạy bộ", date: "2026-12-12", startHour: 6, startMinute: 30, durationMinutes: 30, priority: "MEDIUM" },
            },
          ],
          modelUsed: "phase2-scripted",
        }),
        () => ({ text: "Tôi gợi ý xếp Chạy bộ lúc 06:30 sáng mai (giả định 30 phút).", toolCalls: [], modelUsed: "phase2-scripted" }),
      ]);

      const res = await app.container.universalAgentService.handleTurn(
        user,
        { message: "đặt lịch chạy bộ", today: TODAY, timezone: TZ, lang: "vi" },
        client,
      );

      expect(res.status).toBe("NEEDS_CONFIRMATION");
      expect(res.proposalId).toBeTruthy();
      expect(res.preview?.length).toBeGreaterThan(0);
      expect(res.assumptions?.length).toBeGreaterThan(0);
      expect(res.quickReplies?.length).toBeGreaterThanOrEqual(2);
    });
  });

  describe("Hard Input 2: Long Narrative Constraint Extraction & Zero Violations", () => {
    it("extractConstraintsFromText accurately parses >=90% of Vietnamese constraints across realistic narratives", () => {
      const c1 = extractConstraintsFromText(
        "Mình đang đi làm full-time từ 8h30 đến 17h30 thứ 2 đến thứ 6, tối thứ 3 và thứ 5 có lớp yoga 19h-20h. Mục tiêu của mình là đạt IELTS 6.5 trước ngày 2027-04-30, chỉ rảnh khoảng 45 phút mỗi tối.",
        { today: TODAY, timeZone: TZ },
      );
      expect(c1.hardDeadlines.some((d) => d.dueDate === "2027-04-30")).toBe(true);
      expect(c1.fixedBusySlots.length).toBeGreaterThanOrEqual(2);
      expect(c1.fixedBusySlots.some((s) => s.daysOfWeek?.includes(1) && s.startMinute === 8 * 60 + 30 && s.endMinute === 17 * 60 + 30)).toBe(true);
      expect(c1.fixedBusySlots.some((s) => s.daysOfWeek?.includes(2) && s.daysOfWeek?.includes(4) && s.startMinute === 19 * 60 && s.endMinute === 20 * 60)).toBe(true);
      expect(c1.maxDailyMinutes).toBe(45);

      const c2 = extractConstraintsFromText(
        "Mình vừa ốm dậy tuần trước nên bác sĩ khuyên không thức khuya sau 22h và không làm việc liên tục quá 45 phút. Cần xong báo cáo trước ngày 2026-12-20.",
        { today: TODAY, timeZone: TZ },
      );
      expect(c2.energyLevel).toBe("LOW");
      expect(c2.noWorkAfterMinute).toBe(22 * 60);
      expect(c2.maxContinuousMinutes).toBe(45);
      expect(c2.hardDeadlines.some((d) => d.dueDate === "2026-12-20")).toBe(true);

      const c3 = extractConstraintsFromText(
        "Team mình cần launch bản MVP trước 2026-12-31. Tuần này bận họp khách hàng sáng thứ 2 và thứ 4 từ 9h-11h, không thể code giờ đó.",
        { today: TODAY, timeZone: TZ },
      );
      expect(c3.hardDeadlines.some((d) => d.dueDate === "2026-12-31")).toBe(true);
      expect(c3.fixedBusySlots.some((s) => s.daysOfWeek?.includes(1) && s.daysOfWeek?.includes(3) && s.startMinute === 9 * 60 && s.endMinute === 11 * 60)).toBe(true);
    });

    it("enforces extracted + declared hardConstraints in SSOT, blocks violating plans, and returns extractedConstraints + overload choices", async () => {
      const { client } = createScriptedLLM([
        () => ({
          toolCalls: [
            {
              id: "dc1",
              name: "declare_constraints",
              args: {
                hardDeadlines: [{ label: "Nộp khóa luận", dueDate: "2026-12-20" }],
                maxContinuousMinutes: 45,
                noWorkAfterMinute: 22 * 60,
              },
            },
          ],
          modelUsed: "phase2-scripted",
        }),
        () => ({
          toolCalls: [
            {
              id: "sim1",
              name: "simulate_changes",
              args: {
                operations: [
                  {
                    tool: "create_scheduled_event",
                    args: { title: "Code tối khuya", date: "2026-12-12", startHour: 21, durationMinutes: 90, priority: "HIGH" },
                  },
                ],
              },
            },
          ],
          modelUsed: "phase2-scripted",
        }),
        ({ messages }) => {
          const toolMsg = messages[messages.length - 1];
          expect(toolMsg.role).toBe("tool");
          if (toolMsg.role === "tool") {
            const simResp = toolMsg.results[0].response as {
              hardConstraintViolations?: Array<{ kind: string }>;
              suggestedFreeSlots?: unknown[];
            };
            expect((simResp.hardConstraintViolations ?? []).length).toBeGreaterThanOrEqual(2); // NO_WORK_AFTER + MAX_CONTINUOUS
            expect((simResp.suggestedFreeSlots ?? []).length).toBeGreaterThan(0);
          }
          // Now propose an overloaded goal tree violating daily capacity so user gets deficit + 2-3 trade-off choices
          return {
            toolCalls: [
              {
                id: "gt1",
                name: "create_goal_tree",
                args: {
                  rationale: "Thử dồn 450 phút vào 1 ngày.",
                  goal: { title: "Nộp khóa luận", targetDate: "2026-12-20", priorityTier: "TIER_1" },
                  actions: [
                    { title: "Chương 1", dueDate: "2026-12-12", estimatedDurationMinutes: 240, priority: "HIGH" },
                    { title: "Chương 2", dueDate: "2026-12-12", estimatedDurationMinutes: 210, priority: "HIGH" },
                  ],
                },
              },
            ],
            modelUsed: "phase2-scripted",
          };
        },
        () => ({ text: "Kế hoạch này đang thiếu quỹ giờ; vui lòng chọn phương án giãn tải.", toolCalls: [], modelUsed: "phase2-scripted" }),
      ]);

      const res = await app.container.universalAgentService.handleTurn(
        user,
        {
          message:
            "Mình vừa ốm dậy tuần trước nên bác sĩ khuyên không thức khuya sau 22h và không làm việc liên tục quá 45 phút. Hiện mình phải nộp khóa luận trước 2026-12-20 và tối thứ 3, thứ 5 bận tập vật lý trị liệu từ 19h-20h.",
          today: TODAY,
          timezone: TZ,
          lang: "vi",
        },
        client,
      );

      expect(res.status).toBe("NEEDS_CONFIRMATION");
      expect(res.extractedConstraints).toBeDefined();
      expect(res.extractedConstraints?.noWorkAfterMinute).toBe(22 * 60);
      expect(res.extractedConstraints?.maxContinuousMinutes).toBe(45);
      expect(res.warnings?.some((w) => w.includes("thiếu"))).toBe(true);
      expect(res.choices?.length).toBeGreaterThanOrEqual(2);
    });
  });

  describe("Hard Input 3: Emotional Support Hard Mutation Lock", () => {
    it("blocks any task/schedule mutation attempted on EMOTIONAL_SUPPORT and returns quickReplies with 1 default", async () => {
      const act = await app.container.actionService.createAction(user, {
        title: "Chuẩn bị bài thuyết trình",
        priority: "HIGH",
        dueDate: TODAY,
      });
      if (!act.success) throw new Error("Setup failed");

      const { client } = createScriptedLLM([
        // Even if LLM erroneously tries to delete/shift on an emotional turn, server blocks it!
        () => ({
          toolCalls: [
            { id: "del1", name: "delete_entity", args: { entityType: "action", id: act.data.id, reason: "User tired" } },
            { id: "wk1", name: "analyze_workload", args: { startDate: TODAY, horizonDays: 3 } },
          ],
          modelUsed: "phase2-scripted",
        }),
        ({ messages }) => {
          const toolMsg = messages[messages.length - 1];
          expect(toolMsg.role).toBe("tool");
          if (toolMsg.role === "tool") {
            expect(toolMsg.results[0].response.blocked).toBe(true);
            expect(String(toolMsg.results[0].response.reason)).toContain("EMOTIONAL_SUPPORT_NO_MUTATION");
          }
          return {
            text: "Nghe bạn đang rất mệt — mình không tự ý xóa hay đổi lịch gì cả. Bạn chọn thử 1 gợi ý nhẹ nhàng bên dưới nhé.",
            toolCalls: [],
            modelUsed: "phase2-scripted",
          };
        },
      ]);

      const res = await app.container.universalAgentService.handleTurn(
        user,
        { message: "Hôm nay mình mệt rã rời và kiệt sức quá, nhìn việc mà nản.", today: TODAY, timezone: TZ, lang: "vi" },
        client,
      );

      expect(res.status).toBe("INFO");
      expect(res.receipt).toBeUndefined();
      expect(res.quickReplies).toBeDefined();
      expect(res.quickReplies!.length).toBeGreaterThanOrEqual(2);
      expect(res.quickReplies!.length).toBeLessThanOrEqual(4);
      expect(res.quickReplies!.filter((q) => q.isDefault).length).toBe(1);

      // Action still exists untouched in DB
      const checkAct = await app.container.actionService.getAction(user, act.data.id);
      expect(checkAct.success).toBe(true);

      await app.container.actionService.deleteAction(user, act.data.id);
    });
  });
});
