import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type DragEvent,
  type FormEvent,
  type ReactNode,
} from 'react';
import { Modal } from '../../components/ui/Modal';
import { formatDateLabel } from '../../lib/format';
import { translateRecurrence, translateStatus, useI18n } from '../../lib/i18n';
import type {
  Action,
  ActionPriority,
  ActionStatus,
  Goal,
  GoalPriorityTier,
  GoalStatus,
  Measurement,
  MeasurementRecord,
  Milestone,
  ProgressSummary,
  Project,
  ProjectStatus,
} from '../../types/domain';
import {
  ActionEditor,
  GoalEditor,
  MilestoneEditor,
  ProjectEditor,
  type ItemKind,
  type Selection,
} from './GoalInspector';
import type { CreationParentContext } from './GoalModals';
import './goal-workspace.css';

type FilterView = 'all' | 'goals' | 'independent-projects' | 'standalone-actions';
type Draft = Record<string, string>;
type Notice = {
  text: string;
  tone: 'ok' | 'warn';
  undo?: () => Promise<void>;
} | null;

type DropTarget = {
  kind: 'goal' | 'project' | 'independent-projects' | 'standalone';
  id?: string;
};

type MoveDialogState =
  | { kind: 'project'; item: Project }
  | { kind: 'action'; item: Action }
  | { kind: 'milestone'; item: Milestone }
  | null;

export interface GoalWorkspaceProps {
  goals: Goal[];
  projects: Project[];
  milestones: Milestone[];
  actions: Action[];
  selectedGoal: Goal | null;
  selectedProject: Project | null;
  onSelectGoal: (goal: Goal | null) => void;
  onSelectProject: (project: Project | null) => void;

  progress: ProgressSummary | null;
  measurements: Measurement[];
  measurementHistory: Record<string, MeasurementRecord[]>;
  measurementLoadState: 'LOADING' | 'READY' | 'ERROR';
  onRefreshMeasurements: () => void;
  measurementFormOpen: boolean;
  setMeasurementFormOpen: (v: boolean | ((c: boolean) => boolean)) => void;
  measurementLabel: string;
  setMeasurementLabel: (v: string) => void;
  measurementType: Measurement['valueType'];
  setMeasurementType: (v: Measurement['valueType']) => void;
  measurementUnit: string;
  setMeasurementUnit: (v: string) => void;
  measurementTarget: string;
  setMeasurementTarget: (v: string) => void;
  measurementValues: Record<string, string>;
  setMeasurementValues: (
    v: Record<string, string> | ((c: Record<string, string>) => Record<string, string>),
  ) => void;
  onRecordMeasurement: (m: Measurement) => Promise<void>;
  onSaveMeasurement: (e: FormEvent<HTMLFormElement>) => Promise<void>;
  editingMeasurement: string | null;
  setEditingMeasurement: (v: string | null | ((c: string | null) => string | null)) => void;
  onSaveMeasurementEdit: (e: FormEvent<HTMLFormElement>, m: Measurement) => Promise<void>;

  // Creation triggers
  onOpenCreateGoal: () => void;
  onOpenCreateProject: (ctx?: CreationParentContext) => void;
  onOpenCreateAction: (ctx?: CreationParentContext) => void;
  onOpenCreateMilestone: (ctx?: CreationParentContext) => void;
  onCreateStandaloneAction: (input: { title: string }) => Promise<void>;

  // Mutations
  onUpdateGoal: (
    goalId: string,
    patch: {
      title?: string;
      description?: string | null;
      category?: string | null;
      successCriteria?: string | null;
      targetDate?: string | null;
      status?: GoalStatus;
      priorityTier?: GoalPriorityTier;
      timeAllocationWeight?: number | null;
    },
  ) => Promise<void>;
  onArchiveGoal: (goalId: string) => Promise<void>;
  onDeleteGoal: (goalId: string) => Promise<void>;

  onUpdateProject: (
    projectId: string,
    patch: {
      name?: string;
      description?: string | null;
      goalId?: string | null;
      status?: ProjectStatus;
      startDate?: string | null;
      deadline?: string | null;
    },
  ) => Promise<void>;
  onArchiveProject: (projectId: string) => Promise<void>;
  onDeleteProject: (projectId: string) => Promise<void>;

  onUpdateMilestone: (
    milestoneId: string,
    patch: {
      title?: string;
      description?: string | null;
      completionCriteria?: string | null;
      targetDate?: string | null;
      goalId?: string | null;
      projectId?: string | null;
    },
  ) => Promise<void>;
  onToggleMilestone: (milestone: Milestone) => Promise<void>;
  onDeleteMilestone: (milestoneId: string) => Promise<void>;

  onUpdateAction: (
    actionId: string,
    patch: {
      title?: string;
      description?: string | null;
      projectId?: string | null;
      goalId?: string | null;
      priority?: ActionPriority;
      dueDate?: string | null;
      scheduledDate?: string | null;
      estimatedDurationMinutes?: number | null;
      recurrenceRule?: string | null;
    },
  ) => Promise<void>;
  onUpdateActionStatus: (action: Action, status: ActionStatus) => Promise<void>;
  onDuplicateAction: (action: Action) => Promise<void>;
  onDeleteAction: (actionId: string) => Promise<void>;
  onOpenExecution: (action: Action) => Promise<void>;
  onBreakdownWithAI?: (goalTitle: string) => void;

  busy: boolean;
}

const LS = {
  filter: 'flowup.ws.filter.v2',
  collapsed: 'flowup.ws.collapsed.v2',
  drafts: 'flowup.ws.drafts.v2',
  autoSave: 'flowup.ws.autoSave.v2',
};

function usePersisted<T>(
  key: string,
  initial: T,
): [T, (v: T | ((c: T) => T)) => void] {
  const [value, setValue] = useState<T>(() => {
    try {
      const raw = localStorage.getItem(key);
      return raw ? (JSON.parse(raw) as T) : initial;
    } catch {
      return initial;
    }
  });
  useEffect(() => {
    try {
      localStorage.setItem(key, JSON.stringify(value));
    } catch {
      /* storage unavailable */
    }
  }, [key, value]);
  return [value, setValue];
}

const TIER_LABEL: Record<GoalPriorityTier, string> = {
  TIER_1: 'Tier 1',
  TIER_2: 'Tier 2',
  MAINTENANCE: 'Maintenance',
  ON_HOLD: 'On hold',
  SOMEDAY: 'Someday',
};

const keyOf = (kind: ItemKind, id: string) => `${kind}:${id}`;

function Popover({
  open,
  onClose,
  className = '',
  children,
}: {
  open: boolean;
  onClose: () => void;
  className?: string;
  children: ReactNode;
}) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const down = (e: MouseEvent) => {
      if (!ref.current?.parentElement?.contains(e.target as Node)) onClose();
    };
    const key = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    document.addEventListener('mousedown', down);
    document.addEventListener('keydown', key);
    return () => {
      document.removeEventListener('mousedown', down);
      document.removeEventListener('keydown', key);
    };
  }, [open, onClose]);
  if (!open) return null;
  return (
    <div ref={ref} className={`gw-popover ${className}`} role="dialog">
      {children}
    </div>
  );
}

