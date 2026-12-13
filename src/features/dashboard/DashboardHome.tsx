import { useMemo, useState, type FormEvent } from 'react';
import { Button } from '../../components/ui/Button';
import {
  IconCalendar,
  IconCheck,
  IconPlus,
  IconSparkles,
  IconTarget,
} from '../../components/ui/Icons';
import { formatDateLabel, formatMinutes, todayISO } from '../../lib/format';
import { translateStatus, useI18n } from '../../lib/i18n';
import type {
  Action,
  ActionPriority,
  ActionStatus,
  Goal,
  Milestone,
  Project,
  Schedule,
} from '../../types/domain';
import { ProactiveBanner } from '../assistant/ProactiveBanner';
import './dashboard-home.css';

interface DashboardHomeProps {
  email: string | null;
  goals: Goal[];
  projects: Project[];
  milestones: Milestone[];
  actions: Action[];
  schedules: Schedule[];
  baseDataLoaded: boolean;
  actionsLoaded: boolean;
  actionsLoadError: boolean;
  schedulesLoaded: boolean;
  schedulesLoadError: boolean;
  onNewGoal: () => void;
  onNewProject: () => void;
  onQuickAddAction: (input: {
    title: string;
    priority: ActionPriority;
    dueDate: string;
    estimatedDurationMinutes: number | null;
  }) => Promise<void>;
  onUpdateActionStatus: (action: Action, status: ActionStatus) => Promise<void>;
  onOpenGoal: (goal: Goal) => void;
  onOpenExecution: (action: Action) => void;
  onOpenPlanning: () => void;
  onOpenAI: (prompt?: string) => void;
  onRetryActions: () => void;
  onRetrySchedules: () => void;
  onViewGoals: () => void;
}

