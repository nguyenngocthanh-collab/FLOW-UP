import type { Lang } from '../lib/i18n';

export type Page =
  | 'workspaces'
  | 'home'
  | 'goals'
  | 'planning'
  | 'review'
  | 'widgets';

export interface NavItem {
  id: Exclude<Page, 'workspaces'>;
  labelVi: string;
  labelEn: string;
}

export const NAV_ITEMS: NavItem[] = [
  { id: 'home', labelVi: 'Hôm nay', labelEn: 'Today' },
  { id: 'goals', labelVi: 'Mục tiêu & Dự án', labelEn: 'Goals & Projects' },
  { id: 'planning', labelVi: 'Lịch trình', labelEn: 'Calendar' },
  { id: 'review', labelVi: 'Tổng kết', labelEn: 'Review' },
  { id: 'widgets', labelVi: 'Widget', labelEn: 'Widgets' },
];

const TITLES_VI: Record<Page, string> = {
  workspaces: 'Không gian của bạn',
  home: 'Hôm nay',
  goals: 'Mục tiêu & Dự án',
  planning: 'Lịch trình',
  review: 'Tổng kết',
  widgets: 'Widget',
};

const TITLES_EN: Record<Page, string> = {
  workspaces: 'Workspaces',
  home: 'Today',
  goals: 'Goals & Projects',
  planning: 'Calendar',
  review: 'Review',
  widgets: 'Widgets',
};

export function getPageTitle(page: Page, lang: Lang = 'vi'): string {
  return lang === 'vi' ? TITLES_VI[page] : TITLES_EN[page];
}
