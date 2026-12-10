import { useMemo, useState, type FormEvent } from 'react';
import { Button } from '../../components/ui/Button';
import { formatDateLabel, formatMinutes, todayISO } from '../../lib/format';
import { translateStatus, useI18n } from '../../lib/i18n';
import type { Action, ActionPriority, ActionStatus, Goal, Milestone, Project, Schedule } from '../../types/domain';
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
  onOpenAssistant: (tab?: 'discovery' | 'schedule', seedPrompt?: string) => void;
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
  onOpenAssistant,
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
        a.priority === 'URGENT'
      ) {
        focus.push(a);
      }
    }

    // If nothing explicitly due today, surface top 5 open actions so the screen always gives direction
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

  // Mathematical daily load ratio vs 360 min (6h) sustainable productive capacity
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
              ? t(`Đánh dấu chưa xong: ${action.title}`, `Reopen ${action.title}`)
              : t(`Hoàn thành: ${action.title}`, `Complete ${action.title}`)
          }
          onClick={() => void toggleDone(action)}
        >
          {isDone ? '✓' : ''}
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
              <span>
                · {t('Hạn', 'Due')} {formatDateLabel(action.dueDate, '', lang)}
              </span>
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
                ? t('Tạm dừng', 'Pause')
                : t('Bắt đầu', 'Start')}
            </button>
          )}
          <button
            type="button"
            className="today-mini-btn"
            onClick={() => onOpenExecution(action)}
          >
            {t('Ghi chú', 'Log')}
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="today-hub">
      <section className="today-hero">
        <div className="today-hero__main">
          <span className="eyebrow">{t('TRẠNG THÁI HÔM NAY', 'TODAY AT A GLANCE')}</span>
          <h2>
            {greeting}
            {email ? `, ${email.split('@')[0]}` : ''}.
          </h2>
          <p>
            {overdueActions.length > 0
              ? t(
                  `Bạn có ${overdueActions.length} việc quá hạn và ${todayPriorityActions.length} việc trọng tâm hôm nay. Hãy xử lý từng việc hoặc nhờ AI dời lịch thông minh.`,
                  `You have ${overdueActions.length} overdue item(s) and ${todayPriorityActions.length} focus task(s) today.`,
                )
              : todayPriorityActions.length > 0
                ? t(
                    `Hôm nay có ${todayPriorityActions.length} việc ưu tiên và ${todaySchedules.length} khung giờ đã chốt. Giữ nhịp độ đều để không kiệt sức.`,
                    `${todayPriorityActions.length} focus task(s) and ${todaySchedules.length} scheduled block(s) today.`,
                  )
                : t(
                    'Hôm nay khá thoáng! Thêm nhanh một công việc lẻ bên dưới hoặc nhờ Trợ lý AI lên kế hoạch cho mục tiêu mới.',
                    'Your day is clear! Quick-add a task below or let the AI Planner structure a new goal.',
                  )}
          </p>
          <div className={`today-capacity-pill today-capacity-pill--${loadTone}`}>
            <span>●</span>
            <span>
              {t(
                `Tải trọng hôm nay: ${loadPct}% (${formatMinutes(totalTodayMinutes, lang)} / ${formatMinutes(todayCapacity, lang)})`,
                `Today’s load: ${loadPct}% (${formatMinutes(totalTodayMinutes, lang)} / ${formatMinutes(todayCapacity, lang)})`,
              )}
              {loadTone === 'overloaded'
                ? t(' — Cảnh báo quá tải!', ' — Overload warning!')
                : loadTone === 'tight'
                  ? t(' — Khá sát tải', ' — Tight schedule')
                  : t(' — Vùng an toàn', ' — Healthy pace')}
            </span>
          </div>
        </div>

        <div className="today-hero__actions">
          <Button type="button" onClick={() => onOpenAssistant('schedule')}>
            ✦ {t('Lập & Cân bằng lịch AI', 'AI Smart Schedule')}
          </Button>
          <Button type="button" variant="secondary" onClick={onNewGoal}>
            ＋ {t('Mục tiêu mới', 'New Goal')}
          </Button>
          <Button type="button" variant="secondary" onClick={onNewProject}>
            ＋ {t('Dự án mới', 'New Project')}
          </Button>
        </div>
      </section>

      <form className="today-quick-capture" onSubmit={(e) => void handleQuickAdd(e)}>
        <input
          type="text"
          value={quickTitle}
          onChange={(e) => setQuickTitle(e.target.value)}
          placeholder={t(
            'Thêm nhanh việc lẻ / lịch đột xuất cho hôm nay (VD: Họp nhóm 15h, Nộp báo cáo)...',
            'Quick-add a standalone task or sudden meeting for today...',
          )}
          aria-label={t('Thêm nhanh công việc hôm nay', 'Quick add today task')}
          maxLength={160}
        />
        <select
          value={quickPriority}
          onChange={(e) => setQuickPriority(e.target.value as ActionPriority)}
          aria-label={t('Mức ưu tiên', 'Priority')}
        >
          <option value="URGENT">{t('Khẩn cấp', 'Urgent')}</option>
          <option value="HIGH">{t('Ưu tiên cao', 'High')}</option>
          <option value="MEDIUM">{t('Trung bình', 'Medium')}</option>
          <option value="LOW">{t('Thấp', 'Low')}</option>
        </select>
        <select
          value={quickDuration}
          onChange={(e) => setQuickDuration(e.target.value)}
          aria-label={t('Thời lượng ước tính', 'Estimated duration')}
        >
          <option value="15">15 {t('phút', 'min')}</option>
          <option value="30">30 {t('phút', 'min')}</option>
          <option value="45">45 {t('phút', 'min')}</option>
          <option value="60">60 {t('phút', 'min')}</option>
          <option value="90">90 {t('phút', 'min')}</option>
        </select>
        <Button type="submit" disabled={quickBusy || !quickTitle.trim()}>
          {quickBusy ? t('Đang thêm…', 'Adding…') : t('＋ Thêm việc ngay', '＋ Add now')}
        </Button>
      </form>

      <section className="today-stats">
        <article className={`today-stat ${overdueActions.length > 0 ? 'today-stat--warn' : ''}`}>
          <span className="today-stat__label">{t('VIỆC QUÁ HẠN', 'OVERDUE')}</span>
          <strong>{actionsLoaded ? overdueActions.length : '—'}</strong>
          <small>
            {overdueActions.length > 0
              ? t('Cần xử lý hoặc dời lịch', 'Needs action or reschedule')
              : t('Không có việc tồn đọng', 'All caught up')}
          </small>
        </article>
        <article className="today-stat">
          <span className="today-stat__label">{t('VIỆC ĐANG MỞ', 'OPEN ACTIONS')}</span>
          <strong>{actionsLoaded ? totalOpen : '—'}</strong>
          <small>{t('Tổng bước thực thi cần hoàn thành', 'Remaining active steps')}</small>
        </article>
        <article className="today-stat">
          <span className="today-stat__label">{t('ĐÃ HOÀN THÀNH', 'COMPLETED ACTIONS')}</span>
          <strong>{actionsLoaded ? totalCompleted : '—'}</strong>
          <small>
            {completedTodayActions.length > 0
              ? t(`+${completedTodayActions.length} hoàn thành hôm nay`, `+${completedTodayActions.length} done today`)
              : t('Tổng hành động đã xong', 'Total completed steps')}
          </small>
        </article>
        <article className="today-stat">
          <span className="today-stat__label">{t('MỤC TIÊU · DỰ ÁN', 'GOALS · PROJECTS')}</span>
          <strong>
            {baseDataLoaded ? `${activeGoals.length} · ${activeProjects.length}` : '—'}
          </strong>
          <small>{t('Đang theo dõi trong không gian này', 'Active in this workspace')}</small>
        </article>
      </section>

      <div className="today-grid">
        <section className="panel">
          <div className="today-section-head">
            <div>
              <h3>{t('Danh sách hành động trọng tâm', 'Today’s focus queue')}</h3>
              <span>
                {t(
                  'Tick để hoàn thành ngay hoặc bấm Bắt đầu để tập trung',
                  'Check off when done or start focusing right away',
                )}
              </span>
            </div>
            {overdueActions.length > 0 && (
              <button
                type="button"
                className="text-link"
                onClick={() => onOpenAssistant('schedule')}
              >
                ✦ {t('Dời việc quá hạn', 'Reschedule overdue')}
              </button>
            )}
          </div>

          {actionsLoadError ? (
            <div className="inline-error">
              {t('Không tải được danh sách công việc.', 'Could not load actions.')}{' '}
              <button type="button" className="text-link" onClick={onRetryActions}>
                {t('Thử lại', 'Try again')}
              </button>
            </div>
          ) : !actionsLoaded ? (
            <p className="empty-line">{t('Đang tải công việc…', 'Loading actions…')}</p>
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
                        `Trọng tâm hôm nay (${todayPriorityActions.length})`,
                        `Today’s focus (${todayPriorityActions.length})`,
                      )}
                    </span>
                  </div>
                  {todayPriorityActions.map((a) => renderActionRow(a))}
                </>
              ) : overdueActions.length === 0 ? (
                <div className="empty-state">
                  <span className="empty-state__icon">✓</span>
                  <h3>{t('Chưa có công việc nào cần làm hôm nay', 'No open actions for today')}</h3>
                  <p>
                    {t(
                      'Bạn có thể thêm nhanh một việc lẻ ở thanh phía trên, hoặc dùng Trợ lý AI để biến ý tưởng mơ hồ thành lộ trình rõ ràng.',
                      'Quick-add a standalone task above, or use the AI Planner to turn a fuzzy idea into concrete steps.',
                    )}
                  </p>
                  <Button type="button" variant="secondary" onClick={() => onOpenAssistant('discovery')}>
                    ✦ {t('Khám phá mục tiêu cùng AI', 'Discover goals with AI')}
                  </Button>
                </div>
              ) : null}

              {completedTodayActions.length > 0 && (
                <>
                  <div className="today-group-label">
                    <span>
                      {t(
                        `Đã hoàn thành hôm nay (${completedTodayActions.length})`,
                        `Completed today (${completedTodayActions.length})`,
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
              <div>
                <h3>{t('Lịch trình hôm nay', 'Today’s schedule')}</h3>
                <span>{t(`${todaySchedules.length} khung giờ đã xếp`, `${todaySchedules.length} time blocks`)}</span>
              </div>
              <button type="button" className="text-link" onClick={onOpenPlanning}>
                {t('Mở lịch', 'Open calendar')} →
              </button>
            </div>

            {schedulesLoadError ? (
              <div className="inline-error">
                {t('Không tải được lịch trình.', 'Could not load schedule.')}{' '}
                <button type="button" className="text-link" onClick={onRetrySchedules}>
                  {t('Thử lại', 'Try again')}
                </button>
              </div>
            ) : !schedulesLoaded ? (
              <p className="empty-line">{t('Đang tải lịch hôm nay…', 'Loading schedule…')}</p>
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
                        <strong>{act?.title ?? t('Công việc đã xếp lịch', 'Scheduled action')}</strong>
                        <small>
                          {proj?.name ?? goal?.title ?? t('Việc lẻ', 'Standalone')} ·{' '}
                          {act ? translateStatus(act.status, lang) : ''}
                        </small>
                      </div>
                      {act && (
                        <button
                          type="button"
                          className="today-mini-btn"
                          onClick={() => onOpenExecution(act)}
                        >
                          {t('Ghi nhận', 'Log')}
                        </button>
                      )}
                    </div>
                  );
                })}
              </div>
            ) : (
              <div className="empty-state">
                <span className="empty-state__icon">▤</span>
                <h3>{t('Chưa có khung giờ nào hôm nay', 'No time blocks today')}</h3>
                <p>
                  {t(
                    'Để Trợ lý AI tự tìm khung giờ trống an toàn cho các việc ưu tiên của bạn.',
                    'Let the Smart Scheduler pack your top actions into conflict-free slots.',
                  )}
                </p>
                <Button type="button" variant="secondary" onClick={() => onOpenAssistant('schedule')}>
                  ✦ {t('Xếp lịch thông minh', 'Auto-schedule with AI')}
                </Button>
              </div>
            )}
          </section>

          <section className="panel">
            <div className="today-section-head">
              <div>
                <h3>{t('Nhịp độ Mục tiêu', 'Goal momentum')}</h3>
                <span>{t(`${activeGoals.length} mục tiêu đang mở`, `${activeGoals.length} active goals`)}</span>
              </div>
              <button type="button" className="text-link" onClick={onViewGoals}>
                {t('Quản lý cấu trúc', 'Manage structure')} →
              </button>
            </div>

            {!baseDataLoaded ? (
              <p className="empty-line">{t('Đang tải mục tiêu…', 'Loading goals…')}</p>
            ) : activeGoals.length === 0 ? (
              <div className="empty-state">
                <span className="empty-state__icon">◎</span>
                <h3>{t('Chưa có Mục tiêu nào', 'No goals yet')}</h3>
                <p>
                  {t(
                    'Bắt đầu bằng 1 mục tiêu quan trọng nhất, hoặc nhập ý tưởng mông lung để AI gợi ý lộ trình.',
                    'Create your first key outcome, or let AI clarify a rough intention.',
                  )}
                </p>
                <Button type="button" variant="secondary" onClick={onNewGoal}>
                  ＋ {t('Tạo mục tiêu đầu tiên', 'Create first goal')}
                </Button>
              </div>
            ) : (
              <div className="today-goals">
                {activeGoals.slice(0, 5).map((goal) => {
                  const childProjectIds = new Set(
                    activeProjects.filter((p) => p.goalId === goal.id).map((p) => p.id),
                  );
                  const goalActions = activeActions.filter(
                    (a) => a.goalId === goal.id || (a.projectId !== null && childProjectIds.has(a.projectId)),
                  );
                  const goalMilestones = milestones.filter(
                    (m) => m.goalId === goal.id || (m.projectId !== null && childProjectIds.has(m.projectId)),
                  );
                  const doneCount = goalActions.filter((a) => a.status === 'COMPLETED').length;
                  const isIntentionOnly =
                    goalActions.length === 0 && childProjectIds.size === 0 && goalMilestones.length === 0;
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
                            {goal.timeAllocationWeight ? ` · ${goal.timeAllocationWeight}%` : ''}
                            {goal.targetDate ? ` · ${formatDateLabel(goal.targetDate, '', lang)}` : ''}
                          </small>
                        </div>
                        {isIntentionOnly ? (
                          <span className="today-pill today-pill--intention">
                            {t('Mới là dự định', 'Intention only')}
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
                              {doneCount}/{goalActions.length} {t('hành động', 'actions')} ·{' '}
                              {goalMilestones.filter((m) => m.status === 'COMPLETED').length}/
                              {goalMilestones.length} {t('cột mốc', 'milestones')}
                            </span>
                            <button
                              type="button"
                              className="text-link"
                              onClick={() => onOpenGoal(goal)}
                            >
                              {t('Chi tiết', 'Open')} →
                            </button>
                          </div>
                        </>
                      ) : (
                        <div className="today-goal-card__foot">
                          <span>
                            {t(
                              'Chưa có dự án hoặc hành động thực thi nào.',
                              'No projects or concrete actions yet.',
                            )}
                          </span>
                          <button
                            type="button"
                            className="text-link"
                            onClick={() => onOpenAssistant('discovery', goal.title)}
                          >
                            ✦ {t('Nhờ AI rã việc', 'Break down with AI')}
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
