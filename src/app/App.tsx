import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type FormEvent,
} from 'react';
import { Loading } from '../components/ui/Loading';
import { Toast } from '../components/ui/Toast';
import { AuthScreen } from '../features/auth/AuthScreen';
import { DashboardHome } from '../features/dashboard/DashboardHome';
import { GoalModals, type GoalModalType } from '../features/goals/GoalModals';
import { GoalWorkspace } from '../features/goals/GoalWorkspace';
import { PlanningCalendar } from '../features/planning/PlanningCalendar';
import { ProjectFormModal } from '../features/projects/ProjectFormModal';
import { GoalReviewPage } from '../features/review/GoalReviewPage';
import { WidgetsHub } from '../features/widgets/WidgetsHub';
import { WorkspaceManager } from '../features/workspaces/WorkspaceManager';
import { useNotice } from '../hooks/useNotice';
import {
  api,
  ApiError,
  clearToken,
  getStoredToken,
  getStoredWorkspaceId,
  saveWorkspaceId,
} from '../lib/api';
import { messageOf, todayISO } from '../lib/format';
import { useI18n } from '../lib/i18n';
import type {
  Action,
  ActionPriority,
  AgentMentionable,
  Execution,
  Goal,
  Measurement,
  MeasurementRecord,
  Milestone,
  MutatedScope,
  ProgressSummary,
  Project,
  Schedule,
  UserContext,
  Workspace,
} from '../types/domain';
import { AppLayout } from './AppLayout';
import type { Page } from './navigation';

type ModalType = 'project' | GoalModalType | null;

