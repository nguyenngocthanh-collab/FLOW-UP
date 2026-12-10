import type { Lang } from '../lib/i18n';

export type Page =
  | 'workspaces'
  | 'home'
  | 'assistant'
  | 'goals'
  | 'planning'
  | 'review'
  | 'widgets';

export interface NavItem {
  id: Page;
  labelVi: string;
  labelEn: string;
  icon: string;
}

export const NAV_ITEMS: NavItem[] = [
  { id: 'home', labelVi: 'Hôm nay', labelEn: 'Today', icon: '◉' },
  { id: 'assistant', labelVi: 'Trợ lý AI', labelEn: 'AI Planner', icon: '✦' },
  { id: 'goals', labelVi: 'Mục tiêu & Dự án', labelEn: 'Goals & Projects', icon: '◎' },
  { id: 'planning', labelVi: 'Lịch trình', labelEn: 'Calendar', icon: '▤' },
  { id: 'review', labelVi: 'Tổng kết', labelEn: 'Review', icon: '↗' },
  { id: 'widgets', labelVi: 'Widget & Công cụ', labelEn: 'Widgets', icon: '⊞' },
];

export interface PageMeta {
  eyebrow: string;
  title: string;
  subtitle: string;
}

const PAGE_META_VI: Record<Page, PageMeta> = {
  workspaces: {
    eyebrow: 'KHÔNG GIAN LÀM VIỆC',
    title: 'Không gian của bạn',
    subtitle: 'Tách biệt mục tiêu cá nhân, dự án khởi nghiệp hay học tập vào từng không gian gọn gàng.',
  },
  home: {
    eyebrow: 'TRỌNG TÂM HÔM NAY',
    title: 'Hôm nay làm gì?',
    subtitle: 'Nhìn rõ việc ưu tiên, lịch trong ngày và hoàn thành từng bước không quá tải.',
  },
  assistant: {
    eyebrow: 'TRỢ LÝ LẬP KẾ HOẠCH CÓ CẤU TRÚC',
    title: 'Từ mông lung đến rõ ràng',
    subtitle: 'Bảng hỏi thích ứng theo ngữ cảnh, tạo cấu trúc hành động và cân bằng tải chống kiệt sức.',
  },
  goals: {
    eyebrow: 'CẤU TRÚC MỤC TIÊU · DỰ ÁN · HÀNH ĐỘNG',
    title: 'Mục tiêu & Dự án',
    subtitle: 'Tổ chức từ đích đến lớn đến cột mốc kiểm chứng và từng việc thực thi rõ ràng.',
  },
  planning: {
    eyebrow: 'PHÂN BỔ THỜI GIAN',
    title: 'Lịch trình thực thi',
    subtitle: 'Xếp khung giờ cụ thể cho công việc quan trọng theo Ngày, Tuần hoặc Tháng.',
  },
  review: {
    eyebrow: 'PHẢN HỒI & ĐO LƯỜNG THẬT',
    title: 'Tổng kết & Tiến độ',
    subtitle: 'Theo dõi kết quả thực tế tách bạch giữa chỉ số mục tiêu và khối lượng thực thi.',
  },
  widgets: {
    eyebrow: 'HỆ SINH THÁI TIỆN ÍCH MỞ',
    title: 'Widget & Công cụ',
    subtitle: 'Thêm, sắp xếp và tùy biến các biểu đồ, bộ đo tải, Pomodoro và công cụ năng suất.',
  },
};

const PAGE_META_EN: Record<Page, PageMeta> = {
  workspaces: {
    eyebrow: 'A CLEAN START',
    title: 'Your workspaces',
    subtitle: 'Keep personal goals, startup initiatives, and study plans in separate focused spaces.',
  },
  home: {
    eyebrow: 'TODAY FOCUS',
    title: 'What matters today',
    subtitle: 'See your top priorities, today’s time blocks, and move forward without burnout.',
  },
  assistant: {
    eyebrow: 'STRUCTURED AI PLANNER',
    title: 'From clarity to action',
    subtitle: 'Adaptive domain questions, editable plan proposals, and mathematical load balancing.',
  },
  goals: {
    eyebrow: 'GOAL · PROJECT · ACTION HIERARCHY',
    title: 'Goals & Projects',
    subtitle: 'Connect big outcomes with deliverables, milestones, KPIs, and everyday actions.',
  },
  planning: {
    eyebrow: 'TIME BLOCKING',
    title: 'Schedule & Calendar',
    subtitle: 'Reserve focused time for your open actions across Day, Week, or Month.',
  },
  review: {
    eyebrow: 'EVIDENCE & PROGRESS',
    title: 'Progress & Review',
    subtitle: 'Track real outcome progress alongside weekly execution and measurement history.',
  },
  widgets: {
    eyebrow: 'EXTENSIBLE MODULE',
    title: 'Widgets & Tools',
    subtitle: 'Add, arrange, and customize charts, capacity meters, Pomodoro, and calculators.',
  },
};

export function getPageMeta(page: Page, lang: Lang = 'vi'): PageMeta {
  return lang === 'vi' ? PAGE_META_VI[page] : PAGE_META_EN[page];
}
