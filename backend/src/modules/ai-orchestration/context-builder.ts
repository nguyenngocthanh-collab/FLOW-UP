import type { Action } from "../action/action.types.ts";
import type { Goal } from "../goal/goal.types.ts";
import type { Milestone } from "../milestone/milestone.types.ts";
import type { CalibratedCapacitySnapshot } from "../planning/adaptive-capacity.ts";
import type { ScheduleEntry } from "../planning/planning.types.ts";
import { addDaysISO, formatDateInTimezone, timeStringInTimezone, weekdayOfDate } from "../planning/timezone-utils.ts";
import type { Project } from "../workspace/workspace.types.ts";
import type {
  ThinkingRecord,
  WorkingMemoryState,
} from "../../infrastructure/repositories/sqlite-agent.repository.ts";
import type { ScreenContextInput } from "./agent-system-prompt.ts";

export interface AgentMentionRef {
  entityType: "goal" | "project" | "milestone" | "action";
  entityId: string;
  title?: string;
}

const WEEKDAY_LABELS_VI = ["CN", "T2", "T3", "T4", "T5", "T6", "T7"] as const;
const WEEKDAY_LABELS_EN = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"] as const;

export function resolveWeekdayLabel(dateStr: string, lang: "vi" | "en"): string {
  const dow = weekdayOfDate(dateStr);
  return lang === "en" ? WEEKDAY_LABELS_EN[dow] : WEEKDAY_LABELS_VI[dow];
}

export function build14DayCalendarLines(today: string, lang: "vi" | "en"): string {
  const items: string[] = [];
  for (let i = 0; i < 14; i++) {
    const d = addDaysISO(today, i);
    items.push(`${d} (${resolveWeekdayLabel(d, lang)})`);
  }
  return `${items.slice(0, 7).join(" | ")}\n${items.slice(7, 14).join(" | ")}`;
}

export interface TurnContextInput {
  lang: "vi" | "en";
  today: string;
  timezone: string;
  nowTime?: string;
  minimal?: boolean;
  screenContext?: ScreenContextInput;
  mentions?: AgentMentionRef[];
  capacity?: CalibratedCapacitySnapshot;
  workingMemory?: WorkingMemoryState;
  relevantMemory?: ThinkingRecord[];
  goals?: Goal[];
  projects?: Project[];
  milestones?: Milestone[];
  actions?: Action[];
  schedules?: ScheduleEntry[];
  workspaceCounts?: {
    goals: number;
    projects: number;
    openActions: number;
    overdueActions: number;
    schedulesUpcoming: number;
  };
  askRoundsInSession?: number;
}

