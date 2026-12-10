import type { Action } from "../action/action.types.ts";
import type { ScheduleEntry as Schedule } from "../planning/planning.types.ts";
import {
  simulateScheduleAndWorkload,
  type DailyLoadMetrics,
  type HypotheticalScheduleChanges,
  type ProposedScheduleSlot,
  type RescheduleSuggestion,
} from "./schedule-engine.ts";
import { DEFAULT_TIMEZONE, formatDateInTimezone, normalizeTimezone } from "./timezone-utils.ts";

export interface CapacitySettings {
  dailyCapacityMinutes: number; // default 360 (6h productive capacity)
  workStartHour: number; // default 8
  workEndHour: number; // default 21
  maxContinuousMinutes: number; // default 90
  bufferMinutes: number; // default 15
  horizonDays?: number;
  timeZone?: string;
  lang?: "vi" | "en";
}

export type { DailyLoadMetrics, ProposedScheduleSlot, RescheduleSuggestion };

export interface SmartScheduleAnalysis {
  generatedAt: string;
  settings: {
    dailyCapacityMinutes: number;
    workStartHour: number;
    workEndHour: number;
    maxContinuousMinutes: number;
    bufferMinutes: number;
  };
  dailyLoads: DailyLoadMetrics[];
  burnoutScore: number; // 0-100
  burnoutLevel: "LOW" | "MODERATE" | "HIGH";
  overdueCount: number;
  unscheduledCount: number;
  warnings: string[];
  advice: string[];
  proposedSchedules: ProposedScheduleSlot[];
  rescheduleSuggestions: RescheduleSuggestion[];
}

export function analyzeAndPlanSchedule(
  actions: Action[],
  schedules: Schedule[],
  rawSettings: Partial<CapacitySettings> = {},
  todayStr?: string,
  hypothetical?: HypotheticalScheduleChanges,
): SmartScheduleAnalysis {
  const timeZone = normalizeTimezone(rawSettings.timeZone ?? DEFAULT_TIMEZONE);
  const resolvedToday =
    todayStr && /^\d{4}-\d{2}-\d{2}$/.test(todayStr)
      ? todayStr
      : formatDateInTimezone(new Date(), timeZone);

  const sim = simulateScheduleAndWorkload(
    actions,
    schedules,
    {
      ...rawSettings,
      timeZone,
    },
    resolvedToday,
    hypothetical,
  );

  return {
    generatedAt: sim.generatedAt,
    settings: sim.settings,
    dailyLoads: sim.dailyLoads,
    burnoutScore: sim.burnoutScore,
    burnoutLevel: sim.burnoutLevel,
    overdueCount: sim.overdueCount,
    unscheduledCount: sim.unscheduledCount,
    warnings: sim.warnings,
    advice: sim.advice,
    proposedSchedules: sim.proposedSchedules,
    rescheduleSuggestions: sim.rescheduleSuggestions,
  };
}
