import { afterAll, beforeAll, describe, expect, it } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createApp, type AppInstance } from "../../src/server/app.ts";
import {
  LLMProviderError,
  type GroundedLookupResult,
  type LLMConversationMessage,
  type LLMJsonClient,
  type LLMToolDeclaration,
  type LLMToolTurnResult,
} from "../../src/modules/ai-orchestration/model-registry.ts";
import type { AuthenticatedUserContext } from "../../src/modules/auth/auth.types.ts";
import { localDateTimeToISO } from "../../src/modules/planning/timezone-utils.ts";

type ScriptStep = (params: {
  messages: LLMConversationMessage[];
  tools: LLMToolDeclaration[];
  turnIndex: number;
}) => Promise<LLMToolTurnResult> | LLMToolTurnResult;

function createScriptedLLM(
  steps: ScriptStep[],
  lookupFn?: (query: string) => Promise<GroundedLookupResult>,
): LLMJsonClient {
  let idx = 0;
  return {
    config: { provider: "gemini", model: "scripted-test", timeoutMs: 5000 },
    isConfigured: () => true,
    generateJson: async () => {
      throw new Error("Not expected in tool-calling agent tests");
    },
    chatWithTools: async ({ messages, tools }) => {
      const fn = steps[idx++];
      if (!fn) return { text: "Done.", toolCalls: [], modelUsed: "scripted-test" };
      return fn({ messages, tools, turnIndex: idx - 1 });
    },
    groundedLookup: lookupFn,
  };
}

function getLastToolResponse(messages: LLMConversationMessage[]): Record<string, unknown> | undefined {
  for (let i = messages.length - 1; i >= 0; i--) {
    const m = messages[i];
    if (m.role === "tool" && m.results.length > 0) {
      return m.results[0].response;
    }
  }
  return undefined;
}

