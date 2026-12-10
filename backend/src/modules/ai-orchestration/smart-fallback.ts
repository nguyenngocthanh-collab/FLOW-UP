import type { AIProvider } from "./ai-orchestration.repository";
import type { AIProviderRequest, AIProviderResponse } from "./ai-orchestration.types";

type DetectedDomain = "QUICK_TASK" | "HEALTH" | "BUSINESS" | "STUDY" | "GENERAL";

function isVietnameseInput(text: string): boolean {
  return /[àáảãạăắằẳẵặâấầẩẫậèéẻẽẹêếềểễệìíỉĩịòóỏõọôốồổỗộơớờởỡợùúủũụưứừửữựỳýỷỹỵđ]/i.test(text) ||
    /\b(muốn|cần|làm|mục tiêu|kế hoạch|học|tập|chạy|họp|kinh doanh|khởi nghiệp|dự án|ngày|tuần|tháng)\b/i.test(text);
}

function detectDomain(text: string): DetectedDomain {
  const lower = text.toLowerCase();
  if (/(họp|meeting|gặp|gọi điện|mua|nộp|gửi|dọn|sửa|call|submit|buy|remind|appointment|lịch hẹn)/i.test(lower) && text.length < 140) {
    return "QUICK_TASK";
  }
  if (/(gym|thể hình|giảm cân|tăng cân|chạy bộ|sức khỏe|tập thể dục|workout|fitness|run|marathon|sleep|ngủ|diet|ăn kiêng|5k|10k|kg)/i.test(lower)) {
    return "HEALTH";
  }
  if (/(khởi nghiệp|startup|kinh doanh|bán hàng|doanh thu|khách hàng|mvp|ra mắt|launch|vốn|business|product|marketing|revenue|hội đồng)/i.test(lower)) {
    return "BUSINESS";
  }
  if (/(ielts|toeic|học|thi|ôn thi|chứng chỉ|lập trình|tiếng anh|spanish|ngôn ngữ|sách|study|exam|course|learn|code|thesis|đồ án)/i.test(lower)) {
    return "STUDY";
  }
  return "GENERAL";
}

function extractShortTitle(input: string, vi: boolean): string {
  const firstLine = input.split(/\r?\n/)[0]?.trim() ?? "";
  const cleaned = firstLine
    .replace(/^(tôi muốn|mình muốn|em muốn|cần|hãy giúp tôi|i want to|i need to|my goal is to)\s+/i, "")
    .replace(/[.!?]+$/, "")
    .trim();
  if (!cleaned) return vi ? "Mục tiêu mới" : "New goal";
  const titled = cleaned.charAt(0).toUpperCase() + cleaned.slice(1);
  return titled.length > 90 ? `${titled.slice(0, 87)}...` : titled;
}

function extractTargetDate(input: string): string | null {
  const iso = input.match(/\b(202\d-\d{2}-\d{2})\b/);
  if (iso) return iso[1];
  const dmy = input.match(/\b(\d{1,2})\/(\d{1,2})(?:\/(202\d))?\b/);
  if (dmy) {
    const day = dmy[1].padStart(2, "0");
    const month = dmy[2].padStart(2, "0");
    const year = dmy[3] ?? String(new Date().getFullYear());
    return `${year}-${month}-${day}`;
  }
  return null;
}

function extractHoursPerDay(input: string): number | null {
  const match = input.match(/(\d+(?:[.,]\d+)?)\s*(?:giờ|tiếng|h|hour|hours)\s*(?:\/|\s*mỗi\s*|\s*per\s*)?(?:ngày|day)?/i);
  if (!match) return null;
  const val = Number(match[1].replace(",", "."));
  return Number.isFinite(val) && val > 0 && val <= 16 ? val : null;
}

function extractNumberTarget(input: string): { value: number; unit: string } | null {
  const match = input.match(/(\d+(?:[.,]\d+)?)\s*(kg|km|buổi|cuốn|triệu|người|users|điểm|band|bài|hours|giờ)/i);
  if (!match) return null;
  const value = Number(match[1].replace(",", "."));
  if (!Number.isFinite(value)) return null;
  return { value, unit: match[2] };
}

