import type { ComponentType } from 'react';
import type { Action, Goal, Milestone, Project, Schedule, Workspace } from '../../types/domain';

export type WidgetCategory = 'focus' | 'analytics' | 'planning' | 'tools';
export type WidgetSize = 'normal' | 'wide';

export interface WidgetContext {
  workspace: Workspace | null;
  goals: Goal[];
  projects: Project[];
  milestones: Milestone[];
  actions: Action[];
  schedules: Schedule[];
  onQuickAddAction: (title: string) => Promise<void>;
  onToggleActionDone: (action: Action) => Promise<void>;
  onRecordFocusExecution: (actionId: string, minutes: number, note: string) => Promise<void>;
  readWidgetData: <T>(widgetId: string, fallback: T) => T;
  writeWidgetData: <T>(widgetId: string, value: T) => void;
}

export interface WidgetDefinition {
  id: string;
  category: WidgetCategory;
  icon: ComponentType<{ size?: number }>;
  titleVi: string;
  titleEn: string;
  descVi: string;
  descEn: string;
  defaultSize: WidgetSize;
  component: ComponentType<{ ctx: WidgetContext }>;
}

export interface PlacedWidget {
  widgetId: string;
  size: WidgetSize;
}