export function App() {
  const { lang, t } = useI18n();
  const [user, setUser] = useState<UserContext | null>(null);
  const [workspace, setWorkspace] = useState<Workspace | null>(null);
  const [workspaces, setWorkspaces] = useState<Workspace[]>([]);
  const [workspaceName, setWorkspaceName] = useState('');
  const [workspaceSearch, setWorkspaceSearch] = useState('');
  const [showCreateWorkspace, setShowCreateWorkspace] = useState(false);
  const [workspaceBusy, setWorkspaceBusy] = useState(false);
  const [baseDataLoaded, setBaseDataLoaded] = useState(false);
  const [projects, setProjects] = useState<Project[]>([]);
  const [goals, setGoals] = useState<Goal[]>([]);
  const [page, setPage] = useState<Page>('workspaces');
  const [selectedProject, setSelectedProject] = useState<Project | null>(null);
  const [selectedGoal, setSelectedGoal] = useState<Goal | null>(null);
  const [milestones, setMilestones] = useState<Milestone[]>([]);
  const [actions, setActions] = useState<Action[]>([]);
  const [actionsLoaded, setActionsLoaded] = useState(false);
  const [actionsLoadError, setActionsLoadError] = useState(false);
  const [actionRefresh, setActionRefresh] = useState(0);
  const [upcomingSchedules, setUpcomingSchedules] = useState<Schedule[]>([]);
  const [schedulesLoaded, setSchedulesLoaded] = useState(false);
  const [schedulesLoadError, setSchedulesLoadError] = useState(false);
  const [scheduleRefresh, setScheduleRefresh] = useState(0);
  const [measurements, setMeasurements] = useState<Measurement[]>([]);
  const [measurementLoadState, setMeasurementLoadState] = useState<'LOADING' | 'READY' | 'ERROR'>('LOADING');
  const [measurementRefresh, setMeasurementRefresh] = useState(0);
  const [measurementHistory, setMeasurementHistory] = useState<Record<string, MeasurementRecord[]>>({});
  const [measurementFormOpen, setMeasurementFormOpen] = useState(false);
  const [measurementLabel, setMeasurementLabel] = useState('');
  const [measurementType, setMeasurementType] = useState<Measurement['valueType']>('NUMBER');
  const [measurementUnit, setMeasurementUnit] = useState('');
  const [measurementTarget, setMeasurementTarget] = useState('');
  const [measurementValues, setMeasurementValues] = useState<Record<string, string>>({});
  const [editingMeasurement, setEditingMeasurement] = useState<string | null>(null);
  const [progress, setProgress] = useState<ProgressSummary | null>(null);
  const [busy, setBusy] = useState(false);
  const [booting, setBooting] = useState(Boolean(getStoredToken()));
  const [modal, setModal] = useState<ModalType>(null);
  const [creationParent, setCreationParent] = useState<{ goalId?: string | null; projectId?: string | null }>({});
  const [executionAction, setExecutionAction] = useState<Action | null>(null);
  const [executionData, setExecutionData] = useState<Execution | null>(null);
  const [planningDate] = useState(todayISO());
  const [isAIOpen, setIsAIOpen] = useState(false);
  const [aiSeedPrompt, setAiSeedPrompt] = useState('');

  const { notice, notify, dismissNotice } = useNotice();
  const langRef = useRef(lang);
  langRef.current = lang;

  const handleError = useCallback(
    (error: unknown) => {
      if (error instanceof ApiError && error.status === 401) {
        clearToken();
        setUser(null);
        setWorkspace(null);
      }
      notify({ kind: 'error', text: messageOf(error, langRef.current) });
    },
    [notify],
  );

  const loadBase = useCallback(async () => {
    setBaseDataLoaded(false);
    let overview: Awaited<ReturnType<typeof api.workspaceOverview>>;
    try {
      overview = await api.workspaceOverview();
    } catch (error) {
      if (error instanceof ApiError && error.status === 404) {
        setWorkspace(null);
        setProjects([]);
        setGoals([]);
        return null;
      }
      throw error;
    }
    setWorkspace(overview.workspace);
    setProjects(overview.projects);
    const [nextGoals, nextActions, nextMilestones] = await Promise.all([
      api.goals(),
      api.allActions(),
      api.allMilestones(),
    ]);
    setGoals(nextGoals);
    setActions(nextActions);
    setActionsLoaded(true);
    setActionsLoadError(false);
    setMilestones(nextMilestones);
    setBaseDataLoaded(true);
    setSelectedProject((current) =>
      current ? (overview.projects.find((item) => item.id === current.id) ?? null) : null,
    );
    setSelectedGoal((current) =>
      current ? (nextGoals.find((item) => item.id === current.id) ?? null) : null,
    );
    return overview;
  }, []);

  const refreshWorkspaces = useCallback(async () => {
    const result = await api.workspaces();
    setWorkspaces(result);
    return result;
  }, []);

  const openWorkspace = useCallback(
    async (selected: Workspace) => {
      saveWorkspaceId(selected.id);
      setWorkspace(selected);
      setActionRefresh((value) => value + 1);
      setScheduleRefresh((value) => value + 1);
      setSelectedProject(null);
      setSelectedGoal(null);
      setWorkspaceBusy(true);
      try {
        await loadBase();
        setPage('home');
      } catch (error) {
        handleError(error);
      } finally {
        setWorkspaceBusy(false);
      }
    },
    [handleError, loadBase],
  );

  useEffect(() => {
    if (!getStoredToken()) {
      setBooting(false);
      return;
    }
    let active = true;
    (async () => {
      try {
        const result = await api.session();
        if (!active) return;
        setUser(result.user);
        const available = await refreshWorkspaces();
        if (!active) return;
        const selectedId = getStoredWorkspaceId();
        const restored = selectedId ? available.find((item) => item.id === selectedId) : null;
        if (restored) {
          setWorkspace(restored);
          try {
            await loadBase();
            if (active) setPage('home');
          } catch {
            if (active) setPage('workspaces');
          }
        } else {
          if (selectedId) saveWorkspaceId(null);
          setPage('workspaces');
        }
      } catch (error) {
        if (active) {
          clearToken();
          handleError(error);
        }
      } finally {
        if (active) setBooting(false);
      }
    })();
    return () => { active = false; };
  }, [handleError, loadBase, refreshWorkspaces]);

  useEffect(() => {
    if (!user || !selectedGoal) {
      setProgress(null);
      return;
    }
    let active = true;
    (async () => {
      try {
        const nextProgress = await api.progress(selectedGoal.id);
        if (active) setProgress(nextProgress);
      } catch (error) {
        if (active) handleError(error);
      }
    })();
    return () => { active = false; };
  }, [user, selectedGoal, actions, milestones, measurementHistory, handleError]);

  useEffect(() => {
    if (!user || !selectedGoal) {
      setMeasurements([]);
      setMeasurementHistory({});
      setMeasurementLoadState('READY');
      return;
    }
    let active = true;
    setMeasurements([]);
    setMeasurementLoadState('LOADING');
    (async () => {
      try {
        const next = await api.measurements(selectedGoal.id);
        const histories = await Promise.all(
          next.map(async (measurement) => [measurement.id, await api.measurementHistory(measurement.id)] as const),
        );
        if (active) {
          setMeasurements(next);
          setMeasurementHistory(Object.fromEntries(histories));
          setMeasurementLoadState('READY');
        }
      } catch (error) {
        if (active) {
          setMeasurementLoadState('ERROR');
          handleError(error);
        }
      }
    })();
    return () => { active = false; };
  }, [user, selectedGoal, measurementRefresh, handleError]);

  useEffect(() => {
    if (!user || !workspace || page === 'workspaces') return;
    let active = true;
    setSchedulesLoaded(false);
    setSchedulesLoadError(false);
    const todayDate = todayISO();
    const start = new Date(`${todayDate}T00:00:00Z`);
    start.setUTCDate(start.getUTCDate() - 1);
    const end = new Date(`${todayDate}T00:00:00Z`);
    end.setUTCDate(end.getUTCDate() + 14);
    api
      .schedules(start.toISOString().slice(0, 10), end.toISOString().slice(0, 10))
      .then((items) => {
        if (active) {
          setUpcomingSchedules(items.sort((a, b) => a.startAt.localeCompare(b.startAt)));
          setSchedulesLoaded(true);
        }
      })
      .catch((error) => {
        if (active) {
          setSchedulesLoadError(true);
          handleError(error);
        }
      });
    return () => { active = false; };
  }, [page, user, workspace, scheduleRefresh, handleError]);

  useEffect(() => {
    if (!user || !workspace || page === 'workspaces' || actionRefresh === 0) return;
    let active = true;
    api
      .allActions()
      .then((list) => {
        if (active) {
          setActions(list);
          setActionsLoaded(true);
          setActionsLoadError(false);
        }
      })
      .catch((error) => {
        if (active) {
          setActionsLoadError(true);
          handleError(error);
        }
      });
    return () => { active = false; };
  }, [page, user, workspace, actionRefresh, handleError]);

  const todayPendingCount = useMemo(() => {
    const today = todayISO();
    const open = actions.filter((a) => !a.archivedAt && a.status !== 'COMPLETED' && a.status !== 'CANCELLED');
    const overdue = open.filter((a) => a.dueDate && a.dueDate < today).length;
    const dueToday = open.filter(
      (a) => a.dueDate === today || a.scheduledDate === today || a.status === 'IN_PROGRESS',
    ).length;
    return overdue + dueToday;
  }, [actions]);

  const mentionables = useMemo<AgentMentionable[]>(() => {
    const list: AgentMentionable[] = [];
    for (const g of goals) {
      if (!g.archivedAt && g.status !== 'ARCHIVED') {
        list.push({
          entityType: 'goal',
          entityId: g.id,
          title: g.title,
          subtitle: g.targetDate ?? undefined,
        });
      }
    }
    for (const p of projects) {
      if (!p.archivedAt && p.status !== 'ARCHIVED') {
        list.push({
          entityType: 'project',
          entityId: p.id,
          title: p.name,
          subtitle: p.deadline ?? undefined,
        });
      }
    }
    for (const m of milestones) {
      list.push({
        entityType: 'milestone',
        entityId: m.id,
        title: m.title,
        subtitle: m.targetDate ?? undefined,
      });
    }
    for (const a of actions) {
      if (!a.archivedAt && a.status !== 'CANCELLED') {
        list.push({
          entityType: 'action',
          entityId: a.id,
          title: a.title,
          subtitle: a.dueDate ?? undefined,
        });
      }
    }
    return list;
  }, [goals, projects, milestones, actions]);

  const refreshMutatedScopes = useCallback(
    async (scopes?: MutatedScope[]) => {
      if (!scopes || scopes.length === 0) {
        await loadBase();
        setScheduleRefresh((v) => v + 1);
        setMeasurementRefresh((v) => v + 1);
        return;
      }
      const unique = new Set(scopes);
      const tasks: Array<Promise<void>> = [];

      if (unique.has('goals')) {
        tasks.push(
          api.goals().then((nextGoals) => {
            setGoals(nextGoals);
            setSelectedGoal((current) =>
              current ? (nextGoals.find((item) => item.id === current.id) ?? null) : null,
            );
          }),
        );
      }
      if (unique.has('projects')) {
        tasks.push(
          api.projects().then((nextProjects) => {
            setProjects(nextProjects);
            setSelectedProject((current) =>
              current ? (nextProjects.find((item) => item.id === current.id) ?? null) : null,
            );
          }),
        );
      }
      if (unique.has('milestones')) {
        tasks.push(
          api.allMilestones().then((nextMilestones) => {
            setMilestones(nextMilestones);
          }),
        );
      }
      if (unique.has('actions')) {
        tasks.push(
          api.allActions().then((nextActions) => {
            setActions(nextActions);
            setActionsLoaded(true);
            setActionsLoadError(false);
          }),
        );
      }
      if (tasks.length > 0) {
        await Promise.all(tasks);
      }
      if (unique.has('schedules')) {
        setScheduleRefresh((v) => v + 1);
      }
      if (unique.has('measurements')) {
        setMeasurementRefresh((v) => v + 1);
      }
    },
    [loadBase],
  );

  function openAIWithPrompt(prompt = '') {
    setAiSeedPrompt(prompt);
    setIsAIOpen(true);
  }

  async function authenticated(userContext: UserContext, options?: { seedDemo?: boolean }) {
    setUser(userContext);
    try {
      saveWorkspaceId(null);
      setWorkspace(null);
      if (options?.seedDemo) {
        setWorkspaceBusy(true);
        const existing = await refreshWorkspaces();
        let target = existing.find((w) => /Mẫu|Sample/i.test(w.name));
        if (!target) {
          target = await api.createDemoWorkspace(lang);
          await refreshWorkspaces();
        }
        await openWorkspace(target);
        notify({ kind: 'success', text: t('Đã mở Không gian mẫu.', 'Sample workspace ready.') });
        return;
      }
      setPage('workspaces');
      await refreshWorkspaces();
    } catch (error) {
      handleError(error);
    } finally {
      setWorkspaceBusy(false);
    }
  }

  async function createWorkspace() {
    const name = workspaceName.trim();
    if (!name) return;
    setWorkspaceBusy(true);
    try {
      const created = await api.createWorkspace(name);
      setWorkspaceName('');
      setShowCreateWorkspace(false);
      await refreshWorkspaces();
      notify({ kind: 'success', text: t(`Đã tạo "${created.name}".`, `${created.name} created.`) });
    } catch (error) {
      handleError(error);
    } finally {
      setWorkspaceBusy(false);
    }
  }

  async function createDemoWorkspaceAndOpen() {
    setWorkspaceBusy(true);
    try {
      const created = await api.createDemoWorkspace(lang);
      await refreshWorkspaces();
      await openWorkspace(created);
    } catch (error) {
      handleError(error);
    } finally {
      setWorkspaceBusy(false);
    }
  }

  async function deleteWorkspace(selected: Workspace) {
    const confirmed = window.confirm(
      t(`Xóa không gian “${selected.name}”?`, `Delete workspace “${selected.name}”?`),
    );
    if (!confirmed) return;
    setWorkspaceBusy(true);
    try {
      await api.deleteWorkspace(selected.id);
      if (getStoredWorkspaceId() === selected.id) {
        saveWorkspaceId(null);
        setWorkspace(null);
        setProjects([]);
        setGoals([]);
        setMilestones([]);
        setActions([]);
        setSelectedProject(null);
        setSelectedGoal(null);
        setUpcomingSchedules([]);
        setPage('workspaces');
      }
      await refreshWorkspaces();
      notify({ kind: 'success', text: t(`Đã xóa "${selected.name}".`, `${selected.name} deleted.`) });
    } catch (error) {
      handleError(error);
    } finally {
      setWorkspaceBusy(false);
    }
  }

  async function logout() {
    try { await api.logout(); } catch { /* ignore */ }
    clearToken();
    setUser(null);
    setWorkspace(null);
    setBaseDataLoaded(false);
    setProjects([]);
    setGoals([]);
    setMilestones([]);
    setActions([]);
    setSelectedGoal(null);
    setSelectedProject(null);
    setIsAIOpen(false);
    setPage('home');
    setWorkspaces([]);
  }

  async function submitProject(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    setBusy(true);
    try {
      const project = await api.createProject({
        name: String(data.get('name')).trim(),
        description: String(data.get('description')).trim() || undefined,
        goalId: String(data.get('goalId') || '') || null,
        startDate: String(data.get('startDate') || '') || null,
        deadline: String(data.get('deadline') || '') || null,
        status: String(data.get('status') || 'ACTIVE') as Project['status'],
      });
      await loadBase();
      setSelectedProject(project);
      setPage('goals');
      setModal(null);
      notify({ kind: 'success', text: t('Đã tạo Dự án.', 'Project created.') });
    } catch (error) {
      handleError(error);
    } finally {
      setBusy(false);
    }
  }

  async function submitGoal(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const body = {
      title: String(data.get('title')).trim(),
      description: String(data.get('description')).trim() || undefined,
      targetDate: String(data.get('targetDate')) || null,
      category: String(data.get('category')).trim() || null,
      successCriteria: String(data.get('successCriteria')).trim() || null,
      priorityTier: String(data.get('priorityTier') || 'TIER_1') as Goal['priorityTier'],
      timeAllocationWeight: String(data.get('timeAllocationWeight') || '')
        ? Number(data.get('timeAllocationWeight'))
        : null,
    };
    setBusy(true);
    try {
      const result = await api.createGoal({ ...body });
      await loadBase();
      setSelectedGoal(result);
      setModal(null);
      notify({ kind: 'success', text: t('Đã tạo Mục tiêu.', 'Goal created.') });
    } catch (error) {
      handleError(error);
    } finally {
      setBusy(false);
    }
  }

  async function submitMilestone(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const [parentType, parentId] = String(data.get('parentRef') || '').split(':');
    if (!parentType || !parentId) return;
    setBusy(true);
    try {
      const created = await api.createMilestone({
        ...(parentType === 'goal' ? { goalId: parentId } : { projectId: parentId }),
        title: String(data.get('title')).trim(),
        description: String(data.get('description')).trim() || undefined,
        completionCriteria: String(data.get('completionCriteria')).trim() || null,
        targetDate: String(data.get('targetDate')) || null,
      });
      setMilestones((items) => [...items, created]);
      setModal(null);
      notify({ kind: 'success', text: t('Đã thêm Cột mốc.', 'Milestone added.') });
    } catch (error) {
      handleError(error);
    } finally {
      setBusy(false);
    }
  }

  async function submitAction(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const parentRef = String(data.get('parentRef') || '');
    const [parentType, parentId] = parentRef.split(':');
    setBusy(true);
    try {
      await api.createAction({
        ...(parentType === 'goal' ? { goalId: parentId } : {}),
        ...(parentType === 'project' ? { projectId: parentId } : {}),
        title: String(data.get('title')).trim(),
        description: String(data.get('description')).trim() || undefined,
        priority: String(data.get('priority') || 'MEDIUM') as ActionPriority,
        dueDate: String(data.get('dueDate') || '') || null,
        scheduledDate: String(data.get('scheduledDate') || '') || null,
        estimatedDurationMinutes: Number(data.get('estimatedDurationMinutes')) || null,
        recurrenceRule: String(data.get('recurrenceRule') || '') || null,
      });
      await loadBase();
      setModal(null);
      notify({ kind: 'success', text: t('Đã thêm Công việc.', 'Action added.') });
    } catch (error) {
      handleError(error);
    } finally {
      setBusy(false);
    }
  }

  async function submitMeasurement(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!selectedGoal) return;
    let targetValue: number | string | boolean | null = null;
    if (measurementTarget.trim()) {
      targetValue =
        measurementType === 'NUMBER'
          ? Number(measurementTarget)
          : measurementType === 'BOOLEAN'
            ? measurementTarget === 'true'
            : measurementTarget;
      if (typeof targetValue === 'number' && !Number.isFinite(targetValue)) {
        notify({ kind: 'error', text: t('Nhập giá trị số hợp lệ.', 'Enter a valid number.') });
        return;
      }
    }
    setBusy(true);
    try {
      const created = await api.createMeasurement({
        goalId: selectedGoal.id,
        label: measurementLabel.trim(),
        valueType: measurementType,
        unit: measurementType === 'NUMBER' ? measurementUnit.trim() || null : null,
        targetValue: measurementTarget.trim() ? targetValue : null,
      });
      setMeasurements((items) => [...items, created]);
      setMeasurementHistory((items) => ({ ...items, [created.id]: [] }));
      setMeasurementLabel('');
      setMeasurementUnit('');
      setMeasurementTarget('');
      setMeasurementFormOpen(false);
      notify({ kind: 'success', text: t('Đã thêm Chỉ số.', 'Measurement added.') });
    } catch (error) {
      handleError(error);
    } finally {
      setBusy(false);
    }
  }

  async function recordMeasurementValue(measurement: Measurement) {
    const raw = measurementValues[measurement.id]?.trim();
    if (raw === undefined || raw === '') return;
    const value =
      measurement.valueType === 'NUMBER'
        ? Number(raw)
        : measurement.valueType === 'BOOLEAN'
          ? raw === 'true'
          : raw;
    if (typeof value === 'number' && !Number.isFinite(value)) {
      notify({ kind: 'error', text: t('Nhập số hợp lệ.', 'Enter a valid number.') });
      return;
    }
    try {
      const record = await api.recordMeasurement(measurement.id, { value });
      setMeasurementHistory((items) => ({
        ...items,
        [measurement.id]: [record, ...(items[measurement.id] ?? [])],
      }));
      setMeasurementValues((items) => ({ ...items, [measurement.id]: '' }));
      notify({ kind: 'success', text: t('Đã ghi nhận.', 'Recorded.') });
    } catch (error) {
      handleError(error);
    }
  }

  async function submitMeasurementEdit(event: FormEvent<HTMLFormElement>, measurement: Measurement) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const target = String(data.get('targetValue') ?? '').trim();
    const targetValue = target
      ? measurement.valueType === 'NUMBER'
        ? Number(target)
        : measurement.valueType === 'BOOLEAN'
          ? target === 'true'
          : target
      : null;
    if (typeof targetValue === 'number' && !Number.isFinite(targetValue)) {
      notify({ kind: 'error', text: t('Nhập số hợp lệ.', 'Enter a valid number.') });
      return;
    }
    try {
      const updated = await api.updateMeasurement(measurement.id, {
        label: String(data.get('label')).trim(),
        unit: measurement.valueType === 'NUMBER' ? String(data.get('unit') ?? '').trim() || null : null,
        targetValue,
      });
      setMeasurements((items) => items.map((item) => (item.id === updated.id ? updated : item)));
      setEditingMeasurement(null);
      notify({ kind: 'success', text: t('Đã cập nhật.', 'Updated.') });
    } catch (error) {
      handleError(error);
    }
  }

  async function openExecution(action: Action) {
    setExecutionAction(action);
    setExecutionData(null);
    setModal('execution');
    try {
      setExecutionData(await api.execution(action.id));
    } catch (error) {
      handleError(error);
    }
  }

  async function submitExecution(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!executionAction) return;
    const data = new FormData(event.currentTarget);
    const startedAt = String(data.get('actualStartedAt') || '');
    const completedAt = String(data.get('actualCompletedAt') || '');
    setBusy(true);
    try {
      await api.recordExecution(executionAction.id, {
        actualStartedAt: startedAt ? new Date(startedAt).toISOString() : null,
        actualCompletedAt: completedAt ? new Date(completedAt).toISOString() : null,
        executionNote: String(data.get('executionNote')).trim() || null,
      });
      setModal(null);
      notify({ kind: 'success', text: t('Đã lưu ghi nhận.', 'Execution saved.') });
    } catch (error) {
      handleError(error);
    } finally {
      setBusy(false);
    }
  }

  if (booting) {
    return (
      <div className="boot-screen">
        <Loading label={t('Đang tải…', 'Loading…')} />
      </div>
    );
  }

  if (!user) {
    return (
      <>
        <AuthScreen onAuthenticated={authenticated} notify={notify} />
        <Toast notice={notice} />
      </>
    );
  }

  return (
    <>
      <AppLayout
        page={page}
        setPage={setPage}
        user={user}
        workspace={workspace}
        selectedProjectName={selectedProject?.name}
        todayPendingCount={todayPendingCount}
        isAIOpen={isAIOpen}
        setIsAIOpen={setIsAIOpen}
        aiSeedPrompt={aiSeedPrompt}
        onClearAISeedPrompt={() => setAiSeedPrompt('')}
        onAIDataMutated={refreshMutatedScopes}
        mentionables={mentionables}
        screenContext={{
          page,
          selectedGoalId: selectedGoal?.id ?? null,
          selectedProjectId: selectedProject?.id ?? null,
          planningDate,
        }}
        notice={notice}
        onDismissNotice={dismissNotice}
        onLogout={() => void logout()}
        onManageWorkspaces={() => setPage('workspaces')}
      >
        {page === 'workspaces' && (
          <WorkspaceManager
            workspaces={workspaces}
            activeWorkspace={workspace}
            workspaceName={workspaceName}
            setWorkspaceName={setWorkspaceName}
            workspaceSearch={workspaceSearch}
            setWorkspaceSearch={setWorkspaceSearch}
            showCreateWorkspace={showCreateWorkspace}
            setShowCreateWorkspace={setShowCreateWorkspace}
            workspaceBusy={workspaceBusy}
            onCreateWorkspace={createWorkspace}
            onCreateDemoWorkspace={createDemoWorkspaceAndOpen}
            onOpenWorkspace={openWorkspace}
            onDeleteWorkspace={deleteWorkspace}
          />
        )}

        {page === 'home' && (
          <DashboardHome
            email={user.email}
            goals={goals}
            projects={projects}
            milestones={milestones}
            actions={actions}
            schedules={upcomingSchedules}
            baseDataLoaded={baseDataLoaded}
            actionsLoaded={actionsLoaded}
            actionsLoadError={actionsLoadError}
            schedulesLoaded={schedulesLoaded}
            schedulesLoadError={schedulesLoadError}
            onNewGoal={() => {
              setSelectedProject(null);
              setSelectedGoal(null);
              setModal('goal');
            }}
            onNewProject={() => {
              setCreationParent({});
              setModal('project');
            }}
            onQuickAddAction={async (input) => {
              const created = await api.createAction({
                title: input.title,
                priority: input.priority,
                dueDate: input.dueDate,
                scheduledDate: input.dueDate,
                estimatedDurationMinutes: input.estimatedDurationMinutes,
              });
              setActions((prev) => [created, ...prev]);
              notify({ kind: 'success', text: t('Đã thêm công việc.', 'Task added.') });
            }}
            onUpdateActionStatus={async (action, status) => {
              const updated = await api.updateActionStatus(action.id, status);
              setActions((prev) => prev.map((item) => (item.id === action.id ? updated : item)));
            }}
            onOpenGoal={(goal) => {
              setSelectedProject(null);
              setSelectedGoal(goal);
              setPage('goals');
            }}
            onOpenExecution={(action) => void openExecution(action)}
            onOpenPlanning={() => setPage('planning')}
            onOpenAI={openAIWithPrompt}
            onRetryActions={() => setActionRefresh((value) => value + 1)}
            onRetrySchedules={() => setScheduleRefresh((value) => value + 1)}
            onViewGoals={() => {
              setSelectedProject(null);
              setPage('goals');
            }}
          />
        )}

        {page === 'goals' && (
          <GoalWorkspace
            goals={goals}
            selectedGoal={selectedGoal}
            onSelectGoal={setSelectedGoal}
            projects={projects}
            selectedProject={selectedProject}
            onSelectProject={setSelectedProject}
            milestones={milestones}
            actions={actions}
            progress={progress}
            measurements={measurements}
            measurementHistory={measurementHistory}
            measurementLoadState={measurementLoadState}
            onRefreshMeasurements={() => setMeasurementRefresh((value) => value + 1)}
            measurementFormOpen={measurementFormOpen}
            setMeasurementFormOpen={setMeasurementFormOpen}
            measurementLabel={measurementLabel}
            setMeasurementLabel={setMeasurementLabel}
            measurementType={measurementType}
            setMeasurementType={setMeasurementType}
            measurementUnit={measurementUnit}
            setMeasurementUnit={setMeasurementUnit}
            measurementTarget={measurementTarget}
            setMeasurementTarget={setMeasurementTarget}
            measurementValues={measurementValues}
            setMeasurementValues={setMeasurementValues}
            onRecordMeasurement={recordMeasurementValue}
            onSaveMeasurement={submitMeasurement}
            editingMeasurement={editingMeasurement}
            setEditingMeasurement={setEditingMeasurement}
            onSaveMeasurementEdit={submitMeasurementEdit}
            onOpenCreateGoal={() => setModal('goal')}
            onOpenCreateProject={(ctx) => {
              setCreationParent(ctx ?? {});
              setModal('project');
            }}
            onOpenCreateAction={(ctx) => {
              setCreationParent(ctx ?? {});
              setModal('action');
            }}
            onOpenCreateMilestone={(ctx) => {
              setCreationParent(ctx ?? {});
              setModal('milestone');
            }}
            onCreateStandaloneAction={async ({ title }) => {
              await api.createAction({ title });
              await loadBase();
            }}
            onUpdateGoal={async (id, patch) => {
              await api.updateGoal(id, patch);
              await loadBase();
            }}
            onArchiveGoal={async (id) => {
              await api.archiveGoal(id);
              await loadBase();
            }}
            onDeleteGoal={async (id) => {
              await api.deleteGoal(id);
              await loadBase();
            }}
            onUpdateProject={async (id, patch) => {
              await api.updateProject(id, patch);
              await loadBase();
            }}
            onArchiveProject={async (id) => {
              await api.archiveProject(id);
              await loadBase();
            }}
            onDeleteProject={async (id) => {
              await api.deleteProject(id);
              await loadBase();
            }}
            onUpdateMilestone={async (id, patch) => {
              await api.updateMilestone(id, patch);
              await loadBase();
            }}
            onToggleMilestone={async (milestone) => {
              if (milestone.status === 'COMPLETED') await api.reopenMilestone(milestone.id);
              else await api.completeMilestone(milestone.id);
              await loadBase();
            }}
            onDeleteMilestone={async (id) => {
              await api.deleteMilestone(id);
              await loadBase();
            }}
            onUpdateAction={async (id, patch) => {
              const updated = await api.updateAction(id, patch);
              setActions((items) => items.map((item) => (item.id === id ? updated : item)));
            }}
            onUpdateActionStatus={async (action, status) => {
              const updated = await api.updateActionStatus(action.id, status);
              setActions((items) => items.map((item) => (item.id === action.id ? updated : item)));
            }}
            onDuplicateAction={async (action) => {
              await api.createAction({
                title: `${action.title} (${t('bản sao', 'copy')})`,
                description: action.description,
                projectId: action.projectId,
                goalId: action.goalId,
                priority: action.priority,
                dueDate: action.dueDate,
                scheduledDate: action.scheduledDate,
                estimatedDurationMinutes: action.estimatedDurationMinutes,
                recurrenceRule: action.recurrenceRule,
              });
              await loadBase();
            }}
            onDeleteAction={async (id) => {
              await api.deleteAction(id);
              await loadBase();
            }}
            onOpenExecution={openExecution}
            onBreakdownWithAI={(goalTitle) => openAIWithPrompt(goalTitle)}
            busy={busy}
          />
        )}

        {page === 'planning' && (
          <PlanningCalendar
            key={`cal-${scheduleRefresh}`}
            actions={actions}
            goals={goals}
            projects={projects}
            actionsLoaded={actionsLoaded}
            actionsLoadError={actionsLoadError}
            initialDate={planningDate}
            onRefreshActions={() => setActionRefresh((value) => value + 1)}
            onOpenGoal={(goalId) => {
              const goal = goals.find((item) => item.id === goalId);
              if (goal) {
                setSelectedGoal(goal);
                setSelectedProject(null);
              }
              setPage('goals');
            }}
            onLogExecution={(action) => void openExecution(action)}
            onOpenSmartSchedule={() => openAIWithPrompt('')}
          />
        )}

        {page === 'review' && (
          <GoalReviewPage
            goals={goals}
            projects={projects}
            initialGoalId={selectedGoal?.id ?? null}
          />
        )}

        {page === 'widgets' && (
          <WidgetsHub
            workspace={workspace}
            goals={goals}
            projects={projects}
            milestones={milestones}
            actions={actions}
            schedules={upcomingSchedules}
            onQuickAddAction={async (title) => {
              const created = await api.createAction({ title, dueDate: todayISO(), priority: 'MEDIUM' });
              setActions((prev) => [created, ...prev]);
              notify({ kind: 'success', text: t(`Đã thêm "${title}".`, `Added "${title}".`) });
            }}
            onToggleActionDone={async (action) => {
              const next = action.status === 'COMPLETED' ? 'TODO' : 'COMPLETED';
              const updated = await api.updateActionStatus(action.id, next);
              setActions((prev) => prev.map((item) => (item.id === action.id ? updated : item)));
            }}
            onRecordFocusExecution={async (actionId, minutes, note) => {
              const now = new Date();
              const started = new Date(now.getTime() - minutes * 60000);
              await api.recordExecution(actionId, {
                actualStartedAt: started.toISOString(),
                actualCompletedAt: now.toISOString(),
                actualDurationMinutes: minutes,
                executionNote: note,
              });
              notify({ kind: 'success', text: t('Đã lưu phiên tập trung.', 'Focus session saved.') });
            }}
          />
        )}
      </AppLayout>

      {modal === 'project' && (
        <ProjectFormModal
          goals={goals}
          defaultGoalId={creationParent.goalId ?? null}
          busy={busy}
          onClose={() => setModal(null)}
          onSubmit={submitProject}
        />
      )}

      <GoalModals
        modal={modal === 'project' ? null : modal}
        busy={busy}
        goals={goals}
        projects={projects}
        defaultParent={creationParent}
        executionAction={executionAction}
        executionData={executionData}
        onClose={() => setModal(null)}
        onSubmitGoal={submitGoal}
        onSubmitMilestone={submitMilestone}
        onSubmitAction={submitAction}
        onSubmitExecution={submitExecution}
      />
    </>
  );
}
