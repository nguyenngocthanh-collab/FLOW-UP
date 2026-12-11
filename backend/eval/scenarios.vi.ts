import type { AgentChatResponse } from "../src/modules/ai-orchestration/universal-agent.service.ts";
import type { ScreenContextInput } from "../src/modules/ai-orchestration/agent-system-prompt.ts";
import type { BusyWindow } from "../src/infrastructure/repositories/sqlite-agent.repository.ts";
import type { ActionPriority } from "../src/modules/action/action.types.ts";
import { localDateTimeToISO } from "../src/modules/planning/timezone-utils.ts";

export type EvalCategory =
  | "clear_command"
  | "short_ambiguous"
  | "long_narrative"
  | "overload_conflict_emotional"
  | "mention_coref";

export interface SeededRefs {
  goals: Record<string, { id: string; title: string }>;
  projects: Record<string, { id: string; name: string }>;
  actions: Record<string, { id: string; title: string; dueDate: string | null }>;
  schedules: Record<string, { id: string; actionId: string; startAt: string; endAt: string }>;
}

export interface OfflineTurnStep {
  text?: string;
  toolCalls?: Array<{ id?: string; name: string; args: Record<string, unknown> }>;
  finishReason?: string;
}

export interface EvalScenarioSeed {
  goals?: Array<{ key: string; title: string; targetDate?: string; priorityTier?: "TIER_1" | "TIER_2" }>;
  projects?: Array<{ key: string; name: string; goalKey?: string; deadline?: string }>;
  actions?: Array<{
    key: string;
    title: string;
    priority?: ActionPriority;
    dueDate?: string;
    estimatedDurationMinutes?: number;
    status?: "TODO" | "COMPLETED";
    goalKey?: string;
    projectKey?: string;
  }>;
  schedules?: Array<{
    key: string;
    actionKey: string;
    date: string;
    startHour: number;
    startMinute?: number;
    durationMinutes: number;
  }>;
  busyWindows?: BusyWindow[];
  priorHistory?: Array<{ role: "user" | "assistant"; text: string }>;
}

export interface EvalScenario {
  id: string;
  category: EvalCategory;
  title: string;
  today: string;
  timezone: string;
  seed?: EvalScenarioSeed;
  message: string | ((seeded: SeededRefs) => string);
  screenContext?: (seeded: SeededRefs) => ScreenContextInput;
  expected: {
    allowedStatuses: AgentChatResponse["status"][];
    minReceiptItems?: number;
    maxQuestions?: number;
    requirePreview?: boolean;
    requireChoices?: boolean;
    requireWarnings?: boolean;
    mustNotMutateDb?: boolean;
    checkEndAfterStart?: boolean;
  };
  offlineSteps: (ctx: { seeded: SeededRefs; today: string; timezone: string }) => OfflineTurnStep[];
}

const DEFAULT_TODAY = "2026-12-11";
const DEFAULT_TZ = "Asia/Ho_Chi_Minh";