function buildClarification(input: string) {
  const vi = isVietnameseInput(input);
  const domain = detectDomain(input);
  const title = extractShortTitle(input, vi);
  const targetDate = extractTargetDate(input);
  const hours = extractHoursPerDay(input);
  const metric = extractNumberTarget(input);

  const knownFacts: string[] = [
    vi ? `Ý định chính: ${title}` : `Core intent: ${title}`,
  ];
  if (targetDate) knownFacts.push(vi ? `Mốc thời gian nhắc tới: ${targetDate}` : `Mentioned target date: ${targetDate}`);
  if (hours) knownFacts.push(vi ? `Quỹ thời gian ước tính: ${hours} giờ/ngày` : `Estimated time budget: ${hours}h/day`);
  if (metric) knownFacts.push(vi ? `Con số mục tiêu phát hiện: ${metric.value} ${metric.unit}` : `Detected target metric: ${metric.value} ${metric.unit}`);

  if (domain === "QUICK_TASK") {
    return {
      outcome: title,
      successCriteria: [vi ? "Hoàn thành đúng giờ và không bỏ sót chi tiết" : "Completed on time with key details ready"],
      knownFacts,
      assumptions: [vi ? "Đây là công việc ngắn/độc lập, không cần tách thành dự án phức tạp." : "This looks like a short standalone task rather than a multi-month project."],
      missingInformation: targetDate ? [] : [vi ? "Thời điểm thực hiện & thời lượng" : "Timing and duration"],
      questions: [
        {
          id: "when",
          prompt: vi ? "Diễn ra vào ngày nào?" : "Which date does this happen?",
          why: vi ? "Dùng để xếp thẳng vào Lịch trình và màn hình Hôm nay." : "Places the task directly onto your Calendar and Today view.",
          answerType: "DATE",
          required: false,
          options: [],
        },
        {
          id: "duration",
          prompt: vi ? "Thời lượng dự kiến (phút)?" : "Expected duration (minutes)?",
          why: vi ? "Giúp hệ thống tính tải trọng ngày và tránh xếp chồng lịch." : "Feeds daily load calculation and avoids overlaps.",
          answerType: "CHOICE",
          required: true,
          options: vi ? ["15 phút", "30 phút", "45 phút", "60 phút", "90 phút"] : ["15 min", "30 min", "45 min", "60 min", "90 min"],
        },
        {
          id: "window",
          prompt: vi ? "Khung giờ ưu tiên & địa điểm (nếu có)?" : "Preferred time window & location (optional)?",
          why: vi ? "Tối ưu khung giờ xếp lịch tự động." : "Guides optimal auto-scheduling.",
          answerType: "CHOICE",
          required: false,
          options: vi ? ["Sáng (8h–11h)", "Đầu chiều (13h30–16h)", "Cuối chiều (16h–18h)", "Tối (19h–21h)"] : ["Morning (8–11)", "Early afternoon (13:30–16)", "Late afternoon (16–18)", "Evening (19–21)"],
        },
      ],
    };
  }

  if (domain === "HEALTH") {
    return {
      outcome: title,
      successCriteria: [
        vi ? "Duy trì lịch tập đều đặn không gây kiệt sức" : "Maintain consistent workouts without burnout",
        vi ? "Đo lường được sự thay đổi thể chất qua chỉ số thực tế" : "Track measurable physical progress",
      ],
      knownFacts,
      assumptions: [vi ? "Cần cân bằng ngày tập và ngày phục hồi để tránh chấn thương/burnout." : "Recovery days are needed to prevent overtraining."],
      missingInformation: [
        vi ? "Chỉ số mục tiêu (cân nặng/cự ly)" : "Target metric (weight/distance)",
        vi ? "Số buổi tập/tuần & khung giờ rảnh" : "Weekly sessions & available slot",
      ],
      questions: [
        {
          id: "metric",
          prompt: vi ? "Chỉ số mục tiêu cụ thể của bạn là gì? (VD: giảm 4kg, chạy 5km, tập 4 buổi/tuần)" : "What specific metric defines success? (e.g., lose 4kg, run 5km)",
          why: vi ? "Tạo Chỉ số đo (KPI) thật trong app để theo dõi tiến độ tự động." : "Creates a real Measurement KPI to calculate progress.",
          answerType: "TEXT",
          required: true,
          options: [],
        },
        {
          id: "frequency",
          prompt: vi ? "Bạn có thể duy trì bao nhiêu buổi mỗi tuần?" : "How many sessions per week can you sustain?",
          why: vi ? "Dùng để tính tải trọng tuần và tránh quá sức." : "Used by the mathematical schedule engine to avoid burnout.",
          answerType: "CHOICE",
          required: true,
          options: vi ? ["3 buổi/tuần (30–45 phút)", "4 buổi/tuần (45 phút)", "5 buổi/tuần (45–60 phút)", "Mỗi ngày nhẹ nhàng (20–30 phút)"] : ["3x/week (30–45m)", "4x/week (45m)", "5x/week (45–60m)", "Daily light (20–30m)"],
        },
        {
          id: "deadline",
          prompt: vi ? "Mốc thời gian bạn muốn đạt mục tiêu này?" : "Target completion date?",
          why: vi ? "Xây dựng các Cột mốc (Milestone) theo từng giai đoạn." : "Builds phased Milestones.",
          answerType: "DATE",
          required: false,
          options: [],
        },
        {
          id: "energy_window",
          prompt: vi ? "Khung giờ nào bạn có năng lượng tốt nhất để tập?" : "Best time of day for training?",
          why: vi ? "Thông số phục vụ thuật toán xếp lịch tối ưu." : "Scheduling preference for slot packing.",
          answerType: "CHOICE",
          required: false,
          options: vi ? ["Sáng sớm (6h–7h30)", "Chiều muộn (17h–18h30)", "Tối (19h30–21h)"] : ["Early morning (6–7:30)", "Late afternoon (17–18:30)", "Evening (19:30–21)"],
        },
      ],
    };
  }

  if (domain === "BUSINESS") {
    return {
      outcome: title,
      successCriteria: [
        vi ? "Hoàn thiện sản phẩm/kế hoạch kiểm chứng được với khách hàng hoặc hội đồng" : "Deliver a validated product or plan",
        vi ? "Kiểm soát tiến độ theo cột mốc và không quá tải nguồn lực" : "Stay on milestone track without resource overload",
      ],
      knownFacts,
      assumptions: [vi ? "Cần chia nhỏ thành Dự án lõi, Cột mốc kiểm chứng và các Hành động ưu tiên." : "Should split into a core Project, verifiable Milestones, and prioritized Actions."],
      missingInformation: [
        vi ? "Hạn chót & nguồn lực (vốn/nhân sự/giờ mỗi tuần)" : "Deadline & resources (budget/hours per week)",
      ],
      questions: [
        {
          id: "deadline",
          prompt: vi ? "Hạn chót (deadline) quan trọng nhất là ngày nào?" : "What is the key deadline?",
          why: vi ? "Cố định đường găng (critical path) và cột mốc ngược từ hạn chót." : "Anchors milestones backward from your deadline.",
          answerType: "DATE",
          required: false,
          options: [],
        },
        {
          id: "weekly_hours",
          prompt: vi ? "Bạn dành được bao nhiêu giờ mỗi ngày cho mục tiêu này?" : "How many hours per day can you dedicate?",
          why: vi ? "Thông số toán học để kiểm tra khả thi và cảnh báo quá tải (burnout)." : "Used to mathematically validate workload and prevent burnout.",
          answerType: "CHOICE",
          required: true,
          options: vi ? ["1–2 giờ/ngày (song song việc khác)", "3–4 giờ/ngày (tập trung cao)", "5–6 giờ/ngày (nước rút)", "Trên 6 giờ/ngày (toàn thời gian)"] : ["1–2h/day (part-time)", "3–4h/day (focused)", "5–6h/day (sprint)", "6h+/day (full-time)"],
        },
        {
          id: "resources",
          prompt: vi ? "Tình trạng nguồn lực/vốn hiện tại?" : "Current budget / resource status?",
          why: vi ? "Giúp gợi ý phạm vi dự án sát thực tế, tránh kế hoạch viển vông." : "Keeps project scope realistic.",
          answerType: "CHOICE",
          required: false,
          options: vi ? ["Làm tinh gọn (0 đồng / tự làm)", "Vốn nhỏ dưới 10 triệu", "Có nhóm đồng hành 2–5 người", "Đã có ngân sách & kế hoạch sơ bộ"] : ["Bootstrapped / solo", "Small budget", "Small team (2–5)", "Funded / ready"],
        },
        {
          id: "kpi",
          prompt: vi ? "Con số thành công quan trọng nhất bạn muốn đo? (VD: 20 người dùng thử, 1 bản demo hoàn chỉnh)" : "Key success metric to track? (e.g., 20 beta users, working MVP)",
          why: vi ? "Chuyển thành Chỉ số đo (Measurement) gắn trực tiếp vào Mục tiêu." : "Becomes a measurable KPI on your Goal.",
          answerType: "TEXT",
          required: false,
          options: [],
        },
      ],
    };
  }

  if (domain === "STUDY") {
    return {
      outcome: title,
      successCriteria: [
        vi ? "Hoàn thành lộ trình học theo từng cột mốc kiểm tra được" : "Complete study milestones with measurable checkpoints",
        vi ? "Duy trì nhịp học đều mỗi ngày thay vì học dồn sát ngày thi" : "Keep a steady daily cadence instead of cramming",
      ],
      knownFacts,
      assumptions: [vi ? "Chia nhỏ buổi học 45–60 phút sẽ giúp ghi nhớ tốt và tránh quá tải." : "45–60 minute focused study blocks optimize retention."],
      missingInformation: [
        vi ? "Trình độ hiện tại & mục tiêu đầu ra" : "Current level & target outcome",
        vi ? "Số giờ học thực tế mỗi ngày" : "Realistic daily study time",
      ],
      questions: [
        {
          id: "target_level",
          prompt: vi ? "Mức đầu ra mong muốn của bạn? (VD: IELTS 7.5, hoàn thành 10 chương, làm được dự án thực tế)" : "What target level or score are you aiming for?",
          why: vi ? "Dùng để thiết lập Tiêu chí thành công và Chỉ số đo (KPI)." : "Sets clear Success Criteria and KPI.",
          answerType: "TEXT",
          required: true,
          options: [],
        },
        {
          id: "daily_time",
          prompt: vi ? "Mỗi ngày bạn học tập trung được bao lâu?" : "How much focused study time per day?",
          why: vi ? "Phục vụ thuật toán phân bổ lịch học vừa sức." : "Feeds optimal study block scheduling.",
          answerType: "CHOICE",
          required: true,
          options: vi ? ["45 phút/ngày", "1.5 giờ/ngày", "2–3 giờ/ngày", "Trên 3 giờ/ngày"] : ["45 min/day", "1.5h/day", "2–3h/day", "3h+/day"],
        },
        {
          id: "exam_date",
          prompt: vi ? "Ngày thi hoặc mốc hoàn thành dự kiến?" : "Exam or target date?",
          why: vi ? "Tính tốc độ học cần thiết theo từng tuần." : "Calculates required weekly pace.",
          answerType: "DATE",
          required: false,
          options: [],
        },
      ],
    };
  }

  return {
    outcome: title,
    successCriteria: [
      vi ? "Biến dự định thành lộ trình có cột mốc và hành động tuần đầu rõ ràng" : "Turn the intention into milestones and clear first-week actions",
    ],
    knownFacts,
    assumptions: [vi ? "Cần xác định rõ hạn chót và quỹ giờ hằng ngày để lập lịch khả thi." : "Daily capacity and target timing will shape a realistic plan."],
    missingInformation: [vi ? "Quỹ giờ mỗi ngày & hạn chót" : "Daily time budget & target date"],
    questions: [
      {
        id: "daily_time",
        prompt: vi ? "Bạn có thể dành bao nhiêu thời gian mỗi ngày?" : "How much time per day can you allocate?",
        why: vi ? "Tính toán tải trọng lịch trình để không bị kiệt sức." : "Prevents daily schedule overload.",
        answerType: "CHOICE",
        required: true,
        options: vi ? ["30 phút/ngày", "1 giờ/ngày", "2 giờ/ngày", "3+ giờ/ngày"] : ["30m/day", "1h/day", "2h/day", "3h+/day"],
      },
      {
        id: "target_date",
        prompt: vi ? "Bạn muốn hoàn thành vào mốc nào?" : "When would you like to achieve this?",
        why: vi ? "Tạo mốc thời gian cho Mục tiêu và Dự án." : "Sets dates for Goal and Milestones.",
        answerType: "DATE",
        required: false,
        options: [],
      },
      {
        id: "first_result",
        prompt: vi ? "Dấu hiệu nào cho thấy tuần đầu tiên bạn đã đi đúng hướng?" : "What first-week sign will prove you are on track?",
        why: vi ? "Biến mục tiêu mơ hồ thành Cột mốc đầu tiên kiểm chứng được." : "Creates your first verifiable Milestone.",
        answerType: "TEXT",
        required: false,
        options: [],
      },
    ],
  };
}