describe("Universal Adaptive Reasoning & Planning Agent — 13+ Core Scenarios", () => {
  let app: AppInstance;
  let dbPath: string;
  let user: AuthenticatedUserContext;

  beforeAll(async () => {
    dbPath = path.join(os.tmpdir(), `flow-up-universal-agent-${Date.now()}.sqlite`);
    app = createApp({
      dbPath,
      config: { auth: { devMode: true }, ai: { enableFallback: false } },
    });
    const reg = await app.container.authService.register({
      email: "universal@flow-up.vn",
      password: "password-1234",
    });
    if (!reg.success || reg.data.status !== "authenticated") throw new Error("Register failed");
    const ws = await app.container.workspaceService.createWorkspace(reg.data.user, "Universal Space");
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

  it("Case 1: fuzzy-resolves multi-action delete, requires confirmation, executes & undoes cleanly", async () => {
    const a1 = await app.container.actionService.createAction(user, { title: "Hoàn thiện slide trình bày bài toán" });
    const a2 = await app.container.actionService.createAction(user, { title: "Điểm khác biệt AI của sản phẩm" });
    if (!a1.success || !a2.success) throw new Error("Setup actions failed");

    const llm = createScriptedLLM([
      () => ({
        toolCalls: [
          { id: "c1", name: "search_entities", args: { query: "slide trinh bay bai toan", types: ["action"] } },
          { id: "c2", name: "search_entities", args: { query: "diem khac biet ai", types: ["action"] } },
        ],
        modelUsed: "scripted",
      }),
      ({ messages }) => {
        const toolMsg = messages[messages.length - 1];
        expect(toolMsg.role).toBe("tool");
        return {
          toolCalls: [
            { id: "d1", name: "delete_entity", args: { entityType: "action", id: a1.data.id, reason: "User requested removal" } },
            { id: "d2", name: "delete_entity", args: { entityType: "action", id: a2.data.id, reason: "User requested removal" } },
          ],
          modelUsed: "scripted",
        };
      },
      () => ({ text: "Tôi đã tìm thấy 2 việc tương ứng. Vui lòng xác nhận để lưu trữ/xóa.", toolCalls: [], modelUsed: "scripted" }),
    ]);

    const res = await app.container.universalAgentService.handleTurn(
      user,
      { message: "xoá hoàn thiện slide trình bày bài toán, và điểm khác biệt ai", lang: "vi", today: "2026-12-10" },
      llm,
    );

    expect(res.status).toBe("NEEDS_CONFIRMATION");
    expect(res.proposalId).toBeTruthy();
    expect(res.confirmation?.riskLevel).toBe("HIGH");
    expect(res.preview?.length).toBe(2);

    const approved = await app.container.universalAgentService.approveProposal(user, res.proposalId!, { lang: "vi" });
    expect(approved.receiptId).toBeTruthy();

    const afterDelete = await app.container.actionService.listActions(user, {});
    expect(afterDelete.success && afterDelete.data.some((x) => x.id === a1.data.id)).toBe(false);

    // Undo restores both archived actions!
    const reverted = await app.container.universalAgentService.undoByReceiptId(user, approved.receiptId!);
    expect(reverted).toBeGreaterThanOrEqual(2);
    const afterUndo = await app.container.actionService.listActions(user, {});
    expect(afterUndo.success && afterUndo.data.some((x) => x.id === a1.data.id)).toBe(true);
    expect(afterUndo.success && afterUndo.data.some((x) => x.id === a2.data.id)).toBe(true);

    await app.container.actionService.deleteAction(user, a1.data.id);
    await app.container.actionService.deleteAction(user, a2.data.id);
  });

  it("Case 2: warns of overload and generates spread-out trade-off options when shifting today's tasks onto a full tomorrow", async () => {
    const todayAct = await app.container.actionService.createAction(user, {
      title: "Viết tài liệu API",
      dueDate: "2026-12-10",
      estimatedDurationMinutes: 120,
      priority: "HIGH",
    });
    const tmrAct = await app.container.actionService.createAction(user, {
      title: "Họp sprint dài",
      dueDate: "2026-12-11",
      estimatedDurationMinutes: 300,
    });
    if (!todayAct.success || !tmrAct.success) throw new Error("Setup failed");
    const tmrSched = await app.container.planningService.createSchedule(user, {
      actionId: tmrAct.data.id,
      startAt: localDateTimeToISO("2026-12-11", 9, 0, "Asia/Ho_Chi_Minh"),
      endAt: localDateTimeToISO("2026-12-11", 14, 0, "Asia/Ho_Chi_Minh"),
    });

    const llm = createScriptedLLM([
      () => ({
        toolCalls: [
          {
            id: "w1",
            name: "analyze_workload",
            args: {
              startDate: "2026-12-10",
              hypotheticalChanges: { shiftDueDates: [{ actionId: todayAct.data.id, toDate: "2026-12-11" }] },
            },
          },
          { id: "s1", name: "shift_due_date", args: { actionId: todayAct.data.id, toDate: "2026-12-11" } },
        ],
        modelUsed: "scripted",
      }),
      () => ({
        text: "Ngày mai đã có 5h lịch họp — dời thêm sẽ quá tải (>116%). Bạn chọn phương án bên dưới nhé.",
        toolCalls: [],
        modelUsed: "scripted",
      }),
    ]);

    const res = await app.container.universalAgentService.handleTurn(
      user,
      { message: "Lùi tất cả việc hôm nay sang mai", lang: "vi", today: "2026-12-10", timezone: "Asia/Ho_Chi_Minh" },
      llm,
    );

    expect(res.status).toBe("NEEDS_CONFIRMATION");
    expect(res.warnings?.length).toBeGreaterThan(0);
    expect(res.choices?.length).toBeGreaterThanOrEqual(2);
    expect(res.confirmation?.lighterOperations).toBeDefined();

    await app.container.planningService.deleteSchedule(user, tmrSched.id);
    await app.container.actionService.deleteAction(user, todayAct.data.id);
    await app.container.actionService.deleteAction(user, tmrAct.data.id);
  });

  it("Case 3: executes multi-update (change deadline + lower priority) in a single turn", async () => {
    const proj = await app.container.workspaceService.createProject(user, { name: "Đồ án tốt nghiệp", deadline: "2026-12-18" });
    const act = await app.container.actionService.createAction(user, { title: "Viết báo cáo tiến độ", priority: "HIGH" });
    if (!proj.success || !act.success) throw new Error("Setup failed");

    const llm = createScriptedLLM([
      () => ({
        toolCalls: [
          { id: "u1", name: "update_entity", args: { entityType: "project", id: proj.data.id, patch: { deadline: "2026-12-11" } } },
          { id: "u2", name: "update_entity", args: { entityType: "action", id: act.data.id, patch: { priority: "LOW" } } },
        ],
        modelUsed: "scripted",
      }),
      () => ({ text: "Đã đổi hạn đồ án sang thứ 6 (2026-12-11) và hạ ưu tiên việc báo cáo xuống Thấp.", toolCalls: [], modelUsed: "scripted" }),
    ]);

    const res = await app.container.universalAgentService.handleTurn(
      user,
      { message: "Đổi hạn đồ án sang thứ 6, hạ ưu tiên việc báo cáo", lang: "vi", today: "2026-12-10" },
      llm,
    );

    expect(res.status).toBe("EXECUTED");
    expect(res.receipt?.items.length).toBe(2);
    const updatedAct = await app.container.actionService.getAction(user, act.data.id);
    expect(updatedAct.success && updatedAct.data.priority).toBe("LOW");

    await app.container.universalAgentService.undoByReceiptId(user, res.receiptId!);
    const revertedAct = await app.container.actionService.getAction(user, act.data.id);
    expect(revertedAct.success && revertedAct.data.priority).toBe("HIGH");

    await app.container.actionService.deleteAction(user, act.data.id);
    await app.container.workspaceService.deleteProject(user, proj.data.id);
  });

  it("Case 4: handles vague goal by asking targeted questions then building a full plan with Measurement", async () => {
    const llmTurn1 = createScriptedLLM([
      () => ({
        toolCalls: [
          {
            id: "ask1",
            name: "ask_user",
            args: {
              reply: "Để lên lộ trình tiếng Anh sát thực tế, cho tôi biết nhanh 2 điểm:",
              questions: [
                {
                  id: "goal_focus",
                  question: "Mục tiêu ưu tiên nhất là gì?",
                  options: ["Giao tiếp công việc", "Đạt IELTS 6.5+", "Đọc tài liệu kỹ thuật"],
                  recommendedOption: "Giao tiếp công việc",
                  why: "Quyết định phương pháp luyện tập và KPI đo lường.",
                },
                {
                  id: "daily_time",
                  question: "Bạn dành được bao nhiêu phút mỗi ngày?",
                  options: ["30 phút/ngày", "60 phút/ngày"],
                  recommendedOption: "30 phút/ngày",
                  why: "Khớp với quỹ giờ khả dụng để không bị đứt gánh.",
                },
              ],
            },
          },
        ],
        modelUsed: "scripted",
      }),
    ]);

    const t1 = await app.container.universalAgentService.handleTurn(
      user,
      { message: "Tôi muốn giỏi tiếng Anh hơn", lang: "vi", today: "2026-12-10" },
      llmTurn1,
    );
    expect(t1.status).toBe("ASK_QUESTIONS");
    expect(t1.questions?.length).toBe(2);
    expect(t1.questions?.[0].why).toBeTruthy();

    const llmTurn2 = createScriptedLLM([
      () => ({
        toolCalls: [
          {
            id: "plan1",
            name: "create_goal_tree",
            args: {
              rationale: "Lịch hiện tại thoáng buổi tối, 30p/ngày đủ duy trì liên tục 90 ngày.",
              expectedOutcome: "Phản xạ giao tiếp trôi chảy trong các cuộc họp 15 phút.",
              estimatedResources: ["30 phút/ngày", "Tài liệu shadow speaking"],
              estimatedCosts: ["0đ (tự học có cấu trúc)"],
              risks: [{ risk: "Bỏ giữa chừng sau 2 tuần", mitigation: "Giữ phiên ngắn 30 phút." }],
              goal: { title: "Giao tiếp tiếng Anh công việc tự tin", targetDate: "2027-03-10", priorityTier: "TIER_1" },
              milestones: [{ title: "Hoàn thành 30 buổi luyện nói liên tiếp", targetDate: "2027-01-15" }],
              measurements: [{ label: "Số phút luyện nói mỗi tuần", valueType: "NUMBER", unit: "phút", targetValue: 210 }],
              actions: [{ title: "Shadowing 15 phút + ghi âm tự phản hồi", priority: "HIGH", estimatedDurationMinutes: 30 }],
            },
          },
        ],
        modelUsed: "scripted",
      }),
      () => ({ text: "Tôi đã phác thảo kế hoạch tiếng Anh kèm KPI theo dõi.", toolCalls: [], modelUsed: "scripted" }),
    ]);

    const t2 = await app.container.universalAgentService.handleTurn(
      user,
      {
        sessionId: t1.sessionId,
        message: "Tôi muốn giỏi tiếng Anh hơn",
        originalPrompt: "Tôi muốn giỏi tiếng Anh hơn",
        answers: { goal_focus: "Giao tiếp công việc", daily_time: "30 phút/ngày" },
        lang: "vi",
        today: "2026-12-10",
      },
      llmTurn2,
    );

    expect(t2.status).toBe("NEEDS_CONFIRMATION");
    expect(t2.planBlueprint?.measurements?.length).toBe(1);
    expect(t2.planBlueprint?.rationale).toContain("30p/ngày");
  });

  it("Case 5: detects collision with 2 tasks on Saturday 14:00 and proposes conflict-free relocation", async () => {
    const a1 = await app.container.actionService.createAction(user, { title: "Code module B", priority: "MEDIUM" });
    const a2 = await app.container.actionService.createAction(user, { title: "Ôn tập kiến trúc", priority: "LOW" });
    if (!a1.success || !a2.success) throw new Error("Setup failed");
    const s1 = await app.container.planningService.createSchedule(user, {
      actionId: a1.data.id,
      startAt: localDateTimeToISO("2026-12-12", 14, 0, "Asia/Ho_Chi_Minh"),
      endAt: localDateTimeToISO("2026-12-12", 15, 0, "Asia/Ho_Chi_Minh"),
    });
    const s2 = await app.container.planningService.createSchedule(user, {
      actionId: a2.data.id,
      startAt: localDateTimeToISO("2026-12-12", 15, 0, "Asia/Ho_Chi_Minh"),
      endAt: localDateTimeToISO("2026-12-12", 16, 0, "Asia/Ho_Chi_Minh"),
    });

    const llm = createScriptedLLM([
      () => ({
        toolCalls: [
          {
            id: "w",
            name: "analyze_workload",
            args: {
              startDate: "2026-12-12",
              hypotheticalChanges: {
                addSchedules: [
                  {
                    title: "Họp nhóm",
                    startAt: localDateTimeToISO("2026-12-12", 14, 0, "Asia/Ho_Chi_Minh"),
                    endAt: localDateTimeToISO("2026-12-12", 16, 0, "Asia/Ho_Chi_Minh"),
                    priority: "URGENT",
                  },
                ],
              },
            },
          },
          {
            id: "ev",
            name: "create_scheduled_event",
            args: { title: "Họp nhóm", priority: "URGENT", date: "2026-12-12", startHour: 14, durationMinutes: 120 },
          },
        ],
        modelUsed: "scripted",
      }),
      () => ({ text: "Khung 14h thứ 7 trùng 2 việc. Vui lòng chọn phương án xử lý:", toolCalls: [], modelUsed: "scripted" }),
    ]);

    const res = await app.container.universalAgentService.handleTurn(
      user,
      { message: "Thêm họp nhóm 14h thứ 7, bắt buộc", lang: "vi", today: "2026-12-10", timezone: "Asia/Ho_Chi_Minh" },
      llm,
    );

    expect(res.status).toBe("NEEDS_CONFIRMATION");
    expect(res.warnings?.some((w) => w.includes("Code module B") && w.includes("Ôn tập kiến trúc"))).toBe(true);
    expect(res.choices?.length).toBeGreaterThanOrEqual(2);

    await app.container.planningService.deleteSchedule(user, s1.id);
    await app.container.planningService.deleteSchedule(user, s2.id);
    await app.container.actionService.deleteAction(user, a1.data.id);
    await app.container.actionService.deleteAction(user, a2.data.id);
  });

  it("Case 6: replies naturally to gratitude / capability questions without forcing Goal creation", async () => {
    const llm = createScriptedLLM([
      () => ({
        text: "Không có gì! Tôi có thể giúp bạn phân tích quyết định, rà soát quá tải lịch, tạo/sửa/xóa mục tiêu & lịch trình.",
        toolCalls: [],
        modelUsed: "scripted",
      }),
    ]);

    const res = await app.container.universalAgentService.handleTurn(
      user,
      { message: "Cảm ơn nhé, bạn làm được gì?", lang: "vi", today: "2026-12-10" },
      llm,
    );
    expect(res.status).toBe("INFO");
    expect(res.receipt).toBeUndefined();
    expect(res.confirmation).toBeUndefined();
  });

  it("Case 7: resolves coreference ('dời nó sang chiều mai') via persisted working memory", async () => {
    const llm1 = createScriptedLLM([
      () => ({
        toolCalls: [
          {
            id: "c1",
            name: "create_entity",
            args: { entityType: "action", data: { title: "Chuẩn bị đề cương", dueDate: "2026-12-10", estimatedDurationMinutes: 45 } },
          },
        ],
        modelUsed: "scripted",
      }),
      () => ({ text: "Đã tạo việc 'Chuẩn bị đề cương' cho hôm nay.", toolCalls: [], modelUsed: "scripted" }),
    ]);

    const turn1 = await app.container.universalAgentService.handleTurn(
      user,
      { message: "Tạo việc Chuẩn bị đề cương hôm nay", lang: "vi", today: "2026-12-10" },
      llm1,
    );
    expect(turn1.status).toBe("EXECUTED");
    const createdId = turn1.receipt!.undo.createdActionIds[0];

    const llm2 = createScriptedLLM([
      ({ messages }) => {
        // Session working memory must expose createdId in system prompt; simulate LLM reading it and scheduling
        expect(messages.length).toBeGreaterThanOrEqual(2);
        return {
          toolCalls: [
            {
              id: "sch1",
              name: "schedule_action",
              args: { actionId: createdId, date: "2026-12-11", startHour: 14, durationMinutes: 45 },
            },
          ],
          modelUsed: "scripted",
        };
      },
      () => ({ text: "Đã xếp 'Chuẩn bị đề cương' sang 14:00 chiều mai.", toolCalls: [], modelUsed: "scripted" }),
    ]);

    const turn2 = await app.container.universalAgentService.handleTurn(
      user,
      { sessionId: turn1.sessionId, message: "dời nó sang chiều mai", lang: "vi", today: "2026-12-10" },
      llm2,
    );
    expect(turn2.status).toBe("EXECUTED");
    expect(turn2.receipt?.undo.createdScheduleIds.length).toBe(1);

    await app.container.universalAgentService.undoByReceiptId(user, turn2.receiptId!);
    await app.container.universalAgentService.undoByReceiptId(user, turn1.receiptId!);
  });

  it("Case 8: disambiguates via ask_user when multiple matching entities exist", async () => {
    const a1 = await app.container.actionService.createAction(user, { title: "Báo cáo tuần 1" });
    const a2 = await app.container.actionService.createAction(user, { title: "Báo cáo tài chính" });
    const a3 = await app.container.actionService.createAction(user, { title: "Báo cáo thực tập" });
    if (!a1.success || !a2.success || !a3.success) throw new Error("Setup failed");

    const llm = createScriptedLLM([
      () => ({ toolCalls: [{ id: "s1", name: "search_entities", args: { query: "báo cáo", types: ["action"] } }], modelUsed: "scripted" }),
      ({ messages }) => {
        const resp = getLastToolResponse(messages) as { matches: Array<{ id: string; title: string }> };
        expect(resp.matches.length).toBeGreaterThanOrEqual(3);
        return {
          toolCalls: [
            {
              id: "ask",
              name: "ask_user",
              args: {
                reply: "Có 3 việc liên quan đến 'báo cáo'. Bạn muốn xóa việc nào?",
                questions: [
                  {
                    id: "target",
                    question: "Chọn việc cần xóa:",
                    options: resp.matches.slice(0, 3).map((m) => m.title),
                    why: "Tránh xóa nhầm công việc khác.",
                  },
                ],
              },
            },
          ],
          modelUsed: "scripted",
        };
      },
    ]);

    const res = await app.container.universalAgentService.handleTurn(
      user,
      { message: "xoá việc báo cáo", lang: "vi", today: "2026-12-10" },
      llm,
    );
    expect(res.status).toBe("ASK_QUESTIONS");
    expect(res.questions?.[0].options.length).toBe(3);

    await app.container.actionService.deleteAction(user, a1.data.id);
    await app.container.actionService.deleteAction(user, a2.data.id);
    await app.container.actionService.deleteAction(user, a3.data.id);
  });

  it("Case 9: flags an overloaded/infeasible plan with NEEDS_CONFIRMATION and a lighter alternative", async () => {
    const llm = createScriptedLLM([
      () => ({
        toolCalls: [
          {
            id: "tree",
            name: "create_goal_tree",
            args: {
              rationale: "Thử thách cường độ rất cao.",
              goal: { title: "Học 10 kỹ năng trong 1 ngày", targetDate: "2026-12-11" },
              actions: [
                { title: "Kỹ năng 1", dueDate: "2026-12-11", estimatedDurationMinutes: 240, priority: "HIGH" },
                { title: "Kỹ năng 2", dueDate: "2026-12-11", estimatedDurationMinutes: 240, priority: "HIGH" },
              ],
            },
          },
        ],
        modelUsed: "scripted",
      }),
      () => ({ text: "Kế hoạch này vượt quá sức chứa 6h/ngày.", toolCalls: [], modelUsed: "scripted" }),
    ]);

    const res = await app.container.universalAgentService.handleTurn(
      user,
      { message: "Lập kế hoạch học 10 kỹ năng xong ngày mai", lang: "vi", today: "2026-12-10" },
      llm,
    );
    expect(res.status).toBe("NEEDS_CONFIRMATION");
    expect(res.confirmation?.riskLevel).toBe("HIGH");
    expect(res.confirmation?.lighterOperations).toBeDefined();
  });

  it("Case 10: runs schema repair loop on invalid tool call and fails honestly after >2 invalid attempts", async () => {
    // 10a: repairs successfully on 2nd attempt
    const repairSuccessLLM = createScriptedLLM([
      () => ({
        toolCalls: [{ id: "bad1", name: "create_scheduled_event", args: { title: "Họp" } }], // missing date/startHour/duration
        modelUsed: "scripted",
      }),
      ({ messages }) => {
        const err = getLastToolResponse(messages) as { error?: string };
        expect(err.error).toContain("Schema validation failed");
        return {
          toolCalls: [
            { id: "ok1", name: "create_scheduled_event", args: { title: "Họp", date: "2026-12-15", startHour: 10, durationMinutes: 30 } },
          ],
          modelUsed: "scripted",
        };
      },
      () => ({ text: "Đã tạo lịch họp.", toolCalls: [], modelUsed: "scripted" }),
    ]);

    const okRes = await app.container.universalAgentService.handleTurn(
      user,
      { message: "Đặt lịch họp 10h ngày 15/12", lang: "vi", today: "2026-12-10" },
      repairSuccessLLM,
    );
    expect(okRes.status).toBe("EXECUTED");
    await app.container.universalAgentService.undoByReceiptId(user, okRes.receiptId!);

    // 10b: exceeds maxRepairAttempts (2) → honest error
    const repairFailLLM = createScriptedLLM([
      () => ({ toolCalls: [{ id: "b1", name: "create_scheduled_event", args: {} }], modelUsed: "scripted" }),
      () => ({ toolCalls: [{ id: "b2", name: "create_scheduled_event", args: {} }], modelUsed: "scripted" }),
      () => ({ toolCalls: [{ id: "b3", name: "create_scheduled_event", args: {} }], modelUsed: "scripted" }),
    ]);

    const failRes = await app.container.universalAgentService.handleTurn(
      user,
      { message: "Làm cái gì đó", lang: "vi", today: "2026-12-10" },
      repairFailLLM,
    );
    expect(failRes.status).toBe("INFO");
    expect(failRes.warnings?.length).toBeGreaterThan(0);
  });

  it("Case 11: surfaces 429 rate-limit honestly without fake fallback templates", async () => {
    const rateLimitedLLM: LLMJsonClient = {
      config: { provider: "gemini", model: "rate-limited", timeoutMs: 5000 },
      isConfigured: () => true,
      generateJson: async () => { throw new Error("unused"); },
      chatWithTools: async () => {
        throw new LLMProviderError("AI_PROVIDER_RATE_LIMITED", "AI đang chạm giới hạn lưu lượng (429).", 429);
      },
    };

    const res = await app.container.universalAgentService.handleTurn(
      user,
      { message: "Lập kế hoạch học Rust", lang: "vi", today: "2026-12-10" },
      rateLimitedLLM,
    );
    expect(res.status).toBe("INFO");
    expect(res.reply).toContain("429");
    expect(res.questions).toBeUndefined();
  });

  it("Case 12: reports partial failure honestly when one operation in a batch fails", async () => {
    const goodAct = await app.container.actionService.createAction(user, { title: "Việc hợp lệ" });
    if (!goodAct.success) throw new Error("Setup failed");

    const exec = await app.container.universalAgentService.handleTurn(
      user,
      { message: "Hoàn thành việc hợp lệ và sửa việc không tồn tại", lang: "vi", today: "2026-12-10" },
      createScriptedLLM([
        () => ({
          toolCalls: [
            { id: "c1", name: "complete_action", args: { actionId: goodAct.data.id } },
            { id: "c2", name: "update_entity", args: { entityType: "action", id: "non-existent-id", patch: { priority: "LOW" } } },
          ],
          modelUsed: "scripted",
        }),
      ]),
    );

    // Server validation catches the non-existent id cleanly before partial execution
    expect(exec.status).toBe("INFO");
    expect(exec.warnings?.length).toBeGreaterThan(0);

    // Also test direct partial failure during execution (e.g. second schedule conflicts with first)
    const { executeAgentOperations } = await import("../../src/modules/ai-orchestration/agent-operations.ts");
    const batch = await executeAgentOperations(
      app.container,
      user,
      [
        {
          kind: "CREATE_SCHEDULED_EVENT",
          title: "Slot 1",
          priority: "MEDIUM",
          date: "2026-12-22",
          startHour: 10,
          durationMinutes: 60,
        },
        {
          kind: "CREATE_SCHEDULED_EVENT",
          title: "Slot 2 trùng giờ",
          priority: "MEDIUM",
          date: "2026-12-22",
          startHour: 10,
          durationMinutes: 60,
        },
      ],
      "vi",
      { timeZone: "Asia/Ho_Chi_Minh", agentRepo: app.container.agentRepository },
    );

    expect(batch.succeededCount).toBe(1);
    expect(batch.failedCount).toBe(1);
    expect(batch.items.some((i) => i.success === false)).toBe(true);

    await app.container.universalAgentService.undoByReceiptId(user, batch.receiptId!);
    await app.container.actionService.deleteAction(user, goodAct.data.id);
  });

  it("Case 13: preserves client timezone (Asia/Ho_Chi_Minh at 00:30) when server runs in UTC", async () => {
    const llm = createScriptedLLM([
      () => ({
        toolCalls: [
          {
            id: "ev",
            name: "create_scheduled_event",
            args: { title: "Check-in đêm", priority: "LOW", date: "2026-12-10", startHour: 0, startMinute: 30, durationMinutes: 30 },
          },
        ],
        modelUsed: "scripted",
      }),
      () => ({ text: "Đã xếp lúc 00:30.", toolCalls: [], modelUsed: "scripted" }),
    ]);

    const res = await app.container.universalAgentService.handleTurn(
      user,
      { message: "Xếp Check-in đêm lúc 00:30 hôm nay", lang: "vi", today: "2026-12-10", timezone: "Asia/Ho_Chi_Minh" },
      llm,
    );
    expect(res.status).toBe("EXECUTED");
    const schedId = res.receipt!.undo.createdScheduleIds[0];
    const sched = await app.container.planningService.getSchedule(user, schedId);
    // 2026-12-10 00:30 +07:00 == 2026-12-09T17:30:00.000Z
    expect(sched.startAt).toBe("2026-12-09T17:30:00.000Z");

    await app.container.universalAgentService.undoByReceiptId(user, res.receiptId!);
  });

  it("Bonus: enforces single-hop web lookup limit + retrieves prior Thinking Memory decision in later session", async () => {
    let lookupCalls = 0;
    const llm = createScriptedLLM(
      [
        () => ({
          toolCalls: [
            { id: "w1", name: "web_lookup_reference", args: { query: "IELTS 5.5 to 7.0 study hours" } },
            { id: "w2", name: "web_lookup_reference", args: { query: "second lookup should be blocked" } },
          ],
          modelUsed: "scripted",
        }),
        ({ messages }) => {
          const toolMsg = messages[messages.length - 1];
          expect(toolMsg.role).toBe("tool");
          if (toolMsg.role === "tool") {
            expect(toolMsg.results[0].response.available).toBe(true);
            expect(String(toolMsg.results[1].response.reason)).toContain("SINGLE_HOP_LIMIT_REACHED");
          }
          return {
            toolCalls: [
              {
                id: "mem1",
                name: "save_thinking_record",
                args: {
                  kind: "DECISION",
                  title: "Chưa thi IELTS trong quý 4",
                  summary: "Chờ đủ 10h/tuần mới đăng ký thi.",
                  impactLevel: "SOFT",
                  revisitConditions: ["Rảnh ít nhất 10 giờ/tuần"],
                  revisitAfterDate: "2026-12-01",
                },
              },
            ],
            modelUsed: "scripted",
          };
        },
        () => ({ text: "Dựa trên chuẩn ~200h học, hiện bạn nên tạm hoãn thi.", toolCalls: [], modelUsed: "scripted" }),
      ],
      async () => {
        lookupCalls++;
        return {
          available: true,
          summary: "Average 200 guided hours per 1.0 band increase.",
          citations: [{ title: "Cambridge", url: "https://cambridgeenglish.org" }],
        };
      },
    );

    const res = await app.container.universalAgentService.handleTurn(
      user,
      { message: "Tôi có nên thi IELTS cuối tháng này không?", lang: "vi", today: "2026-12-10" },
      llm,
    );
    expect(lookupCalls).toBe(1);
    expect(res.citations?.length).toBe(1);
    expect(res.memoryUpdates?.length).toBe(1);

    // Later session sees saved decision via get_saved_context
    const laterRes = await app.container.universalAgentService.handleTurn(
      user,
      { message: "Xem lại quyết định IELTS cũ giúp tôi", lang: "vi", today: "2026-12-10" },
      createScriptedLLM([
        () => ({ toolCalls: [{ id: "g1", name: "get_saved_context", args: { query: "IELTS" } }], modelUsed: "scripted" }),
        ({ messages }) => {
          const resp = getLastToolResponse(messages) as { records: Array<{ title: string }> };
          expect(resp.records.some((r) => r.title.includes("IELTS"))).toBe(true);
          return { text: "Quyết định trước đó là chờ đủ 10h/tuần.", toolCalls: [], modelUsed: "scripted" };
        },
      ]),
    );
    expect(laterRes.reply).toContain("10h/tuần");
  });
});