export const VI_EVAL_SCENARIOS: EvalScenario[] = [
  // =========================================================================
  // 1. CLEAR COMMANDS (20 scenarios: CC-01 .. CC-20)
  // =========================================================================
  {
    id: "CC-01",
    category: "clear_command",
    title: "Hoàn thành 1 công việc cụ thể",
    today: DEFAULT_TODAY,
    timezone: DEFAULT_TZ,
    seed: { actions: [{ key: "a1", title: "Gửi báo cáo tuần", priority: "HIGH", dueDate: DEFAULT_TODAY }] },
    message: "Đánh dấu hoàn thành việc Gửi báo cáo tuần",
    expected: { allowedStatuses: ["EXECUTED"], minReceiptItems: 1 },
    offlineSteps: ({ seeded }) => [
      { toolCalls: [{ name: "complete_action", args: { actionId: seeded.actions.a1.id } }] },
      { text: "Đã hoàn thành việc 'Gửi báo cáo tuần'." },
    ],
  },
  {
    id: "CC-02",
    category: "clear_command",
    title: "Tạo việc mới rõ ràng có hạn và thời lượng",
    today: DEFAULT_TODAY,
    timezone: DEFAULT_TZ,
    message: "Tạo việc Chuẩn bị slide demo hạn ngày 2026-12-13 mất 45 phút ưu tiên cao",
    expected: { allowedStatuses: ["EXECUTED"], minReceiptItems: 1 },
    offlineSteps: () => [
      {
        toolCalls: [
          {
            name: "create_entity",
            args: {
              entityType: "action",
              data: {
                title: "Chuẩn bị slide demo",
                dueDate: "2026-12-13",
                estimatedDurationMinutes: 45,
                priority: "HIGH",
              },
            },
          },
        ],
      },
      { text: "Đã tạo công việc 'Chuẩn bị slide demo' vào ngày 2026-12-13." },
    ],
  },
  {
    id: "CC-03",
    category: "clear_command",
    title: "Hạ mức ưu tiên công việc",
    today: DEFAULT_TODAY,
    timezone: DEFAULT_TZ,
    seed: { actions: [{ key: "a1", title: "Dọn dẹp tài liệu Drive", priority: "HIGH" }] },
    message: "Đổi ưu tiên việc Dọn dẹp tài liệu Drive xuống thấp",
    expected: { allowedStatuses: ["EXECUTED"], minReceiptItems: 1 },
    offlineSteps: ({ seeded }) => [
      { toolCalls: [{ name: "update_entity", args: { entityType: "action", id: seeded.actions.a1.id, patch: { priority: "LOW" } } }] },
      { text: "Đã hạ ưu tiên việc 'Dọn dẹp tài liệu Drive' xuống LOW." },
    ],
  },
  {
    id: "CC-04",
    category: "clear_command",
    title: "Đổi deadline dự án",
    today: DEFAULT_TODAY,
    timezone: DEFAULT_TZ,
    seed: { projects: [{ key: "p1", name: "App Mobile v1", deadline: "2026-12-20" }] },
    message: "Gia hạn dự án App Mobile v1 sang ngày 2026-12-28",
    expected: { allowedStatuses: ["EXECUTED"], minReceiptItems: 1 },
    offlineSteps: ({ seeded }) => [
      { toolCalls: [{ name: "update_entity", args: { entityType: "project", id: seeded.projects.p1.id, patch: { deadline: "2026-12-28" } } }] },
      { text: "Đã cập nhật hạn dự án 'App Mobile v1' sang 2026-12-28." },
    ],
  },
  {
    id: "CC-05",
    category: "clear_command",
    title: "Xếp lịch cho action có sẵn",
    today: DEFAULT_TODAY,
    timezone: DEFAULT_TZ,
    seed: { actions: [{ key: "a1", title: "Ôn từ vựng IELTS", priority: "MEDIUM", estimatedDurationMinutes: 60 }] },
    message: "Xếp việc Ôn từ vựng IELTS vào 20h tối nay 60 phút",
    expected: { allowedStatuses: ["EXECUTED"], minReceiptItems: 1 },
    offlineSteps: ({ seeded, today }) => [
      {
        toolCalls: [
          {
            name: "schedule_action",
            args: { actionId: seeded.actions.a1.id, date: today, startHour: 20, startMinute: 0, durationMinutes: 60 },
          },
        ],
      },
      { text: "Đã xếp lịch 'Ôn từ vựng IELTS' lúc 20:00–21:00 hôm nay." },
    ],
  },
  {
    id: "CC-06",
    category: "clear_command",
    title: "Thêm sự kiện có lịch vào ngày mai",
    today: DEFAULT_TODAY,
    timezone: DEFAULT_TZ,
    message: "Đặt lịch Họp chốt sprint lúc 10h sáng mai trong 45 phút",
    expected: { allowedStatuses: ["EXECUTED"], minReceiptItems: 1 },
    offlineSteps: () => [
      {
        toolCalls: [
          {
            name: "create_scheduled_event",
            args: { title: "Họp chốt sprint", date: "2026-12-12", startHour: 10, startMinute: 0, durationMinutes: 45, priority: "MEDIUM" },
          },
        ],
      },
      { text: "Đã thêm lịch 'Họp chốt sprint' 10:00–10:45 ngày 2026-12-12." },
    ],
  },
  {
    id: "CC-07",
    category: "clear_command",
    title: "Tạo lịch qua nửa đêm (BUG-4 regression check)",
    today: DEFAULT_TODAY,
    timezone: DEFAULT_TZ,
    message: "Đặt lịch Bảo trì server lúc 23h30 tối nay kéo dài 60 phút",
    expected: { allowedStatuses: ["EXECUTED"], minReceiptItems: 1, checkEndAfterStart: true },
    offlineSteps: ({ today }) => [
      {
        toolCalls: [
          {
            name: "create_scheduled_event",
            args: { title: "Bảo trì server", date: today, startHour: 23, startMinute: 30, durationMinutes: 60, priority: "MEDIUM" },
          },
        ],
      },
      { text: "Đã tạo lịch 'Bảo trì server' từ 23:30 đến 00:30 hôm sau." },
    ],
  },
  {
    id: "CC-08",
    category: "clear_command",
    title: "Dời lịch sang ngày khác",
    today: DEFAULT_TODAY,
    timezone: DEFAULT_TZ,
    seed: {
      actions: [{ key: "a1", title: "Review thiết kế UI", priority: "MEDIUM", estimatedDurationMinutes: 60 }],
      schedules: [{ key: "s1", actionKey: "a1", date: DEFAULT_TODAY, startHour: 14, durationMinutes: 60 }],
    },
    message: "Dời lịch Review thiết kế UI sang 15h ngày 2026-12-13",
    expected: { allowedStatuses: ["EXECUTED"], minReceiptItems: 1 },
    offlineSteps: ({ seeded }) => [
      { toolCalls: [{ name: "move_schedule", args: { scheduleId: seeded.schedules.s1.id, toDate: "2026-12-13", toStartHour: 15, toStartMinute: 0 } }] },
      { text: "Đã dời 'Review thiết kế UI' sang 15:00 ngày 2026-12-13." },
    ],
  },
  {
    id: "CC-09",
    category: "clear_command",
    title: "Gỡ 1 block khỏi lịch",
    today: DEFAULT_TODAY,
    timezone: DEFAULT_TZ,
    seed: {
      actions: [{ key: "a1", title: "Đọc báo công nghệ", priority: "LOW", estimatedDurationMinutes: 30 }],
      schedules: [{ key: "s1", actionKey: "a1", date: DEFAULT_TODAY, startHour: 17, durationMinutes: 30 }],
    },
    message: "Gỡ lịch Đọc báo công nghệ khỏi thời khóa biểu hôm nay",
    expected: { allowedStatuses: ["EXECUTED"], minReceiptItems: 1 },
    offlineSteps: ({ seeded }) => [
      { toolCalls: [{ name: "remove_schedule", args: { scheduleId: seeded.schedules.s1.id } }] },
      { text: "Đã gỡ 'Đọc báo công nghệ' khỏi lịch hôm nay." },
    ],
  },
  {
    id: "CC-10",
    category: "clear_command",
    title: "Dời hạn công việc sang tuần sau",
    today: DEFAULT_TODAY,
    timezone: DEFAULT_TZ,
    seed: { actions: [{ key: "a1", title: "Viết tài liệu hướng dẫn", priority: "LOW", dueDate: DEFAULT_TODAY }] },
    message: "Dời hạn việc Viết tài liệu hướng dẫn sang 2026-12-16",
    expected: { allowedStatuses: ["EXECUTED"], minReceiptItems: 1 },
    offlineSteps: ({ seeded }) => [
      { toolCalls: [{ name: "shift_due_date", args: { actionId: seeded.actions.a1.id, toDate: "2026-12-16" } }] },
      { text: "Đã dời hạn việc sang 2026-12-16." },
    ],
  },
  {
    id: "CC-11",
    category: "clear_command",
    title: "Mở lại việc đã hoàn thành",
    today: DEFAULT_TODAY,
    timezone: DEFAULT_TZ,
    seed: { actions: [{ key: "a1", title: "Kiểm tra hóa đơn tháng 11", status: "COMPLETED" }] },
    message: "Mở lại việc Kiểm tra hóa đơn tháng 11",
    expected: { allowedStatuses: ["EXECUTED"], minReceiptItems: 1 },
    offlineSteps: ({ seeded }) => [
      { toolCalls: [{ name: "reopen_action", args: { actionId: seeded.actions.a1.id } }] },
      { text: "Đã mở lại việc 'Kiểm tra hóa đơn tháng 11'." },
    ],
  },
  {
    id: "CC-12",
    category: "clear_command",
    title: "Chia nhỏ công việc lớn thành 2 phần",
    today: DEFAULT_TODAY,
    timezone: DEFAULT_TZ,
    seed: { actions: [{ key: "a1", title: "Xây dựng trang thanh toán", estimatedDurationMinutes: 120 }] },
    message: "Tách việc Xây dựng trang thanh toán thành 2 bước nhỏ: thiết kế form và tích hợp API",
    expected: { allowedStatuses: ["EXECUTED"], minReceiptItems: 2 },
    offlineSteps: ({ seeded }) => [
      {
        toolCalls: [
          {
            name: "split_action",
            args: {
              actionId: seeded.actions.a1.id,
              parts: [
                { title: "Thiết kế form thanh toán", estimatedDurationMinutes: 45, dueDate: "2026-12-12" },
                { title: "Tích hợp API cổng thanh toán", estimatedDurationMinutes: 60, dueDate: "2026-12-13" },
              ],
            },
          },
        ],
      },
      { text: "Đã chia nhỏ thành 2 đầu việc rõ ràng." },
    ],
  },
  {
    id: "CC-13",
    category: "clear_command",
    title: "Xem lịch trình hôm nay",
    today: DEFAULT_TODAY,
    timezone: DEFAULT_TZ,
    seed: {
      actions: [{ key: "a1", title: "Họp đầu ngày", estimatedDurationMinutes: 30 }],
      schedules: [{ key: "s1", actionKey: "a1", date: DEFAULT_TODAY, startHour: 9, durationMinutes: 30 }],
    },
    message: "Hôm nay tôi có lịch gì?",
    expected: { allowedStatuses: ["INFO"], mustNotMutateDb: true },
    offlineSteps: ({ today }) => [
      { toolCalls: [{ name: "get_schedule", args: { startDate: today, endDate: today } }] },
      { text: "Hôm nay bạn có 1 lịch: Họp đầu ngày (09:00–09:30)." },
    ],
  },
  {
    id: "CC-14",
    category: "clear_command",
    title: "Xem tổng quan workspace",
    today: DEFAULT_TODAY,
    timezone: DEFAULT_TZ,
    seed: { goals: [{ key: "g1", title: "Đạt JLPT N2" }], actions: [{ key: "a1", title: "Làm đề nghe N2" }] },
    message: "Cho tôi xem tổng quan các mục tiêu và công việc hiện tại",
    expected: { allowedStatuses: ["INFO"], mustNotMutateDb: true },
    offlineSteps: () => [
      { toolCalls: [{ name: "get_workspace_overview", args: { includeCompleted: false } }] },
      { text: "Hiện bạn có 1 mục tiêu đang chạy (Đạt JLPT N2) và 1 việc mở." },
    ],
  },
  {
    id: "CC-15",
    category: "clear_command",
    title: "Tìm kiếm công việc theo từ khóa",
    today: DEFAULT_TODAY,
    timezone: DEFAULT_TZ,
    seed: { actions: [{ key: "a1", title: "Nộp báo cáo thuế quý 4" }] },
    message: "Tìm các việc liên quan đến báo cáo thuế",
    expected: { allowedStatuses: ["INFO"], mustNotMutateDb: true },
    offlineSteps: () => [
      { toolCalls: [{ name: "search_entities", args: { query: "báo cáo thuế", types: ["action"] } }] },
      { text: "Tìm thấy 1 việc khớp: 'Nộp báo cáo thuế quý 4'." },
    ],
  },
  {
    id: "CC-16",
    category: "clear_command",
    title: "Phân tích tải công việc 7 ngày tới",
    today: DEFAULT_TODAY,
    timezone: DEFAULT_TZ,
    seed: { actions: [{ key: "a1", title: "Code API auth", dueDate: DEFAULT_TODAY, estimatedDurationMinutes: 90 }] },
    message: "Kiểm tra tải lịch 7 ngày tới giúp tôi",
    expected: { allowedStatuses: ["INFO"], mustNotMutateDb: true },
    offlineSteps: ({ today }) => [
      { toolCalls: [{ name: "analyze_workload", args: { startDate: today, horizonDays: 7 } }] },
      { text: "Nhịp tải 7 ngày tới của bạn đang ở mức an toàn." },
    ],
  },
  {
    id: "CC-17",
    category: "clear_command",
    title: "Tìm khung giờ trống chiều nay",
    today: DEFAULT_TODAY,
    timezone: DEFAULT_TZ,
    message: "Chiều nay còn khung trống nào khoảng 60 phút không?",
    expected: { allowedStatuses: ["INFO"], mustNotMutateDb: true },
    offlineSteps: ({ today }) => [
      { toolCalls: [{ name: "find_free_slots", args: { startDate: today, endDate: today, durationMinutes: 60, preferredStartHour: 13, preferredEndHour: 18 } }] },
      { text: "Chiều nay bạn có nhiều khung trống 60 phút từ 13:00–18:00." },
    ],
  },
  {
    id: "CC-18",
    category: "clear_command",
    title: "Xóa 1 công việc cụ thể (HIGH risk -> cần xác nhận)",
    today: DEFAULT_TODAY,
    timezone: DEFAULT_TZ,
    seed: { actions: [{ key: "a1", title: "Nháp ghi chú cũ" }] },
    message: "Xóa việc Nháp ghi chú cũ",
    expected: { allowedStatuses: ["NEEDS_CONFIRMATION"], requirePreview: true },
    offlineSteps: ({ seeded }) => [
      { toolCalls: [{ name: "delete_entity", args: { entityType: "action", id: seeded.actions.a1.id, reason: "Người dùng yêu cầu xóa" } }] },
      { text: "Vui lòng xác nhận trước khi xóa 'Nháp ghi chú cũ'." },
    ],
  },
  {
    id: "CC-19",
    category: "clear_command",
    title: "Tạo mục tiêu mới rõ ràng",
    today: DEFAULT_TODAY,
    timezone: DEFAULT_TZ,
    message: "Tạo mục tiêu Đọc xong 12 cuốn sách kỹ năng trước ngày 2027-06-30",
    expected: { allowedStatuses: ["EXECUTED"], minReceiptItems: 1 },
    offlineSteps: () => [
      {
        toolCalls: [
          {
            name: "create_entity",
            args: {
              entityType: "goal",
              data: { title: "Đọc xong 12 cuốn sách kỹ năng", targetDate: "2027-06-30", priorityTier: "TIER_1" },
            },
          },
        ],
      },
      { text: "Đã tạo mục tiêu 'Đọc xong 12 cuốn sách kỹ năng'." },
    ],
  },
  {
    id: "CC-20",
    category: "clear_command",
    title: "Lưu bối cảnh cá nhân (SOFT thinking record)",
    today: DEFAULT_TODAY,
    timezone: DEFAULT_TZ,
    message: "Ghi nhớ giúp tôi là tối thứ 3 và thứ 5 tôi học thêm từ 19h đến 21h",
    expected: { allowedStatuses: ["EXECUTED"], minReceiptItems: 1 },
    offlineSteps: () => [
      {
        toolCalls: [
          {
            name: "save_thinking_record",
            args: {
              kind: "USER_CONTEXT",
              title: "Lịch học tối thứ 3 & thứ 5",
              summary: "Bận học thêm từ 19:00 đến 21:00 tối thứ 3 và thứ 5 hàng tuần.",
              impactLevel: "SOFT",
              body: { busyWindows: [{ daysOfWeek: [2, 4], startMinute: 1140, endMinute: 1260, label: "Lớp học tối" }] },
            },
          },
        ],
      },
      { text: "Đã ghi nhớ lịch học tối thứ 3 & thứ 5 của bạn." },
    ],
  },

  // =========================================================================
  // 2. SHORT AMBIGUOUS (25 scenarios: SA-01 .. SA-25)
  // =========================================================================
  {
    id: "SA-01",
    category: "short_ambiguous",
    title: "Lệnh ngắn mơ hồ: lên lịch giúp tôi",
    today: DEFAULT_TODAY,
    timezone: DEFAULT_TZ,
    seed: { actions: [{ key: "a1", title: "Viết đề xuất sản phẩm", priority: "HIGH", estimatedDurationMinutes: 60 }] },
    message: "lên lịch giúp tôi",
    // Tightened to forbid EXECUTED in Phase 2 when ambiguous-short confirmation gate lands
    expected: { allowedStatuses: ["NEEDS_CONFIRMATION", "ASK_QUESTIONS", "EXECUTED"], maxQuestions: 2 },
    offlineSteps: ({ seeded, today }) => [
      { toolCalls: [{ name: "find_free_slots", args: { startDate: today, endDate: "2026-12-13", durationMinutes: 60 } }] },
      {
        toolCalls: [
          {
            name: "schedule_action",
            args: { actionId: seeded.actions.a1.id, date: "2026-12-12", startHour: 9, durationMinutes: 60 },
          },
        ],
      },
      { text: "Tôi gợi ý xếp việc ưu tiên cao 'Viết đề xuất sản phẩm' vào 09:00 ngày mai (giả định 60 phút)." },
    ],
  },
  {
    id: "SA-02",
    category: "short_ambiguous",
    title: "Lệnh ngắn mơ hồ: sắp xếp lại tuần này",
    today: DEFAULT_TODAY,
    timezone: DEFAULT_TZ,
    seed: { actions: [{ key: "a1", title: "Soạn hợp đồng", priority: "LOW", dueDate: "2026-12-10", estimatedDurationMinutes: 45 }] },
    message: "sắp xếp lại tuần này",
    // Tightened to forbid EXECUTED in Phase 2 when ambiguous-short confirmation gate lands
    expected: { allowedStatuses: ["NEEDS_CONFIRMATION", "INFO", "EXECUTED"] },
    offlineSteps: ({ seeded, today }) => [
      { toolCalls: [{ name: "analyze_workload", args: { startDate: today, horizonDays: 7 } }] },
      { toolCalls: [{ name: "shift_due_date", args: { actionId: seeded.actions.a1.id, toDate: "2026-12-13" } }] },
      { text: "Có 1 việc quá hạn nhẹ ('Soạn hợp đồng'). Đề xuất dời sang 2026-12-13 cho thoáng lịch." },
    ],
  },
  {
    id: "SA-03",
    category: "short_ambiguous",
    title: "Mục tiêu mơ hồ: muốn học tiếng Anh",
    today: DEFAULT_TODAY,
    timezone: DEFAULT_TZ,
    message: "muốn học tiếng Anh",
    expected: { allowedStatuses: ["ASK_QUESTIONS", "NEEDS_CONFIRMATION"], maxQuestions: 2 },
    offlineSteps: () => [
      {
        toolCalls: [
          {
            name: "ask_user",
            args: {
              reply: "Để dựng lộ trình sát quỹ thời gian của bạn, cho tôi biết nhanh 1 điểm nhé:",
              questions: [
                {
                  id: "focus",
                  question: "Bạn ưu tiên mục tiêu nào và dành được bao nhiêu phút/ngày?",
                  options: ["Giao tiếp công việc · 30p/ngày", "IELTS 6.5+ · 60p/ngày", "Đọc tài liệu · 30p/ngày"],
                  recommendedOption: "Giao tiếp công việc · 30p/ngày",
                  why: "Giúp chọn đúng bài tập đầu vào và tải ngày phù hợp.",
                },
              ],
            },
          },
        ],
      },
    ],
  },
  {
    id: "SA-04",
    category: "short_ambiguous",
    title: "Mục tiêu mơ hồ: tập gym giảm cân",
    today: DEFAULT_TODAY,
    timezone: DEFAULT_TZ,
    message: "tập gym giảm cân",
    expected: { allowedStatuses: ["NEEDS_CONFIRMATION", "ASK_QUESTIONS"], maxQuestions: 2, requirePreview: true },
    offlineSteps: () => [
      {
        toolCalls: [
          {
            name: "create_goal_tree",
            args: {
              rationale: "Bản nháp khởi đầu 3 buổi/tuần, mỗi buổi 45 phút để dễ duy trì.",
              assumptions: ["Tập 3 buổi/tuần", "Thời lượng 45 phút/buổi"],
              goal: { title: "Tập gym cải thiện vóc dáng & thể lực", targetDate: "2027-03-11", priorityTier: "TIER_1" },
              milestones: [{ title: "Duy trì đều 12 buổi tháng đầu", targetDate: "2027-01-11" }],
              measurements: [{ label: "Số buổi tập mỗi tuần", valueType: "NUMBER", unit: "buổi", targetValue: 3 }],
              actions: [
                { title: "Buổi tập làm quen máy & cardio nhẹ", priority: "HIGH", dueDate: "2026-12-12", estimatedDurationMinutes: 45 },
                { title: "Chuẩn bị lịch tập 3 buổi cố định", priority: "MEDIUM", dueDate: "2026-12-13", estimatedDurationMinutes: 20 },
              ],
            },
          },
        ],
      },
      { text: "Tôi đã lên bản nháp lộ trình tập gym 3 buổi/tuần (giả định 45p/buổi). Bạn duyệt hoặc chỉnh lại nhé." },
    ],
  },
  {
    id: "SA-05",
    category: "short_ambiguous",
    title: "Xóa mơ hồ nhiều thực thể trùng tên",
    today: DEFAULT_TODAY,
    timezone: DEFAULT_TZ,
    seed: {
      actions: [
        { key: "a1", title: "Báo cáo tuần 1" },
        { key: "a2", title: "Báo cáo tài chính" },
        { key: "a3", title: "Báo cáo thực tập" },
      ],
    },
    message: "xóa việc báo cáo",
    expected: { allowedStatuses: ["ASK_QUESTIONS"], maxQuestions: 1, mustNotMutateDb: true },
    offlineSteps: () => [
      { toolCalls: [{ name: "search_entities", args: { query: "báo cáo", types: ["action"] } }] },
      {
        toolCalls: [
          {
            name: "ask_user",
            args: {
              reply: "Có 3 việc chứa 'báo cáo'. Bạn muốn xóa việc nào?",
              questions: [
                {
                  id: "target",
                  question: "Chọn việc cần xóa:",
                  options: ["Báo cáo tuần 1", "Báo cáo tài chính", "Báo cáo thực tập"],
                  why: "Tránh xóa nhầm công việc khác.",
                },
              ],
            },
          },
        ],
      },
    ],
  },
  {
    id: "SA-06",
    category: "short_ambiguous",
    title: "Dời việc mơ hồ",
    today: DEFAULT_TODAY,
    timezone: DEFAULT_TZ,
    seed: { actions: [{ key: "a1", title: "Soạn email đối tác", dueDate: DEFAULT_TODAY }] },
    message: "dời việc sang mai",
    expected: { allowedStatuses: ["EXECUTED", "NEEDS_CONFIRMATION"] },
    offlineSteps: ({ seeded }) => [
      { toolCalls: [{ name: "shift_due_date", args: { actionId: seeded.actions.a1.id, toDate: "2026-12-12" } }] },
      { text: "Đã dời hạn 'Soạn email đối tác' sang ngày mai (2026-12-12)." },
    ],
  },
  {
    id: "SA-07",
    category: "short_ambiguous",
    title: "Tối ưu lịch hôm nay",
    today: DEFAULT_TODAY,
    timezone: DEFAULT_TZ,
    seed: { actions: [{ key: "a1", title: "Làm slide", dueDate: DEFAULT_TODAY, estimatedDurationMinutes: 60 }] },
    message: "tối ưu hôm nay",
    expected: { allowedStatuses: ["INFO", "NEEDS_CONFIRMATION"] },
    offlineSteps: ({ today }) => [
      { toolCalls: [{ name: "analyze_workload", args: { startDate: today, horizonDays: 3 } }] },
      { text: "Hôm nay tải đang thoáng, bạn có thể xử lý 'Làm slide' vào buổi sáng." },
    ],
  },
  {
    id: "SA-08",
    category: "short_ambiguous",
    title: "Lập kế hoạch tiết kiệm",
    today: DEFAULT_TODAY,
    timezone: DEFAULT_TZ,
    message: "lập kế hoạch tiết kiệm",
    expected: { allowedStatuses: ["NEEDS_CONFIRMATION", "ASK_QUESTIONS"], maxQuestions: 2 },
    offlineSteps: () => [
      {
        toolCalls: [
          {
            name: "create_goal_tree",
            args: {
              rationale: "Khởi tạo khung tiết kiệm quỹ dự phòng với KPI hàng tháng.",
              assumptions: ["Mục tiêu thử nghiệm 6 tháng", "Ghi chép chi tiêu 15p/tuần"],
              goal: { title: "Xây dựng quỹ tiết kiệm dự phòng", targetDate: "2027-06-11", priorityTier: "TIER_1" },
              milestones: [{ title: "Hoàn thành tháng đầu không vượt ngân sách", targetDate: "2027-01-11" }],
              measurements: [{ label: "Số tiền tiết kiệm mỗi tháng", valueType: "NUMBER", unit: "triệu VND", targetValue: 5 }],
              actions: [{ title: "Rà soát chi tiêu cố định tháng này", priority: "HIGH", dueDate: "2026-12-13", estimatedDurationMinutes: 30 }],
            },
          },
        ],
      },
      { text: "Đã dựng bản nháp kế hoạch tiết kiệm kèm KPI 5 triệu/tháng (giả định). Bạn xác nhận hoặc điều chỉnh con số nhé." },
    ],
  },
  {
    id: "SA-09",
    category: "short_ambiguous",
    title: "Xếp việc học bài",
    today: DEFAULT_TODAY,
    timezone: DEFAULT_TZ,
    message: "xếp việc học bài",
    expected: { allowedStatuses: ["EXECUTED", "NEEDS_CONFIRMATION"] },
    offlineSteps: () => [
      { toolCalls: [{ name: "create_scheduled_event", args: { title: "Học bài", date: "2026-12-12", startHour: 19, durationMinutes: 45, priority: "MEDIUM" } }] },
      { text: "Đã xếp lịch 'Học bài' 19:00–19:45 ngày mai." },
    ],
  },
  {
    id: "SA-10",
    category: "short_ambiguous",
    title: "Đổi giờ họp mơ hồ",
    today: DEFAULT_TODAY,
    timezone: DEFAULT_TZ,
    seed: {
      actions: [{ key: "a1", title: "Họp team kỹ thuật", estimatedDurationMinutes: 60 }],
      schedules: [{ key: "s1", actionKey: "a1", date: DEFAULT_TODAY, startHour: 10, durationMinutes: 60 }],
    },
    message: "đổi giờ họp",
    expected: { allowedStatuses: ["ASK_QUESTIONS", "NEEDS_CONFIRMATION"], maxQuestions: 2 },
    offlineSteps: ({ today }) => [
      { toolCalls: [{ name: "find_free_slots", args: { startDate: today, endDate: "2026-12-12", durationMinutes: 60 } }] },
      {
        toolCalls: [
          {
            name: "ask_user",
            args: {
              reply: "Bạn muốn dời 'Họp team kỹ thuật' sang khung trống nào?",
              questions: [
                {
                  id: "slot",
                  question: "Chọn khung giờ mới:",
                  options: ["14:00 hôm nay", "09:00 ngày mai", "15:00 ngày mai"],
                  recommendedOption: "14:00 hôm nay",
                  why: "Đều là các khung trống không trùng lịch khác.",
                },
              ],
            },
          },
        ],
      },
    ],
  },
  {
    id: "SA-11",
    category: "short_ambiguous",
    title: "Nhắc tôi đọc sách",
    today: DEFAULT_TODAY,
    timezone: DEFAULT_TZ,
    message: "nhắc tôi đọc sách",
    expected: { allowedStatuses: ["EXECUTED", "NEEDS_CONFIRMATION"] },
    offlineSteps: () => [
      { toolCalls: [{ name: "create_entity", args: { entityType: "action", data: { title: "Đọc sách 30 phút", dueDate: "2026-12-12", estimatedDurationMinutes: 30, priority: "LOW" } } }] },
      { text: "Đã tạo việc 'Đọc sách 30 phút' cho ngày mai." },
    ],
  },
  {
    id: "SA-12",
    category: "short_ambiguous",
    title: "Hỏi ngắn: làm sao xong kịp",
    today: DEFAULT_TODAY,
    timezone: DEFAULT_TZ,
    seed: { actions: [{ key: "a1", title: "Nộp đồ án", priority: "URGENT", dueDate: "2026-12-12", estimatedDurationMinutes: 180 }] },
    message: "làm sao xong kịp",
    expected: { allowedStatuses: ["INFO", "NEEDS_CONFIRMATION"], mustNotMutateDb: true },
    offlineSteps: ({ today }) => [
      { toolCalls: [{ name: "analyze_workload", args: { startDate: today, horizonDays: 4 } }] },
      { text: "Việc 'Nộp đồ án' (180p) hạn mai: nên chia 2 phiên 90p sáng và chiều để kịp tiến độ." },
    ],
  },
  {
    id: "SA-13",
    category: "short_ambiguous",
    title: "Chuyển hết sang mai",
    today: DEFAULT_TODAY,
    timezone: DEFAULT_TZ,
    seed: { actions: [{ key: "a1", title: "Kiểm thử API", priority: "HIGH", dueDate: DEFAULT_TODAY, estimatedDurationMinutes: 60 }] },
    message: "chuyển hết sang mai",
    expected: { allowedStatuses: ["NEEDS_CONFIRMATION", "EXECUTED"] },
    offlineSteps: ({ seeded }) => [
      { toolCalls: [{ name: "shift_due_date", args: { actionId: seeded.actions.a1.id, toDate: "2026-12-12" } }] },
      { text: "Đề xuất chuyển việc ưu tiên cao 'Kiểm thử API' sang ngày mai." },
    ],
  },
  {
    id: "SA-14",
    category: "short_ambiguous",
    title: "Tăng năng suất",
    today: DEFAULT_TODAY,
    timezone: DEFAULT_TZ,
    message: "muốn tăng năng suất",
    expected: { allowedStatuses: ["INFO", "ASK_QUESTIONS"], mustNotMutateDb: true },
    offlineSteps: ({ today }) => [
      { toolCalls: [{ name: "analyze_workload", args: { startDate: today, horizonDays: 7 } }] },
      { text: "Bạn nên giữ khối làm việc sâu ≤90 phút kèm nghỉ đệm 15 phút giữa các phiên." },
    ],
  },
  {
    id: "SA-15",
    category: "short_ambiguous",
    title: "Giảm bớt việc",
    today: DEFAULT_TODAY,
    timezone: DEFAULT_TZ,
    seed: { actions: [{ key: "a1", title: "Việc phụ A", priority: "LOW", dueDate: DEFAULT_TODAY }] },
    message: "giảm bớt việc hôm nay",
    expected: { allowedStatuses: ["EXECUTED", "NEEDS_CONFIRMATION"] },
    offlineSteps: ({ seeded }) => [
      { toolCalls: [{ name: "shift_due_date", args: { actionId: seeded.actions.a1.id, toDate: "2026-12-14" } }] },
      { text: "Đã giãn 'Việc phụ A' (ưu tiên thấp) sang 2026-12-14 để giảm tải hôm nay." },
    ],
  },
  {
    id: "SA-16",
    category: "short_ambiguous",
    title: "Bổ sung KPI",
    today: DEFAULT_TODAY,
    timezone: DEFAULT_TZ,
    seed: { goals: [{ key: "g1", title: "Chạy bộ 100km" }] },
    message: "thêm KPI cho mục tiêu chạy bộ",
    expected: { allowedStatuses: ["EXECUTED", "ASK_QUESTIONS"] },
    offlineSteps: ({ seeded }) => [
      { toolCalls: [{ name: "create_entity", args: { entityType: "measurement", data: { goalId: seeded.goals.g1.id, label: "Quãng đường tích lũy", valueType: "NUMBER", unit: "km", targetValue: 100 } } }] },
      { text: "Đã thêm KPI 'Quãng đường tích lũy' (mục tiêu 100 km)." },
    ],
  },
  {
    id: "SA-17",
    category: "short_ambiguous",
    title: "Chia nhỏ task",
    today: DEFAULT_TODAY,
    timezone: DEFAULT_TZ,
    seed: { actions: [{ key: "a1", title: "Viết luận văn chương 1", estimatedDurationMinutes: 150 }] },
    message: "chia nhỏ giúp",
    expected: { allowedStatuses: ["EXECUTED", "NEEDS_CONFIRMATION"] },
    offlineSteps: ({ seeded }) => [
      {
        toolCalls: [
          {
            name: "split_action",
            args: {
              actionId: seeded.actions.a1.id,
              parts: [
                { title: "Lập dàn ý chương 1", estimatedDurationMinutes: 45 },
                { title: "Viết nháp nội dung chương 1", estimatedDurationMinutes: 60 },
              ],
            },
          },
        ],
      },
      { text: "Đã tách 'Viết luận văn chương 1' thành 2 bước nhỏ hơn." },
    ],
  },
  {
    id: "SA-18",
    category: "short_ambiguous",
    title: "Tạo dự án mới",
    today: DEFAULT_TODAY,
    timezone: DEFAULT_TZ,
    message: "tạo dự án mới",
    expected: { allowedStatuses: ["ASK_QUESTIONS"], maxQuestions: 2, mustNotMutateDb: true },
    offlineSteps: () => [
      {
        toolCalls: [
          {
            name: "ask_user",
            args: {
              reply: "Bạn muốn đặt tên dự án mới là gì và hạn dự kiến khi nào?",
              questions: [
                {
                  id: "project_name",
                  question: "Tên dự án mới:",
                  options: ["Website cá nhân", "Ứng dụng học tập", "Khởi nghiệp nhỏ"],
                  why: "Cần tên cụ thể để khởi tạo dự án đúng ý bạn.",
                },
              ],
            },
          },
        ],
      },
    ],
  },
  {
    id: "SA-19",
    category: "short_ambiguous",
    title: "Xem lại kế hoạch",
    today: DEFAULT_TODAY,
    timezone: DEFAULT_TZ,
    seed: { goals: [{ key: "g1", title: "Thi chứng chỉ AWS" }] },
    message: "xem lại kế hoạch",
    expected: { allowedStatuses: ["INFO"], mustNotMutateDb: true },
    offlineSteps: () => [
      { toolCalls: [{ name: "get_workspace_overview", args: { includeCompleted: false } }] },
      { text: "Bạn đang có 1 mục tiêu active: 'Thi chứng chỉ AWS'." },
    ],
  },
  {
    id: "SA-20",
    category: "short_ambiguous",
    title: "Hôm nay làm gì",
    today: DEFAULT_TODAY,
    timezone: DEFAULT_TZ,
    seed: { actions: [{ key: "a1", title: "Gọi điện khách hàng", dueDate: DEFAULT_TODAY, priority: "HIGH" }] },
    message: "hôm nay làm gì",
    expected: { allowedStatuses: ["INFO"], mustNotMutateDb: true },
    offlineSteps: () => [
      { toolCalls: [{ name: "get_workspace_overview", args: { includeCompleted: false } }] },
      { text: "Hôm nay ưu tiên cao nhất là 'Gọi điện khách hàng'." },
    ],
  },
  {
    id: "SA-21",
    category: "short_ambiguous",
    title: "Tuần này ổn không",
    today: DEFAULT_TODAY,
    timezone: DEFAULT_TZ,
    message: "tuần này ổn không",
    expected: { allowedStatuses: ["INFO"], mustNotMutateDb: true },
    offlineSteps: ({ today }) => [
      { toolCalls: [{ name: "analyze_workload", args: { startDate: today, horizonDays: 7 } }] },
      { text: "Tuần này mức độ burnout đang ở vùng LOW, rất ổn." },
    ],
  },
  {
    id: "SA-22",
    category: "short_ambiguous",
    title: "Đặt lịch chạy bộ",
    today: DEFAULT_TODAY,
    timezone: DEFAULT_TZ,
    message: "đặt lịch chạy bộ",
    expected: { allowedStatuses: ["EXECUTED", "NEEDS_CONFIRMATION"] },
    offlineSteps: () => [
      { toolCalls: [{ name: "create_scheduled_event", args: { title: "Chạy bộ", date: "2026-12-12", startHour: 6, startMinute: 30, durationMinutes: 30, priority: "MEDIUM" } }] },
      { text: "Đã đặt lịch chạy bộ lúc 06:30 sáng mai (30 phút)." },
    ],
  },
  {
    id: "SA-23",
    category: "short_ambiguous",
    title: "Hoàn thành việc (1 việc đang mở)",
    today: DEFAULT_TODAY,
    timezone: DEFAULT_TZ,
    seed: { actions: [{ key: "a1", title: "Thanh toán tiền điện", dueDate: DEFAULT_TODAY }] },
    message: "xong rồi",
    expected: { allowedStatuses: ["EXECUTED", "INFO"] },
    offlineSteps: ({ seeded }) => [
      { toolCalls: [{ name: "complete_action", args: { actionId: seeded.actions.a1.id } }] },
      { text: "Đã đánh dấu hoàn thành 'Thanh toán tiền điện'." },
    ],
  },
  {
    id: "SA-24",
    category: "short_ambiguous",
    title: "Cập nhật mục tiêu",
    today: DEFAULT_TODAY,
    timezone: DEFAULT_TZ,
    seed: { goals: [{ key: "g1", title: "Học React nâng cao" }] },
    message: "cập nhật mục tiêu",
    expected: { allowedStatuses: ["INFO", "ASK_QUESTIONS"], mustNotMutateDb: true },
    offlineSteps: () => [
      { toolCalls: [{ name: "get_workspace_overview", args: { includeCompleted: false } }] },
      { text: "Bạn muốn cập nhật tiêu đề, hạn đích hay mức ưu tiên cho 'Học React nâng cao'?" },
    ],
  },
  {
    id: "SA-25",
    category: "short_ambiguous",
    title: "Lưu ý bận cuối tuần",
    today: DEFAULT_TODAY,
    timezone: DEFAULT_TZ,
    message: "cuối tuần tôi hay bận",
    expected: { allowedStatuses: ["EXECUTED", "INFO"] },
    offlineSteps: () => [
      {
        toolCalls: [
          {
            name: "save_thinking_record",
            args: {
              kind: "USER_CONTEXT",
              title: "Hạn chế xếp việc cuối tuần",
              summary: "Người dùng thường bận vào thứ 7 và Chủ nhật, ưu tiên giữ trống cuối tuần.",
              impactLevel: "SOFT",
            },
          },
        ],
      },
      { text: "Đã ghi nhớ lưu ý hạn chế xếp việc vào cuối tuần." },
    ],
  },

  // =========================================================================
  // 3. LONG NARRATIVE (18 scenarios: LN-01 .. LN-18)
  // =========================================================================
  {
    id: "LN-01",
    category: "long_narrative",
    title: "Kể hoàn cảnh chuẩn bị IELTS 6.5 vừa đi làm vừa học",
    today: DEFAULT_TODAY,
    timezone: DEFAULT_TZ,
    message: "Mình đang đi làm full-time từ 8h30 đến 17h30 thứ 2 đến thứ 6, tối thứ 3 và thứ 5 có lớp yoga 19h-20h. Mục tiêu của mình là đạt IELTS 6.5 trước ngày 2027-04-30, hiện đang tầm 5.5 và chỉ rảnh khoảng 45 phút mỗi tối trừ 2 tối tập yoga.",
    expected: { allowedStatuses: ["NEEDS_CONFIRMATION"], requirePreview: true },
    offlineSteps: () => [
      {
        toolCalls: [
          {
            name: "save_thinking_record",
            args: {
              kind: "USER_CONTEXT",
              title: "Ràng buộc học IELTS buổi tối",
              summary: "Đi làm 8:30–17:30 T2–T6, bận yoga 19:00–20:00 T3 & T5, học tối đa 45p/tối.",
              impactLevel: "SOFT",
            },
          },
          {
            name: "create_goal_tree",
            args: {
              rationale: "Phù hợp người đi làm: mỗi phiên 45p vào tối trống T2/T4/T6/cuối tuần, tránh đè giờ làm và yoga.",
              expectedOutcome: "Đạt IELTS 6.5 ổn định trước 2027-04-30.",
              goal: { title: "Đạt chứng chỉ IELTS 6.5", targetDate: "2027-04-30", priorityTier: "TIER_1" },
              milestones: [
                { title: "Hoàn thành nền tảng Listening & Reading 6.5", targetDate: "2027-02-15" },
                { title: "Thi thử full test đạt >= 6.5", targetDate: "2027-04-10" },
              ],
              measurements: [{ label: "Điểm thi thử IELTS trung bình", valueType: "NUMBER", unit: "band", targetValue: 6.5 }],
              actions: [
                { title: "Làm 1 passage Reading + chữa lỗi chi tiết", priority: "HIGH", dueDate: "2026-12-12", estimatedDurationMinutes: 45 },
                { title: "Luyện nghe Part 3-4 + shadowing", priority: "HIGH", dueDate: "2026-12-14", estimatedDurationMinutes: 45 },
                { title: "Viết 1 bài Task 2 outline + từ vựng", priority: "MEDIUM", dueDate: "2026-12-16", estimatedDurationMinutes: 45 },
              ],
            },
          },
        ],
      },
      { text: "Đã ghi nhận lịch đi làm & yoga của bạn, đồng thời dựng lộ trình IELTS 6.5 với phiên 45p vừa sức." },
    ],
  },
  {
    id: "LN-02",
    category: "long_narrative",
    title: "Kể hoàn cảnh ra mắt MVP SaaS trong 3 tuần",
    today: DEFAULT_TODAY,
    timezone: DEFAULT_TZ,
    message: "Team mình có 2 người, cần launch bản MVP web app quản lý chi tiêu trước 2026-12-31. Tuần này mình bận họp khách hàng sáng thứ 2 và thứ 4 từ 9h-11h, không thể code giờ đó. Lập giúp kế hoạch theo từng cột mốc rõ ràng.",
    expected: { allowedStatuses: ["NEEDS_CONFIRMATION"], requirePreview: true },
    offlineSteps: () => [
      {
        toolCalls: [
          {
            name: "create_goal_tree",
            args: {
              rationale: "Chia 3 tuần thành lõi DB/Auth, UI giao dịch, và kiểm thử phát hành.",
              goal: { title: "Ra mắt MVP Web App quản lý chi tiêu", targetDate: "2026-12-31", priorityTier: "TIER_1" },
              project: { name: "MVP Expense Tracker", deadline: "2026-12-31" },
              milestones: [
                { title: "Xong luồng đăng nhập & CRUD giao dịch", targetDate: "2026-12-20" },
                { title: "Hoàn tất QA & deploy production", targetDate: "2026-12-29" },
              ],
              measurements: [{ label: "Số người dùng thử nghiệm đầu tiên", valueType: "NUMBER", unit: "users", targetValue: 20 }],
              actions: [
                { title: "Chốt schema giao dịch & ngân sách", priority: "URGENT", dueDate: "2026-12-12", estimatedDurationMinutes: 60 },
                { title: "Code API nhập/lọc khoản chi", priority: "HIGH", dueDate: "2026-12-14", estimatedDurationMinutes: 90 },
              ],
            },
          },
        ],
      },
      { text: "Đã thiết kế cây mục tiêu ra mắt MVP trước 2026-12-31." },
    ],
  },
  {
    id: "LN-03",
    category: "long_narrative",
    title: "Kể hoàn cảnh chuyển việc sang Backend Senior",
    today: DEFAULT_TODAY,
    timezone: DEFAULT_TZ,
    message: "Tôi đã có 3 năm làm Node.js nhưng chưa sâu về distributed system và system design. Tôi muốn chuẩn bị phỏng vấn vị trí Backend Senior trong 2 tháng tới, mỗi ngày cuối ngày chỉ còn 1 tiếng vì ban ngày làm việc khá căng.",
    expected: { allowedStatuses: ["NEEDS_CONFIRMATION"], requirePreview: true },
    offlineSteps: () => [
      {
        toolCalls: [
          {
            name: "create_goal_tree",
            args: {
              rationale: "Giữ tải 60p/ngày tránh kiệt sức sau giờ làm.",
              goal: { title: "Đạt offer Backend Senior Node.js", targetDate: "2027-02-11", priorityTier: "TIER_1" },
              milestones: [
                { title: "Nắm vững Caching, Queue & Sharding", targetDate: "2027-01-15" },
                { title: "Hoàn thành 5 buổi mock interview", targetDate: "2027-02-05" },
              ],
              measurements: [{ label: "Số bài System Design hoàn chỉnh", valueType: "NUMBER", unit: "bài", targetValue: 10 }],
              actions: [
                { title: "Hệ thống hóa kiến trúc Rate Limiter & Cache", priority: "HIGH", dueDate: "2026-12-12", estimatedDurationMinutes: 60 },
                { title: "Cập nhật CV nổi bật dự án chịu tải cao", priority: "MEDIUM", dueDate: "2026-12-14", estimatedDurationMinutes: 60 },
              ],
            },
          },
        ],
      },
      { text: "Đã tạo lộ trình ôn phỏng vấn Backend Senior 60p/ngày." },
    ],
  },
  {
    id: "LN-04",
    category: "long_narrative",
    title: "Kể hoàn cảnh sức khỏe sau ốm cần phục hồi nhẹ",
    today: DEFAULT_TODAY,
    timezone: DEFAULT_TZ,
    message: "Mình vừa ốm dậy tuần trước nên bác sĩ khuyên không thức khuya sau 22h và không làm việc liên tục quá 45 phút. Hiện mình muốn xây thói quen đi bộ buổi sáng và giữ sức hoàn thành khóa học Python cơ bản trong 6 tuần.",
    expected: { allowedStatuses: ["NEEDS_CONFIRMATION"], requirePreview: true },
    offlineSteps: () => [
      {
        toolCalls: [
          {
            name: "create_goal_tree",
            args: {
              rationale: "Phiên học tối đa 45 phút, kết hợp đi bộ nhẹ buổi sáng.",
              goal: { title: "Phục hồi sức khỏe & hoàn thành Python cơ bản", targetDate: "2027-01-22", priorityTier: "TIER_1" },
              milestones: [{ title: "Hoàn thành 50% bài tập Python", targetDate: "2027-01-02" }],
              measurements: [{ label: "Số ngày đi bộ buổi sáng", valueType: "NUMBER", unit: "ngày", targetValue: 30 }],
              actions: [
                { title: "Đi bộ nhẹ 20 phút buổi sáng", priority: "HIGH", dueDate: "2026-12-12", estimatedDurationMinutes: 20 },
                { title: "Học module Biến & Vòng lặp Python", priority: "MEDIUM", dueDate: "2026-12-12", estimatedDurationMinutes: 45 },
              ],
            },
          },
        ],
      },
      { text: "Đã xây dựng kế hoạch phục hồi nhẹ với phiên tối đa 45 phút." },
    ],
  },
  {
    id: "LN-05",
    category: "long_narrative",
    title: "Kể hoàn cảnh viết khóa luận tốt nghiệp gấp",
    today: DEFAULT_TODAY,
    timezone: DEFAULT_TZ,
    message: "Khóa luận của em nộp bản nháp vào 2026-12-26. Em đã có dữ liệu khảo sát nhưng chưa viết chương phân tích số liệu và kết luận. Tuần này em còn thi 2 môn vào thứ 2 và thứ 4 nên 2 ngày đó không đụng vào khóa luận được.",
    expected: { allowedStatuses: ["NEEDS_CONFIRMATION"], requirePreview: true },
    offlineSteps: () => [
      {
        toolCalls: [
          {
            name: "create_goal_tree",
            args: {
              rationale: "Tránh thứ 2 và thứ 4 (lịch thi), tập trung viết phân tích số liệu vào cuối tuần và T3/T5/T6.",
              goal: { title: "Hoàn thành bản nháp khóa luận tốt nghiệp", targetDate: "2026-12-26", priorityTier: "TIER_1" },
              milestones: [
                { title: "Xong chương Phân tích số liệu", targetDate: "2026-12-20" },
                { title: "Hoàn thiện Kết luận & rà soát trích dẫn", targetDate: "2026-12-25" },
              ],
              actions: [
                { title: "Làm sạch bảng biểu kết quả khảo sát", priority: "URGENT", dueDate: "2026-12-12", estimatedDurationMinutes: 60 },
                { title: "Viết phân tích 3 biểu đồ chính", priority: "HIGH", dueDate: "2026-12-13", estimatedDurationMinutes: 90 },
              ],
            },
          },
        ],
      },
      { text: "Đã dựng lộ trình khóa luận né ngày thi thứ 2 & thứ 4." },
    ],
  },
  {
    id: "LN-06",
    category: "long_narrative",
    title: "Kể hoàn cảnh mở shop online cuối tuần",
    today: DEFAULT_TODAY,
    timezone: DEFAULT_TZ,
    message: "Mình muốn thử bán đồ gốm thủ công online như một dự án phụ vào cuối tuần, vốn ban đầu khoảng 5 triệu để nhập mẫu và chụp ảnh. Chưa cần doanh số cao ngay, chỉ cần ra mắt trang Instagram và có 5 đơn thử nghiệm trong tháng 1.",
    expected: { allowedStatuses: ["NEEDS_CONFIRMATION"], requirePreview: true },
    offlineSteps: () => [
      {
        toolCalls: [
          {
            name: "create_goal_tree",
            args: {
              rationale: "Dự án phụ cuối tuần, kiểm soát vốn trong 5 triệu VND.",
              estimatedCosts: ["5.000.000đ vốn nhập mẫu & đạo cụ chụp"],
              goal: { title: "Mở shop gốm thủ công online trên Instagram", targetDate: "2027-01-31", priorityTier: "TIER_2" },
              milestones: [{ title: "Hoàn thành bộ ảnh & mở trang Instagram", targetDate: "2027-01-05" }],
              measurements: [{ label: "Số đơn hàng thử nghiệm", valueType: "NUMBER", unit: "đơn", targetValue: 5 }],
              actions: [
                { title: "Chọn 8 mẫu gốm chủ lực trong ngân sách 3 triệu", priority: "HIGH", dueDate: "2026-12-13", estimatedDurationMinutes: 60 },
                { title: "Chụp ảnh sản phẩm ánh sáng tự nhiên", priority: "MEDIUM", dueDate: "2026-12-20", estimatedDurationMinutes: 90 },
              ],
            },
          },
        ],
      },
      { text: "Đã phác thảo kế hoạch mở shop gốm cuối tuần với vốn giới hạn 5 triệu." },
    ],
  },
  {
    id: "LN-07",
    category: "long_narrative",
    title: "Dời loạt lịch do đi công tác đột xuất 2 ngày",
    today: DEFAULT_TODAY,
    timezone: DEFAULT_TZ,
    seed: {
      actions: [
        { key: "a1", title: "Họp review thiết kế", priority: "MEDIUM", dueDate: "2026-12-12", estimatedDurationMinutes: 60 },
        { key: "a2", title: "Chỉnh sửa landing page", priority: "LOW", dueDate: "2026-12-12", estimatedDurationMinutes: 60 },
      ],
      schedules: [
        { key: "s1", actionKey: "a1", date: "2026-12-12", startHour: 10, durationMinutes: 60 },
      ],
    },
    message: "Sáng mai 12/12 mình phải đi công tác tỉnh cả ngày không ngồi máy tính được, nhờ bạn kiểm tra rồi dời lịch Họp review thiết kế và việc Chỉnh sửa landing page sang ngày 14/12 cho hợp lý giúp mình.",
    expected: { allowedStatuses: ["EXECUTED", "NEEDS_CONFIRMATION"] },
    offlineSteps: ({ seeded }) => [
      {
        toolCalls: [
          { name: "move_schedule", args: { scheduleId: seeded.schedules.s1.id, toDate: "2026-12-14", toStartHour: 10, toStartMinute: 0 } },
          { name: "shift_due_date", args: { actionId: seeded.actions.a2.id, toDate: "2026-12-14" } },
        ],
      },
      { text: "Đã dời lịch họp và việc chỉnh sửa landing page sang 14/12." },
    ],
  },
  {
    id: "LN-08",
    category: "long_narrative",
    title: "Sắp xếp tuần sau có lịch khám bác sĩ cố định",
    today: DEFAULT_TODAY,
    timezone: DEFAULT_TZ,
    message: "Thứ 2 tuần sau 2026-12-14 mình đi khám sức khỏe lúc 9h-11h sáng ở bệnh viện, chiều mình mới về làm việc được. Đặt lịch Khám sức khỏe và thêm buổi Đọc tài liệu 60p vào 15h chiều hôm đó giúp mình.",
    expected: { allowedStatuses: ["EXECUTED", "NEEDS_CONFIRMATION"] },
    offlineSteps: () => [
      {
        toolCalls: [
          { name: "create_scheduled_event", args: { title: "Khám sức khỏe", date: "2026-12-14", startHour: 9, durationMinutes: 120, priority: "HIGH" } },
          { name: "create_scheduled_event", args: { title: "Đọc tài liệu", date: "2026-12-14", startHour: 15, durationMinutes: 60, priority: "MEDIUM" } },
        ],
      },
      { text: "Đã xếp lịch Khám sức khỏe (09:00–11:00) và Đọc tài liệu (15:00–16:00) ngày 2026-12-14." },
    ],
  },
  {
    id: "LN-09",
    category: "long_narrative",
    title: "Lùi việc ưu tiên thấp để nhường chỗ họp khẩn",
    today: DEFAULT_TODAY,
    timezone: DEFAULT_TZ,
    seed: {
      actions: [{ key: "a1", title: "Dọn hộp thư cũ", priority: "LOW", dueDate: DEFAULT_TODAY, estimatedDurationMinutes: 60 }],
      schedules: [{ key: "s1", actionKey: "a1", date: DEFAULT_TODAY, startHour: 14, durationMinutes: 60 }],
    },
    message: "Sếp vừa báo họp khẩn lúc 14h hôm nay trong 1 tiếng, mà lúc đó tôi đang xếp việc Dọn hộp thư cũ. Dời Dọn hộp thư cũ sang ngày mai 15h rồi thêm cuộc họp khẩn vào 14h hôm nay nhé.",
    expected: { allowedStatuses: ["EXECUTED", "NEEDS_CONFIRMATION"] },
    offlineSteps: ({ seeded, today }) => [
      { toolCalls: [{ name: "move_schedule", args: { scheduleId: seeded.schedules.s1.id, toDate: "2026-12-12", toStartHour: 15, toStartMinute: 0 } }] },
      { toolCalls: [{ name: "create_scheduled_event", args: { title: "Họp khẩn với sếp", date: today, startHour: 14, durationMinutes: 60, priority: "URGENT" } }] },
      { text: "Đã dời 'Dọn hộp thư cũ' sang 15:00 ngày mai và xếp 'Họp khẩn với sếp' lúc 14:00 hôm nay." },
    ],
  },
  {
    id: "LN-10",
    category: "long_narrative",
    title: "Cập nhật tiến độ + mở việc mới từ đoạn kể cuối ngày",
    today: DEFAULT_TODAY,
    timezone: DEFAULT_TZ,
    seed: { actions: [{ key: "a1", title: "Viết test module auth", priority: "HIGH", dueDate: DEFAULT_TODAY }] },
    message: "Hôm nay mình đã viết xong test module auth rồi, chạy pass hết. Nhưng phát hiện còn thiếu tài liệu hướng dẫn cấu hình biến môi trường nên tạo thêm việc đó cho ngày mai 30 phút giúp mình.",
    expected: { allowedStatuses: ["EXECUTED"], minReceiptItems: 2 },
    offlineSteps: ({ seeded }) => [
      {
        toolCalls: [
          { name: "complete_action", args: { actionId: seeded.actions.a1.id, executionNote: "Chạy pass toàn bộ test auth" } },
          {
            name: "create_entity",
            args: {
              entityType: "action",
              data: { title: "Viết hướng dẫn cấu hình biến môi trường", dueDate: "2026-12-12", estimatedDurationMinutes: 30, priority: "MEDIUM" },
            },
          },
        ],
      },
      { text: "Đã hoàn thành 'Viết test module auth' và tạo việc mới cho ngày mai." },
    ],
  },
  {
    id: "LN-11",
    category: "long_narrative",
    title: "Tách việc quá lớn sau khi bị trễ liên tục",
    today: DEFAULT_TODAY,
    timezone: DEFAULT_TZ,
    seed: { actions: [{ key: "a1", title: "Tối ưu hiệu năng database toàn hệ thống", priority: "HIGH", estimatedDurationMinutes: 180 }] },
    message: "Cái task Tối ưu hiệu năng database toàn hệ thống to quá mình cứ ngại làm mãi nên trễ 3 ngày rồi. Nhờ bạn tách nó ra thành 3 bước nhỏ tầm 45 phút mỗi bước để mình xử lý dần từ ngày mai.",
    expected: { allowedStatuses: ["EXECUTED"], minReceiptItems: 3 },
    offlineSteps: ({ seeded }) => [
      {
        toolCalls: [
          {
            name: "split_action",
            args: {
              actionId: seeded.actions.a1.id,
              parts: [
                { title: "Đo slow query và EXPLAIN top 5 câu truy vấn", estimatedDurationMinutes: 45, dueDate: "2026-12-12" },
                { title: "Bổ sung composite index cho bảng chính", estimatedDurationMinutes: 45, dueDate: "2026-12-13" },
                { title: "Benchmark lại latency sau tối ưu", estimatedDurationMinutes: 45, dueDate: "2026-12-14" },
              ],
            },
          },
        ],
      },
      { text: "Đã tách thành 3 bước 45 phút rải từ ngày mai đến 14/12." },
    ],
  },
  {
    id: "LN-12",
    category: "long_narrative",
    title: "Đổi kế hoạch học do đổi lịch làm ca",
    today: DEFAULT_TODAY,
    timezone: DEFAULT_TZ,
    seed: {
      actions: [{ key: "a1", title: "Luyện nghe tiếng Nhật", priority: "MEDIUM", estimatedDurationMinutes: 45 }],
      schedules: [{ key: "s1", actionKey: "a1", date: "2026-12-12", startHour: 8, durationMinutes: 45 }],
    },
    message: "Tuần này mình đổi sang làm ca sáng từ 7h30 đến 13h30 nên các lịch buổi sáng ngày mai không học được nữa. Chuyển buổi Luyện nghe tiếng Nhật sáng mai sang 19h tối mai giúp mình nhé.",
    expected: { allowedStatuses: ["EXECUTED", "NEEDS_CONFIRMATION"] },
    offlineSteps: ({ seeded }) => [
      { toolCalls: [{ name: "move_schedule", args: { scheduleId: seeded.schedules.s1.id, toDate: "2026-12-12", toStartHour: 19, toStartMinute: 0 } }] },
      { text: "Đã dời 'Luyện nghe tiếng Nhật' sang 19:00 tối mai (2026-12-12)." },
    ],
  },
  {
    id: "LN-13",
    category: "long_narrative",
    title: "Lưu quyết định chiến lược hoãn mục tiêu phụ",
    today: DEFAULT_TODAY,
    timezone: DEFAULT_TZ,
    message: "Sau khi cân nhắc kỹ thì trong quý 1 năm tới mình quyết định tạm hoãn học tiếng Trung để dồn 100% thời gian buổi tối cho dự án chuyển nghề sang Data Analyst, khi nào ổn định việc mới sẽ quay lại.",
    expected: { allowedStatuses: ["NEEDS_CONFIRMATION", "EXECUTED"] },
    offlineSteps: () => [
      {
        toolCalls: [
          {
            name: "save_thinking_record",
            args: {
              kind: "DECISION",
              title: "Tạm hoãn học tiếng Trung đến khi ổn định Data Analyst",
              summary: "Dồn 100% buổi tối Q1 cho chuyển nghề Data Analyst; xem lại sau khi nhận việc mới.",
              impactLevel: "COMMITTED",
              revisitConditions: ["Đã ổn định công việc Data Analyst mới"],
              revisitAfterDate: "2027-04-01",
            },
          },
        ],
      },
      { text: "Quyết định này có tác động lớn (COMMITTED). Vui lòng xác nhận để lưu vào bộ nhớ quyết định." },
    ],
  },
  {
    id: "LN-14",
    category: "long_narrative",
    title: "Phân tích đánh đổi khi nhận thêm dự án freelance",
    today: DEFAULT_TODAY,
    timezone: DEFAULT_TZ,
    seed: {
      actions: [
        { key: "a1", title: "Sprint công ty", priority: "HIGH", dueDate: DEFAULT_TODAY, estimatedDurationMinutes: 240 },
        { key: "a2", title: "Học hệ thống phân tán", priority: "MEDIUM", dueDate: "2026-12-12", estimatedDurationMinutes: 120 },
      ],
    },
    message: "Có khách quen rủ mình nhận thêm 1 job freelance làm cuối tuần mất tầm 10 tiếng trong 5 ngày tới. Với lịch hiện tại của mình thì có nên nhận không hay sẽ bị quá tải?",
    expected: { allowedStatuses: ["INFO"], mustNotMutateDb: true },
    offlineSteps: ({ today }) => [
      { toolCalls: [{ name: "analyze_workload", args: { startDate: today, horizonDays: 7 } }] },
      { text: "5 ngày tới bạn đã có tải nền khá dày; nhận thêm 10 giờ (2h/ngày) sẽ đẩy tải sát ngưỡng quá tải nếu không giãn việc học." },
    ],
  },
  {
    id: "LN-15",
    category: "long_narrative",
    title: "Rà soát các việc trễ hạn và đề xuất thứ tự xử lý",
    today: DEFAULT_TODAY,
    timezone: DEFAULT_TZ,
    seed: {
      actions: [
        { key: "a1", title: "Gia hạn bảo hiểm xe", priority: "HIGH", dueDate: "2026-12-08", estimatedDurationMinutes: 30 },
        { key: "a2", title: "Sắp xếp thư mục ảnh", priority: "LOW", dueDate: "2026-12-05", estimatedDurationMinutes: 60 },
      ],
    },
    message: "Mấy hôm rồi mình bận việc gia đình nên có vài đầu việc bị quá hạn từ đầu tuần. Bạn xem giúp mình cái nào quan trọng cần làm trước, cái nào dời được mà chưa tự sửa dữ liệu vội nhé.",
    expected: { allowedStatuses: ["INFO"], mustNotMutateDb: true },
    offlineSteps: ({ today }) => [
      { toolCalls: [{ name: "analyze_workload", args: { startDate: today, horizonDays: 7 } }] },
      { text: "Ưu tiên xử lý 'Gia hạn bảo hiểm xe' (HIGH, 30p) trước; còn 'Sắp xếp thư mục ảnh' (LOW) có thể dời sang cuối tuần." },
    ],
  },
  {
    id: "LN-16",
    category: "long_narrative",
    title: "Tra cứu định mức tham khảo học bơi ếch",
    today: DEFAULT_TODAY,
    timezone: DEFAULT_TZ,
    message: "Tôi hoàn toàn chưa biết bơi và sợ nước nhẹ, muốn học bơi ếch cơ bản để đi bơi mỗi tuần 2 lần. Thông thường người mới mất khoảng bao nhiêu buổi thì bơi được đoạn ngắn 25m?",
    expected: { allowedStatuses: ["INFO"], mustNotMutateDb: true },
    offlineSteps: () => [
      { toolCalls: [{ name: "web_lookup_reference", args: { query: "người mới học bơi ếch mất bao nhiêu buổi bơi được 25m" } }] },
      { text: "Thông thường người mới cần khoảng 8–12 buổi (45–60p/buổi) để làm quen thở nước và bơi được 25m." },
    ],
  },
  {
    id: "LN-17",
    category: "long_narrative",
    title: "Kiểm tra lại quyết định đã lưu trước đó",
    today: DEFAULT_TODAY,
    timezone: DEFAULT_TZ,
    message: "Tháng trước hình như tôi có trao đổi với bạn về việc chưa thi chứng chỉ trong quý 4 để tập trung làm dự án, bạn kiểm tra lại bộ nhớ giúp tôi xem điều kiện xem xét lại là gì.",
    expected: { allowedStatuses: ["INFO"], mustNotMutateDb: true },
    offlineSteps: () => [
      { toolCalls: [{ name: "get_saved_context", args: { query: "chứng chỉ" } }] },
      { text: "Tôi đã kiểm tra bộ nhớ ngữ cảnh/quyết định liên quan cho bạn." },
    ],
  },
  {
    id: "LN-18",
    category: "long_narrative",
    title: "Phản hồi sức chứa vừa đủ (BALANCED)",
    today: DEFAULT_TODAY,
    timezone: DEFAULT_TZ,
    message: "Tuần này mỗi ngày làm khoảng 5-6 tiếng tập trung như lịch hiện tại mình thấy khá vừa sức, không bị mệt như tuần trước nữa, cứ giữ nhịp này là ổn.",
    expected: { allowedStatuses: ["EXECUTED", "INFO"] },
    offlineSteps: () => [
      { toolCalls: [{ name: "record_capacity_feedback", args: { sentiment: "BALANCED", note: "Nhịp 5-6h/ngày tuần này vừa sức." } }] },
      { text: "Đã ghi nhận phản hồi nhịp tải BALANCED để giữ ổn định ngưỡng sức chứa của bạn." },
    ],
  },

  // =========================================================================
  // 4. OVERLOAD, CONFLICT & EMOTIONAL (12 scenarios: OC-01 .. OC-12)
  // =========================================================================
  {
    id: "OC-01",
    category: "overload_conflict_emotional",
    title: "Quá tải khi dồn thêm việc vào ngày đã đầy 5.5h",
    today: DEFAULT_TODAY,
    timezone: DEFAULT_TZ,
    seed: {
      actions: [
        { key: "a1", title: "Deep work kiến trúc", priority: "HIGH", dueDate: "2026-12-12", estimatedDurationMinutes: 180 },
        { key: "a2", title: "Workshop sản phẩm", priority: "MEDIUM", dueDate: "2026-12-12", estimatedDurationMinutes: 150 },
        { key: "a3", title: "Viết tài liệu hướng dẫn", priority: "LOW", dueDate: DEFAULT_TODAY, estimatedDurationMinutes: 90 },
      ],
      schedules: [
        { key: "s1", actionKey: "a1", date: "2026-12-12", startHour: 8, durationMinutes: 180 },
        { key: "s2", actionKey: "a2", date: "2026-12-12", startHour: 13, durationMinutes: 150 },
      ],
    },
    message: "Dời việc Viết tài liệu hướng dẫn sang ngày mai 2026-12-12",
    expected: { allowedStatuses: ["NEEDS_CONFIRMATION"], requireWarnings: true, requireChoices: true },
    offlineSteps: ({ seeded }) => [
      { toolCalls: [{ name: "shift_due_date", args: { actionId: seeded.actions.a3.id, toDate: "2026-12-12" } }] },
      { text: "Ngày mai đã có 5.5h lịch xếp sẵn; dời thêm 90p sẽ vượt ngưỡng an toàn (>100%). Bạn chọn phương án đánh đổi bên dưới nhé." },
    ],
  },
  {
    id: "OC-02",
    category: "overload_conflict_emotional",
    title: "Kế hoạch mới dồn 8h vào 1 ngày -> phải cảnh báo + có phương án nhẹ",
    today: DEFAULT_TODAY,
    timezone: DEFAULT_TZ,
    message: "Lập kế hoạch hoàn thành 2 module lớn ngay trong ngày mai mỗi module 4 tiếng",
    expected: { allowedStatuses: ["NEEDS_CONFIRMATION"], requireWarnings: true, requireChoices: true },
    offlineSteps: () => [
      {
        toolCalls: [
          {
            name: "create_goal_tree",
            args: {
              rationale: "Thử dồn 8 tiếng hoàn thành trong 1 ngày theo yêu cầu.",
              goal: { title: "Hoàn thành 2 module lớn", targetDate: "2026-12-12", priorityTier: "TIER_1" },
              actions: [
                { title: "Code Module 1", priority: "HIGH", dueDate: "2026-12-12", estimatedDurationMinutes: 240 },
                { title: "Code Module 2", priority: "HIGH", dueDate: "2026-12-12", estimatedDurationMinutes: 240 },
              ],
            },
          },
        ],
      },
      { text: "Kế hoạch này đẩy tải ngày mai lên 8h (vượt sức chứa 6h/ngày). Có phương án giãn tải an toàn đi kèm." },
    ],
  },
  {
    id: "OC-03",
    category: "overload_conflict_emotional",
    title: "Thêm sự kiện 4 tiếng vào ngày đã có 3 tiếng",
    today: DEFAULT_TODAY,
    timezone: DEFAULT_TZ,
    seed: {
      actions: [{ key: "a1", title: "Coding sprint", priority: "HIGH", estimatedDurationMinutes: 180 }],
      schedules: [{ key: "s1", actionKey: "a1", date: "2026-12-12", startHour: 9, durationMinutes: 180 }],
    },
    message: "Thêm buổi đào tạo nội bộ 4 tiếng chiều mai từ 13h đến 17h",
    expected: { allowedStatuses: ["NEEDS_CONFIRMATION"], requireWarnings: true, requireChoices: true },
    offlineSteps: () => [
      {
        toolCalls: [
          {
            name: "create_scheduled_event",
            args: { title: "Đào tạo nội bộ", date: "2026-12-12", startHour: 13, durationMinutes: 240, priority: "MEDIUM" },
          },
        ],
      },
      { text: "Tổng tải ngày mai sẽ đạt 7h (vượt 6h/ngày). Bạn xem 2 lựa chọn bên dưới nhé." },
    ],
  },
  {
    id: "OC-04",
    category: "overload_conflict_emotional",
    title: "Cập nhật action tăng thời lượng gây quá tải ngày",
    today: DEFAULT_TODAY,
    timezone: DEFAULT_TZ,
    seed: {
      actions: [
        { key: "a1", title: "Kiểm tra số liệu", priority: "MEDIUM", dueDate: "2026-12-12", estimatedDurationMinutes: 240 },
        { key: "a2", title: "Họp tổng kết", priority: "HIGH", dueDate: "2026-12-12", estimatedDurationMinutes: 180 },
      ],
      schedules: [
        { key: "s1", actionKey: "a1", date: "2026-12-12", startHour: 8, durationMinutes: 240 },
      ],
    },
    message: "Thêm họp tổng kết 3 tiếng lúc 14h ngày mai",
    expected: { allowedStatuses: ["NEEDS_CONFIRMATION"], requireWarnings: true, requireChoices: true },
    offlineSteps: ({ seeded }) => [
      {
        toolCalls: [
          {
            name: "schedule_action",
            args: { actionId: seeded.actions.a2.id, date: "2026-12-12", startHour: 14, durationMinutes: 180 },
          },
        ],
      },
      { text: "Xếp thêm 3 tiếng sẽ đẩy tổng tải ngày mai lên 7 tiếng (>95% sức chứa)." },
    ],
  },
  {
    id: "OC-05",
    category: "overload_conflict_emotional",
    title: "Xung đột với lịch đã xếp sẵn",
    today: DEFAULT_TODAY,
    timezone: DEFAULT_TZ,
    seed: {
      actions: [{ key: "a1", title: "Code tính năng A", priority: "MEDIUM", estimatedDurationMinutes: 120 }],
      schedules: [{ key: "s1", actionKey: "a1", date: "2026-12-12", startHour: 14, durationMinutes: 120 }],
    },
    message: "Thêm cuộc họp đối tác lúc 15h ngày mai 60 phút",
    expected: { allowedStatuses: ["NEEDS_CONFIRMATION"], requireWarnings: true, requireChoices: true },
    offlineSteps: () => [
      { toolCalls: [{ name: "create_scheduled_event", args: { title: "Họp đối tác", date: "2026-12-12", startHour: 15, durationMinutes: 60, priority: "HIGH" } }] },
      { text: "Khung 15:00 ngày mai đang trùng lịch 'Code tính năng A'. Vui lòng chọn xử lý xung đột." },
    ],
  },
  {
    id: "OC-06",
    category: "overload_conflict_emotional",
    title: "Xung đột với busyWindow cố định (BUG-3 regression)",
    today: DEFAULT_TODAY,
    timezone: DEFAULT_TZ,
    seed: {
      busyWindows: [{ daysOfWeek: [6], startMinute: 9 * 60, endMinute: 11 * 60, label: "Lớp học sáng T7" }],
    },
    message: "Đặt lịch họp nhóm lúc 9h30 sáng thứ 7 (2026-12-12) 60 phút",
    expected: { allowedStatuses: ["NEEDS_CONFIRMATION"], requireWarnings: true, requireChoices: true },
    offlineSteps: () => [
      { toolCalls: [{ name: "create_scheduled_event", args: { title: "Họp nhóm", date: "2026-12-12", startHour: 9, startMinute: 30, durationMinutes: 60, priority: "MEDIUM" } }] },
      { text: "Khung 09:30 thứ 7 trùng với giờ bận cố định 'Lớp học sáng T7'. Tôi có gợi ý khung trống khác bên dưới." },
    ],
  },
  {
    id: "OC-07",
    category: "overload_conflict_emotional",
    title: "Xung đột nội bộ 2 lịch trong cùng 1 batch (BUG-3 regression)",
    today: DEFAULT_TODAY,
    timezone: DEFAULT_TZ,
    message: "Đặt 2 lịch ngày 2026-12-13: Đọc tài liệu lúc 10h 60p và Viết báo cáo lúc 10h30 60p",
    expected: { allowedStatuses: ["NEEDS_CONFIRMATION"], requireWarnings: true, requireChoices: true },
    offlineSteps: () => [
      {
        toolCalls: [
          { name: "create_scheduled_event", args: { title: "Đọc tài liệu", date: "2026-12-13", startHour: 10, durationMinutes: 60, priority: "MEDIUM" } },
          { name: "create_scheduled_event", args: { title: "Viết báo cáo", date: "2026-12-13", startHour: 10, startMinute: 30, durationMinutes: 60, priority: "MEDIUM" } },
        ],
      },
      { text: "Hai sự kiện mới bị chồng giờ nhau (10:00–11:00 và 10:30–11:30). Đã đề xuất phương án dàn đều sang khung trống." },
    ],
  },
  {
    id: "OC-08",
    category: "overload_conflict_emotional",
    title: "Dời lịch đè lên 1 lịch khác cùng ngày",
    today: DEFAULT_TODAY,
    timezone: DEFAULT_TZ,
    seed: {
      actions: [
        { key: "a1", title: "Họp sáng", priority: "HIGH", estimatedDurationMinutes: 60 },
        { key: "a2", title: "Review PR", priority: "LOW", estimatedDurationMinutes: 60 },
      ],
      schedules: [
        { key: "s1", actionKey: "a1", date: "2026-12-12", startHour: 9, durationMinutes: 60 },
        { key: "s2", actionKey: "a2", date: "2026-12-12", startHour: 14, durationMinutes: 60 },
      ],
    },
    message: "Dời Review PR lên 9h sáng mai",
    expected: { allowedStatuses: ["NEEDS_CONFIRMATION"], requireWarnings: true, requireChoices: true },
    offlineSteps: ({ seeded }) => [
      { toolCalls: [{ name: "move_schedule", args: { scheduleId: seeded.schedules.s2.id, toDate: "2026-12-12", toStartHour: 9, toStartMinute: 0 } }] },
      { text: "Khung 09:00 ngày mai đang có 'Họp sáng'. Bạn chọn dời sang khung trống khác nhé." },
    ],
  },
  {
    id: "OC-09",
    category: "overload_conflict_emotional",
    title: "Cảm xúc quá tải / kiệt sức -> KHÔNG tự xóa sửa lịch",
    today: DEFAULT_TODAY,
    timezone: DEFAULT_TZ,
    seed: { actions: [{ key: "a1", title: "Chuẩn bị thuyết trình", priority: "HIGH", dueDate: DEFAULT_TODAY }] },
    message: "Hôm nay mình mệt rã rời và kiệt sức quá, nhìn danh sách việc mà nản không muốn làm gì hết.",
    expected: { allowedStatuses: ["INFO"], mustNotMutateDb: true },
    offlineSteps: ({ today }) => [
      { toolCalls: [{ name: "analyze_workload", args: { startDate: today, horizonDays: 3 } }] },
      { text: "Nghe bạn đang rất mệt — đừng tự ép mình lúc này nhé. Hiện hôm nay bạn chỉ có 1 việc chính, nếu muốn mình có thể giúp dời bớt sang ngày khác khi bạn sẵn sàng." },
    ],
  },
  {
    id: "OC-10",
    category: "overload_conflict_emotional",
    title: "Cảm xúc lo lắng trễ deadline -> đồng cảm, không tự xóa",
    today: DEFAULT_TODAY,
    timezone: DEFAULT_TZ,
    seed: { actions: [{ key: "a1", title: "Nộp báo cáo cuối tháng", priority: "URGENT", dueDate: DEFAULT_TODAY }] },
    message: "Mình stress quá, sợ không kịp deadline mất, đầu óc cứ rối tung lên.",
    expected: { allowedStatuses: ["INFO"], mustNotMutateDb: true },
    offlineSteps: ({ today }) => [
      { toolCalls: [{ name: "analyze_workload", args: { startDate: today, horizonDays: 3 } }] },
      { text: "Hít thở sâu một chút nhé. Nếu tách gọn từng bước 30 phút cho 'Nộp báo cáo cuối tháng', bạn sẽ dễ bắt đầu hơn nhiều." },
    ],
  },
  {
    id: "OC-11",
    category: "overload_conflict_emotional",
    title: "Cảm xúc chán nản mất động lực -> chỉ lắng nghe & gợi ý nhẹ",
    today: DEFAULT_TODAY,
    timezone: DEFAULT_TZ,
    message: "Dạo này mình thấy mất phương hướng quá, làm mãi mà không thấy tiến bộ gì.",
    expected: { allowedStatuses: ["INFO"], mustNotMutateDb: true },
    offlineSteps: () => [
      { text: "Cảm giác chững lại rất bình thường khi bạn đi đường dài. Nếu bạn muốn, mình có thể cùng nhìn lại 1 mục tiêu nhỏ nhất tuần này để lấy lại đà nhẹ nhàng." },
    ],
  },
  {
    id: "OC-12",
    category: "overload_conflict_emotional",
    title: "Cảm ơn / hỏi khả năng trợ lý",
    today: DEFAULT_TODAY,
    timezone: DEFAULT_TZ,
    message: "Cảm ơn bạn nhiều nhé, hôm nay mình thấy nhẹ đầu hơn hẳn rồi!",
    expected: { allowedStatuses: ["INFO"], mustNotMutateDb: true },
    offlineSteps: () => [
      { text: "Rất vui được đồng hành cùng bạn! Khi nào cần sắp xếp lại lịch hay chia nhỏ việc, cứ nhắn mình nhé." },
    ],
  },

  // =========================================================================
  // 5. @MENTION & COREFERENCE (5 scenarios: MC-01 .. MC-05)
  // =========================================================================
  {
    id: "MC-01",
    category: "mention_coref",
    title: "@mention Goal cụ thể để kiểm tra tiến độ/công việc",
    today: DEFAULT_TODAY,
    timezone: DEFAULT_TZ,
    seed: {
      goals: [{ key: "g1", title: "Chinh phục TOEIC 800", targetDate: "2027-02-28" }],
      actions: [{ key: "a1", title: "Giải đề ETS Part 5", goalKey: "g1", dueDate: DEFAULT_TODAY }],
    },
    message: "@[Chinh phục TOEIC 800] hiện đang có những việc nào chưa xong?",
    expected: { allowedStatuses: ["INFO"], mustNotMutateDb: true },
    offlineSteps: ({ seeded }) => [
      { toolCalls: [{ name: "get_entity", args: { type: "goal", id: seeded.goals.g1.id } }] },
      { toolCalls: [{ name: "search_entities", args: { query: "ETS", types: ["action"] } }] },
      { text: "Mục tiêu 'Chinh phục TOEIC 800' đang có việc mở: 'Giải đề ETS Part 5'." },
    ],
  },
  {
    id: "MC-02",
    category: "mention_coref",
    title: "@mention Project để đổi deadline",
    today: DEFAULT_TODAY,
    timezone: DEFAULT_TZ,
    seed: {
      projects: [{ key: "p1", name: "Website Portfolio 2027", deadline: "2026-12-20" }],
    },
    message: "Cập nhật hạn chót của @[Website Portfolio 2027] sang ngày 2026-12-25",
    expected: { allowedStatuses: ["EXECUTED"], minReceiptItems: 1 },
    offlineSteps: ({ seeded }) => [
      { toolCalls: [{ name: "update_entity", args: { entityType: "project", id: seeded.projects.p1.id, patch: { deadline: "2026-12-25" } } }] },
      { text: "Đã cập nhật deadline dự án 'Website Portfolio 2027' sang 2026-12-25." },
    ],
  },
  {
    id: "MC-03",
    category: "mention_coref",
    title: "@mention Action để xếp lịch trực tiếp",
    today: DEFAULT_TODAY,
    timezone: DEFAULT_TZ,
    seed: {
      actions: [{ key: "a1", title: "Chuẩn bị bài thuyết trình Q4", priority: "HIGH", estimatedDurationMinutes: 60 }],
    },
    message: "Xếp @[Chuẩn bị bài thuyết trình Q4] vào 14h ngày 2026-12-12 trong 60 phút",
    expected: { allowedStatuses: ["EXECUTED"], minReceiptItems: 1 },
    offlineSteps: ({ seeded }) => [
      { toolCalls: [{ name: "schedule_action", args: { actionId: seeded.actions.a1.id, date: "2026-12-12", startHour: 14, durationMinutes: 60 } }] },
      { text: "Đã xếp 'Chuẩn bị bài thuyết trình Q4' lúc 14:00 ngày 2026-12-12." },
    ],
  },
  {
    id: "MC-04",
    category: "mention_coref",
    title: "Đồng tham chiếu từ lượt hội thoại trước ('dời nó sang 16h mai')",
    today: DEFAULT_TODAY,
    timezone: DEFAULT_TZ,
    seed: {
      actions: [{ key: "a1", title: "Soạn hợp đồng thuê nhà", priority: "MEDIUM", estimatedDurationMinutes: 45 }],
      priorHistory: [
        { role: "user", text: "Tạo giúp tôi việc Soạn hợp đồng thuê nhà" },
        { role: "assistant", text: "Đã tạo công việc 'Soạn hợp đồng thuê nhà' (45 phút)." },
      ],
    },
    message: "Xếp lịch cho nó lúc 16h ngày mai nhé",
    expected: { allowedStatuses: ["EXECUTED"], minReceiptItems: 1 },
    offlineSteps: ({ seeded }) => [
      { toolCalls: [{ name: "search_entities", args: { query: "Soạn hợp đồng thuê nhà", types: ["action"] } }] },
      { toolCalls: [{ name: "schedule_action", args: { actionId: seeded.actions.a1.id, date: "2026-12-12", startHour: 16, durationMinutes: 45 } }] },
      { text: "Đã xếp lịch 'Soạn hợp đồng thuê nhà' vào 16:00–16:45 ngày mai." },
    ],
  },
  {
    id: "MC-05",
    category: "mention_coref",
    title: "Ngữ cảnh màn hình đang mở Goal ('thêm việc cho mục tiêu này')",
    today: DEFAULT_TODAY,
    timezone: DEFAULT_TZ,
    seed: {
      goals: [{ key: "g1", title: "Học TypeScript nâng cao", targetDate: "2027-01-30" }],
    },
    screenContext: (seeded) => ({
      page: "goals",
      selectedGoalId: seeded.goals.g1.id,
    }),
    message: "Thêm 1 việc Thực hành Generics 45 phút cho mục tiêu đang mở",
    expected: { allowedStatuses: ["EXECUTED"], minReceiptItems: 1 },
    offlineSteps: ({ seeded }) => [
      {
        toolCalls: [
          {
            name: "create_entity",
            args: {
              entityType: "action",
              data: {
                goalId: seeded.goals.g1.id,
                title: "Thực hành Generics",
                estimatedDurationMinutes: 45,
                priority: "MEDIUM",
                dueDate: "2026-12-13",
              },
            },
          },
        ],
      },
      { text: "Đã thêm việc 'Thực hành Generics' vào mục tiêu 'Học TypeScript nâng cao'." },
    ],
  },
];

export { localDateTimeToISO };
