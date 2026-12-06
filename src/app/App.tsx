import {
  useCallback,
  useEffect,
  useState,
  type FormEvent,
} from 'react';
import { Button } from '../components/ui/Button';
import { Loading } from '../components/ui/Loading';
import { Toast } from '../components/ui/Toast';
import { GoalAssistantPage } from '../features/assistant/GoalAssistantPage';
import { AuthScreen } from '../features/auth/AuthScreen';
import { DashboardHome } from '../features/dashboard/DashboardHome';
import { GoalModals, type GoalModalType } from '../features/goals/GoalModals';
import { GoalWorkspace } from '../features/goals/GoalWorkspace';
import { PlanningCalendar } from '../features/planning/PlanningCalendar';
import { ProjectFormModal } from '../features/projects/ProjectFormModal';
import { ProjectsView } from '../features/projects/ProjectsView';
import { GoalReviewPage } from '../features/review/GoalReviewPage';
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
import type {
  Action,
  Execution,
  Goal,
  Measurement,
  MeasurementRecord,
  Milestone,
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
  const [availableActions, setAvailableActions] = useState<Action[]>([]);
  const [actionsLoaded, setActionsLoaded] = useState(false);
  const [actionsLoadError, setActionsLoadError] = useState(false);
  const [actionRefresh, setActionRefresh] = useState(0);
  const [upcomingSchedules, setUpcomingSchedules] = useState<Schedule[]>([]);
  const [schedulesLoaded, setSchedulesLoaded] = useState(false);
  const [schedulesLoadError, setSchedulesLoadError] = useState(false);
  const [scheduleRefresh, setScheduleRefresh] = useState(0);
  const [measurements, setMeasurements] = useState<Measurement[]>([]);
  const [measurementLoadState, setMeasurementLoadState] = useState<
    'LOADING' | 'READY' | 'ERROR'
  >('LOADING');
  const [measurementRefresh, setMeasurementRefresh] = useState(0);
  const [measurementHistory, setMeasurementHistory] = useState<
    Record<string, MeasurementRecord[]>
  >({});
  const [measurementFormOpen, setMeasurementFormOpen] = useState(false);
  const [measurementLabel, setMeasurementLabel] = useState('');
  const [measurementType, setMeasurementType] =
    useState<Measurement['valueType']>('NUMBER');
  const [measurementUnit, setMeasurementUnit] = useState('');
  const [measurementTarget, setMeasurementTarget] = useState('');
  const [measurementValues, setMeasurementValues] = useState<
    Record<string, string>
  >({});
  const [editingMeasurement, setEditingMeasurement] = useState<string | null>(
    null,
  );
  const [progress, setProgress] = useState<ProgressSummary | null>(null);
  const [busy, setBusy] = useState(false);
  const [booting, setBooting] = useState(Boolean(getStoredToken()));
  const [modal, setModal] = useState<ModalType>(null);
  const [creationParent, setCreationParent] = useState<{ goalId?: string | null; projectId?: string | null }>({});
  const [executionAction, setExecutionAction] = useState<Action | null>(null);
  const [executionData, setExecutionData] = useState<Execution | null>(null);
  const [planningDate] = useState(todayISO());

  const { notice, notify, dismissNotice } = useNotice();

  const handleError = useCallback(
    (error: unknown) => {
      if (error instanceof ApiError && error.status === 401) {
        clearToken();
        setUser(null);
        setWorkspace(null);
      }
      notify({ kind: 'error', text: messageOf(error) });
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
      api.goals(), api.allActions(), api.allMilestones(),
    ]);
    setGoals(nextGoals);
    setActions(nextActions);
    setAvailableActions(nextActions);
    setMilestones(nextMilestones);
    setBaseDataLoaded(true);
    setSelectedProject((current) =>
      current
        ? (overview.projects.find((item) => item.id === current.id) ?? null)
        : null,
    );
    setSelectedGoal((current) =>
      current
        ? (nextGoals.find((item) => item.id === current.id) ?? null)
        : null,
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
    if (!getStoredToken()) return;
    let active = true;
    (async () => {
      try {
        const result = await api.session();
        if (!active) return;
        setUser(result.user);
        setPage('workspaces');
        const available = await refreshWorkspaces();
        const selectedId = getStoredWorkspaceId();
        if (selectedId && !available.some((item) => item.id === selectedId)) {
          saveWorkspaceId(null);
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
    return () => {
      active = false;
    };
  }, [handleError, refreshWorkspaces]);

  useEffect(() => {
    if (!user || !selectedGoal) {
      setMilestones([]);
      setActions([]);
      setProgress(null);
      return;
    }
    let active = true;
    (async () => {
      try {
        const nextProgress = await api.progress(selectedGoal.id);
        if (active) {
          setProgress(nextProgress);
        }
      } catch (error) {
        if (active) handleError(error);
      }
    })();
    return () => {
      active = false;
    };
  }, [user, selectedGoal, handleError]);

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
          next.map(
            async (measurement) =>
              [
                measurement.id,
                await api.measurementHistory(measurement.id),
              ] as const,
          ),
        );
        if (active) {
          setMeasurements((current) => {
            const ids = new Set(next.map((item) => item.id));
            return [...next, ...current.filter((item) => !ids.has(item.id))];
          });
          setMeasurementHistory((current) => {
            const incoming = Object.fromEntries(histories);
            return Object.fromEntries(
              Object.entries({ ...current, ...incoming }).map(([id, entries]) => [
                id,
                [...(entries ?? []), ...(current[id] ?? []).filter(
                  (record) => !(entries ?? []).some((entry) => entry.id === record.id),
                )],
              ]),
            );
          });
          setMeasurementLoadState('READY');
        }
      } catch (error) {
        if (active) {
          setMeasurementLoadState('ERROR');
          handleError(error);
        }
      }
    })();
    return () => {
      active = false;
    };
  }, [user, selectedGoal, measurementRefresh, handleError]);

  useEffect(() => {
    if (page !== 'home' || !user) return;
    let active = true;
    setSchedulesLoaded(false);
    setSchedulesLoadError(false);
    const todayDate = todayISO();
    const end = new Date(`${todayDate}T00:00:00Z`);
    end.setUTCDate(end.getUTCDate() + 7);
    api
      .schedules(todayDate, end.toISOString().slice(0, 10))
      .then((items) => {
        if (active) {
          setUpcomingSchedules(
            items.sort((a, b) => a.startAt.localeCompare(b.startAt)),
          );
          setSchedulesLoaded(true);
        }
      })
      .catch((error) => {
        if (active) {
          setSchedulesLoadError(true);
          handleError(error);
        }
      });
    return () => {
      active = false;
    };
  }, [page, user, scheduleRefresh, handleError]);

  useEffect(() => {
    if (!['planning', 'home', 'goals'].includes(page) || !user) {
      setAvailableActions([]);
      setActionsLoaded(false);
      setActionsLoadError(false);
      return;
    }
    let active = true;
    setActionsLoaded(false);
    setActionsLoadError(false);
    api.allActions()
      .then((list) => {
        if (active) {
          setAvailableActions(list);
          setActions(list);
          setActionsLoaded(true);
        }
      })
      .catch((error) => {
        if (active) {
          setAvailableActions([]);
          setActionsLoadError(true);
          handleError(error);
        }
      });
    return () => {
      active = false;
    };
  }, [page, user, actionRefresh, handleError]);

  const displayedGoals = goals;
  const nextAction =
    availableActions.find((action) => action.status === 'IN_PROGRESS') ??
    availableActions.find((action) => action.status === 'TODO');
  const nextSchedule = upcomingSchedules[0] ?? null;

  async function authenticated(userContext: UserContext) {
    setUser(userContext);
    try {
      saveWorkspaceId(null);
      setWorkspace(null);
      setPage('workspaces');
      await refreshWorkspaces();
      notify({
        kind: 'success',
        text: 'You’re signed in. Choose a workspace or create one to get started.',
      });
    } catch (error) {
      handleError(error);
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
      const updated = await refreshWorkspaces();
      setWorkspaces(updated);
      notify({ kind: 'success', text: `${created.name} created.` });
    } catch (error) {
      handleError(error);
    } finally {
      setWorkspaceBusy(false);
    }
  }

  async function deleteWorkspace(selected: Workspace) {
    const confirmed = window.confirm(
      `Delete “${selected.name}” and all of its Projects, Goals, Actions, schedules, and measurements? This cannot be undone.`,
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
        setSelectedProject(null);
        setSelectedGoal(null);
        setAvailableActions([]);
        setUpcomingSchedules([]);
        setPage('workspaces');
      }
      await refreshWorkspaces();
      notify({ kind: 'success', text: `${selected.name} deleted.` });
    } catch (error) {
      handleError(error);
    } finally {
      setWorkspaceBusy(false);
    }
  }

  async function logout() {
    try {
      await api.logout();
    } catch {
      /* Local token disposal still completes sign out. */
    }
    clearToken();
    setUser(null);
    setWorkspace(null);
    setBaseDataLoaded(false);
    setProjects([]);
    setGoals([]);
    setSelectedGoal(null);
    setSelectedProject(null);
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
      notify({ kind: 'success', text: 'Project created.' });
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
      notify({
        kind: 'success',
        text: 'Goal created.',
      });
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
      notify({ kind: 'success', text: 'Milestone added.' });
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
        priority: String(data.get('priority') || 'MEDIUM') as Action['priority'],
        dueDate: String(data.get('dueDate') || '') || null,
        scheduledDate: String(data.get('scheduledDate') || '') || null,
        estimatedDurationMinutes: Number(data.get('estimatedDurationMinutes')) || null,
        recurrenceRule: String(data.get('recurrenceRule') || '') || null,
      });
      await loadBase();
      setModal(null);
      notify({ kind: 'success', text: 'Action added.' });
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
        notify({ kind: 'error', text: 'Enter a valid numeric target.' });
        return;
      }
    }
    setBusy(true);
    try {
      const created = await api.createMeasurement({
        goalId: selectedGoal.id,
        label: measurementLabel.trim(),
        valueType: measurementType,
        unit:
          measurementType === 'NUMBER' ? measurementUnit.trim() || null : null,
        targetValue: measurementTarget.trim() ? targetValue : null,
      });
      setMeasurements((items) => [...items, created]);
      setMeasurementHistory((items) => ({ ...items, [created.id]: [] }));
      setMeasurementLabel('');
      setMeasurementUnit('');
      setMeasurementTarget('');
      setMeasurementFormOpen(false);
      notify({ kind: 'success', text: 'Measurement added.' });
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
      notify({ kind: 'error', text: 'Enter a valid number.' });
      return;
    }
    try {
      const record = await api.recordMeasurement(measurement.id, { value });
      setMeasurementHistory((items) => ({
        ...items,
        [measurement.id]: [record, ...(items[measurement.id] ?? [])],
      }));
      setMeasurementValues((items) => ({ ...items, [measurement.id]: '' }));
      notify({ kind: 'success', text: 'Value recorded.' });
    } catch (error) {
      handleError(error);
    }
  }

  async function submitMeasurementEdit(
    event: FormEvent<HTMLFormElement>,
    measurement: Measurement,
  ) {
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
      notify({ kind: 'error', text: 'Enter a valid numeric target.' });
      return;
    }
    try {
      const updated = await api.updateMeasurement(measurement.id, {
        label: String(data.get('label')).trim(),
        unit:
          measurement.valueType === 'NUMBER'
            ? String(data.get('unit') ?? '').trim() || null
            : null,
        targetValue,
      });
      setMeasurements((items) =>
        items.map((item) => (item.id === updated.id ? updated : item)),
      );
      setEditingMeasurement(null);
      notify({ kind: 'success', text: 'Measurement updated.' });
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
        actualCompletedAt: completedAt
          ? new Date(completedAt).toISOString()
          : null,
        executionNote: String(data.get('executionNote')).trim() || null,
      });
      setModal(null);
      notify({ kind: 'success', text: 'Execution details saved.' });
    } catch (error) {
      handleError(error);
    } finally {
      setBusy(false);
    }
  }

  if (booting) {
    return (
      <div className="boot-screen">
        <Loading label="Restoring your session" />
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

  const headingActions =
    page === 'projects' ? (
      <Button onClick={() => setModal('project')}>
        <span>＋</span> New project
      </Button>
    ) : page === 'assistant' ? (
      <Button variant="secondary" onClick={() => setPage('goals')}>
        Continue manually
      </Button>
    ) : null;

  return (
    <>
      <AppLayout
        page={page}
        setPage={setPage}
        user={user}
        workspace={workspace}
        selectedProjectName={selectedProject?.name}
        headingActions={headingActions}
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
            onOpenWorkspace={openWorkspace}
            onDeleteWorkspace={deleteWorkspace}
          />
        )}

        {page === 'assistant' && (
          <GoalAssistantPage
            onApplied={async () => {
              await loadBase();
              setPage('goals');
              notify({
                kind: 'success',
                text: 'Approved goal structure added to your workspace.',
              });
            }}
            onManual={() => setPage('goals')}
          />
        )}

        {page === 'review' && (
          <GoalReviewPage
            goals={goals}
            projects={projects}
            initialGoalId={selectedGoal?.id ?? null}
          />
        )}

        {page === 'home' && (
          <DashboardHome
            email={user.email}
            goals={goals}
            projects={projects}
            actions={availableActions}
            nextAction={nextAction}
            nextSchedule={nextSchedule}
            baseDataLoaded={baseDataLoaded}
            actionsLoaded={actionsLoaded}
            actionsLoadError={actionsLoadError}
            schedulesLoaded={schedulesLoaded}
            schedulesLoadError={schedulesLoadError}
            onNewGoal={() => {
              setSelectedProject(null);
              setSelectedGoal(null);
              setPage('goals');
              setModal('goal');
            }}
            onNewProject={() => { setCreationParent({}); setModal('project'); }}
            onOpenGoal={(goal) => {
              setSelectedProject(
              null,
              );
              setSelectedGoal(goal);
              setPage('goals');
            }}
            onOpenProject={(project) => {
              setSelectedProject(project);
              setSelectedGoal(null);
              setPage('goals');
            }}
            onOpenExecution={(action) => {
              void openExecution(action);
            }}
            onOpenPlanning={() => setPage('planning')}
            onRetryActions={() => setActionRefresh((value) => value + 1)}
            onRetrySchedules={() => setScheduleRefresh((value) => value + 1)}
            onViewGoals={() => {
              setSelectedProject(null);
              setPage('goals');
            }}
            onViewProjects={() => setPage('projects')}
          />
        )}

        {page === 'projects' && (
          <ProjectsView
            projects={projects}
            goals={goals}
            onOpenProject={(project) => {
              setSelectedProject(project);
              setSelectedGoal(null);
              setPage('goals');
            }}
            onNewProject={() => { setCreationParent({}); setModal('project'); }}
          />
        )}

        {page === 'goals' && (
          <GoalWorkspace
            goals={displayedGoals}
            selectedGoal={selectedGoal}
            onSelectGoal={setSelectedGoal}
            projects={projects}
            selectedProject={selectedProject}
            onSelectProject={(project) => {
              setSelectedProject(project);
            }}
            milestones={milestones}
            actions={actions}
            progress={progress}
            measurements={measurements}
            measurementHistory={measurementHistory}
            measurementLoadState={measurementLoadState}
            onRefreshMeasurements={() =>
              setMeasurementRefresh((value) => value + 1)
            }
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
            onOpenCreateProject={(ctx) => { setCreationParent(ctx ?? {}); setModal('project'); }}
            onOpenCreateAction={(ctx) => { setCreationParent(ctx ?? {}); setModal('action'); }}
            onOpenCreateMilestone={(ctx) => { setCreationParent(ctx ?? {}); setModal('milestone'); }}
            onCreateStandaloneAction={async ({ title }) => { await api.createAction({ title }); await loadBase(); }}
            onUpdateGoal={async (id, patch) => { await api.updateGoal(id, patch); await loadBase(); }}
            onArchiveGoal={async (id) => { await api.archiveGoal(id); await loadBase(); }}
            onDeleteGoal={async (id) => { await api.deleteGoal(id); await loadBase(); }}
            onUpdateProject={async (id, patch) => { await api.updateProject(id, patch); await loadBase(); }}
            onArchiveProject={async (id) => { await api.archiveProject(id); await loadBase(); }}
            onDeleteProject={async (id) => { await api.deleteProject(id); await loadBase(); }}
            onUpdateMilestone={async (id, patch) => { await api.updateMilestone(id, patch); await loadBase(); }}
            onToggleMilestone={async (milestone) => { if (milestone.status === 'COMPLETED') await api.reopenMilestone(milestone.id); else await api.completeMilestone(milestone.id); await loadBase(); }}
            onDeleteMilestone={async (id) => { await api.deleteMilestone(id); await loadBase(); }}
            onUpdateAction={async (id, patch) => { const updated = await api.updateAction(id, patch); setActions((items) => items.map((item) => item.id === id ? updated : item)); setAvailableActions((items) => items.map((item) => item.id === id ? updated : item)); }}
            onUpdateActionStatus={async (action, status) => { const updated = await api.updateActionStatus(action.id, status); setActions((items) => items.map((item) => item.id === action.id ? updated : item)); setAvailableActions((items) => items.map((item) => item.id === action.id ? updated : item)); }}
            onDuplicateAction={async (action) => { await api.createAction({ title: `${action.title} (copy)`, description: action.description, projectId: action.projectId, goalId: action.goalId, priority: action.priority, dueDate: action.dueDate, scheduledDate: action.scheduledDate, estimatedDurationMinutes: action.estimatedDurationMinutes, recurrenceRule: action.recurrenceRule }); await loadBase(); }}
            onDeleteAction={async (id) => { await api.deleteAction(id); await loadBase(); }}
            onOpenExecution={openExecution}
            busy={busy}
          />
        )}

        {page === 'planning' && (
          <PlanningCalendar
            actions={availableActions}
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
          />
        )}
      </AppLayout>

      {modal === 'project' && (
        <ProjectFormModal
          goals={goals}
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