function formatBusyWindows(capacity: CalibratedCapacitySnapshot, lang: "vi" | "en"): string {
  if (!capacity.busyWindows || capacity.busyWindows.length === 0) return "";
  const fmtMin = (m: number) => `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;
  const labels = lang === "en" ? WEEKDAY_LABELS_EN : WEEKDAY_LABELS_VI;
  return capacity.busyWindows
    .slice(0, 6)
    .map((bw) => {
      const days = bw.daysOfWeek.map((d) => labels[d] ?? String(d)).join(",");
      return `${days} ${fmtMin(bw.startMinute)}-${fmtMin(bw.endMinute)}${bw.label ? ` (${bw.label})` : ""}`;
    })
    .join(" ; ");
}

function formatHydratedScreen(input: TurnContextInput): string | null {
  const sc = input.screenContext;
  if (!sc) return null;
  const parts: string[] = [];
  if (sc.page) parts.push(`page=${sc.page}`);
  if (sc.planningDate) parts.push(`planningDate=${sc.planningDate}`);

  const goals = input.goals ?? [];
  const projects = input.projects ?? [];
  const actions = input.actions ?? [];

  if (sc.selectedGoalId) {
    const g = goals.find((item) => item.id === sc.selectedGoalId);
    if (g) {
      const childProjectIds = new Set(projects.filter((p) => p.goalId === g.id).map((p) => p.id));
      const relatedActions = actions.filter(
        (a) => a.goalId === g.id || (a.projectId !== null && childProjectIds.has(a.projectId)),
      );
      const total = relatedActions.length;
      const done = relatedActions.filter((a) => a.status === "COMPLETED").length;
      const open = total - done;
      const pct = total > 0 ? Math.round((done / total) * 100) : 0;
      parts.push(
        `selectedGoal=${g.id} "${g.title}" [status=${g.status}, tier=${g.priorityTier}, target=${g.targetDate ?? "none"}, openActions=${open}/${total} (${pct}% done)]`,
      );
    } else {
      parts.push(`selectedGoalId=${sc.selectedGoalId}`);
    }
  }

  if (sc.selectedProjectId) {
    const p = projects.find((item) => item.id === sc.selectedProjectId);
    if (p) {
      const relatedActions = actions.filter((a) => a.projectId === p.id);
      const total = relatedActions.length;
      const done = relatedActions.filter((a) => a.status === "COMPLETED").length;
      const open = total - done;
      const pct = total > 0 ? Math.round((done / total) * 100) : 0;
      parts.push(
        `selectedProject=${p.id} "${p.name}" [status=${p.status}, goalId=${p.goalId ?? "none"}, deadline=${p.deadline ?? "none"}, openActions=${open}/${total} (${pct}% done)]`,
      );
    } else {
      parts.push(`selectedProjectId=${sc.selectedProjectId}`);
    }
  }

  return parts.length > 0 ? `Screen: ${parts.join(" | ")}` : null;
}

function formatScheduleSnippet(s: ScheduleEntry, tz: string): string {
  const date = formatDateInTimezone(new Date(s.startAt), tz);
  const startLocal = timeStringInTimezone(s.startAt, tz);
  const endLocal = timeStringInTimezone(s.endAt, tz);
  return `${s.id} (${date} ${startLocal}-${endLocal})`;
}

function formatHydratedMentions(input: TurnContextInput): string[] {
  const rawMentions = input.mentions ?? [];
  if (rawMentions.length === 0) return [];

  const seen = new Set<string>();
  const uniqueMentions: AgentMentionRef[] = [];
  for (const m of rawMentions) {
    const key = `${m.entityType}:${m.entityId}`;
    if (seen.has(key)) continue;
    seen.add(key);
    uniqueMentions.push(m);
    if (uniqueMentions.length >= 8) break;
  }

  const goals = input.goals ?? [];
  const projects = input.projects ?? [];
  const milestones = input.milestones ?? [];
  const actions = input.actions ?? [];
  const schedules = input.schedules ?? [];
  const goalMap = new Map(goals.map((g) => [g.id, g]));
  const projectMap = new Map(projects.map((p) => [p.id, p]));

  const lines: string[] = [];

  for (const ref of uniqueMentions) {
    if (ref.entityType === "goal") {
      const g = goalMap.get(ref.entityId);
      if (!g) {
        lines.push(`- goal ${ref.entityId}${ref.title ? ` "${ref.title}"` : ""} (not found in active workspace)`);
        continue;
      }
      const childProjects = projects.filter((p) => p.goalId === g.id);
      const childProjIds = new Set(childProjects.map((p) => p.id));
      const childMilestones = milestones.filter(
        (m) => m.goalId === g.id || (m.projectId !== null && childProjIds.has(m.projectId)),
      );
      const relatedActions = actions.filter(
        (a) => a.goalId === g.id || (a.projectId !== null && childProjIds.has(a.projectId)),
      );
      const actionIds = new Set(relatedActions.map((a) => a.id));
      const relatedSchedules = schedules.filter((s) => actionIds.has(s.actionId));

      lines.push(
        `- goal ${g.id} "${g.title}" [status=${g.status}, tier=${g.priorityTier}, target=${g.targetDate ?? "none"}, category=${g.category ?? "none"}]`,
      );
      if (childProjects.length > 0) {
        lines.push(
          `  projects(${childProjects.length}): ${childProjects.slice(0, 6).map((p) => `${p.id} "${p.name}" [deadline=${p.deadline ?? "none"}]`).join("; ")}`,
        );
      }
      if (childMilestones.length > 0) {
        lines.push(
          `  milestones(${childMilestones.length}): ${childMilestones.slice(0, 6).map((m) => `${m.id} "${m.title}" [${m.status}, target=${m.targetDate ?? "none"}]`).join("; ")}`,
        );
      }
      if (relatedActions.length > 0) {
        const sorted = [...relatedActions].sort((a, b) => Number(a.status === "COMPLETED") - Number(b.status === "COMPLETED"));
        lines.push(
          `  actions(${relatedActions.length}): ${sorted.slice(0, 8).map((a) => `${a.id} "${a.title}" [${a.status}, ${a.priority}, due=${a.dueDate ?? "none"}, ${a.estimatedDurationMinutes ?? 45}m]`).join("; ")}`,
        );
      }
      if (relatedSchedules.length > 0) {
        lines.push(
          `  schedules(${relatedSchedules.length}): ${relatedSchedules.slice(0, 6).map((s) => formatScheduleSnippet(s, input.timezone)).join("; ")}`,
        );
      }
    } else if (ref.entityType === "project") {
      const p = projectMap.get(ref.entityId);
      if (!p) {
        lines.push(`- project ${ref.entityId}${ref.title ? ` "${ref.title}"` : ""} (not found in active workspace)`);
        continue;
      }
      const parentGoal = p.goalId ? goalMap.get(p.goalId) : undefined;
      const childMilestones = milestones.filter((m) => m.projectId === p.id);
      const relatedActions = actions.filter((a) => a.projectId === p.id);
      const actionIds = new Set(relatedActions.map((a) => a.id));
      const relatedSchedules = schedules.filter((s) => actionIds.has(s.actionId));

      lines.push(
        `- project ${p.id} "${p.name}" [status=${p.status}, deadline=${p.deadline ?? "none"}, goal=${parentGoal ? `${parentGoal.id} "${parentGoal.title}"` : (p.goalId ?? "none")}]`,
      );
      if (childMilestones.length > 0) {
        lines.push(
          `  milestones(${childMilestones.length}): ${childMilestones.slice(0, 6).map((m) => `${m.id} "${m.title}" [${m.status}, target=${m.targetDate ?? "none"}]`).join("; ")}`,
        );
      }
      if (relatedActions.length > 0) {
        const sorted = [...relatedActions].sort((a, b) => Number(a.status === "COMPLETED") - Number(b.status === "COMPLETED"));
        lines.push(
          `  actions(${relatedActions.length}): ${sorted.slice(0, 8).map((a) => `${a.id} "${a.title}" [${a.status}, ${a.priority}, due=${a.dueDate ?? "none"}, ${a.estimatedDurationMinutes ?? 45}m]`).join("; ")}`,
        );
      }
      if (relatedSchedules.length > 0) {
        lines.push(
          `  schedules(${relatedSchedules.length}): ${relatedSchedules.slice(0, 6).map((s) => formatScheduleSnippet(s, input.timezone)).join("; ")}`,
        );
      }
    } else if (ref.entityType === "milestone") {
      const m = milestones.find((item) => item.id === ref.entityId);
      if (!m) {
        lines.push(`- milestone ${ref.entityId}${ref.title ? ` "${ref.title}"` : ""} (not found in active workspace)`);
        continue;
      }
      const parentGoal = m.goalId ? goalMap.get(m.goalId) : undefined;
      const parentProj = m.projectId ? projectMap.get(m.projectId) : undefined;
      const parentDesc = parentProj
        ? `project=${parentProj.id} "${parentProj.name}"`
        : parentGoal
          ? `goal=${parentGoal.id} "${parentGoal.title}"`
          : "none";
      const siblingActions = actions.filter(
        (a) => (m.projectId && a.projectId === m.projectId) || (m.goalId && a.goalId === m.goalId),
      );
      lines.push(
        `- milestone ${m.id} "${m.title}" [status=${m.status}, target=${m.targetDate ?? "none"}, parent=${parentDesc}${m.completionCriteria ? `, criteria="${m.completionCriteria}"` : ""}]`,
      );
      if (siblingActions.length > 0) {
        lines.push(
          `  relatedActions(${siblingActions.length}): ${siblingActions.slice(0, 6).map((a) => `${a.id} "${a.title}" [${a.status}, due=${a.dueDate ?? "none"}]`).join("; ")}`,
        );
      }
    } else if (ref.entityType === "action") {
      const a = actions.find((item) => item.id === ref.entityId);
      if (!a) {
        lines.push(`- action ${ref.entityId}${ref.title ? ` "${ref.title}"` : ""} (not found in active workspace)`);
        continue;
      }
      const parentGoal = a.goalId ? goalMap.get(a.goalId) : undefined;
      const parentProj = a.projectId ? projectMap.get(a.projectId) : undefined;
      const parentDesc = parentProj
        ? `project=${parentProj.id} "${parentProj.name}"`
        : parentGoal
          ? `goal=${parentGoal.id} "${parentGoal.title}"`
          : "none";
      const actSchedules = schedules.filter((s) => s.actionId === a.id);
      lines.push(
        `- action ${a.id} "${a.title}" [status=${a.status}, priority=${a.priority}, due=${a.dueDate ?? "none"}, est=${a.estimatedDurationMinutes ?? 45}m, parent=${parentDesc}]`,
      );
      if (actSchedules.length > 0) {
        lines.push(
          `  schedules(${actSchedules.length}): ${actSchedules.slice(0, 5).map((s) => formatScheduleSnippet(s, input.timezone)).join("; ")}`,
        );
      }
    }
  }

  return lines;
}

export function buildTurnContextBlock(input: TurnContextInput): string {
  const nowTime = input.nowTime ?? timeStringInTimezone(new Date().toISOString(), input.timezone);
  const weekday = resolveWeekdayLabel(input.today, input.lang);
  const lines: string[] = [
    `<workspace_context>`,
    `Now: ${input.today} (${weekday}) ${nowTime} (${input.timezone})`,
  ];

  if (input.minimal) {
    if (input.screenContext?.page) {
      lines.push(`Screen: page=${input.screenContext.page}`);
    }
    lines.push(`</workspace_context>`);
    return lines.join("\n");
  }

  lines.push(`Calendar14d:\n${build14DayCalendarLines(input.today, input.lang)}`);

  const screenLine = formatHydratedScreen(input);
  if (screenLine) {
    lines.push(screenLine);
  }

  const mentionLines = formatHydratedMentions(input);
  if (mentionLines.length > 0) {
    lines.push(`MentionedEntities:`);
    for (const ml of mentionLines) {
      lines.push(ml);
    }
  }

  if (input.capacity || input.workspaceCounts) {
    const capPart = input.capacity
      ? `Capacity: ${input.capacity.dailyCapacityMinutes}m/day (${input.capacity.workStartHour}:00-${input.capacity.workEndHour}:00, maxCont=${input.capacity.maxContinuousMinutes}m, buf=${input.capacity.bufferMinutes}m, fatigue=${input.capacity.fatigueSignal})`
      : "";
    const countsPart = input.workspaceCounts
      ? `Counts: G=${input.workspaceCounts.goals} P=${input.workspaceCounts.projects} A=${input.workspaceCounts.openActions}(overdue=${input.workspaceCounts.overdueActions}) S=${input.workspaceCounts.schedulesUpcoming}`
      : "";
    const combined = [capPart, countsPart].filter(Boolean).join(" | ");
    if (combined) lines.push(combined);

    if (input.capacity) {
      const busy = formatBusyWindows(input.capacity, input.lang);
      if (busy) lines.push(`BusyWindows: ${busy}`);
    }
  }

  if ((input.askRoundsInSession ?? 0) > 0) {
    lines.push(`AskRounds: ${input.askRoundsInSession}/2`);
  }

  const activeGoals = (input.goals ?? []).filter((g) => g.status === "ACTIVE").slice(0, 12);
  if (activeGoals.length > 0) {
    lines.push(`ActiveGoals:`);
    for (const g of activeGoals) {
      lines.push(`- ${g.id} | ${g.title} | ${g.priorityTier} | ${g.targetDate ?? "none"}`);
    }
  }

  const activeProjects = (input.projects ?? []).filter((p) => p.status === "ACTIVE").slice(0, 12);
  if (activeProjects.length > 0) {
    lines.push(`ActiveProjects:`);
    for (const p of activeProjects) {
      lines.push(`- ${p.id} | ${p.name} | goal=${p.goalId ?? "none"} | ${p.deadline ?? "none"}`);
    }
  }

  const recent = (input.workingMemory?.recentEntities ?? []).slice(0, 6);
  if (recent.length > 0) {
    lines.push(`WorkingMemory:`);
    for (const e of recent) {
      lines.push(`- ${e.type} ${e.id} "${e.title}"`);
    }
  }

  const mems = (input.relevantMemory ?? []).slice(0, 5);
  if (mems.length > 0) {
    lines.push(`SavedMemory:`);
    for (const m of mems) {
      const revisit = m.revisitAfterDate ? ` revisit:${m.revisitAfterDate}` : "";
      lines.push(`- [${m.kind}/${m.status}${revisit}] ${m.title}: ${m.summary}`);
    }
  }

  lines.push(`</workspace_context>`);
  return lines.join("\n");
}