function Kebab({
  label = 'Options',
  children,
}: {
  label?: string;
  children: (close: () => void) => ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const close = () => setOpen(false);
  return (
    <div className="gw-anchor" onClick={(e) => e.stopPropagation()}>
      <button
        type="button"
        className="gw-kebab"
        aria-label={label}
        aria-expanded={open}
        onClick={() => setOpen((o) => !o)}
      >
        •••
      </button>
      <Popover open={open} onClose={close} className="gw-menu">
        {children(close)}
      </Popover>
    </div>
  );
}

function MenuItem({
  children,
  onClick,
  close,
  danger = false,
  disabled = false,
}: {
  children: ReactNode;
  onClick?: () => void;
  close: () => void;
  danger?: boolean;
  disabled?: boolean;
}) {
  return (
    <button
      type="button"
      role="menuitem"
      className={danger ? 'danger' : ''}
      disabled={disabled || !onClick}
      onClick={() => {
        close();
        onClick?.();
      }}
    >
      {children}
    </button>
  );
}

export function GoalWorkspace(p: GoalWorkspaceProps) {
  const { lang, t } = useI18n();
  const [filter, setFilter] = usePersisted<FilterView>(LS.filter, 'all');
  const [collapsed, setCollapsed] = usePersisted<string[]>(LS.collapsed, []);
  const [drafts, setDrafts] = usePersisted<Record<string, Draft>>(LS.drafts, {});
  const [autoSave, setAutoSave] = usePersisted<boolean>(LS.autoSave, true);

  const [search, setSearch] = useState('');
  const [createMenuOpen, setCreateMenuOpen] = useState(false);
  const [quickTitle, setQuickTitle] = useState('');
  const [selection, setSelection] = useState<Selection>(() =>
    p.selectedGoal
      ? { kind: 'goal', id: p.selectedGoal.id }
      : p.selectedProject
        ? { kind: 'project', id: p.selectedProject.id }
        : null,
  );
  const [moveDialog, setMoveDialog] = useState<MoveDialogState>(null);
  const [drag, setDrag] = useState<{ kind: ItemKind; id: string } | null>(null);
  const [over, setOver] = useState<{ key: string; valid: boolean } | null>(null);
  const [notice, setNotice] = useState<Notice>(null);
  const [saving, setSaving] = useState(false);
  const mountedAt = useRef(Date.now());

  // Sync external selection when user navigates from Overview or Projects view
  useEffect(() => {
    if (p.selectedGoal) {
      setSelection({ kind: 'goal', id: p.selectedGoal.id });
    } else if (p.selectedProject) {
      setSelection({ kind: 'project', id: p.selectedProject.id });
    }
  }, [p.selectedGoal, p.selectedProject]);

  const say = (text: string, tone: 'ok' | 'warn' = 'ok', undo?: () => Promise<void>) =>
    setNotice({ text, tone, undo });

  useEffect(() => {
    if (!notice) return;
    const t = setTimeout(() => setNotice(null), 5500);
    return () => clearTimeout(t);
  }, [notice]);

  const activeGoals = useMemo(
    () => p.goals.filter((g) => !g.archivedAt && g.status !== 'ARCHIVED'),
    [p.goals],
  );
  const activeProjects = useMemo(
    () => p.projects.filter((pr) => !pr.archivedAt && pr.status !== 'ARCHIVED'),
    [p.projects],
  );
  const activeActions = useMemo(
    () => p.actions.filter((a) => !a.archivedAt),
    [p.actions],
  );
  const activeMilestones = useMemo(() => p.milestones, [p.milestones]);

  const goalById = useMemo(
    () => new Map(activeGoals.map((g) => [g.id, g])),
    [activeGoals],
  );
  const projectById = useMemo(
    () => new Map(activeProjects.map((pr) => [pr.id, pr])),
    [activeProjects],
  );
  const milestoneById = useMemo(
    () => new Map(activeMilestones.map((m) => [m.id, m])),
    [activeMilestones],
  );
  const actionById = useMemo(
    () => new Map(activeActions.map((a) => [a.id, a])),
    [activeActions],
  );

  // Sort Goals by priority tier order
  const tierOrder: Record<GoalPriorityTier, number> = {
    TIER_1: 0,
    TIER_2: 1,
    MAINTENANCE: 2,
    ON_HOLD: 3,
    SOMEDAY: 4,
  };

  const keyword = search.trim().toLowerCase();
  const matchesQuery = (text: string | null | undefined) =>
    !keyword || (text ?? '').toLowerCase().includes(keyword);

  const visibleGoals = useMemo(() => {
    return [...activeGoals]
      .filter((g) => {
        if (!keyword) return true;
        if (matchesQuery(g.title) || matchesQuery(g.description) || matchesQuery(g.category)) {
          return true;
        }
        const childProjects = activeProjects.filter((pr) => pr.goalId === g.id);
        if (childProjects.some((pr) => matchesQuery(pr.name))) return true;
        const childMilestones = activeMilestones.filter((m) => m.goalId === g.id);
        if (childMilestones.some((m) => matchesQuery(m.title))) return true;
        const directActions = activeActions.filter((a) => a.goalId === g.id);
        if (directActions.some((a) => matchesQuery(a.title))) return true;
        return childProjects.some((pr) =>
          activeActions.some((a) => a.projectId === pr.id && matchesQuery(a.title)),
        );
      })
      .sort((a, b) => tierOrder[a.priorityTier] - tierOrder[b.priorityTier]);
  }, [activeGoals, activeProjects, activeMilestones, activeActions, keyword]);

  const independentProjects = useMemo(
    () =>
      activeProjects.filter(
        (pr) =>
          !pr.goalId &&
          (!keyword ||
            matchesQuery(pr.name) ||
            matchesQuery(pr.description) ||
            activeActions.some((a) => a.projectId === pr.id && matchesQuery(a.title)) ||
            activeMilestones.some((m) => m.projectId === pr.id && matchesQuery(m.title))),
      ),
    [activeProjects, activeActions, activeMilestones, keyword],
  );

  const standaloneActions = useMemo(
    () =>
      activeActions.filter(
        (a) => !a.projectId && !a.goalId && matchesQuery(a.title),
      ),
    [activeActions, keyword],
  );

  const totalAllocationWeight = useMemo(
    () =>
      activeGoals
        .filter((g) => g.status === 'ACTIVE')
        .reduce((sum, g) => sum + (g.timeAllocationWeight ?? 0), 0),
    [activeGoals],
  );

  const selectItem = (next: Selection) => {
    setSelection(next);
    if (next?.kind === 'goal') {
      p.onSelectGoal(goalById.get(next.id) ?? null);
      p.onSelectProject(null);
    } else if (next?.kind === 'project') {
      const proj = projectById.get(next.id) ?? null;
      p.onSelectProject(proj);
      p.onSelectGoal(proj?.goalId ? goalById.get(proj.goalId) ?? null : null);
    }
  };

  const toggle = (id: string) =>
    setCollapsed((c) => (c.includes(id) ? c.filter((x) => x !== id) : [...c, id]));

  const expandAll = () => setCollapsed([]);
  const collapseAll = () =>
    setCollapsed([...activeGoals.map((g) => g.id), ...activeProjects.map((pr) => pr.id)]);

  /* ───────────────────────── Structural Moves & Undo ───────────────────────── */

  const moveProject = async (project: Project, goalId: string | null) => {
    if (project.goalId === goalId) return;
    const prevGoalId = project.goalId;
    try {
      await p.onUpdateProject(project.id, { goalId });
      const targetName = goalId ? goalById.get(goalId)?.title ?? 'Goal' : 'Independent Projects';
      say(`Moved "${project.name}" to ${targetName}.`, 'ok', async () => {
        await p.onUpdateProject(project.id, { goalId: prevGoalId });
      });
    } catch {
      say('Could not move project.', 'warn');
    }
  };

  const moveAction = async (
    action: Action,
    next: { projectId: string | null; goalId: string | null },
  ) => {
    if (action.projectId === next.projectId && action.goalId === next.goalId) return;
    const prev = { projectId: action.projectId, goalId: action.goalId };
    try {
      await p.onUpdateAction(action.id, next);
      const dest = next.projectId
        ? projectById.get(next.projectId)?.name ?? 'Project'
        : next.goalId
          ? goalById.get(next.goalId)?.title ?? 'Goal'
          : 'Standalone';
      say(`Moved "${action.title}" to ${dest}.`, 'ok', async () => {
        await p.onUpdateAction(action.id, prev);
      });
    } catch {
      say('Could not move action.', 'warn');
    }
  };

  const moveMilestone = async (
    milestone: Milestone,
    next: { goalId?: string | null; projectId?: string | null },
  ) => {
    const targetGoalId = next.goalId ?? null;
    const targetProjectId = next.projectId ?? null;
    if (milestone.goalId === targetGoalId && milestone.projectId === targetProjectId) return;
    const prev = { goalId: milestone.goalId, projectId: milestone.projectId };
    try {
      await p.onUpdateMilestone(milestone.id, {
        goalId: targetGoalId,
        projectId: targetProjectId,
      });
      const dest = targetGoalId
        ? goalById.get(targetGoalId)?.title ?? 'Goal'
        : projectById.get(targetProjectId!)?.name ?? 'Project';
      say(`Moved milestone "${milestone.title}" to ${dest}.`, 'ok', async () => {
        await p.onUpdateMilestone(milestone.id, prev);
      });
    } catch {
      say('Could not move milestone.', 'warn');
    }
  };

  /* ───────────────────────── Drag-and-Drop Rules ───────────────────────── */

  const canDrop = (item: { kind: ItemKind; id: string }, target: DropTarget): boolean => {
    if (item.kind === 'goal') {
      // Goals are top-level outcomes and cannot be nested inside any other entity.
      return false;
    }
    if (item.kind === 'project') {
      const proj = projectById.get(item.id);
      if (!proj) return false;
      if (target.kind === 'goal') return !!target.id && proj.goalId !== target.id;
      if (target.kind === 'independent-projects') return !!proj.goalId;
      return false;
    }
    if (item.kind === 'action') {
      const act = actionById.get(item.id);
      if (!act) return false;
      if (target.kind === 'project') return !!target.id && act.projectId !== target.id;
      if (target.kind === 'goal') return !!target.id && act.goalId !== target.id;
      if (target.kind === 'standalone') return Boolean(act.projectId || act.goalId);
      return false;
    }
    if (item.kind === 'milestone') {
      const ms = milestoneById.get(item.id);
      if (!ms) return false;
      if (target.kind === 'goal') return !!target.id && ms.goalId !== target.id;
      if (target.kind === 'project') return !!target.id && ms.projectId !== target.id;
      return false;
    }
    return false;
  };

  const handleDrop = (item: { kind: ItemKind; id: string }, target: DropTarget) => {
    if (!canDrop(item, target)) {
      say('That relationship is not permitted.', 'warn');
      return;
    }
    if (item.kind === 'project') {
      const proj = projectById.get(item.id);
      if (!proj) return;
      if (target.kind === 'goal' && target.id) void moveProject(proj, target.id);
      else if (target.kind === 'independent-projects') void moveProject(proj, null);
    } else if (item.kind === 'action') {
      const act = actionById.get(item.id);
      if (!act) return;
      if (target.kind === 'project' && target.id) {
        void moveAction(act, { projectId: target.id, goalId: null });
      } else if (target.kind === 'goal' && target.id) {
        void moveAction(act, { projectId: null, goalId: target.id });
      } else if (target.kind === 'standalone') {
        void moveAction(act, { projectId: null, goalId: null });
      }
    } else if (item.kind === 'milestone') {
      const ms = milestoneById.get(item.id);
      if (!ms) return;
      if (target.kind === 'goal' && target.id) {
        void moveMilestone(ms, { goalId: target.id, projectId: null });
      } else if (target.kind === 'project' && target.id) {
        void moveMilestone(ms, { projectId: target.id, goalId: null });
      }
    }
  };

  const dragProps = (kind: ItemKind, id: string) => ({
    draggable: kind !== 'goal', // Goals are top-level; only Projects, Milestones, Actions can be reparented
    onDragStart: (e: DragEvent) => {
      e.stopPropagation();
      e.dataTransfer.setData('text/plain', keyOf(kind, id));
      e.dataTransfer.effectAllowed = 'move';
      setDrag({ kind, id });
    },
    onDragEnd: () => {
      setDrag(null);
      setOver(null);
    },
  });

  const targetKey = (t: DropTarget) => `${t.kind}:${t.id ?? ''}`;

  const dropProps = (target: DropTarget) => {
    const tk = targetKey(target);
    return {
      onDragOver: (e: DragEvent) => {
        if (!drag) return;
        e.preventDefault();
        e.stopPropagation();
        const valid = canDrop(drag, target);
        e.dataTransfer.dropEffect = valid ? 'move' : 'none';
        if (over?.key !== tk || over?.valid !== valid) {
          setOver({ key: tk, valid });
        }
      },
      onDragLeave: (e: DragEvent) => {
        if (over?.key === tk && !e.currentTarget.contains(e.relatedTarget as Node | null)) {
          setOver(null);
        }
      },
      onDrop: (e: DragEvent) => {
        e.preventDefault();
        e.stopPropagation();
        const activeDrag = drag;
        setOver(null);
        setDrag(null);
        if (activeDrag) handleDrop(activeDrag, target);
      },
    };
  };

  const dropClass = (target: DropTarget) => {
    if (!drag || !over || over.key !== targetKey(target)) return '';
    return over.valid ? 'drop-ok' : 'drop-invalid';
  };

  /* ───────────────────────── Drafts & Save ───────────────────────── */

  const latest = useRef({ p, drafts, goalById, projectById, milestoneById, actionById, autoSave });
  latest.current = { p, drafts, goalById, projectById, milestoneById, actionById, autoSave };

  const bind = (kind: ItemKind, id: string, original: Record<string, string>) => {
    const key = keyOf(kind, id);
    return {
      key,
      get: (name: string) => drafts[key]?.[name] ?? original[name] ?? '',
      set: (name: string, value: string) =>
        setDrafts((d) => {
          const cur = { ...(d[key] ?? {}) };
          if (value === (original[name] ?? '')) delete cur[name];
          else cur[name] = value;
          const next = { ...d };
          if (Object.keys(cur).length) next[key] = cur;
          else delete next[key];
          return next;
        }),
      dirty: !!drafts[key],
    };
  };

  const saveOne = async (key: string): Promise<void> => {
    const L = latest.current;
    const [kind, ...rest] = key.split(':');
    const id = rest.join(':');
    const d = L.drafts[key] ?? {};
    const clearDraft = () =>
      setDrafts((x) => {
        const n = { ...x };
        delete n[key];
        return n;
      });

    if (kind === 'goal') {
      const g = L.goalById.get(id);
      if (!g) {
        clearDraft();
        return;
      }
      if (d.title !== undefined && !d.title.trim()) throw new Error('Goal title is required.');
      const weightRaw = d.timeAllocationWeight;
      const weight =
        weightRaw === undefined
          ? undefined
          : weightRaw.trim() === ''
            ? null
            : Number(weightRaw);
      if (weight !== undefined && weight !== null && (!Number.isInteger(weight) || weight < 0 || weight > 100)) {
        throw new Error('Time allocation must be an integer between 0 and 100.');
      }
      await L.p.onUpdateGoal(g.id, {
        ...(d.title !== undefined ? { title: d.title.trim() } : {}),
        ...(d.description !== undefined ? { description: d.description || null } : {}),
        ...(d.category !== undefined ? { category: d.category || null } : {}),
        ...(d.successCriteria !== undefined ? { successCriteria: d.successCriteria || null } : {}),
        ...(d.targetDate !== undefined ? { targetDate: d.targetDate || null } : {}),
        ...(d.status !== undefined ? { status: d.status as GoalStatus } : {}),
        ...(d.priorityTier !== undefined
          ? { priorityTier: d.priorityTier as GoalPriorityTier }
          : {}),
        ...(weight !== undefined ? { timeAllocationWeight: weight } : {}),
      });
    } else if (kind === 'project') {
      const pr = L.projectById.get(id);
      if (!pr) {
        clearDraft();
        return;
      }
      if (d.name !== undefined && !d.name.trim()) throw new Error('Project name is required.');
      await L.p.onUpdateProject(pr.id, {
        ...(d.name !== undefined ? { name: d.name.trim() } : {}),
        ...(d.description !== undefined ? { description: d.description || null } : {}),
        ...(d.status !== undefined ? { status: d.status as ProjectStatus } : {}),
        ...(d.startDate !== undefined ? { startDate: d.startDate || null } : {}),
        ...(d.deadline !== undefined ? { deadline: d.deadline || null } : {}),
      });
    } else if (kind === 'milestone') {
      const m = L.milestoneById.get(id);
      if (!m) {
        clearDraft();
        return;
      }
      if (d.title !== undefined && !d.title.trim()) throw new Error('Milestone title is required.');
      await L.p.onUpdateMilestone(m.id, {
        ...(d.title !== undefined ? { title: d.title.trim() } : {}),
        ...(d.description !== undefined ? { description: d.description || null } : {}),
        ...(d.completionCriteria !== undefined
          ? { completionCriteria: d.completionCriteria || null }
          : {}),
        ...(d.targetDate !== undefined ? { targetDate: d.targetDate || null } : {}),
      });
    } else if (kind === 'action') {
      const a = L.actionById.get(id);
      if (!a) {
        clearDraft();
        return;
      }
      if (d.title !== undefined && !d.title.trim()) throw new Error('Action title is required.');
      const durRaw = d.estimatedDurationMinutes;
      const duration =
        durRaw === undefined ? undefined : durRaw.trim() === '' ? null : Number(durRaw);
      await L.p.onUpdateAction(a.id, {
        ...(d.title !== undefined ? { title: d.title.trim() } : {}),
        ...(d.description !== undefined ? { description: d.description || null } : {}),
        ...(d.priority !== undefined ? { priority: d.priority as ActionPriority } : {}),
        ...(d.dueDate !== undefined ? { dueDate: d.dueDate || null } : {}),
        ...(d.scheduledDate !== undefined ? { scheduledDate: d.scheduledDate || null } : {}),
        ...(duration !== undefined ? { estimatedDurationMinutes: duration } : {}),
        ...(d.recurrenceRule !== undefined
          ? { recurrenceRule: d.recurrenceRule || null }
          : {}),
      });
    }

    clearDraft();
  };

  const saveKeys = async (keys: string[], silent = false) => {
    if (!keys.length) return;
    setSaving(true);
    let ok = 0;
    let failed = 0;
    for (const k of keys) {
      try {
        await saveOne(k);
        ok++;
      } catch {
        failed++;
      }
    }
    setSaving(false);
    if (silent) return;
    if (failed) {
      say(`${failed} change${failed > 1 ? 's' : ''} could not be saved.`, 'warn');
    } else if (ok > 0) {
      say(ok > 1 ? `Saved ${ok} items.` : 'Saved.');
    }
  };

  const saveAllRef = useRef<(silent?: boolean) => Promise<void>>(async () => {});
  saveAllRef.current = (silent = false) =>
    saveKeys(Object.keys(latest.current.drafts), silent);

  const dirtyKeys = Object.keys(drafts);
  const discard = (keys: string[]) =>
    setDrafts((d) => {
      const n = { ...d };
      keys.forEach((k) => delete n[k]);
      return n;
    });

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 's') {
        e.preventDefault();
        void saveAllRef.current();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  useEffect(() => {
    if (!dirtyKeys.length) return;
    const warn = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = '';
    };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [dirtyKeys.length]);

  useEffect(
    () => () => {
      const L = latest.current;
      if (
        Date.now() - mountedAt.current > 1500 &&
        L.autoSave &&
        Object.keys(L.drafts).length
      ) {
        void saveAllRef.current(true);
      }
    },
    [],
  );

  /* ───────────────────────── Entity Rendering ───────────────────────── */

  const renderActionRow = (a: Action) => {
    const done = a.status === 'COMPLETED';
    const cancelled = a.status === 'CANCELLED';
    const isSel = selection?.kind === 'action' && selection.id === a.id;
    return (
      <div
        key={a.id}
        className={`gw-card gw-card-action ${isSel ? 'selected' : ''} ${drag?.kind === 'action' && drag.id === a.id ? 'dragging' : ''}`}
        {...dragProps('action', a.id)}
      >
        <span className="gw-grip" aria-hidden>
          ⋮⋮
        </span>
        <button
          type="button"
          className={`gw-check ${done ? 'done' : ''}`}
          aria-label={done ? `Reopen ${a.title}` : `Complete ${a.title}`}
          onClick={(e) => {
            e.stopPropagation();
            void p.onUpdateActionStatus(a, done ? 'TODO' : 'COMPLETED');
          }}
        >
          {done ? '✓' : ''}
        </button>
        <button
          type="button"
          className="gw-card-main"
          onClick={() => selectItem({ kind: 'action', id: a.id })}
        >
          <span className={`gw-card-title ${done || cancelled ? 'struck' : ''}`}>
            {a.title}
          </span>
          <span className="gw-card-meta">
            <span className={`gw-pill-kind action`}>{t('Hành động', 'Action')}</span>
            {a.recurrenceRule && (
              <span className="gw-pill-recur">↻ {translateRecurrence(a.recurrenceRule, lang)}</span>
            )}
            {(a.priority === 'HIGH' || a.priority === 'URGENT') && (
              <span className={`gw-pill-prio ${a.priority.toLowerCase()}`}>
                {translateStatus(a.priority, lang)}
              </span>
            )}
            {a.dueDate && <span>{t('Hạn', 'Due')} {formatDateLabel(a.dueDate, '', lang)}</span>}
            {a.scheduledDate && <span>{t('Lịch', 'Plan')} {formatDateLabel(a.scheduledDate, '', lang)}</span>}
            {a.estimatedDurationMinutes && <span>{a.estimatedDurationMinutes}{t('p', 'm')}</span>}
            <span>{translateStatus(a.status, lang)}</span>
          </span>
        </button>
        <Kebab label={`${t('Tùy chọn cho', 'Options for')} ${a.title}`}>
          {(close) => (
            <>
              <MenuItem close={close} onClick={() => selectItem({ kind: 'action', id: a.id })}>
                {t('Sửa & chi tiết', 'Edit & details')}
              </MenuItem>
              <MenuItem
                close={close}
                onClick={() =>
                  void p.onUpdateActionStatus(a, done ? 'TODO' : 'COMPLETED')
                }
              >
                {done ? t('Mở lại cần làm', 'Reopen as to do') : t('Đánh dấu hoàn thành', 'Mark completed')}
              </MenuItem>
              <MenuItem
                close={close}
                onClick={() => setMoveDialog({ kind: 'action', item: a })}
              >
                {t('Di chuyển…', 'Move…')}
              </MenuItem>
              {(a.projectId || a.goalId) && (
                <MenuItem
                  close={close}
                  onClick={() =>
                    void moveAction(a, { projectId: null, goalId: null })
                  }
                >
                  {t('Chuyển thành việc lẻ', 'Make standalone')}
                </MenuItem>
              )}
              <MenuItem close={close} onClick={() => void p.onDuplicateAction(a)}>
                {t('Nhân bản', 'Duplicate')}
              </MenuItem>
              <div className="gw-menu-divider" />
              <MenuItem
                close={close}
                danger
                onClick={() => {
                  if (confirm(t(`Xóa công việc "${a.title}"?`, `Delete action "${a.title}"?`))) {
                    void p.onDeleteAction(a.id);
                    if (isSel) setSelection(null);
                  }
                }}
              >
                {t('Xóa', 'Delete')}
              </MenuItem>
            </>
          )}
        </Kebab>
      </div>
    );
  };

  const renderMilestoneRow = (m: Milestone) => {
    const done = m.status === 'COMPLETED';
    const isSel = selection?.kind === 'milestone' && selection.id === m.id;
    return (
      <div
        key={m.id}
        className={`gw-card gw-card-milestone ${isSel ? 'selected' : ''} ${drag?.kind === 'milestone' && drag.id === m.id ? 'dragging' : ''}`}
        {...dragProps('milestone', m.id)}
      >
        <span className="gw-grip" aria-hidden>
          ⋮⋮
        </span>
        <button
          type="button"
          className={`gw-ms-diamond ${done ? 'done' : ''}`}
          aria-label={done ? `Reopen milestone ${m.title}` : `Complete milestone ${m.title}`}
          onClick={(e) => {
            e.stopPropagation();
            void p.onToggleMilestone(m);
          }}
        >
          {done ? '◆' : '◇'}
        </button>
        <button
          type="button"
          className="gw-card-main"
          onClick={() => selectItem({ kind: 'milestone', id: m.id })}
        >
          <span className={`gw-card-title ${done ? 'struck' : ''}`}>{m.title}</span>
          <span className="gw-card-meta">
            <span className="gw-pill-kind milestone">{t('Cột mốc', 'Milestone')}</span>
            <span>{translateStatus(m.status, lang)}</span>
            {m.targetDate && <span>{t('Mốc', 'Target')} {formatDateLabel(m.targetDate, '', lang)}</span>}
            {m.completionCriteria && <span>· {m.completionCriteria}</span>}
          </span>
        </button>
        <Kebab label={`${t('Tùy chọn cho', 'Options for')} ${m.title}`}>
          {(close) => (
            <>
              <MenuItem close={close} onClick={() => selectItem({ kind: 'milestone', id: m.id })}>
                {t('Sửa & chi tiết', 'Edit & details')}
              </MenuItem>
              <MenuItem close={close} onClick={() => setMoveDialog({ kind: 'milestone', item: m })}>
                {t('Đổi mục cha…', 'Change parent…')}
              </MenuItem>
              <MenuItem close={close} onClick={() => void p.onToggleMilestone(m)}>
                {done ? t('Mở lại cột mốc', 'Reopen milestone') : t('Đánh dấu đạt', 'Mark completed')}
              </MenuItem>
              <div className="gw-menu-divider" />
              <MenuItem
                close={close}
                danger
                onClick={() => {
                  if (confirm(t(`Xóa cột mốc "${m.title}"?`, `Delete milestone "${m.title}"?`))) {
                    void p.onDeleteMilestone(m.id);
                    if (isSel) setSelection(null);
                  }
                }}
              >
                {t('Xóa', 'Delete')}
              </MenuItem>
            </>
          )}
        </Kebab>
      </div>
    );
  };

  const renderProjectCard = (pr: Project) => {
    const pActions = activeActions.filter((a) => a.projectId === pr.id);
    const pMilestones = activeMilestones.filter((m) => m.projectId === pr.id);
    const doneActions = pActions.filter((a) => a.status === 'COMPLETED').length;
    const isOpen = !collapsed.includes(pr.id);
    const isSel = selection?.kind === 'project' && selection.id === pr.id;
    const target: DropTarget = { kind: 'project', id: pr.id };

    return (
      <div key={pr.id} className="gw-branch" {...dropProps(target)}>
        <div
          className={`gw-card gw-card-project ${isSel ? 'selected' : ''} ${drag?.kind === 'project' && drag.id === pr.id ? 'dragging' : ''} ${dropClass(target)}`}
          {...dragProps('project', pr.id)}
        >
          <span className="gw-grip" aria-hidden>
            ⋮⋮
          </span>
          <button
            type="button"
            className="gw-disclosure"
            aria-label={isOpen ? `Collapse ${pr.name}` : `Expand ${pr.name}`}
            aria-expanded={isOpen}
            onClick={(e) => {
              e.stopPropagation();
              toggle(pr.id);
            }}
          >
            {isOpen ? '⌄' : '›'}
          </button>
          <span className="gw-item-icon project">▦</span>
          <button
            type="button"
            className="gw-card-main"
            onClick={() => selectItem({ kind: 'project', id: pr.id })}
          >
            <span className="gw-card-title">{pr.name}</span>
            <span className="gw-card-meta">
              <span className="gw-pill-kind project">
                {pr.goalId ? t('Dự án', 'Project') : t('Dự án độc lập', 'Independent Project')}
              </span>
              <span>{translateStatus(pr.status, lang)}</span>
              {pr.deadline && <span>{t('Hạn', 'Due')} {formatDateLabel(pr.deadline, '', lang)}</span>}
              <span>
                {doneActions}/{pActions.length} {t('việc', 'actions')}
              </span>
              {pMilestones.length > 0 && <span>{pMilestones.length} {t('cột mốc', 'milestones')}</span>}
            </span>
          </button>
          <Kebab label={`${t('Tùy chọn cho', 'Options for')} ${pr.name}`}>
            {(close) => (
              <>
                <MenuItem close={close} onClick={() => selectItem({ kind: 'project', id: pr.id })}>
                  {t('Sửa & chi tiết', 'Edit & details')}
                </MenuItem>
                <MenuItem
                  close={close}
                  onClick={() => p.onOpenCreateAction({ projectId: pr.id })}
                >
                  {t('Thêm Công việc', 'Add Action')}
                </MenuItem>
                <MenuItem
                  close={close}
                  onClick={() => p.onOpenCreateMilestone({ projectId: pr.id })}
                >
                  {t('Thêm Cột mốc', 'Add Milestone')}
                </MenuItem>
                <div className="gw-menu-divider" />
                <MenuItem close={close} onClick={() => setMoveDialog({ kind: 'project', item: pr })}>
                  {t('Chuyển sang Mục tiêu khác…', 'Move to another Goal…')}
                </MenuItem>
                {pr.goalId && (
                  <MenuItem close={close} onClick={() => void moveProject(pr, null)}>
                    {t('Tách thành dự án độc lập', 'Remove Goal association')}
                  </MenuItem>
                )}
                <MenuItem
                  close={close}
                  onClick={() =>
                    void p.onUpdateProject(pr.id, {
                      status: pr.status === 'COMPLETED' ? 'ACTIVE' : 'COMPLETED',
                    })
                  }
                >
                  {pr.status === 'COMPLETED' ? t('Mở lại Dự án', 'Reopen Project') : t('Đánh dấu hoàn thành', 'Mark Completed')}
                </MenuItem>
                <MenuItem
                  close={close}
                  onClick={() => {
                    void p.onArchiveProject(pr.id);
                    if (isSel) setSelection(null);
                  }}
                >
                  {t('Lưu trữ', 'Archive')}
                </MenuItem>
                <MenuItem
                  close={close}
                  danger
                  onClick={() => {
                    if (
                      confirm(
                        t(
                          `Xóa dự án "${pr.name}"? Các công việc bên trong sẽ chuyển thành việc lẻ, không bị mất.`,
                          `Delete project "${pr.name}"? Its actions will become standalone and will not be destroyed.`,
                        ),
                      )
                    ) {
                      void p.onDeleteProject(pr.id);
                      if (isSel) setSelection(null);
                    }
                  }}
                >
                  {t('Xóa', 'Delete')}
                </MenuItem>
              </>
            )}
          </Kebab>
        </div>

        {isOpen && (pMilestones.length > 0 || pActions.length > 0) && (
          <div className="gw-children">
            {pMilestones.map(renderMilestoneRow)}
            {pActions.map(renderActionRow)}
          </div>
        )}
      </div>
    );
  };

  const renderGoalCard = (g: Goal) => {
    const gProjects = activeProjects.filter((pr) => pr.goalId === g.id);
    const gMilestones = activeMilestones.filter((m) => m.goalId === g.id);
    const gDirectActions = activeActions.filter((a) => a.goalId === g.id);
    const allGActions = activeActions.filter(
      (a) => a.goalId === g.id || gProjects.some((pr) => pr.id === a.projectId),
    );
    const doneActions = allGActions.filter((a) => a.status === 'COMPLETED').length;
    const doneMilestones = gMilestones.filter((m) => m.status === 'COMPLETED').length;
    const isOpen = !collapsed.includes(g.id);
    const isSel = selection?.kind === 'goal' && selection.id === g.id;
    const target: DropTarget = { kind: 'goal', id: g.id };

    return (
      <section key={g.id} className="gw-goal-group" {...dropProps(target)}>
        <div
          className={`gw-card gw-card-goal ${isSel ? 'selected' : ''} ${dropClass(target)}`}
        >
          <button
            type="button"
            className="gw-disclosure"
            aria-label={isOpen ? `Collapse ${g.title}` : `Expand ${g.title}`}
            aria-expanded={isOpen}
            onClick={(e) => {
              e.stopPropagation();
              toggle(g.id);
            }}
          >
            {isOpen ? '⌄' : '›'}
          </button>
          <span className="gw-item-icon goal">◎</span>
          <button
            type="button"
            className="gw-card-main"
            onClick={() => selectItem({ kind: 'goal', id: g.id })}
          >
            <div className="gw-card-title-row">
              <span className="gw-card-title">{g.title}</span>
              <span className={`gw-tier-badge ${(g.priorityTier ?? 'TIER_1').toLowerCase()}`}>
                {translateStatus(g.priorityTier ?? 'TIER_1', lang)}
              </span>
              {g.timeAllocationWeight != null && (
                <span className="gw-weight-pill">{g.timeAllocationWeight}%</span>
              )}
              {gProjects.length === 0 && gMilestones.length === 0 && gDirectActions.length === 0 && (
                <span className="gw-weight-pill" style={{ background: 'var(--accent-amber-soft)', color: 'var(--accent-amber)' }}>
                  {t('Mới là dự định', 'Intention only')}
                </span>
              )}
            </div>
            <span className="gw-card-meta">
              <span className="gw-pill-kind goal">{t('Mục tiêu', 'Goal')}</span>
              <span>{translateStatus(g.status, lang)}</span>
              {g.category && <span>· {g.category}</span>}
              {g.targetDate && <span>· {t('Mốc', 'Target')} {formatDateLabel(g.targetDate, '', lang)}</span>}
              <span>
                · {gProjects.length} {t('dự án', 'projects')} · {doneMilestones}/{gMilestones.length} {t('cột mốc', 'milestones')} ·{' '}
                {doneActions}/{allGActions.length} {t('việc', 'actions')}
              </span>
            </span>
          </button>
          <Kebab label={`${t('Tùy chọn cho', 'Options for')} ${g.title}`}>
            {(close) => (
              <>
                <MenuItem close={close} onClick={() => selectItem({ kind: 'goal', id: g.id })}>
                  {t('Sửa & chi tiết', 'Edit & details')}
                </MenuItem>
                <MenuItem
                  close={close}
                  onClick={() => p.onOpenCreateProject({ goalId: g.id })}
                >
                  {t('Thêm Dự án', 'Add Project')}
                </MenuItem>
                <MenuItem
                  close={close}
                  onClick={() => p.onOpenCreateAction({ goalId: g.id })}
                >
                  {t('Thêm Hành động trực tiếp', 'Add direct Action')}
                </MenuItem>
                <MenuItem
                  close={close}
                  onClick={() => p.onOpenCreateMilestone({ goalId: g.id })}
                >
                  {t('Thêm Cột mốc', 'Add Milestone')}
                </MenuItem>
                {p.onBreakdownWithAI && (
                  <MenuItem close={close} onClick={() => p.onBreakdownWithAI?.(g.title)}>
                    ✦ {t('Nhờ AI rã kế hoạch', 'Break down with AI')}
                  </MenuItem>
                )}
                <div className="gw-menu-divider" />
                <MenuItem
                  close={close}
                  onClick={() => {
                    const order: GoalPriorityTier[] = [
                      'TIER_1',
                      'TIER_2',
                      'MAINTENANCE',
                      'ON_HOLD',
                      'SOMEDAY',
                    ];
                    const next = order[(order.indexOf(g.priorityTier) + 1) % order.length];
                    void p.onUpdateGoal(g.id, { priorityTier: next });
                  }}
                >
                  {t('Đổi hạng ưu tiên', 'Cycle priority tier')}
                </MenuItem>
                <MenuItem
                  close={close}
                  onClick={() =>
                    void p.onUpdateGoal(g.id, {
                      status: g.status === 'ACTIVE' ? 'ON_HOLD' : 'ACTIVE',
                    })
                  }
                >
                  {g.status === 'ACTIVE' ? t('Tạm dừng', 'Put on hold') : t('Kích hoạt lại', 'Set active')}
                </MenuItem>
                <MenuItem
                  close={close}
                  onClick={() => {
                    void p.onArchiveGoal(g.id);
                    if (isSel) setSelection(null);
                  }}
                >
                  {t('Lưu trữ', 'Archive')}
                </MenuItem>
                <MenuItem
                  close={close}
                  danger
                  onClick={() => {
                    if (
                      confirm(
                        t(
                          `Xóa mục tiêu "${g.title}"? Các dự án con sẽ trở thành dự án độc lập, không bị mất.`,
                          `Delete goal "${g.title}"? Its projects will become independent and will not be deleted.`,
                        ),
                      )
                    ) {
                      void p.onDeleteGoal(g.id);
                      if (isSel) setSelection(null);
                    }
                  }}
                >
                  {t('Xóa', 'Delete')}
                </MenuItem>
              </>
            )}
          </Kebab>
        </div>

        {isOpen && (
          <div className="gw-children">
            {gMilestones.map(renderMilestoneRow)}
            {gProjects.map(renderProjectCard)}
            {gDirectActions.map(renderActionRow)}
            {gProjects.length === 0 &&
              gMilestones.length === 0 &&
              gDirectActions.length === 0 && (
                <div className="gw-muted-note" style={{ display: 'flex', flexWrap: 'wrap', gap: 10, alignItems: 'center', justifyContent: 'space-between' }}>
                  <span>
                    {t(
                      'Mục tiêu này mới dừng ở dự định — chưa có bước hành động thực tế nào.',
                      'This Goal is still an intention — no projects or concrete actions yet.',
                    )}
                  </span>
                  <div style={{ display: 'flex', gap: 6 }}>
                    <button type="button" className="gw-chip-btn" onClick={() => p.onOpenCreateAction({ goalId: g.id })}>
                      + {t('Thêm việc đầu tiên', 'First action')}
                    </button>
                    {p.onBreakdownWithAI && (
                      <button type="button" className="gw-chip-btn" onClick={() => p.onBreakdownWithAI?.(g.title)}>
                        ✦ {t('Nhờ AI rã việc', 'AI breakdown')}
                      </button>
                    )}
                  </div>
                </div>
              )}
          </div>
        )}
      </section>
    );
  };

  /* ───────────────────────── Selected Entity & Inspector ───────────────────────── */

  const selGoal = selection?.kind === 'goal' ? goalById.get(selection.id) ?? null : null;
  const selProject =
    selection?.kind === 'project' ? projectById.get(selection.id) ?? null : null;
  const selMilestone =
    selection?.kind === 'milestone' ? milestoneById.get(selection.id) ?? null : null;
  const selAction = selection?.kind === 'action' ? actionById.get(selection.id) ?? null : null;

  const isWorkspaceEmpty =
    activeGoals.length === 0 && activeProjects.length === 0 && activeActions.length === 0;

  const showGoalsSection = filter === 'all' || filter === 'goals';
  const showIndependentSection = filter === 'all' || filter === 'independent-projects';
  const showStandaloneSection = filter === 'all' || filter === 'standalone-actions';

  const contextParent: CreationParentContext = selProject
    ? { projectId: selProject.id }
    : selGoal
      ? { goalId: selGoal.id }
      : {};

  return (
    <main className="goal-workspace">
      <header className="gw-topbar">
        <div className="gw-heading">
          <h1>{t('Cây Mục tiêu & Dự án', 'Goals & Projects')}</h1>
          <p>
            {t(
              'Kéo thả để sắp xếp linh hoạt giữa Mục tiêu lớn, Dự án độc lập, Cột mốc kiểm chứng và Công việc lẻ.',
              'Organize big outcomes, independent projects, verifiable milestones, and standalone actions with drag-and-drop.',
            )}
          </p>
        </div>

        <div className="gw-toolbar">
          <div className="gw-search-box">
            <input
              type="search"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder={t('Tìm mục tiêu, dự án, công việc…', 'Search goals, projects, actions…')}
              aria-label={t('Tìm trong không gian', 'Search workspace')}
            />
          </div>

          <div className="gw-anchor">
            <button
              type="button"
              className="gw-button primary"
              aria-haspopup="menu"
              aria-expanded={createMenuOpen}
              onClick={() => setCreateMenuOpen((o) => !o)}
            >
              ＋ {t('Tạo mới', 'Create')}
            </button>
            <Popover
              open={createMenuOpen}
              onClose={() => setCreateMenuOpen(false)}
              className="gw-create-menu"
            >
              <button
                type="button"
                onClick={() => {
                  setCreateMenuOpen(false);
                  p.onOpenCreateGoal();
                }}
              >
                <strong>◎ {t('Mục tiêu (Goal)', 'Goal')}</strong>
                <small>{t('Đích đến dài hạn hoặc kết quả quan trọng', 'A meaningful future outcome or life state')}</small>
              </button>
              <button
                type="button"
                onClick={() => {
                  setCreateMenuOpen(false);
                  p.onOpenCreateProject(contextParent);
                }}
              >
                <strong>▦ {t('Dự án (Project)', 'Project')}</strong>
                <small>{t('Gói bàn giao có hạn chót (thuộc Mục tiêu hoặc Độc lập)', 'A bounded deliverable (with or without a Goal)')}</small>
              </button>
              <button
                type="button"
                onClick={() => {
                  setCreateMenuOpen(false);
                  p.onOpenCreateAction(contextParent);
                }}
              >
                <strong>✓ {t('Hành động / Công việc', 'Action')}</strong>
                <small>{t('Bước thực thi, thói quen lặp lại hoặc việc đột xuất', 'Executable step, recurring habit, or standalone task')}</small>
              </button>
              <button
                type="button"
                disabled={!activeGoals.length && !activeProjects.length}
                onClick={() => {
                  setCreateMenuOpen(false);
                  p.onOpenCreateMilestone(contextParent);
                }}
              >
                <strong>◇ {t('Cột mốc (Milestone)', 'Milestone')}</strong>
                <small>{t('Điểm kiểm chứng hoàn thành trong Mục tiêu hoặc Dự án', 'Verifiable checkpoint inside a Goal or Project')}</small>
              </button>
            </Popover>
          </div>
        </div>
      </header>

      {/* Filter & Allocation Bar */}
      <div className="gw-filter-bar">
        <div className="gw-filter-pills" role="tablist" aria-label={t('Bộ lọc phạm vi', 'Explorer scope')}>
          {(
            [
              { id: 'all', label: t('Tất cả', 'All') },
              { id: 'goals', label: `${t('Mục tiêu', 'Goals')} (${activeGoals.length})` },
              {
                id: 'independent-projects',
                label: `${t('Dự án độc lập', 'Independent Projects')} (${activeProjects.filter((pr) => !pr.goalId).length})`,
              },
              {
                id: 'standalone-actions',
                label: `${t('Công việc lẻ', 'Standalone Actions')} (${activeActions.filter((a) => !a.projectId && !a.goalId).length})`,
              },
            ] as const
          ).map((tab) => (
            <button
              key={tab.id}
              type="button"
              role="tab"
              aria-selected={filter === tab.id}
              className={filter === tab.id ? 'on' : ''}
              onClick={() => setFilter(tab.id)}
            >
              {tab.label}
            </button>
          ))}
        </div>

        <div className="gw-panel-tools">
          {totalAllocationWeight > 0 && (
            <span
              className={`gw-alloc-summary ${totalAllocationWeight > 100 ? 'over' : ''}`}
              title={t('Tổng % phân bổ thời gian cho các Mục tiêu đang chạy', 'Sum of time allocation weights across active Goals')}
            >
              {t('Phân bổ trọng tâm', 'Focus allocation')}: {totalAllocationWeight}%
            </span>
          )}
          <button
            type="button"
            className="gw-icon-button"
            title={t('Mở rộng tất cả', 'Expand all')}
            aria-label={t('Mở rộng tất cả', 'Expand all')}
            onClick={expandAll}
          >
            ＋
          </button>
          <button
            type="button"
            className="gw-icon-button"
            title={t('Thu gọn tất cả', 'Collapse all')}
            aria-label={t('Thu gọn tất cả', 'Collapse all')}
            onClick={collapseAll}
          >
            −
          </button>
        </div>
      </div>

      <div className={`gw-layout ${selection ? 'has-selection' : 'no-selection'}`}>
        <section className="gw-explorer" aria-label="Goal Explorer">
          {drag && (
            <div className="gw-drag-hint on" role="status">
              {drag.kind === 'project'
                ? 'Drop Project on a Goal to associate it, or on Independent Projects to detach.'
                : drag.kind === 'action'
                  ? 'Drop Action on a Project, directly on a Goal, or on Standalone Actions.'
                  : 'Drop Milestone on a Goal or Project.'}
            </div>
          )}

          {isWorkspaceEmpty ? (
            <div className="gw-empty">
              <span className="gw-empty-icon">◎</span>
              <h2>Your workspace is ready</h2>
              <p>
                Start by defining something you want to achieve, a project you need to complete, or an action you need to take.
              </p>
              <div className="gw-empty-actions">
                <button
                  type="button"
                  className="gw-button primary"
                  onClick={p.onOpenCreateGoal}
                >
                  Create a Goal
                </button>
                <button
                  type="button"
                  className="gw-button"
                  onClick={() => p.onOpenCreateProject()}
                >
                  Create a Project
                </button>
                <button
                  type="button"
                  className="gw-button"
                  onClick={() => p.onOpenCreateAction()}
                >
                  Add an Action
                </button>
              </div>
              <small className="gw-empty-note">
                Not everything needs a Goal. You can create independent Projects and standalone Actions.
              </small>
            </div>
          ) : (
            <div className="gw-tree">
              {showGoalsSection && (
                <div className="gw-section-block">
                  {visibleGoals.length > 0 ? (
                    visibleGoals.map(renderGoalCard)
                  ) : (
                    <div className="gw-section-empty">
                      <p>
                        {keyword
                          ? 'No Goals match your search.'
                          : 'No Goals yet. Goals represent desired outcomes like career security or launching a startup.'}
                      </p>
                      {!keyword && (
                        <button
                          type="button"
                          className="gw-button"
                          onClick={p.onOpenCreateGoal}
                        >
                          Create a Goal
                        </button>
                      )}
                    </div>
                  )}
                </div>
              )}

              {showIndependentSection && (
                <section
                  className={`gw-section-zone ${dropClass({ kind: 'independent-projects' })}`}
                  {...dropProps({ kind: 'independent-projects' })}
                >
                  <div className="gw-zone-head">
                    <div>
                      <h3>{t('Dự án độc lập', 'Independent Projects')}</h3>
                      <small>{t('Các đầu việc bàn giao ngắn hạn không cần gắn vào Mục tiêu lớn (VD: ôn thi, sự kiện)', 'Concrete deliverables without a Goal (e.g. exams, short-term sprints)')}</small>
                    </div>
                    <button
                      type="button"
                      className="gw-chip-btn"
                      onClick={() => p.onOpenCreateProject({ goalId: null })}
                    >
                      + {t('Dự án', 'Project')}
                    </button>
                  </div>
                  {independentProjects.length > 0 ? (
                    <div className="gw-zone-list">
                      {independentProjects.map(renderProjectCard)}
                    </div>
                  ) : (
                    <p className="gw-muted-note">
                      {t('Chưa có dự án độc lập nào. Tạo mới hoặc kéo một Dự án vào đây để tách khỏi Mục tiêu.', 'No independent projects. Create one above or drag a Project here to detach it from its Goal.')}
                    </p>
                  )}
                </section>
              )}

              {showStandaloneSection && (
                <section
                  className={`gw-section-zone ${dropClass({ kind: 'standalone' })}`}
                  {...dropProps({ kind: 'standalone' })}
                >
                  <div className="gw-zone-head">
                    <div>
                      <h3>{t('Công việc lẻ & Đột xuất', 'Standalone Actions')}</h3>
                      <small>{t('Việc lặt vặt, lịch họp phát sinh hoặc nhiệm vụ đơn lẻ không thuộc Dự án hay Mục tiêu', 'Errands, sudden obligations, and quick tasks without a Project or Goal')}</small>
                    </div>
                    <span className="gw-zone-count">{standaloneActions.length}</span>
                  </div>
                  <form
                    className="gw-quick"
                    onSubmit={(e) => {
                      e.preventDefault();
                      const clean = quickTitle.trim();
                      if (!clean) return;
                      void p.onCreateStandaloneAction({ title: clean });
                      setQuickTitle('');
                    }}
                  >
                    <input
                      id="gw-quick-input"
                      value={quickTitle}
                      onChange={(e) => setQuickTitle(e.target.value)}
                      placeholder={t('Nhập nhanh một việc lẻ rồi bấm Enter…', 'Add a standalone action and press Enter…')}
                    />
                    <button
                      type="submit"
                      className="gw-button"
                      disabled={!quickTitle.trim() || p.busy}
                    >
                      {t('Thêm', 'Add')}
                    </button>
                  </form>
                  {standaloneActions.length > 0 ? (
                    <div className="gw-zone-list">
                      {standaloneActions.map(renderActionRow)}
                    </div>
                  ) : (
                    <p className="gw-muted-note">
                      {t('Chưa có việc lẻ nào. Nhập ở ô trên hoặc kéo một Công việc vào đây.', 'No standalone actions yet. Add one above or drag any Action here to detach it.')}
                    </p>
                  )}
                </section>
              )}
            </div>
          )}
        </section>

        {selection !== null && (
          <aside className="gw-inspector" aria-label="Entity inspector">
            <div className="gw-inspector-bar">
              <button
                type="button"
                className="gw-button gw-inspector-close"
                onClick={() => setSelection(null)}
              >
                ← {t('Đóng bảng chi tiết', 'Close inspector')}
              </button>
            </div>

            {selGoal && (
              <GoalEditor
                key={selGoal.id}
                goal={selGoal}
                bind={bind('goal', selGoal.id, {
                  title: selGoal.title,
                  description: selGoal.description ?? '',
                  category: selGoal.category ?? '',
                  successCriteria: selGoal.successCriteria ?? '',
                  targetDate: selGoal.targetDate ?? '',
                  status: selGoal.status,
                  priorityTier: selGoal.priorityTier,
                  timeAllocationWeight:
                    selGoal.timeAllocationWeight === null
                      ? ''
                      : String(selGoal.timeAllocationWeight),
                })}
                projects={activeProjects.filter((pr) => pr.goalId === selGoal.id)}
                milestones={activeMilestones.filter((m) => m.goalId === selGoal.id)}
                directActions={activeActions.filter((a) => a.goalId === selGoal.id)}
                allGoalActions={activeActions.filter(
                  (a) =>
                    a.goalId === selGoal.id ||
                    activeProjects.some(
                      (pr) => pr.goalId === selGoal.id && pr.id === a.projectId,
                    ),
                )}
                progress={p.progress}
                measurements={p.measurements}
                measurementHistory={p.measurementHistory}
                measurementLoadState={p.measurementLoadState}
                onRefreshMeasurements={p.onRefreshMeasurements}
                measurementFormOpen={p.measurementFormOpen}
                setMeasurementFormOpen={p.setMeasurementFormOpen}
                measurementLabel={p.measurementLabel}
                setMeasurementLabel={p.setMeasurementLabel}
                measurementType={p.measurementType}
                setMeasurementType={p.setMeasurementType}
                measurementUnit={p.measurementUnit}
                setMeasurementUnit={p.setMeasurementUnit}
                measurementTarget={p.measurementTarget}
                setMeasurementTarget={p.setMeasurementTarget}
                measurementValues={p.measurementValues}
                setMeasurementValues={p.setMeasurementValues}
                onRecordMeasurement={p.onRecordMeasurement}
                onSaveMeasurement={p.onSaveMeasurement}
                editingMeasurement={p.editingMeasurement}
                setEditingMeasurement={p.setEditingMeasurement}
                onSaveMeasurementEdit={p.onSaveMeasurementEdit}
                onSelect={selectItem}
                onAddProject={() => p.onOpenCreateProject({ goalId: selGoal.id })}
                onAddMilestone={() => p.onOpenCreateMilestone({ goalId: selGoal.id })}
                onAddAction={() => p.onOpenCreateAction({ goalId: selGoal.id })}
                onArchive={() => {
                  void p.onArchiveGoal(selGoal.id);
                  setSelection(null);
                }}
                onDelete={() => {
                  if (
                    confirm(
                      `Delete goal "${selGoal.title}"? Its projects will remain as independent projects.`,
                    )
                  ) {
                    void p.onDeleteGoal(selGoal.id);
                    setSelection(null);
                  }
                }}
                busy={p.busy || saving}
                onSave={(k) => void saveKeys([k])}
                onRevert={(k) => discard([k])}
              />
            )}

            {selProject && (
              <ProjectEditor
                key={selProject.id}
                project={selProject}
                bind={bind('project', selProject.id, {
                  name: selProject.name,
                  description: selProject.description ?? '',
                  status: selProject.status,
                  startDate: selProject.startDate ?? '',
                  deadline: selProject.deadline ?? '',
                })}
                goals={activeGoals}
                milestones={activeMilestones.filter((m) => m.projectId === selProject.id)}
                actions={activeActions.filter((a) => a.projectId === selProject.id)}
                onSelect={selectItem}
                onMoveToGoal={(goalId) => void moveProject(selProject, goalId)}
                onAddMilestone={() => p.onOpenCreateMilestone({ projectId: selProject.id })}
                onAddAction={() => p.onOpenCreateAction({ projectId: selProject.id })}
                onArchive={() => {
                  void p.onArchiveProject(selProject.id);
                  setSelection(null);
                }}
                onDelete={() => {
                  if (
                    confirm(
                      `Delete project "${selProject.name}"? Its actions will become standalone.`,
                    )
                  ) {
                    void p.onDeleteProject(selProject.id);
                    setSelection(null);
                  }
                }}
                busy={p.busy || saving}
                onSave={(k) => void saveKeys([k])}
                onRevert={(k) => discard([k])}
              />
            )}

            {selMilestone && (
              <MilestoneEditor
                key={selMilestone.id}
                milestone={selMilestone}
                bind={bind('milestone', selMilestone.id, {
                  title: selMilestone.title,
                  description: selMilestone.description ?? '',
                  completionCriteria: selMilestone.completionCriteria ?? '',
                  targetDate: selMilestone.targetDate ?? '',
                })}
                goals={activeGoals}
                projects={activeProjects}
                onSelect={selectItem}
                onMoveParent={(parent) => void moveMilestone(selMilestone, parent)}
                onToggleComplete={() => void p.onToggleMilestone(selMilestone)}
                onDelete={() => {
                  if (confirm(`Delete milestone "${selMilestone.title}"?`)) {
                    void p.onDeleteMilestone(selMilestone.id);
                    setSelection(null);
                  }
                }}
                busy={p.busy || saving}
                onSave={(k) => void saveKeys([k])}
                onRevert={(k) => discard([k])}
              />
            )}

            {selAction && (
              <ActionEditor
                key={selAction.id}
                action={selAction}
                bind={bind('action', selAction.id, {
                  title: selAction.title,
                  description: selAction.description ?? '',
                  priority: selAction.priority,
                  dueDate: selAction.dueDate ?? '',
                  scheduledDate: selAction.scheduledDate ?? '',
                  estimatedDurationMinutes:
                    selAction.estimatedDurationMinutes === null
                      ? ''
                      : String(selAction.estimatedDurationMinutes),
                  recurrenceRule: selAction.recurrenceRule ?? '',
                })}
                goals={activeGoals}
                projects={activeProjects}
                onSelect={selectItem}
                onStatus={(s) => void p.onUpdateActionStatus(selAction, s)}
                onMoveParent={(parent) => void moveAction(selAction, parent)}
                onLog={() => void p.onOpenExecution(selAction)}
                onDuplicate={() => void p.onDuplicateAction(selAction)}
                onDelete={() => {
                  if (confirm(`Delete action "${selAction.title}"?`)) {
                    void p.onDeleteAction(selAction.id);
                    setSelection(null);
                  }
                }}
                busy={p.busy || saving}
                onSave={(k) => void saveKeys([k])}
                onRevert={(k) => discard([k])}
              />
            )}
          </aside>
        )}
      </div>

      {/* Mobile-friendly Move Dialog */}
      {moveDialog && (
        <Modal
          title={`Move "${
            moveDialog.kind === 'project' ? moveDialog.item.name : moveDialog.item.title
          }"`}
          onClose={() => setMoveDialog(null)}
        >
          <div className="gw-move-sheet">
            {moveDialog.kind === 'project' && (
              <>
                <button
                  type="button"
                  className="gw-move-option"
                  onClick={() => {
                    void moveProject(moveDialog.item, null);
                    setMoveDialog(null);
                  }}
                >
                  <strong>Independent Project (No Goal)</strong>
                  <small>Keep as a standalone deliverable</small>
                </button>
                {activeGoals.map((g) => (
                  <button
                    key={g.id}
                    type="button"
                    className="gw-move-option"
                    disabled={moveDialog.item.goalId === g.id}
                    onClick={() => {
                      void moveProject(moveDialog.item, g.id);
                      setMoveDialog(null);
                    }}
                  >
                    <strong>◎ {g.title}</strong>
                    <small>{TIER_LABEL[g.priorityTier]}</small>
                  </button>
                ))}
              </>
            )}

            {moveDialog.kind === 'action' && (
              <>
                <button
                  type="button"
                  className="gw-move-option"
                  disabled={!moveDialog.item.projectId && !moveDialog.item.goalId}
                  onClick={() => {
                    void moveAction(moveDialog.item, { projectId: null, goalId: null });
                    setMoveDialog(null);
                  }}
                >
                  <strong>Standalone Action</strong>
                  <small>No Project or Goal parent</small>
                </button>
                {activeProjects.map((pr) => (
                  <button
                    key={pr.id}
                    type="button"
                    className="gw-move-option"
                    disabled={moveDialog.item.projectId === pr.id}
                    onClick={() => {
                      void moveAction(moveDialog.item, { projectId: pr.id, goalId: null });
                      setMoveDialog(null);
                    }}
                  >
                    <strong>▦ Project: {pr.name}</strong>
                    <small>
                      {pr.goalId
                        ? `Under ${goalById.get(pr.goalId)?.title ?? 'Goal'}`
                        : 'Independent Project'}
                    </small>
                  </button>
                ))}
                {activeGoals.map((g) => (
                  <button
                    key={g.id}
                    type="button"
                    className="gw-move-option"
                    disabled={moveDialog.item.goalId === g.id}
                    onClick={() => {
                      void moveAction(moveDialog.item, { projectId: null, goalId: g.id });
                      setMoveDialog(null);
                    }}
                  >
                    <strong>◎ Direct Goal Action: {g.title}</strong>
                    <small>Recurring habit or direct maintenance</small>
                  </button>
                ))}
              </>
            )}

            {moveDialog.kind === 'milestone' && (
              <>
                {activeGoals.map((g) => (
                  <button
                    key={g.id}
                    type="button"
                    className="gw-move-option"
                    disabled={moveDialog.item.goalId === g.id}
                    onClick={() => {
                      void moveMilestone(moveDialog.item, { goalId: g.id, projectId: null });
                      setMoveDialog(null);
                    }}
                  >
                    <strong>◎ Goal: {g.title}</strong>
                  </button>
                ))}
                {activeProjects.map((pr) => (
                  <button
                    key={pr.id}
                    type="button"
                    className="gw-move-option"
                    disabled={moveDialog.item.projectId === pr.id}
                    onClick={() => {
                      void moveMilestone(moveDialog.item, { projectId: pr.id, goalId: null });
                      setMoveDialog(null);
                    }}
                  >
                    <strong>▦ Project: {pr.name}</strong>
                  </button>
                ))}
              </>
            )}
          </div>
        </Modal>
      )}

      {dirtyKeys.length > 0 && (
        <div className="gw-savebar" role="region" aria-label="Unsaved changes">
          <span className="gw-savebar-dot" />
          <strong>
            {dirtyKeys.length} unsaved {dirtyKeys.length > 1 ? 'items' : 'item'}
          </strong>
          <label className="gw-savebar-auto">
            <input
              type="checkbox"
              checked={autoSave}
              onChange={(e) => setAutoSave(e.target.checked)}
            />{' '}
            Save when I leave
          </label>
          <button
            type="button"
            className="gw-button"
            onClick={() => discard(dirtyKeys)}
          >
            Discard
          </button>
          <button
            type="button"
            className="gw-button primary"
            disabled={saving}
            onClick={() => void saveKeys(dirtyKeys)}
          >
            {saving ? 'Saving…' : 'Save all'} <kbd>⌘S</kbd>
          </button>
        </div>
      )}

      {notice && (
        <div className={`gw-toast ${notice.tone}`} role="status">
          <span>{notice.text}</span>
          {notice.undo && (
            <button
              type="button"
              className="gw-toast-undo"
              onClick={() => {
                const fn = notice.undo;
                setNotice(null);
                void fn?.();
              }}
            >
              Undo
            </button>
          )}
          <button
            type="button"
            aria-label="Dismiss"
            onClick={() => setNotice(null)}
          >
            ×
          </button>
        </div>
      )}
    </main>
  );
}