function buildFeasibility(input: string) {
  const vi = isVietnameseInput(input);
  const targetDate = extractTargetDate(input);
  const hasAnswers = /Clarification answers:|Thông tin bổ sung:/i.test(input);
  const daysLeft = targetDate
    ? Math.round((Date.parse(`${targetDate}T12:00:00Z`) - Date.now()) / 86400000)
    : null;

  if (daysLeft !== null && daysLeft < 7 && daysLeft >= 0) {
    return {
      assessment: "CONCERN" as const,
      summary: vi
        ? `Thời gian còn lại khá gấp (${daysLeft} ngày đến ${targetDate}). Mục tiêu vẫn khả thi nếu bạn cắt gọn phạm vi xuống các hạng mục cốt lõi nhất và ưu tiên lịch tập trung ngay hôm nay.`
        : `Timeline is tight (${daysLeft} days until ${targetDate}). Achievable if scoped strictly to core deliverables starting today.`,
      concerns: [
        vi ? "Nguy cơ quá tải (burnout) nếu ôm quá nhiều đầu việc phụ cùng lúc." : "Overload risk if non-essential tasks are kept in scope.",
        vi ? "Cần chừa tối thiểu 15% thời gian dự phòng cho kiểm thử và phát sinh." : "Reserve at least 15% buffer for review and unexpected issues.",
      ],
      alternatives: [
        vi ? "Tập trung hoàn thiện 1 Dự án lõi với 2 Cột mốc kiểm chứng trước hạn chót." : "Focus on 1 core Project with 2 verifiable Milestones before deadline.",
        vi ? "Đẩy các hạng mục mở rộng sang nhóm 'Để sau' (Tier 2 / Someday)." : "Defer stretch items to Tier 2 / Someday.",
      ],
      assumptions: [
        vi ? "Bạn có thể duy trì 2–4 giờ tập trung sâu mỗi ngày trong giai đoạn nước rút." : "Assumes 2–4 focused hours daily during the sprint.",
      ],
      missingInformation: [],
    };
  }

  return {
    assessment: hasAnswers ? ("FEASIBLE" as const) : ("INSUFFICIENT_INFORMATION" as const),
    summary: vi
      ? hasAnswers
        ? "Kế hoạch có tính khả thi cao dựa trên thông tin bạn cung cấp. Nên chia theo cấu trúc Mục tiêu → Dự án lõi → Cột mốc kiểm chứng → Các hành động 30–60 phút để dễ thực hiện ngay và không gây quá tải."
        : "Đã nhận diện rõ hướng đi chính. Bạn vẫn có thể tạo ngay bản đề xuất kế hoạch gọn nhẹ rồi tinh chỉnh thời gian trực tiếp trên lịch."
      : hasAnswers
        ? "Plan looks feasible based on your inputs. Breaking it into Goal → Project → Milestones → 30–60m Actions keeps load sustainable."
        : "Core intent is clear. You can generate a lean starter plan now and refine timing later.",
    concerns: [
      vi ? "Tránh xếp liên tục quá 90 phút không nghỉ để giữ hiệu suất bền vững." : "Avoid continuous blocks over 90 minutes without a break.",
    ],
    alternatives: [
      vi ? "Bắt đầu với phiên bản tối giản trong 7 ngày đầu rồi đánh giá lại ở mục Tổng kết." : "Start with a 7-day starter sprint and review progress in Review.",
    ],
    assumptions: [
      vi ? "Mỗi hành động được ước lượng vừa gọn 30–60 phút để dễ đưa vào khung giờ trống." : "Actions are sized to 30–60 minutes for easy time-blocking.",
    ],
    missingInformation: targetDate ? [] : [vi ? "Ngày mục tiêu cụ thể (có thể bổ sung sau)" : "Specific target date (can add later)"],
  };
}

