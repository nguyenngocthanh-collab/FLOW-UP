export type Page =
  | 'workspaces'
  | 'home'
  | 'projects'
  | 'goals'
  | 'planning'
  | 'review'
  | 'assistant';

export interface NavItem {
  id: Page;
  label: string;
  icon: string;
}

export const NAV_ITEMS: NavItem[] = [
  { id: 'assistant', label: 'Goal discovery', icon: 'AI' },
  { id: 'home', label: 'Overview', icon: '◫' },
  { id: 'projects', label: 'Projects', icon: '▦' },
  { id: 'goals', label: 'Goals', icon: '◎' },
  { id: 'review', label: 'Review', icon: '↗' },
  { id: 'planning', label: 'Planning', icon: '▤' },
];

export interface PageMeta {
  eyebrow: string;
  title: string;
  subtitle: string;
}

const PAGE_META: Record<Page, PageMeta> = {
  workspaces: {
    eyebrow: 'A CLEAN START',
    title: 'Your workspaces',
    subtitle:
      'Create separate spaces for different parts of your work, then open the one you want to focus on.',
  },
  home: {
    eyebrow: 'MONDAY MOMENTUM',
    title: 'Your space to grow',
    subtitle: 'A little progress adds up to a lot.',
  },
  projects: {
    eyebrow: 'YOUR WORKSPACE',
    title: 'Projects',
    subtitle: 'Shape your ideas into focused projects.',
  },
  goals: {
    eyebrow: 'YOUR WORKSPACE',
    title: 'Goals & milestones',
    subtitle: 'Keep your bigger picture close.',
  },
  assistant: {
    eyebrow: 'YOUR WORKSPACE',
    title: 'Goal discovery',
    subtitle: 'Turn an intention into a plan you can review and shape.',
  },
  review: {
    eyebrow: 'YOUR WORKSPACE',
    title: 'Review your progress',
    subtitle: 'See what happened, what you measured, and what remains unknown.',
  },
  planning: {
    eyebrow: 'YOUR WORKSPACE',
    title: 'Plan your day',
    subtitle: 'Make time for the work that matters.',
  },
};

export function getPageMeta(page: Page): PageMeta {
  return PAGE_META[page];
}
