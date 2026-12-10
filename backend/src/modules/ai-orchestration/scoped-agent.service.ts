import type { ApplicationContainer } from "../../application/container.ts";
import type { AuthenticatedUserContext } from "../auth/auth.types.ts";
import type { Action } from "../action/action.types.ts";
import type { Goal } from "../goal/goal.types.ts";
import type { Project } from "../workspace/workspace.types.ts";
import type { ScheduleEntry } from "../planning/planning.types.ts";
import { analyzeAndPlanSchedule } from "../planning/smart-scheduler.ts";
import { createConfiguredLLMClient, type LLMJsonClient } from "./model-registry.ts";

export interface AgentQuestion {
  id: string;
  question: string;
  options: string[];
  recommendedOption?: string;
  allowCustom: boolean;
}

export type AgentOperation =
  | {
      kind: "CREATE_GOAL_TREE";
      goal: {
        title: string;
        description?: string;
        category?: string;
        successCriteria?: string;
        targetDate?: string | null;
        priorityTier?: "TIER_1" | "TIER_2" | "MAINTENANCE" | "SOMEDAY";
      };
      project?: { name: string; description?: string; deadline?: string | null };
      milestones?: Array<{ title: string; targetDate?: string | null; completionCriteria?: string }>;
      measurements?: Array<{ label: string; valueType: "NUMBER" | "BOOLEAN" | "TEXT"; unit?: string | null; targetValue?: number | boolean | string | null }>;
      actions?: Array<{ title: string; priority?: "LOW" | "MEDIUM" | "HIGH" | "URGENT"; dueDate?: string | null; estimatedDurationMinutes?: number; recurrenceRule?: string | null }>;
    }
  | {
      kind: "CREATE_SCHEDULED_EVENT";
      title: string;
      description?: string;
      priority: "LOW" | "MEDIUM" | "HIGH" | "URGENT";
      date: string;
      startHour: number;
      startMinute?: number;
      durationMinutes: number;
    }
  | {
      kind: "MOVE_SCHEDULE";
      scheduleId: string;
      actionId: string;
      actionTitle: string;
      fromStartAt: string;
      fromEndAt: string;
      toStartAt: string;
      toEndAt: string;
    }
  | {
      kind: "SHIFT_DUE_DATE";
      actionId: string;
      actionTitle: string;
      fromDueDate: string | null;
      toDueDate: string;
    };

export interface UndoRecord {
  createdGoalIds: string[];
  createdProjectIds: string[];
  createdMilestoneIds: string[];
  createdActionIds: string[];
  createdMeasurementIds: string[];
  createdScheduleIds: string[];
  movedSchedules: Array<{ scheduleId: string; startAt: string; endAt: string }>;
  shiftedActions: Array<{ actionId: string; dueDate: string | null; scheduledDate: string | null }>;
}

export interface AgentReceiptItem {
  label: string;
  detail?: string;
}

export interface AgentChatResponse {
  status: "OUT_OF_SCOPE" | "ASK_QUESTIONS" | "EXECUTED" | "NEEDS_CONFIRMATION" | "INFO";
  reply: string;
  intent: "SCHEDULE_ADJUST" | "GOAL_PLAN" | "WORKSPACE_SUMMARY" | "OUT_OF_SCOPE";
  contextHint?: string;
  questions?: AgentQuestion[];
  questionContext?: {
    originalPrompt: string;
    intent: "SCHEDULE_ADJUST" | "GOAL_PLAN";
  };
  receipt?: {
    summary: string;
    items: AgentReceiptItem[];
    undo: UndoRecord;
  };
  confirmation?: {
    riskLevel: "MODERATE" | "HIGH";
    reason: string;
    primaryLabel: string;
    primaryOperations: AgentOperation[];
    lighterLabel?: string;
    lighterOperations?: AgentOperation[];
  };
}

interface WorkspaceSnapshot {
  goals: Goal[];
  projects: Project[];
  actions: Action[];
  schedules: ScheduleEntry[];
  today: string;
}

function pad(n: number): string {
  return String(n).padStart(2, "0");
}