function localDateOf(iso: string): string {
  const d = new Date(iso);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

function formatTimeRange(startAt: string, endAt: string): string {
  const fmt = (v: string) => {
    const d = new Date(v);
    return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
  };
  return `${fmt(startAt)}–${fmt(endAt)}`;
}

export function DashboardHome({
  email,
  goals,
  projects,
  milestones,
  actions,
  schedules,
  baseDataLoaded,
  actionsLoaded,
  actionsLoadError,
  schedulesLoaded,
  schedulesLoadError,
  onNewGoal,
  onNewProject,
  onQuickAddAction,
  onUpdateActionStatus,
  onOpenGoal,
  onOpenExecution,
  onOpenPlanning,
  onOpenAI,
  onRetryActions,
  onRetrySchedules,
  onViewGoals,
}: DashboardHomeProps) {
  const { lang, t } = useI18n();
  const today = todayISO();

  const [quickTitle, setQuickTitle] = useState('');
  const [quickPriority, setQuickPriority] = useState<ActionPriority>('MEDIUM');
  const [quickDuration, setQuickDuration] = useState('30');
  const [quickBusy, setQuickBusy] = useState(false);
  const [updatingId, setUpdatingId] = useState<string | null>(null);

  const greeting = useMemo(() => {
    const hour = new Date().getHours();
    if (hour < 12) return t('Chào buổi sáng', 'Good morning');
    if (hour < 18) return t('Chào buổi chiều', 'Good afternoon');
    return t('Chào buổi tối', 'Good evening');
  }, [t]);

  const activeGoals = useMemo(
    () => goals.filter((g) => !g.archivedAt && g.status !== 'ARCHIVED'),
    [goals],
  );
  const activeProjects = useMemo(
    () => projects.filter((p) => !p.archivedAt && p.status !== 'ARCHIVED'),
    [projects],
  );
  const activeActions = useMemo(
    () => actions.filter((a) => !a.archivedAt && a.status !== 'CANCELLED'),
    [actions],
  );

  const goalMap = useMemo(() => new Map(goals.map((g) => [g.id, g])), [goals]);
  const projectMap = useMemo(() => new Map(projects.map((p) => [p.id, p])), [projects]);
  const actionMap = useMemo(() => new Map(actions.map((a) => [a.id, a])), [actions]);

  const todaySchedules = useMemo(
    () =>
      schedules
        .filter((s) => localDateOf(s.startAt) === today)
        .sort((a, b) => a.startAt.localeCompare(b.startAt)),
    [schedules, today],
  );

  const todayScheduledActionIds = useMemo(
    () => new Set(todaySchedules.map((s) => s.actionId)),
    [todaySchedules],
  );

  const { overdueActions, todayPriorityActions, completedTodayActions } = useMemo(() => {
    const overdue: Action[] = [];
    const focus: Action[] = [];
    const doneToday: Action[] = [];

    for (const a of activeActions) {
      if (a.status === 'COMPLETED') {
        if (a.completedAt && localDateOf(a.completedAt) === today) {
          doneToday.push(a);
        }
        continue;
      }
      if (a.dueDate && a.dueDate < today) {
        overdue.push(a);
      } else if (
        a.status === 'IN_PROGRESS' ||
        a.dueDate === today ||
        a.scheduledDate === today ||
        todayScheduledActionIds.has(a.id) ||
        (a.priority === 'URGENT' &&
          (!a.dueDate || a.dueDate <= today) &&
          (!a.scheduledDate || a.scheduledDate <= today))
      ) {
        focus.push(a);
      }
    }

    if (focus.length === 0 && overdue.length === 0) {
      const fallback = activeActions
        .filter((a) => a.status !== 'COMPLETED')
        .slice(0, 5);
      focus.push(...fallback);
    }

    const weight: Record<string, number> = { URGENT: 4, HIGH: 3, MEDIUM: 2, LOW: 1 };
    focus.sort((a, b) => {
      if (a.status === 'IN_PROGRESS' && b.status !== 'IN_PROGRESS') return -1;
      if (b.status === 'IN_PROGRESS' && a.status !== 'IN_PROGRESS') return 1;
      return (weight[b.priority] ?? 0) - (weight[a.priority] ?? 0);
    });

    return { overdueActions: overdue, todayPriorityActions: focus, completedTodayActions: doneToday };
  }, [activeActions, today, todayScheduledActionIds]);

  const totalCompleted = activeActions.filter((a) => a.status === 'COMPLETED').length;
  const totalOpen = activeActions.filter((a) => a.status !== 'COMPLETED').length;

  const todayCapacity = 360;
  const todayScheduledMinutes = todaySchedules.reduce((sum, s) => {
    const diff = (Date.parse(s.endAt) - Date.parse(s.startAt)) / 60000;
    return sum + (Number.isFinite(diff) && diff > 0 ? Math.round(diff) : 0);
  }, 0);
  const unscheduledDueMinutes = [...overdueActions, ...todayPriorityActions]
    .filter((a) => !todayScheduledActionIds.has(a.id))
    .reduce((sum, a) => sum + (a.estimatedDurationMinutes ?? 30), 0);
  const totalTodayMinutes = todayScheduledMinutes + unscheduledDueMinutes;
  const loadPct = Math.round((totalTodayMinutes / todayCapacity) * 100);
  const loadTone = loadPct > 95 ? 'overloaded' : loadPct >= 75 ? 'tight' : 'healthy';

  async function handleQuickAdd(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const trimmed = quickTitle.trim();
    if (!trimmed) return;
    setQuickBusy(true);
    try {
      await onQuickAddAction({
        title: trimmed,
        priority: quickPriority,
        dueDate: today,
        estimatedDurationMinutes: Number(quickDuration) || 30,
      });
      setQuickTitle('');
    } finally {
      setQuickBusy(false);
    }
  }

  async function toggleDone(action: Action) {
    setUpdatingId(action.id);
    try {
      await onUpdateActionStatus(
        action,
        action.status === 'COMPLETED' ? 'TODO' : 'COMPLETED',
      );
    } finally {
      setUpdatingId(null);
    }
  }

  async function toggleInProgress(action: Action) {
    setUpdatingId(action.id);
    try {
      await onUpdateActionStatus(
        action,
        action.status === 'IN_PROGRESS' ? 'TODO' : 'IN_PROGRESS',
      );
    } finally {
      setUpdatingId(null);
    }
  }

  function renderActionRow(action: Action, isOverdue = false) {
    const project = action.projectId ? projectMap.get(action.projectId) : null;
    const goal = action.goalId
      ? goalMap.get(action.goalId)
      : project?.goalId
        ? goalMap.get(project.goalId)
        : null;
    const contextLabel = project?.name ?? goal?.title ?? t('Việc lẻ', 'Standalone');
    const isDone = action.status === 'COMPLETED';
    const priorityClass =
      action.priority === 'URGENT'
        ? 'today-pill--urgent'
        : action.priority === 'HIGH'
          ? 'today-pill--high'
          : '';

    return (
      <div
        key={action.id}
        className={`today-task ${isOverdue ? 'today-task--overdue' : ''} ${isDone ? 'today-task--done' : ''}`}
      >
        <button
          type="button"
          className={`today-task__check ${isDone ? 'today-task__check--done' : ''}`}
          disabled={updatingId === action.id}
          aria-label={
            isDone
              ? t(`Mở lại: ${action.title}`, `Reopen ${action.title}`)
              : t(`Hoàn thành: ${action.title}`, `Complete ${action.title}`)
          }
          onClick={() => void toggleDone(action)}
        >
          {isDone ? <IconCheck size={13} /> : null}
        </button>

        <div className="today-task__body">
          <span className="today-task__title">{action.title}</span>
          <div className="today-task__meta">
            <span className={`today-pill ${priorityClass}`}>
              {translateStatus(action.priority, lang)}
            </span>
            <span>{contextLabel}</span>
            {action.estimatedDurationMinutes ? (
              <span>· {formatMinutes(action.estimatedDurationMinutes, lang)}</span>
            ) : null}
            {action.dueDate ? (
              <span>· {formatDateLabel(action.dueDate, '', lang)}</span>
            ) : null}
            {action.status === 'IN_PROGRESS' && (
              <span className="today-pill">{t('Đang làm', 'In progress')}</span>
            )}
          </div>
        </div>

        <div className="today-task__actions">
          {!isDone && (
            <button
              type="button"
              className="today-mini-btn"
              disabled={updatingId === action.id}
              onClick={() => void toggleInProgress(action)}
            >
              {action.status === 'IN_PROGRESS'
                ? t('Dừng', 'Pause')
                : t('Làm', 'Start')}
            </button>
          )}
          <button
            type="button"
            className="today-mini-btn"
            onClick={() => onOpenExecution(action)}
          >
            {t('Ghi', 'Log')}
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="today-hub">
      <section className="today-hero">
        <div className="today-hero__main">
          <h2>
            {greeting}
            {email ? `, ${email.split('@')[0]}` : ''}
          </h2>
          <div className={`today-capacity-pill today-capacity-pill--${loadTone}`}>
            <span className="today-capacity-dot" />
            <span>
              {loadPct}% · {formatMinutes(totalTodayMinutes, lang)} / {formatMinutes(todayCapacity, lang)}
            </span>
          </div>
        </div>

        <div className="today-hero__actions">
          <Button type="button" variant="secondary" onClick={onNewGoal}>
            <IconPlus size={14} /> {t('Mục tiêu', 'Goal')}
          </Button>
          <Button type="button" variant="secondary" onClick={onNewProject}>
            <IconPlus size={14} /> {t('Dự án', 'Project')}
          </Button>
          <Button
            type="button"
            onClick={() =>
              onOpenAI(
                overdueActions.length > 0
                  ? t('Dời các việc quá hạn sang khung giờ trống tuần này', 'Reschedule my overdue tasks into open slots this week')
                  : undefined,
              )
            }
          >
            <IconSparkles size={14} /> {t('Trợ lý AI', 'AI Assistant')}
          </Button>
        </div>
      </section>

      <ProactiveBanner onOpenAI={onOpenAI} />

      <form className="today-quick-capture" onSubmit={(e) => void handleQuickAdd(e)}>
        <input
          type="text"
          value={quickTitle}
          onChange={(e) => setQuickTitle(e.target.value)}
          placeholder={t('Thêm việc nhanh cho hôm nay…', 'Quick-add a task for today…')}
          aria-label={t('Thêm nhanh công việc hôm nay', 'Quick add today task')}
          maxLength={160}
        />
        <select
          value={quickPriority}
          onChange={(e) => setQuickPriority(e.target.value as ActionPriority)}
          aria-label={t('Mức ưu tiên', 'Priority')}
        >
          <option value="URGENT">{t('Khẩn cấp', 'Urgent')}</option>
          <option value="HIGH">{t('Cao', 'High')}</option>
          <option value="MEDIUM">{t('Trung bình', 'Medium')}</option>
          <option value="LOW">{t('Thấp', 'Low')}</option>
        </select>
        <select
          value={quickDuration}
          onChange={(e) => setQuickDuration(e.target.value)}
          aria-label={t('Thời lượng', 'Duration')}
        >
          <option value="15">15{t('p', 'm')}</option>
          <option value="30">30{t('p', 'm')}</option>
          <option value="45">45{t('p', 'm')}</option>
          <option value="60">60{t('p', 'm')}</option>
          <option value="90">90{t('p', 'm')}</option>
        </select>
        <Button type="submit" disabled={quickBusy || !quickTitle.trim()}>
          <IconPlus size={14} /> {quickBusy ? '…' : t('Thêm', 'Add')}
        </Button>
      </form>

      <section className="today-stats">
        <article className={`today-stat ${overdueActions.length > 0 ? 'today-stat--warn' : ''}`}>
          <span className="today-stat__label">{t('Quá hạn', 'Overdue')}</span>
          <strong>{actionsLoaded ? overdueActions.length : '—'}</strong>
        </article>
        <article className="today-stat">
          <span className="today-stat__label">{t('Đang mở', 'Open')}</span>
          <strong>{actionsLoaded ? totalOpen : '—'}</strong>
        </article>
        <article className="today-stat">
          <span className="today-stat__label">{t('Hoàn thành', 'Completed')}</span>
          <strong>{actionsLoaded ? totalCompleted : '—'}</strong>
        </article>
        <article className="today-stat">
          <span className="today-stat__label">{t('Mục tiêu · Dự án', 'Goals · Projects')}</span>
          <strong>
            {baseDataLoaded ? `${activeGoals.length} · ${activeProjects.length}` : '—'}
          </strong>
        </article>
      </section>

      <div className="today-grid">
        <section className="panel">
          <div className="today-section-head">
            <h3>{t('Việc cần làm hôm nay', 'Today’s focus')}</h3>
            {overdueActions.length > 0 && (
              <button
                type="button"
                className="text-link"
                onClick={() =>
                  onOpenAI(t('Dời các việc quá hạn sang khung giờ trống tuần này', 'Reschedule my overdue tasks'))
                }
              >
                {t('Dời việc quá hạn', 'Reschedule overdue')}
              </button>
            )}
          </div>

          {actionsLoadError ? (
            <div className="inline-error">
              {t('Không tải được công việc.', 'Could not load actions.')}{' '}
              <button type="button" className="text-link" onClick={onRetryActions}>
                {t('Thử lại', 'Try again')}
              </button>
            </div>
          ) : !actionsLoaded ? (
            <p className="empty-line">{t('Đang tải…', 'Loading…')}</p>
          ) : (
            <div className="today-task-group">
              {overdueActions.length > 0 && (
                <>
                  <div className="today-group-label today-group-label--overdue">
                    <span>{t(`Quá hạn (${overdueActions.length})`, `Overdue (${overdueActions.length})`)}</span>
                  </div>
                  {overdueActions.map((a) => renderActionRow(a, true))}
                </>
              )}

              {todayPriorityActions.length > 0 ? (
                <>
                  <div className="today-group-label">
                    <span>
                      {t(
                        `Hôm nay (${todayPriorityActions.length})`,
                        `Focus (${todayPriorityActions.length})`,
                      )}
                    </span>
                  </div>
                  {todayPriorityActions.map((a) => renderActionRow(a))}
                </>
              ) : overdueActions.length === 0 ? (
                <div className="empty-state">
                  <span className="empty-state__icon">
                    <IconCheck size={20} />
                  </span>
                  <h3>{t('Chưa có việc nào hôm nay', 'Clear schedule today')}</h3>
                  <Button type="button" variant="secondary" onClick={() => onOpenAI()}>
                    <IconSparkles size={14} /> {t('Lên kế hoạch cùng AI', 'Plan with AI')}
                  </Button>
                </div>
              ) : null}

              {completedTodayActions.length > 0 && (
                <>
                  <div className="today-group-label">
                    <span>
                      {t(
                        `Đã xong (${completedTodayActions.length})`,
                        `Done (${completedTodayActions.length})`,
                      )}
                    </span>
                  </div>
                  {completedTodayActions.map((a) => renderActionRow(a))}
                </>
              )}
            </div>
          )}
        </section>

        <div className="today-column">
          <section className="panel">
            <div className="today-section-head">
              <h3>{t('Lịch hôm nay', 'Schedule')}</h3>
              <button type="button" className="text-link" onClick={onOpenPlanning}>
                {t('Lịch trình', 'Calendar')} →
              </button>
            </div>

            {schedulesLoadError ? (
              <div className="inline-error">
                {t('Không tải được lịch.', 'Could not load schedule.')}{' '}
                <button type="button" className="text-link" onClick={onRetrySchedules}>
                  {t('Thử lại', 'Try again')}
                </button>
              </div>
            ) : !schedulesLoaded ? (
              <p className="empty-line">{t('Đang tải…', 'Loading…')}</p>
            ) : todaySchedules.length > 0 ? (
              <div className="today-timeline">
                {todaySchedules.map((s) => {
                  const act = actionMap.get(s.actionId);
                  const proj = act?.projectId ? projectMap.get(act.projectId) : null;
                  const goal = act?.goalId
                    ? goalMap.get(act.goalId)
                    : proj?.goalId
                      ? goalMap.get(proj.goalId)
                      : null;
                  return (
                    <div key={s.id} className="today-slot">
                      <span className="today-slot__time">
                        {formatTimeRange(s.startAt, s.endAt)}
                      </span>
                      <div className="today-slot__info">
                        <strong>{act?.title ?? t('Đã xếp lịch', 'Scheduled')}</strong>
                        <small>{proj?.name ?? goal?.title ?? t('Việc lẻ', 'Standalone')}</small>
                      </div>
                      {act && (
                        <button
                          type="button"
                          className="today-mini-btn"
                          onClick={() => onOpenExecution(act)}
                        >
                          {t('Ghi', 'Log')}
                        </button>
                      )}
                    </div>
                  );
                })}
              </div>
            ) : (
              <div className="empty-state">
                <span className="empty-state__icon">
                  <IconCalendar size={20} />
                </span>
                <h3>{t('Chưa có khung giờ hôm nay', 'No blocks today')}</h3>
                <Button
                  type="button"
                  variant="secondary"
                  onClick={() =>
                    onOpenAI(t('Sắp xếp lịch cho các việc ưu tiên hôm nay', 'Schedule my priority tasks for today'))
                  }
                >
                  <IconSparkles size={14} /> {t('Nhờ AI xếp lịch', 'Schedule with AI')}
                </Button>
              </div>
            )}
          </section>

          <section className="panel">
            <div className="today-section-head">
              <h3>{t('Mục tiêu', 'Goals')}</h3>
              <button type="button" className="text-link" onClick={onViewGoals}>
                {t('Tất cả', 'All')} →
              </button>
            </div>

            {!baseDataLoaded ? (
              <p className="empty-line">{t('Đang tải…', 'Loading…')}</p>
            ) : activeGoals.length === 0 ? (
              <div className="empty-state">
                <span className="empty-state__icon">
                  <IconTarget size={20} />
                </span>
                <h3>{t('Chưa có mục tiêu', 'No goals yet')}</h3>
                <Button type="button" variant="secondary" onClick={onNewGoal}>
                  <IconPlus size={14} /> {t('Tạo mục tiêu', 'New goal')}
                </Button>
              </div>
            ) : (
              <div className="today-goals">
                {activeGoals.slice(0, 5).map((goal) => {
                  const childProjectIds = new Set(
                    activeProjects.filter((p) => p.goalId === goal.id).map((p) => p.id),
                  );
                  const goalActions = activeActions.filter(
                    (a) =>
                      a.goalId === goal.id ||
                      (a.projectId !== null && childProjectIds.has(a.projectId)),
                  );
                  const goalMilestones = milestones.filter(
                    (m) =>
                      m.goalId === goal.id ||
                      (m.projectId !== null && childProjectIds.has(m.projectId)),
                  );
                  const doneCount = goalActions.filter((a) => a.status === 'COMPLETED').length;
                  const isIntentionOnly =
                    goalActions.length === 0 &&
                    childProjectIds.size === 0 &&
                    goalMilestones.length === 0;
                  const pct = goalActions.length
                    ? Math.round((doneCount / goalActions.length) * 100)
                    : 0;

                  return (
                    <div key={goal.id} className="today-goal-card">
                      <div className="today-goal-card__top">
                        <div style={{ cursor: 'pointer' }} onClick={() => onOpenGoal(goal)}>
                          <strong>{goal.title}</strong>
                          <small>
                            {translateStatus(goal.priorityTier, lang)}
                            {goal.targetDate ? ` · ${formatDateLabel(goal.targetDate, '', lang)}` : ''}
                          </small>
                        </div>
                        {isIntentionOnly ? (
                          <span className="today-pill today-pill--intention">
                            {t('Chưa có việc', 'Unplanned')}
                          </span>
                        ) : (
                          <span className="today-pill">{pct}%</span>
                        )}
                      </div>

                      {!isIntentionOnly ? (
                        <>
                          <div className="today-progress-bar">
                            <span style={{ width: `${pct}%` }} />
                          </div>
                          <div className="today-goal-card__foot">
                            <span>
                              {doneCount}/{goalActions.length} {t('việc', 'tasks')}
                            </span>
                            <button
                              type="button"
                              className="text-link"
                              onClick={() => onOpenGoal(goal)}
                            >
                              {t('Mở', 'Open')} →
                            </button>
                          </div>
                        </>
                      ) : (
                        <div className="today-goal-card__foot">
                          <span />
                          <button
                            type="button"
                            className="text-link"
                            onClick={() =>
                              onOpenAI(
                                t(
                                  `Lên kế hoạch chi tiết cho mục tiêu: ${goal.title}`,
                                  `Create a plan for goal: ${goal.title}`,
                                ),
                              )
                            }
                          >
                            {t('Lên kế hoạch AI', 'Plan with AI')}
                          </button>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </section>
        </div>
      </div>
    </div>
  );
}