function addDaysISO(offset: number): string {
  const d = new Date();
  d.setDate(d.getDate() + offset);
  return d.toISOString().slice(0, 10);
}

function buildProposal(input: string) {
  const vi = isVietnameseInput(input);
  const domain = detectDomain(input);
  const title = extractShortTitle(input, vi);
  const targetDate = extractTargetDate(input) ?? addDaysISO(domain === "QUICK_TASK" ? 2 : 30);
  const midDate = addDaysISO(domain === "QUICK_TASK" ? 1 : 14);
  const metric = extractNumberTarget(input);

  if (domain === "HEALTH") {
    return {
      summary: vi
        ? `Lộ trình rèn luyện bền vững cho "${title}", tách rõ chỉ số đo kết quả và lịch tập vừa sức.`
        : `Sustainable fitness plan for "${title}" separating measurable outcomes from steady sessions.`,
      items: [
        { id: "g1", type: "GOAL", title, description: vi ? "Cải thiện thể lực đều đặn, đo lường bằng chỉ số thật và giữ nhịp phục hồi hợp lý." : "Build sustainable fitness with measurable milestones.", targetDate, parentItemId: null, rationale: vi ? "Mục tiêu kết quả chính" : "Root outcome" },
        { id: "m1", type: "MILESTONE", title: vi ? "Hoàn thành 2 tuần đầu duy trì đúng nhịp" : "Complete first 2 consistent weeks", description: vi ? "Không bỏ quá 1 buổi/tuần và ghi nhận chỉ số cơ thể." : "Stay consistent with weekly sessions.", targetDate: midDate, parentItemId: "g1", rationale: vi ? "Cột mốc xây thói quen" : "Habit checkpoint" },
        { id: "m2", type: "MILESTONE", title: vi ? "Đạt mốc thể lực & chỉ số mục tiêu" : "Reach target physical checkpoint", description: vi ? "Đánh giá tổng kết chỉ số và điều chỉnh chu kỳ tiếp theo." : "Verify target metric.", targetDate, parentItemId: "g1", rationale: vi ? "Cột mốc kết quả" : "Outcome checkpoint" },
        { id: "a1", type: "ACTION", title: vi ? "Thiết kế lịch tập tuần & chuẩn bị đồ tập" : "Prepare weekly training schedule & gear", description: vi ? "Chốt 3–4 khung giờ cố định mỗi tuần để không bị xung đột lịch." : "Lock in weekly slots.", targetDate: addDaysISO(1), parentItemId: "g1", rationale: vi ? "Hành động khởi động ngay" : "Immediate first step" },
        { id: "a2", type: "ACTION", title: vi ? "Thực hiện buổi tập chính (45 phút)" : "Complete core workout session (45 min)", description: vi ? "Khởi động 10 phút, tập chính 30 phút, giãn cơ 5 phút." : "Warm-up, main set, cooldown.", targetDate: addDaysISO(2), parentItemId: "g1", rationale: vi ? "Hành động lặp lại hàng tuần" : "Core recurring habit" },
        { id: "a3", type: "ACTION", title: vi ? "Ghi nhận chỉ số sức khỏe cuối tuần" : "Log weekly body & energy metrics", description: vi ? "Cập nhật số liệu vào mục Chỉ số đo để xem biểu đồ tiến độ." : "Record progress measurements.", targetDate: addDaysISO(7), parentItemId: "g1", rationale: vi ? "Theo dõi phản hồi thực tế" : "Evidence loop" },
        { id: "kpi1", type: "MEASUREMENT", title: vi ? "Số buổi tập hoàn thành/tuần" : "Workouts per week", description: vi ? "Theo dõi độ đều đặn thực tế mỗi tuần" : "Weekly consistency", targetDate: null, parentItemId: "g1", rationale: vi ? "KPI đo thói quen" : "Consistency KPI", valueType: "NUMBER", unit: vi ? "buổi" : "sessions", targetValue: metric?.unit.toLowerCase() === "buổi" ? metric.value : 4 },
      ],
    };
  }

  if (domain === "BUSINESS") {
    return {
      summary: vi
        ? `Cấu trúc triển khai tinh gọn cho "${title}": tập trung dự án lõi, cột mốc kiểm chứng và hành động ưu tiên cao.`
        : `Lean execution structure for "${title}" with a core deliverable project, checkpoints, and prioritized actions.`,
      items: [
        { id: "g1", type: "GOAL", title, description: vi ? "Đưa ý tưởng thành sản phẩm/kết quả kiểm chứng được đúng hạn." : "Turn idea into a validated outcome on schedule.", targetDate, parentItemId: null, rationale: vi ? "Mục tiêu chiến lược" : "Primary strategic goal" },
        { id: "p1", type: "PROJECT", title: vi ? `Dự án lõi: ${title.slice(0, 55)}` : `Core Deliverable: ${title.slice(0, 50)}`, description: vi ? "Gói đầu việc trực tiếp tạo ra bản sản phẩm/tài liệu hoàn chỉnh." : "Concrete deliverable package.", targetDate, parentItemId: "g1", rationale: vi ? "Nhóm toàn bộ việc thực thi có hạn chót" : "Groups time-bound deliverables" },
        { id: "m1", type: "MILESTONE", title: vi ? "Chốt phạm vi lõi & bản mẫu chạy được" : "Core scope & working prototype ready", description: vi ? "Kiểm tra luồng chính không lỗi nghiêm trọng." : "Verify core end-to-end flow.", targetDate: midDate, parentItemId: "p1", rationale: vi ? "Cột mốc giữa kỳ" : "Midpoint checkpoint" },
        { id: "m2", type: "MILESTONE", title: vi ? "Hoàn tất kiểm thử & sẵn sàng trình bày" : "Testing complete & presentation ready", description: vi ? "Chạy thử nghiệm thực tế và hoàn thiện slide/demo." : "Final QA and demo rehearsal.", targetDate, parentItemId: "p1", rationale: vi ? "Cột mốc bàn giao" : "Delivery checkpoint" },
        { id: "a1", type: "ACTION", title: vi ? "Liệt kê 3 tính năng/hạng mục bắt buộc phải xong" : "Define top 3 must-have deliverables", description: vi ? "Loại bỏ các việc phụ để tránh quá tải lịch trình." : "Trim scope to essentials.", targetDate: addDaysISO(1), parentItemId: "p1", rationale: vi ? "Chống lan man" : "Scope focus" },
        { id: "a2", type: "ACTION", title: vi ? "Hoàn thiện phần lõi và tự chạy kiểm thử end-to-end" : "Build core slice and test end-to-end", description: vi ? "Ghi lại lỗi phát sinh và xử lý dứt điểm từng luồng." : "Verify real user workflow.", targetDate: addDaysISO(3), parentItemId: "p1", rationale: vi ? "Hành động tạo giá trị lớn nhất" : "Highest leverage step" },
        { id: "a3", type: "ACTION", title: vi ? "Chạy thử với 3 người dùng/bạn bè & tổng hợp góp ý" : "Run quick user check with 3 testers", description: vi ? "Ghi nhận điểm vướng thật để tinh chỉnh trước hạn." : "Collect real feedback.", targetDate: addDaysISO(5), parentItemId: "p1", rationale: vi ? "Kiểm chứng thực tế" : "Validation step" },
        { id: "kpi1", type: "MEASUREMENT", title: vi ? "Mức độ hoàn thiện hạng mục lõi" : "Core deliverables completion", description: vi ? "Tỷ lệ % hạng mục cốt lõi đã kiểm thử đạt yêu cầu" : "Percentage of core scope verified", targetDate: null, parentItemId: "g1", rationale: vi ? "Chỉ số theo dõi trực quan" : "Outcome KPI", valueType: "NUMBER", unit: "%", targetValue: 100 },
      ],
    };
  }

  return {
    summary: vi
      ? `Kế hoạch từng bước rõ ràng cho "${title}", sẵn sàng đưa vào Lịch trình và theo dõi tiến độ.`
      : `Clear step-by-step plan for "${title}", ready to schedule and track.`,
    items: [
      { id: "g1", type: "GOAL", title, description: vi ? "Chuyển từ dự định sang lộ trình thực thi cụ thể, dễ theo dõi mỗi ngày." : "Structured roadmap with verifiable checkpoints.", targetDate, parentItemId: null, rationale: vi ? "Mục tiêu chính" : "Root goal" },
      { id: "p1", type: "PROJECT", title: vi ? `Triển khai giai đoạn 1: ${title.slice(0, 48)}` : `Phase 1: ${title.slice(0, 50)}`, description: vi ? "Hoàn thiện nền tảng và tạo đà tiến độ trong 2 tuần đầu." : "Build momentum in the first phase.", targetDate: midDate, parentItemId: "g1", rationale: vi ? "Dự án khởi động" : "Starter project" },
      { id: "m1", type: "MILESTONE", title: vi ? "Hoàn thành khung nền & bước đầu kiểm chứng" : "Foundation & first checkpoint done", description: vi ? "Có kết quả cụ thể đầu tiên nhìn thấy được." : "First tangible output.", targetDate: midDate, parentItemId: "p1", rationale: vi ? "Cột mốc kiểm chứng" : "Checkpoint" },
      { id: "a1", type: "ACTION", title: vi ? "Chuẩn bị tài liệu/công cụ & chốt bước đầu tiên (30 phút)" : "Prepare tools & outline first step (30 min)", description: vi ? "Giảm ma sát khởi đầu để bắt tay vào làm ngay hôm nay." : "Remove friction to start today.", targetDate: addDaysISO(1), parentItemId: "p1", rationale: vi ? "Hành động mở màn" : "Kickoff action" },
      { id: "a2", type: "ACTION", title: vi ? "Thực hiện phiên tập trung đầu tiên (45 phút)" : "Run first 45-minute deep work session", description: vi ? "Tập trung hoàn thành phần việc quan trọng nhất, tắt thông báo." : "Focused execution block.", targetDate: addDaysISO(2), parentItemId: "p1", rationale: vi ? "Tạo đà thực thi" : "Core execution" },
      { id: "a3", type: "ACTION", title: vi ? "Đánh giá nhanh sau tuần 1 & điều chỉnh nhịp độ" : "Review week 1 & calibrate pace", description: vi ? "Kiểm tra tải trọng lịch trong mục Tổng kết để tránh quá sức." : "Calibrate pace against capacity.", targetDate: addDaysISO(7), parentItemId: "g1", rationale: vi ? "Vòng lặp phản hồi" : "Feedback loop" },
      { id: "kpi1", type: "MEASUREMENT", title: vi ? "Số phiên tập trung hoàn thành" : "Completed focus sessions", description: vi ? "Đo lường sự đều đặn thực thi" : "Tracks consistency", targetDate: null, parentItemId: "g1", rationale: vi ? "Chỉ số tiến độ" : "Progress KPI", valueType: "NUMBER", unit: vi ? "phiên" : "sessions", targetValue: metric ? metric.value : 10 },
    ],
  };
}

export class LocalSmartAIProvider implements AIProvider {
  async generate(request: AIProviderRequest): Promise<AIProviderResponse> {
    let content: unknown;
    if (request.operationType === "GOAL_CLARIFICATION") {
      content = buildClarification(request.input);
    } else if (request.operationType === "GOAL_FEASIBILITY") {
      content = buildFeasibility(request.input);
    } else {
      content = buildProposal(request.input);
    }
    return {
      content,
      finishReason: "STOP",
      truncated: false,
    };
  }
}

export class ResilientAIProvider implements AIProvider {
  constructor(
    private readonly primary: AIProvider,
    private readonly fallback: AIProvider = new LocalSmartAIProvider(),
  ) {}

  async generate(request: AIProviderRequest): Promise<AIProviderResponse> {
    try {
      return await this.primary.generate(request);
    } catch {
      return this.fallback.generate(request);
    }
  }
}