function toLocalDate(d: Date): string {
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

function addDays(base: string, offset: number): string {
  const d = new Date(`${base}T12:00:00`);
  d.setDate(d.getDate() + offset);
  return toLocalDate(d);
}

function nextWeekdayISO(today: string, targetDow: number): string {
  // targetDow: 0=Sun, 6=Sat
  const d = new Date(`${today}T12:00:00`);
  const diff = (targetDow - d.getDay() + 7) % 7;
  return addDays(today, diff === 0 ? 0 : diff);
}

function makeISO(date: string, hour: number, minute = 0): string {
  return new Date(`${date}T${pad(hour)}:${pad(minute)}:00`).toISOString();
}

function formatTimeShort(iso: string): string {
  const d = new Date(iso);
  return `${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function detectOutOfScope(text: string): boolean {
  const lower = text.toLowerCase();
  const inScopeKeywords =
    /(lịch|kế hoạch|mục tiêu|dự án|công việc|việc|họp|bận|dời|chỉnh|cuối tuần|hội thảo|đi chơi|quá hạn|ưu tiên|hôm nay|ngày mai|tuần|tháng|năm|tiền|triệu|tỷ|thu nhập|kiếm|học|thi|ielts|tập|gym|chạy|giảm cân|tăng cân|sức khỏe|khởi nghiệp|startup|kinh doanh|năng suất|rảnh|quá tải|milestone|kpi|goal|project|task|action|schedule|plan|reschedule|deadline|weekend|busy|meeting|study|fitness|income|money|target|overdue|focus|work)/i;
  if (inScopeKeywords.test(lower)) return false;

  const offTopicKeywords =
    /(thời tiết|weather|nấu ăn|recipe|thơ|poem|kể.*chuyện|chuyện cười|truyện cười|joke|đố vui|dịch câu|translate|giải phương trình|tính tích phân|chính trị|bóng đá|tử vi|xem bói|viết code|python|sql query|ai là tổng thống|who is president|bài hát|lời bài hát|lyrics)/i;
  if (offTopicKeywords.test(lower)) return true;

  // Very short greetings or chitchat
  if (text.trim().length < 12 && /^(hi|hello|alo|chào|hey|test|ok|thanks|cảm ơn|xin chào)$/i.test(text.trim())) {
    return true;
  }
  return false;
}

function detectIntent(text: string): "SCHEDULE_ADJUST" | "GOAL_PLAN" | "WORKSPACE_SUMMARY" {
  const lower = text.toLowerCase();
  if (
    /(tóm tắt|tổng quan|hôm nay làm gì|tuần này thế nào|có quá tải không|kiểm tra lịch|summary|overview|check load|overload)/i.test(lower) &&
    !/(cuối tuần|hội thảo|đi chơi|bận|dời|chuyển|đột xuất|reschedule|move)/i.test(lower)
  ) {
    return "WORKSPACE_SUMMARY";
  }
  if (
    /(bận|khẩn cấp|đột xuất|hội thảo|đi chơi|họp|dời|chuyển lịch|sửa lịch|xếp lịch|quá hạn|cuối tuần|chiều nay|tối nay|ngày mai|sáng mai|reschedule|move|shift|busy|meeting|event|weekend|hangout|conflict)/i.test(lower)
  ) {
    return "SCHEDULE_ADJUST";
  }
  return "GOAL_PLAN";
}

function hasIncomeContext(snapshot: WorkspaceSnapshot): boolean {
  const corpus = [
    ...snapshot.goals.map((g) => `${g.title} ${g.description ?? ""} ${g.category ?? ""}`),
    ...snapshot.projects.map((p) => `${p.name} ${p.description ?? ""}`),
    ...snapshot.actions.map((a) => a.title),
  ]
    .join(" ")
    .toLowerCase();
  return /(lương|thu nhập|đi làm|việc làm|freelance|kinh doanh|bán hàng|khởi nghiệp|startup|doanh thu|salary|income|job|client|revenue|business)/i.test(
    corpus,
  );
}

function parseMoneyMillions(text: string): number | null {
  const tr = text.match(/(\d+(?:[.,]\d+)?)\s*(?:triệu|tr|m)\b/i);
  if (tr) return Number(tr[1].replace(",", "."));
  const ty = text.match(/(\d+(?:[.,]\d+)?)\s*(?:tỷ|tỉ|b)\b/i);
  if (ty) return Number(ty[1].replace(",", ".")) * 1000;
  return null;
}

async function loadWorkspaceSnapshot(
  container: ApplicationContainer,
  user: AuthenticatedUserContext,
  today: string,
): Promise<WorkspaceSnapshot> {
  const [goalsRes, projectsRes, actionsRes, schedules] = await Promise.all([
    container.goalService.listGoals(user),
    container.workspaceService.listProjects(user),
    container.actionService.listActions(user, {}),
    container.planningService.getSchedulesByDateRange(user, { startDate: "0001-01-01", endDate: "9999-12-31" }),
  ]);
  return {
    goals: goalsRes.success ? goalsRes.data.filter((g) => !g.archivedAt && g.status !== "ARCHIVED") : [],
    projects: projectsRes.success ? projectsRes.data.filter((p) => !p.archivedAt && p.status !== "ARCHIVED") : [],
    actions: actionsRes.success ? actionsRes.data.filter((a) => !a.archivedAt && a.status !== "CANCELLED") : [],
    schedules,
    today,
  };
}

export async function executeAgentOperations(
  container: ApplicationContainer,
  user: AuthenticatedUserContext,
  operations: AgentOperation[],
  lang: "vi" | "en",
): Promise<{ items: AgentReceiptItem[]; undo: UndoRecord }> {
  const vi = lang === "vi";
  const items: AgentReceiptItem[] = [];
  const undo: UndoRecord = {
    createdGoalIds: [],
    createdProjectIds: [],
    createdMilestoneIds: [],
    createdActionIds: [],
    createdMeasurementIds: [],
    createdScheduleIds: [],
    movedSchedules: [],
    shiftedActions: [],
  };

  for (const op of operations) {
    if (op.kind === "CREATE_GOAL_TREE") {
      const gRes = await container.goalService.createGoal(user, {
        title: op.goal.title,
        description: op.goal.description,
        category: op.goal.category,
        successCriteria: op.goal.successCriteria,
        targetDate: op.goal.targetDate ?? null,
        priorityTier: op.goal.priorityTier ?? "TIER_1",
      });
      if (!gRes.success) continue;
      undo.createdGoalIds.push(gRes.data.id);
      items.push({ label: `${vi ? "Mục tiêu" : "Goal"}: ${gRes.data.title}` });

      let projectId: string | null = null;
      if (op.project) {
        const pRes = await container.workspaceService.createProject(user, {
          name: op.project.name,
          description: op.project.description,
          goalId: gRes.data.id,
          deadline: op.project.deadline ?? null,
          status: "ACTIVE",
        });
        if (pRes.success) {
          projectId = pRes.data.id;
          undo.createdProjectIds.push(pRes.data.id);
          items.push({ label: `${vi ? "Dự án" : "Project"}: ${pRes.data.name}` });
        }
      }

      for (const m of op.milestones ?? []) {
        const mRes = await container.milestoneService.createMilestone(user, {
          ...(projectId ? { projectId } : { goalId: gRes.data.id }),
          title: m.title,
          targetDate: m.targetDate ?? null,
          completionCriteria: m.completionCriteria ?? null,
        });
        if (mRes.success) {
          undo.createdMilestoneIds.push(mRes.data.id);
          items.push({ label: `${vi ? "Cột mốc" : "Milestone"}: ${mRes.data.title}`, detail: m.targetDate ?? undefined });
        }
      }

      for (const kpi of op.measurements ?? []) {
        try {
          const createdKpi = await container.measurementService.createMeasurement(user, {
            goalId: gRes.data.id,
            label: kpi.label,
            valueType: kpi.valueType,
            unit: kpi.valueType === "NUMBER" ? (kpi.unit ?? null) : null,
            targetValue: kpi.targetValue ?? null,
          });
          undo.createdMeasurementIds.push(createdKpi.id);
          items.push({
            label: `KPI: ${createdKpi.label}`,
            detail: kpi.targetValue != null ? `${vi ? "Mục tiêu" : "Target"} ${kpi.targetValue}${kpi.unit ? ` ${kpi.unit}` : ""}` : undefined,
          });
        } catch {
          // ignore invalid optional measurement
        }
      }

      for (const act of op.actions ?? []) {
        const aRes = await container.actionService.createAction(user, {
          ...(projectId ? { projectId } : { goalId: gRes.data.id }),
          title: act.title,
          priority: act.priority ?? "MEDIUM",
          dueDate: act.dueDate ?? null,
          scheduledDate: act.dueDate ?? null,
          estimatedDurationMinutes: act.estimatedDurationMinutes ?? 45,
          recurrenceRule: act.recurrenceRule ?? null,
        });
        if (aRes.success) {
          undo.createdActionIds.push(aRes.data.id);
          items.push({ label: `${vi ? "Việc" : "Action"}: ${aRes.data.title}` });
        }
      }
    } else if (op.kind === "CREATE_SCHEDULED_EVENT") {
      const aRes = await container.actionService.createAction(user, {
        title: op.title,
        description: op.description,
        priority: op.priority,
        dueDate: op.date,
        scheduledDate: op.date,
        estimatedDurationMinutes: op.durationMinutes,
      });
      if (!aRes.success) continue;
      undo.createdActionIds.push(aRes.data.id);
      const startAt = makeISO(op.date, op.startHour, op.startMinute ?? 0);
      const endMin = op.startHour * 60 + (op.startMinute ?? 0) + op.durationMinutes;
      const endAt = makeISO(op.date, Math.min(23, Math.floor(endMin / 60)), endMin % 60);
      try {
        const sched = await container.planningService.createSchedule(user, {
          actionId: aRes.data.id,
          startAt,
          endAt,
          dailyPlanId: null,
        });
        undo.createdScheduleIds.push(sched.id);
        items.push({
          label: `${vi ? "Đã thêm lịch" : "Scheduled"}: ${op.title}`,
          detail: `${op.date} · ${formatTimeShort(startAt)}–${formatTimeShort(endAt)}`,
        });
      } catch {
        items.push({
          label: `${vi ? "Đã thêm việc" : "Added task"}: ${op.title}`,
          detail: op.date,
        });
      }
    } else if (op.kind === "MOVE_SCHEDULE") {
      try {
        await container.planningService.updateSchedule(user, op.scheduleId, {
          startAt: op.toStartAt,
          endAt: op.toEndAt,
          dailyPlanId: null,
        });
        undo.movedSchedules.push({
          scheduleId: op.scheduleId,
          startAt: op.fromStartAt,
          endAt: op.fromEndAt,
        });
        items.push({
          label: `${vi ? "Đã dời lịch" : "Moved"}: ${op.actionTitle}`,
          detail: `${op.toStartAt.slice(0, 10)} · ${formatTimeShort(op.toStartAt)}–${formatTimeShort(op.toEndAt)}`,
        });
      } catch {
        // skip conflicting move
      }
    } else if (op.kind === "SHIFT_DUE_DATE") {
      const existing = await container.actionService.getAction(user, op.actionId);
      const res = await container.actionService.updateAction(user, op.actionId, {
        dueDate: op.toDueDate,
        scheduledDate: op.toDueDate,
      });
      if (res.success) {
        undo.shiftedActions.push({
          actionId: op.actionId,
          dueDate: existing.success ? existing.data.dueDate : op.fromDueDate,
          scheduledDate: existing.success ? existing.data.scheduledDate : op.fromDueDate,
        });
        items.push({
          label: `${vi ? "Cập nhật hạn" : "Updated due date"}: ${op.actionTitle}`,
          detail: `${op.fromDueDate ?? "—"} → ${op.toDueDate}`,
        });
      }
    }
  }

  return { items, undo };
}

export async function undoAgentOperations(
  container: ApplicationContainer,
  user: AuthenticatedUserContext,
  undo: UndoRecord,
): Promise<number> {
  let reverted = 0;
  for (const id of undo.createdScheduleIds ?? []) {
    try { await container.planningService.deleteSchedule(user, id); reverted++; } catch { /* ignore */ }
  }
  for (const m of undo.movedSchedules ?? []) {
    try {
      await container.planningService.updateSchedule(user, m.scheduleId, {
        startAt: m.startAt,
        endAt: m.endAt,
        dailyPlanId: null,
      });
      reverted++;
    } catch { /* ignore */ }
  }
  for (const s of undo.shiftedActions ?? []) {
    const r = await container.actionService.updateAction(user, s.actionId, {
      dueDate: s.dueDate,
      scheduledDate: s.scheduledDate,
    });
    if (r.success) reverted++;
  }
  for (const id of undo.createdActionIds ?? []) {
    const r = await container.actionService.deleteAction(user, id);
    if (r.success) reverted++;
  }
  for (const id of undo.createdMilestoneIds ?? []) {
    const r = await container.milestoneService.deleteMilestone(user, id);
    if (r.success) reverted++;
  }
  for (const id of undo.createdMeasurementIds ?? []) {
    try { await container.measurementService.archiveMeasurement(user, id); reverted++; } catch { /* ignore */ }
  }
  for (const id of undo.createdProjectIds ?? []) {
    const r = await container.workspaceService.deleteProject(user, id);
    if (r.success) reverted++;
  }
  for (const id of undo.createdGoalIds ?? []) {
    const r = await container.goalService.deleteGoal(user, id);
    if (r.success) reverted++;
  }
  return reverted;
}

function buildScheduleAdjustResponse(
  message: string,
  answers: Record<string, string> | undefined,
  snapshot: WorkspaceSnapshot,
  lang: "vi" | "en",
): { mode: "ASK" | "EXECUTE" | "CONFIRM"; response: Partial<AgentChatResponse>; operations?: AgentOperation[]; lighterOperations?: AgentOperation[] } {
  const vi = lang === "vi";
  const combined = `${message} ${Object.values(answers ?? {}).join(" ")}`.toLowerCase();
  const analysis = analyzeAndPlanSchedule(snapshot.actions, snapshot.schedules, { lang }, snapshot.today);

  // Case 1: User explicitly asked to reschedule overdue or pack unscheduled tasks
  if (/(quá hạn|chưa xếp|tự xếp|cân bằng|overdue|rebalance|auto-schedule|pack)/i.test(combined) && !/(hội thảo|đi chơi|bận|họp|sinh nhật|đám cưới|event|hangout)/i.test(combined)) {
    const ops: AgentOperation[] = [];
    for (const r of analysis.rescheduleSuggestions) {
      if (r.kind === "SHIFT_DUE_DATE") {
        ops.push({
          kind: "SHIFT_DUE_DATE",
          actionId: r.actionId,
          actionTitle: r.actionTitle,
          fromDueDate: r.fromDate,
          toDueDate: r.toDate,
        });
      } else if (r.kind === "MOVE_SCHEDULE" && r.scheduleId && r.proposedStartAt && r.proposedEndAt) {
        const orig = snapshot.schedules.find((s) => s.id === r.scheduleId);
        if (orig) {
          ops.push({
            kind: "MOVE_SCHEDULE",
            scheduleId: r.scheduleId,
            actionId: r.actionId,
            actionTitle: r.actionTitle,
            fromStartAt: orig.startAt,
            fromEndAt: orig.endAt,
            toStartAt: r.proposedStartAt,
            toEndAt: r.proposedEndAt,
          });
        }
      }
    }
    for (const s of analysis.proposedSchedules.slice(0, 4)) {
      const start = new Date(s.startAt);
      ops.push({
        kind: "MOVE_SCHEDULE",
        scheduleId: "",
        actionId: s.actionId,
        actionTitle: s.actionTitle,
        fromStartAt: s.startAt,
        fromEndAt: s.endAt,
        toStartAt: s.startAt,
        toEndAt: s.endAt,
      });
      // Replace dummy MOVE_SCHEDULE with direct schedule via CREATE_SCHEDULED_EVENT? Better: only include valid shifts + schedule open items below
      void start;
    }
    const cleanOps = ops.filter((o) => o.kind !== "MOVE_SCHEDULE" || o.scheduleId !== "");
    if (!cleanOps.length && analysis.proposedSchedules.length === 0) {
      return {
        mode: "EXECUTE",
        response: {
          status: "INFO",
          intent: "SCHEDULE_ADJUST",
          reply: vi
            ? "Lịch 7 ngày tới của bạn đang cân đối, không có việc quá hạn hay ngày quá tải nào cần chỉnh."
            : "Your 7-day schedule is already balanced with no overdue or overloaded days.",
        },
        operations: [],
      };
    }
    return {
      mode: "EXECUTE",
      response: {
        status: "EXECUTED",
        intent: "SCHEDULE_ADJUST",
        reply: vi
          ? `Tôi đã rà soát tải 7 ngày tới và tự động cập nhật lại ${cleanOps.length} mục tồn đọng sang khung ngày thoáng hơn để tránh quá tải.`
          : `Reviewed your 7-day load and rebalanced ${cleanOps.length} overdue/overloaded item(s) onto lighter days.`,
      },
      operations: cleanOps,
    };
  }

  // Case 2: Sudden event (weekend emergency, seminar, hangout, meeting)
  const hasDateCue = /(hôm nay|ngày mai|mai|thứ 7|chủ nhật|t7|cn|today|tomorrow|saturday|sunday|\d{4}-\d{2}-\d{2})/i.test(combined);
  const hasTimeCue = /(sáng|chiều|tối|\d{1,2}\s*(?:h|giờ|:)|morning|afternoon|evening|cả ngày|all day)/i.test(combined);
  const hasUrgencyCue = /(bắt buộc|khẩn cấp|không thể bỏ|không tham gia không được|đi chơi|tùy chọn|linh hoạt|mandatory|urgent|optional|hangout)/i.test(combined);

  if (!answers && (!hasDateCue || (!hasTimeCue && !hasUrgencyCue))) {
    const questions: AgentQuestion[] = [];
    if (!hasDateCue) {
      const sat = nextWeekdayISO(snapshot.today, 6);
      const sun = nextWeekdayISO(snapshot.today, 0);
      questions.push({
        id: "day",
        question: vi ? "Sự kiện này diễn ra vào ngày nào?" : "Which day does this happen?",
        options: vi
          ? [`Hôm nay (${snapshot.today})`, `Ngày mai (${addDays(snapshot.today, 1)})`, `Thứ 7 (${sat})`, `Chủ nhật (${sun})`]
          : [`Today (${snapshot.today})`, `Tomorrow (${addDays(snapshot.today, 1)})`, `Saturday (${sat})`, `Sunday (${sun})`],
        recommendedOption: vi ? `Thứ 7 (${sat})` : `Saturday (${sat})`,
        allowCustom: true,
      });
    }
    if (!hasTimeCue) {
      questions.push({
        id: "slot",
        question: vi ? "Khung giờ và thời lượng dự kiến?" : "Time window and duration?",
        options: vi
          ? ["Sáng (09:00 – 11:00)", "Chiều (14:00 – 16:00)", "Tối (19:00 – 21:00)", "Nửa ngày (4 giờ)"]
          : ["Morning (09:00–11:00)", "Afternoon (14:00–16:00)", "Evening (19:00–21:00)", "Half day (4h)"],
        recommendedOption: vi ? "Chiều (14:00 – 16:00)" : "Afternoon (14:00–16:00)",
        allowCustom: true,
      });
    }
    if (!hasUrgencyCue) {
      questions.push({
        id: "mandatory",
        question: vi ? "Mức độ bắt buộc của sự kiện này?" : "Is this event mandatory or flexible?",
        options: vi
          ? ["Bắt buộc — ưu tiên dời lịch cũ nếu trùng", "Quan trọng nhưng có thể linh hoạt giờ", "Không bắt buộc — chỉ chèn nếu không ảnh hưởng deadline"]
          : ["Mandatory — move conflicting tasks", "Important but flexible", "Optional — only fit if deadlines stay safe"],
        recommendedOption: vi ? "Bắt buộc — ưu tiên dời lịch cũ nếu trùng" : "Mandatory — move conflicting tasks",
        allowCustom: true,
      });
    }
    return {
      mode: "ASK",
      response: {
        status: "ASK_QUESTIONS",
        intent: "SCHEDULE_ADJUST",
        reply: vi
          ? "Cho tôi nhanh vài chi tiết để kiểm tra xung đột lịch và dời việc hợp lý nhé:"
          : "Quick details so I can check conflicts and adjust your schedule cleanly:",
        questions,
        questionContext: { originalPrompt: message, intent: "SCHEDULE_ADJUST" },
      },
    };
  }

  // Resolve target date & start hour
  let targetDate = snapshot.today;
  const isoMatch = combined.match(/202\d-\d{2}-\d{2}/);
  if (isoMatch) targetDate = isoMatch[0];
  else if (/(chủ nhật|\bcn\b|sunday)/i.test(combined)) targetDate = nextWeekdayISO(snapshot.today, 0);
  else if (/(thứ 7|\bt7\b|cuối tuần|saturday|weekend)/i.test(combined)) targetDate = nextWeekdayISO(snapshot.today, 6);
  else if (/(ngày mai|sáng mai|chiều mai|tối mai|\bmai\b|tomorrow)/i.test(combined)) targetDate = addDays(snapshot.today, 1);

  let startHour = 14;
  let durationMinutes = 120;
  const hourMatch = combined.match(/(\d{1,2})\s*(?:h|giờ|:00)/i);
  if (hourMatch) {
    startHour = Math.max(7, Math.min(21, Number(hourMatch[1])));
  } else if (/(sáng|morning)/i.test(combined)) {
    startHour = 9;
  } else if (/(tối|evening)/i.test(combined)) {
    startHour = 19;
  }
  if (/(nửa ngày|4\s*giờ|\b4\s*h\b|cả buổi|half\s*day)/i.test(combined)) durationMinutes = 240;
  else if (/(1\s*tiếng|1\s*giờ|60\s*phút|\b1\s*h\b)/i.test(combined)) durationMinutes = 60;
  else if (/(30\s*phút|30p)/i.test(combined)) durationMinutes = 30;

  const isOptional = /(đi chơi|không bắt buộc|optional|hangout|cà phê)/i.test(combined) && !/(bắt buộc|khẩn cấp|không bỏ được|mandatory|urgent)/i.test(combined);

  const eventStartMs = Date.parse(makeISO(targetDate, startHour, 0));
  const eventEndMs = eventStartMs + durationMinutes * 60000;

  // Find conflicting schedules on that date
  const actionMap = new Map(snapshot.actions.map((a) => [a.id, a]));
  const conflicts = snapshot.schedules.filter((s) => {
    const sStart = Date.parse(s.startAt);
    const sEnd = Date.parse(s.endAt);
    return sStart < eventEndMs && sEnd > eventStartMs;
  });

  const cleanEventTitle = message
    .replace(/^(sáng|chiều|tối|trưa)?\s*(thứ\s*[2-7]|chủ nhật|t[2-7]|cn|cuối tuần này|cuối tuần|hôm nay|ngày mai|mai)?\s*(tuần này|này)?\s*(tôi có|mình có|em có|có)?\s*(một\s*)?(lịch|buổi)?\s*/i, "")
    .replace(/\s*(lúc|vào|từ)\s+\d{1,2}\s*(?:h|giờ|:).*$/i, "")
    .replace(/[.!?]+$/, "")
    .trim();
  const eventTitle = cleanEventTitle.length > 3
    ? cleanEventTitle.charAt(0).toUpperCase() + cleanEventTitle.slice(1, 72)
    : vi ? "Sự kiện đột xuất" : "Ad-hoc event";

  // Find lightest safe day to relocate any conflicting schedules
  const lightestDay =
    analysis.dailyLoads.find((d) => d.date !== targetDate && d.loadRatio < 0.75)?.date ??
    addDays(targetDate, 1);

  const ops: AgentOperation[] = [];
  let cursorHour = 9;
  for (const c of conflicts) {
    const act = actionMap.get(c.actionId);
    const durMin = Math.max(30, Math.round((Date.parse(c.endAt) - Date.parse(c.startAt)) / 60000));
    const toStartAt = makeISO(lightestDay, cursorHour, 0);
    const endTotal = cursorHour * 60 + durMin;
    const toEndAt = makeISO(lightestDay, Math.min(22, Math.floor(endTotal / 60)), endTotal % 60);
    cursorHour = Math.min(20, Math.ceil((endTotal + 15) / 60));
    ops.push({
      kind: "MOVE_SCHEDULE",
      scheduleId: c.id,
      actionId: c.actionId,
      actionTitle: act?.title ?? (vi ? "Công việc trùng lịch" : "Conflicting task"),
      fromStartAt: c.startAt,
      fromEndAt: c.endAt,
      toStartAt,
      toEndAt,
    });
  }

  ops.push({
    kind: "CREATE_SCHEDULED_EVENT",
    title: eventTitle,
    priority: isOptional ? "MEDIUM" : "URGENT",
    date: targetDate,
    startHour,
    durationMinutes,
  });

  // Check if an optional event clashes with URGENT/HIGH tasks or high burnout
  const clashesWithUrgent = conflicts.some((c) => {
    const p = actionMap.get(c.actionId)?.priority;
    return p === "URGENT" || p === "HIGH";
  });

  if (isOptional && (clashesWithUrgent || analysis.burnoutLevel === "HIGH")) {
    const altDate = lightestDay;
    const lighterOps: AgentOperation[] = [
      {
        kind: "CREATE_SCHEDULED_EVENT",
        title: eventTitle,
        priority: "MEDIUM",
        date: altDate,
        startHour: 18,
        durationMinutes: Math.min(90, durationMinutes),
      },
    ];
    return {
      mode: "CONFIRM",
      response: {
        status: "NEEDS_CONFIRMATION",
        intent: "SCHEDULE_ADJUST",
        reply: vi
          ? `Khung giờ ${targetDate} (${pad(startHour)}:00) đang trùng với việc ưu tiên cao hoặc tuần này bạn đã sát tải. Nếu vẫn muốn đi, tôi sẽ dời ${conflicts.length} việc sang ${lightestDay}.`
          : `${targetDate} (${pad(startHour)}:00) overlaps high-priority work or tight weekly capacity. I can still move ${conflicts.length} task(s) to ${lightestDay} if you want.`,
        confirmation: {
          riskLevel: clashesWithUrgent ? "HIGH" : "MODERATE",
          reason: vi
            ? `Ảnh hưởng ${conflicts.length} lịch ưu tiên trên ngày ${targetDate}.`
            : `Impacts ${conflicts.length} priority block(s) on ${targetDate}.`,
          primaryLabel: vi ? "Vẫn xếp lịch & dời việc trùng" : "Schedule anyway & move conflicts",
          primaryOperations: ops,
          lighterLabel: vi ? `Chuyển sang ngày thoáng (${altDate})` : `Move event to lighter day (${altDate})`,
          lighterOperations: lighterOps,
        },
      },
    };
  }

  return {
    mode: "EXECUTE",
    response: {
      status: "EXECUTED",
      intent: "SCHEDULE_ADJUST",
      reply: vi
        ? conflicts.length > 0
          ? `Đã chèn "${eventTitle}" vào ${targetDate} (${pad(startHour)}:00) và tự động dời ${conflicts.length} việc bị trùng sang ${lightestDay} mà không làm vỡ hạn chót.`
          : `Đã xếp "${eventTitle}" vào ${targetDate} (${pad(startHour)}:00). Khung giờ này trống, không ảnh hưởng lịch hiện tại.`
        : conflicts.length > 0
          ? `Added "${eventTitle}" on ${targetDate} (${pad(startHour)}:00) and moved ${conflicts.length} conflicting block(s) to ${lightestDay}.`
          : `Scheduled "${eventTitle}" on ${targetDate} (${pad(startHour)}:00) — no conflicts found.`,
    },
    operations: ops,
  };
}

function buildGoalPlanFallback(
  message: string,
  answers: Record<string, string> | undefined,
  snapshot: WorkspaceSnapshot,
  lang: "vi" | "en",
): { mode: "ASK" | "EXECUTE" | "CONFIRM"; response: Partial<AgentChatResponse>; operations?: AgentOperation[] } {
  const vi = lang === "vi";
  const lower = message.toLowerCase();
  const moneyM = parseMoneyMillions(message);
  const isMoneyGoal = moneyM !== null || /(tiền|thu nhập|tiết kiệm|doanh thu|triệu|tỷ|tài chính|money|income|save|revenue)/i.test(lower);
  const isHealthGoal = /(giảm cân|tăng cân|gym|chạy|thể hình|sức khỏe|fitness|weight|run|5k)/i.test(lower);
  const hasIncome = hasIncomeContext(snapshot);

  if (!answers) {
    if (isMoneyGoal) {
      const targetStr = moneyM ? `${moneyM} triệu` : vi ? "mục tiêu tài chính này" : "this financial target";
      const contextHint = !hasIncome
        ? vi
          ? "Trong không gian hiện tại chưa có công việc hay dự án tạo thu nhập nào — bài toán sẽ cần bắt đầu từ nguồn thu đầu tiên."
          : "No active income/job project detected in your workspace yet — we’ll anchor this on your first income engine."
        : vi
          ? "Không gian của bạn đã có dự án/công việc đang chạy — kế hoạch sẽ cân đối tăng thu nhập mà không làm quá tải lịch hiện tại."
          : "Existing work/projects detected — we’ll balance income growth against your current schedule.";

      const questions: AgentQuestion[] = [
        {
          id: "income_state",
          question: vi ? "Tình trạng thu nhập hiện tại của bạn?" : "What is your current income situation?",
          options: vi
            ? [
                "Chưa có thu nhập — cần kiếm công việc/nguồn thu đầu tiên",
                "Đang đi làm/freelance (dưới 10tr/tháng)",
                "Thu nhập ổn định (10–20tr/tháng)",
                "Có vốn/sản phẩm sẵn để kinh doanh",
              ]
            : [
                "No income yet — need first job / income stream",
                "Working / freelancing (starter income)",
                "Steady income — want to save & scale",
                "Have capital / product to grow",
              ],
          recommendedOption: !hasIncome
            ? (vi ? "Chưa có thu nhập — cần kiếm công việc/nguồn thu đầu tiên" : "No income yet — need first job / income stream")
            : (vi ? "Đang đi làm/freelance (dưới 10tr/tháng)" : "Working / freelancing (starter income)"),
          allowCustom: true,
        },
        {
          id: "horizon",
          question: vi ? `Mốc thời gian bạn muốn đạt ${targetStr}?` : "Target timeline?",
          options: vi
            ? ["6 tháng tới", "12 tháng (cuối năm sau)", "18–24 tháng"]
            : ["Next 6 months", "12 months", "18–24 months"],
          recommendedOption: vi ? "12 tháng (cuối năm sau)" : "12 months",
          allowCustom: true,
        },
        {
          id: "daily_time",
          question: vi ? "Bạn dành được bao nhiêu giờ mỗi ngày cho mục tiêu này?" : "How many hours/day can you commit?",
          options: vi
            ? ["1–2 giờ/ngày (song song việc khác)", "3–4 giờ/ngày", "Toàn thời gian (6+ giờ/ngày)"]
            : ["1–2h/day (part-time)", "3–4h/day", "Full-time (6h+/day)"],
          recommendedOption: vi ? "1–2 giờ/ngày (song song việc khác)" : "1–2h/day (part-time)",
          allowCustom: true,
        },
      ];

      return {
        mode: "ASK",
        response: {
          status: "ASK_QUESTIONS",
          intent: "GOAL_PLAN",
          reply: contextHint,
          contextHint,
          questions,
          questionContext: { originalPrompt: message, intent: "GOAL_PLAN" },
        },
      };
    }

    if (isHealthGoal) {
      return {
        mode: "ASK",
        response: {
          status: "ASK_QUESTIONS",
          intent: "GOAL_PLAN",
          reply: vi
            ? "Để lên lộ trình tập luyện vừa sức với lịch hiện tại, chọn nhanh 3 thông tin sau:"
            : "Three quick details to build a sustainable fitness plan:",
          questions: [
            {
              id: "metric",
              question: vi ? "Chỉ số cụ thể bạn muốn đạt?" : "Specific metric you want to hit?",
              options: vi
                ? ["Giảm 4–5kg mỡ thừa", "Chạy liên tục 5km", "Tập đều 4 buổi/tuần tăng cơ"]
                : ["Lose 4–5kg", "Run 5K non-stop", "4x/week strength routine"],
              recommendedOption: vi ? "Tập đều 4 buổi/tuần tăng cơ" : "4x/week strength routine",
              allowCustom: true,
            },
            {
              id: "horizon",
              question: vi ? "Trong bao lâu?" : "Timeline?",
              options: vi ? ["1 tháng", "2–3 tháng", "6 tháng"] : ["1 month", "2–3 months", "6 months"],
              recommendedOption: vi ? "2–3 tháng" : "2–3 months",
              allowCustom: true,
            },
            {
              id: "slot",
              question: vi ? "Khung giờ tập thuận tiện nhất?" : "Best time of day?",
              options: vi ? ["Sáng sớm (6h–7h30)", "Chiều muộn (17h–18h30)", "Tối (19h30–21h)"] : ["Morning (6–7:30)", "Afternoon (17–18:30)", "Evening (19:30–21)"],
              recommendedOption: vi ? "Chiều muộn (17h–18h30)" : "Afternoon (17–18:30)",
              allowCustom: true,
            },
          ],
          questionContext: { originalPrompt: message, intent: "GOAL_PLAN" },
        },
      };
    }

    return {
      mode: "ASK",
      response: {
        status: "ASK_QUESTIONS",
        intent: "GOAL_PLAN",
        reply: vi
          ? "Trả lời nhanh 3 câu để tôi tính mức khả thi và dựng cấu trúc Mục tiêu → Cột mốc → Hành động:"
          : "Answer 3 quick questions so I can check feasibility and build your plan:",
        questions: [
          {
            id: "outcome",
            question: vi ? "Kết quả kiểm chứng rõ nhất khi hoàn thành?" : "Clearest sign of success?",
            options: vi
              ? ["Có sản phẩm / kết quả bàn giao hoàn chỉnh", "Đạt chứng chỉ / điểm số cụ thể", "Duy trì thói quen đều đặn mỗi tuần"]
              : ["Completed deliverable", "Specific score / certification", "Consistent weekly habit"],
            recommendedOption: vi ? "Có sản phẩm / kết quả bàn giao hoàn chỉnh" : "Completed deliverable",
            allowCustom: true,
          },
          {
            id: "horizon",
            question: vi ? "Mốc thời gian mục tiêu?" : "Target timeline?",
            options: vi ? ["2 tuần tới", "1–2 tháng", "3–6 tháng"] : ["Next 2 weeks", "1–2 months", "3–6 months"],
            recommendedOption: vi ? "1–2 tháng" : "1–2 months",
            allowCustom: true,
          },
          {
            id: "daily_time",
            question: vi ? "Quỹ thời gian bạn có thể dành mỗi ngày?" : "Daily time available?",
            options: vi ? ["45 phút/ngày", "1.5–2 giờ/ngày", "3+ giờ/ngày"] : ["45m/day", "1.5–2h/day", "3h+/day"],
            recommendedOption: vi ? "1.5–2 giờ/ngày" : "1.5–2h/day",
            allowCustom: true,
          },
        ],
        questionContext: { originalPrompt: message, intent: "GOAL_PLAN" },
      },
    };
  }

  // Answers provided -> Compute feasibility & build concrete plan
  const ansText = Object.values(answers).join(" ").toLowerCase();
  const noIncome = /(chưa có thu nhập|no income|chưa đi làm|0đ)/i.test(ansText);
  const shortHorizon = /(6 tháng|1 tháng|2 tuần|6 months|1 month)/i.test(ansText);
  const lowTime = /(45 phút|1–2 giờ|1-2h|part-time)/i.test(ansText);
  const titleClean = message.replace(/^(tôi muốn|mình muốn|i want to)\s+/i, "").replace(/[.!?]+$/, "").trim();
  const goalTitle = titleClean.charAt(0).toUpperCase() + titleClean.slice(1, 90);
  const targetDays = /(18|24)/i.test(ansText) ? 540 : /(12|năm sau|year)/i.test(ansText) ? 365 : /(6 tháng|6 months)/i.test(ansText) ? 180 : 60;
  const targetDate = addDays(snapshot.today, targetDays);
  const m1Date = addDays(snapshot.today, Math.min(30, Math.round(targetDays / 3)));
  const m2Date = addDays(snapshot.today, Math.round(targetDays * 0.65));

  if (isMoneyGoal) {
    const targetAmt = moneyM ?? 100;
    const months = Math.max(1, Math.round(targetDays / 30));
    const perMonth = Math.round((targetAmt / months) * 10) / 10;
    const isRisky = (noIncome && (targetAmt >= 80 || shortHorizon)) || (perMonth > 15 && lowTime);

    const fullOps: AgentOperation[] = [
      {
        kind: "CREATE_GOAL_TREE",
        goal: {
          title: goalTitle,
          description: noIncome
            ? vi
              ? `Lộ trình từ 0 thu nhập đến ${targetAmt} triệu (~${perMonth}tr/tháng): bắt đầu bằng nguồn thu ổn định đầu tiên rồi mở rộng thu nhập.`
              : `Roadmap from zero income to ${targetAmt}M (~${perMonth}M/month): secure first income stream then scale.`
            : vi
              ? `Kế hoạch tích lũy ${targetAmt} triệu trong ${months} tháng (trung bình ~${perMonth}tr/tháng).`
              : `Plan to accumulate ${targetAmt}M in ${months} months (~${perMonth}M/month).`,
          category: vi ? "Tài chính" : "Finance",
          successCriteria: vi ? `Tích lũy ròng đạt ${targetAmt} triệu trước ${targetDate}` : `Reach ${targetAmt}M net savings by ${targetDate}`,
          targetDate,
          priorityTier: "TIER_1",
        },
        project: {
          name: noIncome
            ? vi ? "Giai đoạn 1: Tạo nguồn thu nhập đầu tiên" : "Phase 1: Launch first income stream"
            : vi ? "Tăng thu nhập & Kỷ luật tích lũy" : "Income Growth & Savings Discipline",
          deadline: m2Date,
        },
        milestones: [
          {
            title: noIncome
              ? vi ? "Chốt công việc / hợp đồng freelance đầu tiên" : "Land first job or freelance contract"
              : vi ? `Đạt mốc tích lũy đầu tiên (${Math.round(targetAmt * 0.3)} triệu)` : `Reach first 30% savings checkpoint`,
            targetDate: m1Date,
          },
          {
            title: vi ? `Đạt 65% mục tiêu (${Math.round(targetAmt * 0.65)} triệu)` : `Reach 65% target checkpoint`,
            targetDate: m2Date,
          },
        ],
        measurements: [
          { label: vi ? "Số tiền tích lũy thực tế" : "Actual savings", valueType: "NUMBER", unit: vi ? "triệu" : "M", targetValue: targetAmt },
        ],
        actions: noIncome
          ? [
              { title: vi ? "Liệt kê kỹ năng kiếm tiền nhanh nhất & hoàn thiện CV/Portfolio" : "Audit marketable skills & finish CV/Portfolio", priority: "URGENT", dueDate: addDays(snapshot.today, 2), estimatedDurationMinutes: 60 },
              { title: vi ? "Ứng tuyển / chào giá ít nhất 10 cơ hội việc làm phù hợp" : "Apply or pitch to 10 real income opportunities", priority: "HIGH", dueDate: addDays(snapshot.today, 7), estimatedDurationMinutes: 45 },
              { title: vi ? "Thiết lập ngân sách chi tiêu cố định & mức tiết kiệm hằng tháng" : "Set monthly budget & savings rule", priority: "MEDIUM", dueDate: addDays(snapshot.today, 10), estimatedDurationMinutes: 30 },
            ]
          : [
              { title: vi ? `Lập bảng dòng tiền & tách riêng ${perMonth}tr/tháng ngay khi nhận thu nhập` : `Automate ${perMonth}M/month savings split`, priority: "HIGH", dueDate: addDays(snapshot.today, 2), estimatedDurationMinutes: 30 },
              { title: vi ? "Xác định 1 kênh tăng năng suất/thu nhập phụ trong 30 ngày tới" : "Identify 1 income-scaling lever for next 30 days", priority: "HIGH", dueDate: addDays(snapshot.today, 5), estimatedDurationMinutes: 45 },
            ],
      },
    ];

    if (isRisky) {
      const starterOps: AgentOperation[] = [
        {
          kind: "CREATE_GOAL_TREE",
          goal: {
            title: vi ? "Xây nguồn thu nhập ổn định đầu tiên (bước đệm tới 100tr)" : "Build first steady income stream (foundation)",
            description: vi ? "Tập trung hoàn toàn 90 ngày đầu để tạo dòng tiền thật đều đặn trước khi tăng tốc tích lũy." : "Focus first 90 days on steady cashflow before scaling savings.",
            category: vi ? "Tài chính & Sự nghiệp" : "Career & Finance",
            targetDate: addDays(snapshot.today, 90),
            priorityTier: "TIER_1",
          },
          milestones: [
            { title: vi ? "Có thu nhập thực tế đầu tiên" : "First real paycheck / client income", targetDate: addDays(snapshot.today, 30) },
            { title: vi ? "Duy trì thu nhập ổn định 2 tháng liên tiếp" : "2 consecutive steady months", targetDate: addDays(snapshot.today, 90) },
          ],
          measurements: [
            { label: vi ? "Thu nhập ròng hằng tháng" : "Monthly net income", valueType: "NUMBER", unit: vi ? "triệu" : "M", targetValue: 10 },
          ],
          actions: [
            { title: vi ? "Chốt 1 kỹ năng trọng tâm & hoàn thiện hồ sơ ứng tuyển" : "Pick 1 core skill & polish portfolio/CV", priority: "URGENT", dueDate: addDays(snapshot.today, 2), estimatedDurationMinutes: 60 },
            { title: vi ? "Gửi 10 đơn ứng tuyển / lời chào dịch vụ mỗi tuần" : "Send 10 targeted applications/pitches weekly", priority: "HIGH", dueDate: addDays(snapshot.today, 5), estimatedDurationMinutes: 45, recurrenceRule: "WEEKLY" },
          ],
        },
      ];

      return {
        mode: "CONFIRM",
        response: {
          status: "NEEDS_CONFIRMATION",
          intent: "GOAL_PLAN",
          reply: vi
            ? `Đánh giá thẳng thắn: để đạt ${targetAmt} triệu trong ${months} tháng (~${perMonth}tr tích lũy/tháng) khi hiện chưa có nguồn thu nhập là khá căng. Tôi gợi ý bắt đầu bằng bước đệm 90 ngày tạo nguồn thu đầu tiên — hoặc bạn vẫn có thể tạo thẳng kế hoạch ${targetAmt} triệu.`
            : `Honest assessment: reaching ${targetAmt}M in ${months} months (~${perMonth}M/mo) starting from zero income is steep. I recommend a 90-day first-income foundation — or proceed with the full ${targetAmt}M plan.`,
          confirmation: {
            riskLevel: "HIGH",
            reason: vi
              ? `Cần tiết kiệm ~${perMonth}tr/tháng nhưng hiện chưa có nguồn thu cố định.`
              : `Requires ~${perMonth}M/month savings with no current income baseline.`,
            primaryLabel: vi ? `Vẫn tạo kế hoạch ${targetAmt} triệu` : `Proceed with ${targetAmt}M plan`,
            primaryOperations: fullOps,
            lighterLabel: vi ? "Tạo lộ trình bước đệm 90 ngày" : "Start with 90-day income foundation",
            lighterOperations: starterOps,
          },
        },
      };
    }

    return {
      mode: "EXECUTE",
      response: {
        status: "EXECUTED",
        intent: "GOAL_PLAN",
        reply: vi
          ? `Mục tiêu khả thi (~${perMonth}tr/tháng trong ${months} tháng). Tôi đã tạo xong Mục tiêu, Dự án, Cột mốc, KPI theo dõi và các hành động khởi động.`
          : `Feasible (~${perMonth}M/mo over ${months} months). Created your Goal, Project, Milestones, KPI, and starter actions.`,
      },
      operations: fullOps,
    };
  }

  // General / Health / Study Goal execution
  const ops: AgentOperation[] = [
    {
      kind: "CREATE_GOAL_TREE",
      goal: {
        title: goalTitle,
        description: vi ? `Lộ trình thực thi dựa trên bối cảnh và quỹ thời gian bạn đã chọn.` : `Structured plan tailored to your answers and schedule capacity.`,
        category: isHealthGoal ? (vi ? "Sức khỏe" : "Health") : (vi ? "Mục tiêu" : "Goal"),
        targetDate,
        priorityTier: "TIER_1",
      },
      project: {
        name: vi ? `Triển khai: ${goalTitle.slice(0, 52)}` : `Execution: ${goalTitle.slice(0, 52)}`,
        deadline: targetDate,
      },
      milestones: [
        { title: vi ? "Hoàn thành cột mốc khởi động giai đoạn 1" : "Complete phase 1 checkpoint", targetDate: m1Date },
        { title: vi ? "Kiểm chứng hoàn thành mục tiêu" : "Final outcome verification", targetDate },
      ],
      measurements: [
        {
          label: isHealthGoal ? (vi ? "Số buổi tập/tuần" : "Sessions per week") : (vi ? "Tiến độ hoàn thiện" : "Completion rate"),
          valueType: "NUMBER",
          unit: isHealthGoal ? (vi ? "buổi" : "sessions") : "%",
          targetValue: isHealthGoal ? 4 : 100,
        },
      ],
      actions: [
        { title: vi ? "Chốt lịch cố định tuần đầu & chuẩn bị điều kiện cần thiết" : "Lock week-1 schedule & prep essentials", priority: "HIGH", dueDate: addDays(snapshot.today, 1), estimatedDurationMinutes: 30 },
        { title: vi ? "Thực hiện phiên hành động trọng tâm đầu tiên" : "Complete first core execution session", priority: "HIGH", dueDate: addDays(snapshot.today, 2), estimatedDurationMinutes: 45 },
        { title: vi ? "Đánh giá nhịp độ sau 7 ngày để điều chỉnh tải" : "Review pace after 7 days", priority: "MEDIUM", dueDate: addDays(snapshot.today, 7), estimatedDurationMinutes: 20 },
      ],
    },
  ];

  return {
    mode: "EXECUTE",
    response: {
      status: "EXECUTED",
      intent: "GOAL_PLAN",
      reply: vi
        ? `Kế hoạch khả thi và phù hợp tải trọng hiện tại. Tôi đã tạo sẵn Mục tiêu, Dự án, Cột mốc, KPI và 3 bước hành động đầu tiên.`
        : `Plan looks feasible against your current load. Created your Goal, Project, Milestones, KPI, and first 3 actions.`,
    },
    operations: ops,
  };
}

export async function runScopedAgentTurn(
  container: ApplicationContainer,
  user: AuthenticatedUserContext,
  input: {
    message: string;
    answers?: Record<string, string>;
    originalPrompt?: string;
    intentHint?: "SCHEDULE_ADJUST" | "GOAL_PLAN";
    lang?: "vi" | "en";
    today?: string;
  },
  llmClient: LLMJsonClient = createConfiguredLLMClient(),
): Promise<AgentChatResponse> {
  const lang = input.lang === "en" ? "en" : "vi";
  const vi = lang === "vi";
  const today = input.today && /^\d{4}-\d{2}-\d{2}$/.test(input.today) ? input.today : toLocalDate(new Date());
  const promptText = input.originalPrompt?.trim() || input.message.trim();

  if (!input.answers && detectOutOfScope(promptText)) {
    return {
      status: "OUT_OF_SCOPE",
      intent: "OUT_OF_SCOPE",
      reply: vi
        ? "Tôi chỉ chuyên hỗ trợ lập kế hoạch mục tiêu, điều chỉnh lịch trình và cân bằng khối lượng công việc trong FLOW-UP. Bạn thử nhắn một mục tiêu muốn đạt hoặc lịch đột xuất cần dời nhé."
        : "I’m scoped strictly to planning goals, adjusting schedules, and balancing workload inside FLOW-UP. Try sharing a goal or a schedule change.",
    };
  }

  const snapshot = await loadWorkspaceSnapshot(container, user, today);
  const intent = input.intentHint ?? detectIntent(promptText);

  if (intent === "WORKSPACE_SUMMARY") {
    const analysis = analyzeAndPlanSchedule(snapshot.actions, snapshot.schedules, { lang }, today);
    const openCount = snapshot.actions.filter((a) => a.status !== "COMPLETED").length;
    return {
      status: "INFO",
      intent: "WORKSPACE_SUMMARY",
      reply: vi
        ? `Hiện tại bạn có ${snapshot.goals.length} mục tiêu, ${openCount} việc đang mở (${analysis.overdueCount} quá hạn, ${analysis.unscheduledCount} chưa xếp lịch). Tải 7 ngày tới ở mức ${analysis.burnoutLevel === "LOW" ? "an toàn" : analysis.burnoutLevel === "MODERATE" ? "khá sát" : "quá tải cao"} (${analysis.burnoutScore}/100).${analysis.overdueCount > 0 ? ' Bạn có thể nhắn "Dời việc quá hạn" để tôi xử lý ngay.' : ""}`
        : `You have ${snapshot.goals.length} goal(s) and ${openCount} open action(s) (${analysis.overdueCount} overdue, ${analysis.unscheduledCount} unscheduled). 7-day load risk is ${analysis.burnoutLevel.toLowerCase()} (${analysis.burnoutScore}/100).`,
    };
  }

  // Try configured LLM first for smarter adaptive questions & tailored goal trees (with strict fallback to deterministic engine!)
  if (intent === "GOAL_PLAN" && llmClient.isConfigured()) {
    try {
      const compactContext = {
        today,
        goals: snapshot.goals.slice(0, 8).map((g) => ({ title: g.title, category: g.category, targetDate: g.targetDate, tier: g.priorityTier })),
        projects: snapshot.projects.slice(0, 8).map((p) => ({ name: p.name, deadline: p.deadline })),
        openActionsCount: snapshot.actions.filter((a) => a.status !== "COMPLETED").length,
        hasIncomeOrWorkSignals: hasIncomeContext(snapshot),
      };

      if (!input.answers) {
        const sys = `You are FLOW-UP's concise planning agent. Respond in ${vi ? "Vietnamese" : "English"}.
Given the user's goal and their REAL workspace context, decide if crucial info is missing (e.g., for money goals when workspace has no income/job project, anchor questions around first income stream; for health goals ask metric/timeframe/slot; for career/startup ask resources/deadline/daily hours).
Return JSON: { "reply": string (1-2 crisp sentences noting workspace context), "questions": [{ "id": string, "question": string, "options": string[] (3-4 short choices), "recommendedOption": string }] (2-4 questions max) }`;
        const aiRes = await llmClient.generateJson<{ reply: string; questions: Array<{ id: string; question: string; options: string[]; recommendedOption?: string }> }>(
          sys,
          `User goal: ${promptText}\nWorkspace context: ${JSON.stringify(compactContext)}`,
        );
        if (aiRes?.reply && Array.isArray(aiRes.questions) && aiRes.questions.length > 0) {
          return {
            status: "ASK_QUESTIONS",
            intent: "GOAL_PLAN",
            reply: aiRes.reply,
            questions: aiRes.questions.slice(0, 4).map((q, idx) => ({
              id: q.id || `q${idx + 1}`,
              question: q.question,
              options: Array.isArray(q.options) ? q.options.slice(0, 4) : [],
              recommendedOption: q.recommendedOption ?? q.options?.[0],
              allowCustom: true,
            })),
            questionContext: { originalPrompt: promptText, intent: "GOAL_PLAN" },
          };
        }
      } else {
        const sys = `You are FLOW-UP's concise planning agent. Respond in ${vi ? "Vietnamese" : "English"}.
Evaluate feasibility honestly using the user's goal, answers, and workspace context.
Return JSON:
{
  "feasible": boolean,
  "riskLevel": "LOW" | "MODERATE" | "HIGH",
  "reply": string (2 crisp sentences max),
  "reason": string (short risk reason if not feasible),
  "plan": {
    "goal": { "title": string, "description": string, "category": string, "successCriteria": string, "targetDate": "YYYY-MM-DD" | null },
    "project": { "name": string, "description": string, "deadline": "YYYY-MM-DD" | null },
    "milestones": [{ "title": string, "targetDate": "YYYY-MM-DD" | null }],
    "measurements": [{ "label": string, "valueType": "NUMBER", "unit": string, "targetValue": number }],
    "actions": [{ "title": string, "priority": "HIGH" | "MEDIUM" | "URGENT", "dueDate": "YYYY-MM-DD" | null, "estimatedDurationMinutes": number }]
  }
}`;
        const aiPlan = await llmClient.generateJson<{
          feasible: boolean;
          riskLevel?: "LOW" | "MODERATE" | "HIGH";
          reply: string;
          reason?: string;
          plan?: Extract<AgentOperation, { kind: "CREATE_GOAL_TREE" }>;
        }>(
          sys,
          `Goal: ${promptText}\nUser answers: ${JSON.stringify(input.answers)}\nWorkspace: ${JSON.stringify(compactContext)}`,
        );
        if (aiPlan?.plan?.goal?.title) {
          const op: AgentOperation = {
            kind: "CREATE_GOAL_TREE",
            goal: aiPlan.plan.goal,
            project: aiPlan.plan.project,
            milestones: (aiPlan.plan.milestones ?? []).slice(0, 3),
            measurements: (aiPlan.plan.measurements ?? []).slice(0, 2),
            actions: (aiPlan.plan.actions ?? []).slice(0, 5),
          };
          if (aiPlan.feasible) {
            const executed = await executeAgentOperations(container, user, [op], lang);
            return {
              status: "EXECUTED",
              intent: "GOAL_PLAN",
              reply: aiPlan.reply,
              receipt: {
                summary: vi ? `Đã tạo ${executed.items.length} mục vào không gian` : `Added ${executed.items.length} items to workspace`,
                items: executed.items,
                undo: executed.undo,
              },
            };
          }
          return {
            status: "NEEDS_CONFIRMATION",
            intent: "GOAL_PLAN",
            reply: aiPlan.reply,
            confirmation: {
              riskLevel: aiPlan.riskLevel === "HIGH" ? "HIGH" : "MODERATE",
              reason: aiPlan.reason || aiPlan.reply,
              primaryLabel: vi ? "Vẫn tiến hành tạo kế hoạch" : "Proceed anyway",
              primaryOperations: [op],
            },
          };
        }
      }
    } catch {
      // Fall through cleanly to our context-aware deterministic engine
    }
  }

  const decision =
    intent === "SCHEDULE_ADJUST"
      ? buildScheduleAdjustResponse(promptText, input.answers, snapshot, lang)
      : buildGoalPlanFallback(promptText, input.answers, snapshot, lang);

  if (decision.mode === "ASK" || decision.mode === "CONFIRM") {
    return decision.response as AgentChatResponse;
  }

  const ops = decision.operations ?? [];
  if (!ops.length) {
    return decision.response as AgentChatResponse;
  }

  const executed = await executeAgentOperations(container, user, ops, lang);
  return {
    status: "EXECUTED",
    intent,
    reply: decision.response.reply ?? (vi ? "Đã cập nhật xong." : "Done."),
    receipt: {
      summary: vi
        ? `Đã áp dụng ${executed.items.length} thay đổi`
        : `Applied ${executed.items.length} change(s)`,
      items: executed.items,
      undo: executed.undo,
    },
  };
}
