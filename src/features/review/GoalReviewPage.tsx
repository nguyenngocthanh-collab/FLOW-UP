import { useEffect, useState } from 'react';
import { Button } from '../../components/ui/Button';
import { api } from '../../lib/api';
import { formatDateLabel, messageOf, todayISO } from '../../lib/format';
import { translateStatus, useI18n } from '../../lib/i18n';
import type {
  Action,
  Execution,
  Goal,
  Measurement,
  MeasurementRecord,
  Milestone,
  Project,
  ProgressSummary,
  Schedule,
} from '../../types/domain';
import './review.css';

interface GoalReviewPageProps {
  goals: Goal[];
  projects: Project[];
  initialGoalId: string | null;
}

export function GoalReviewPage({ goals, projects, initialGoalId }: GoalReviewPageProps) {
  const { lang, t } = useI18n();
  const [goalId, setGoalId] = useState(initialGoalId ?? goals[0]?.id ?? '');
  const [refresh, setRefresh] = useState(0);
  const [workspaceActions, setWorkspaceActions] = useState<Action[]>([]);
  const [workspaceMilestones, setWorkspaceMilestones] = useState<Milestone[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [data, setData] = useState<{
    progress: ProgressSummary;
    actions: Action[];
    executions: Record<string, Execution | null>;
    measurements: { measurement: Measurement; history: MeasurementRecord[] }[];
    schedules: Schedule[];
  } | null>(null);

  useEffect(() => {
    let active = true;
    Promise.all([api.allActions(), api.allMilestones()])
      .then(([actions, milestones]) => {
        if (!active) return;
        setWorkspaceActions(actions.filter((action) => !action.archivedAt));
        setWorkspaceMilestones(milestones);
      })
      .catch(() => {
        if (active) {
          setWorkspaceActions([]);
          setWorkspaceMilestones([]);
        }
      });
    return () => { active = false; };
  }, [refresh]);

  useEffect(() => {
    if (!goalId && goals.length) setGoalId(initialGoalId ?? goals[0].id);
  }, [goalId, goals, initialGoalId]);

  useEffect(() => {
    if (!goalId) {
      setData(null);
      return;
    }
    let active = true;
    setLoading(true);
    setError('');
    const end = new Date();
    const start = new Date(end.getTime() - 30 * 24 * 60 * 60 * 1000);
    const dateOnly = (date: Date) => date.toISOString().slice(0, 10);
    Promise.all([
      api.progress(goalId),
      api.allActions(),
      api.measurements(goalId),
      api.schedules(dateOnly(start), dateOnly(end)),
    ])
      .then(async ([progress, allActions, measurements, schedules]) => {
        const projectIds = new Set(projects.filter((project) => project.goalId === goalId).map((project) => project.id));
        const actions = allActions.filter((action) => action.goalId === goalId || (action.projectId !== null && projectIds.has(action.projectId)));
        const [executionEntries, measurementEntries] = await Promise.all([
          Promise.all(
            actions
              .filter((action) => !action.archivedAt)
              .map(async (action) => [action.id, await api.execution(action.id)] as const),
          ),
          Promise.all(
            measurements
              .filter((measurement) => !measurement.archivedAt)
              .map(async (measurement) => [measurement, await api.measurementHistory(measurement.id)] as const),
          ),
        ]);
        if (!active) return;
        setData({
          progress,
          actions: actions.filter((action) => !action.archivedAt),
          executions: Object.fromEntries(executionEntries),
          measurements: measurementEntries.map(([measurement, history]) => ({ measurement, history })),
          schedules,
        });
      })
      .catch((reason: unknown) => {
        if (active) {
          setData(null);
          setError(messageOf(reason, lang));
        }
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => { active = false; };
  }, [goalId, refresh, projects, lang]);

  const selectedGoal = goals.find((goal) => goal.id === goalId);
  const weekStart = new Date(`${todayISO()}T00:00:00`);
  weekStart.setDate(weekStart.getDate() - 6);
  const completedThisWeek = workspaceActions.filter((action) =>
    action.status === 'COMPLETED' && action.completedAt !== null && new Date(action.completedAt) >= weekStart,
  ).length;
  const overdueActions = workspaceActions.filter((action) =>
    action.status !== 'COMPLETED' && action.status !== 'CANCELLED' && action.dueDate !== null && action.dueDate < todayISO(),
  ).length;
  const milestonesThisWeek = workspaceMilestones.filter((milestone) =>
    milestone.status === 'COMPLETED' && milestone.completedAt !== null && new Date(milestone.completedAt) >= weekStart,
  ).length;
  const standaloneWork = workspaceActions.filter((action) =>
    !action.projectId && !action.goalId && action.status !== 'COMPLETED' && action.status !== 'CANCELLED',
  ).length;

  const outcomeFormula = String(data?.progress.goalProgress.calculationContext?.formula ?? '');

  return (
    <div className="review-page">
      <div className="review-page__toolbar">
        <label className="field">
          <span>{t('Chọn Mục tiêu cần tổng kết', 'Select Goal to review')}</span>
          <select
            aria-label={t('Chọn Mục tiêu', 'Review Goal')}
            value={goalId}
            onChange={(event) => setGoalId(event.target.value)}
          >
            {goals.map((goal) => (
              <option key={goal.id} value={goal.id}>
                {goal.title}
              </option>
            ))}
          </select>
        </label>
        <Button
          variant="secondary"
          type="button"
          disabled={loading || !goalId}
          onClick={() => setRefresh((value) => value + 1)}
        >
          {loading ? t('Đang cập nhật…', 'Updating…') : t('Làm mới số liệu', 'Refresh evidence')}
        </Button>
      </div>

      <section className="review-page__summary" aria-label={t('Tổng quan tuần này', 'Workspace weekly review')}>
        <article className="panel review-stat">
          <span>{t('HOÀN THÀNH TUẦN NÀY', 'COMPLETED THIS WEEK')}</span>
          <strong>{completedThisWeek}</strong>
          <small>{t('Công việc đã chốt trong 7 ngày gần nhất', 'Actions completed in last 7 days')}</small>
        </article>
        <article className="panel review-stat">
          <span>{t('VIỆC QUÁ HẠN', 'OVERDUE ACTIONS')}</span>
          <strong>{overdueActions}</strong>
          <small>{t('Công việc đang mở đã quá hạn chót', 'Open work past its due date')}</small>
        </article>
        <article className="panel review-stat">
          <span>{t('CỘT MỐC ĐẠT ĐƯỢC', 'MILESTONES ACHIEVED')}</span>
          <strong>{milestonesThisWeek}</strong>
          <small>{t('Điểm kiểm chứng hoàn tất tuần này', 'Checkpoints completed this week')}</small>
        </article>
        <article className="panel review-stat">
          <span>{t('CÔNG VIỆC LẺ ĐANG MỞ', 'OPEN STANDALONE TASKS')}</span>
          <strong>{standaloneWork}</strong>
          <small>{t('Việc độc lập ngoài Mục tiêu & Dự án', 'Obligations without a Goal or Project')}</small>
        </article>
        <article className="panel review-stat">
          <span>{t('DỰ ÁN ĐANG CHẠY', 'ACTIVE PROJECTS')}</span>
          <strong>{projects.filter((project) => project.status === 'ACTIVE').length}</strong>
          <small>
            {projects.filter((project) => project.status === 'COMPLETED').length}{' '}
            {t('dự án đã hoàn thành', 'completed')}
          </small>
        </article>
        <article className="panel review-stat">
          <span>{t('KHỐI LƯỢNG ĐANG MỞ', 'OPEN WORKLOAD')}</span>
          <strong>{workspaceActions.filter((action) => action.status === 'TODO' || action.status === 'IN_PROGRESS').length}</strong>
          <small>{t('Việc cần làm hoặc đang thực hiện', 'Actions to do or in progress')}</small>
        </article>
      </section>

      {!goals.length ? (
        <section className="panel">
          <h2>{t('Chưa có Mục tiêu để tổng kết', 'No Goals to review')}</h2>
          <p className="muted">
            {t(
              'Tạo một Mục tiêu để xem tiến độ thực tế, lịch sử đo lường và nhật ký thực thi tại đây.',
              'Create a Goal to see its execution and measurement evidence here.',
            )}
          </p>
        </section>
      ) : error ? (
        <section className="panel inline-error" role="alert">
          {t('Không thể tải dữ liệu tổng kết:', 'Review evidence could not be loaded:')} {error}
        </section>
      ) : loading && !data ? (
        <section className="panel">
          <p className="muted">{t('Đang tổng hợp dữ liệu thực tế…', 'Loading saved evidence…')}</p>
        </section>
      ) : (
        data && (
          <>
            <section className="panel review-page__intro">
              <span className="eyebrow">{t('TỔNG KẾT MỤC TIÊU · 30 NGÀY GẦN NHẤT', 'GOAL REVIEW · LAST 30 DAYS')}</span>
              <h2>{selectedGoal?.title ?? t('Tổng kết Mục tiêu', 'Goal review')}</h2>
              <p className="muted">
                {t(
                  'Tách bạch rõ ràng giữa Tiến độ Kết quả (KPI & Cột mốc) và Khối lượng Thực thi (Hành động) để phản ánh đúng hiệu quả.',
                  'Outcome progress (KPIs & Milestones) is tracked cleanly alongside Action execution so effort never masks results.',
                )}
              </p>
            </section>

            <div className="review-page__summary">
              <article className="panel review-stat">
                <span>{t('TIẾN ĐỘ KẾT QUẢ', 'OUTCOME PROGRESS')}</span>
                <strong>
                  {data.progress.goalProgress.progressValue == null
                    ? t('Chưa đủ dữ liệu', 'Not configured')
                    : `${Math.round(data.progress.goalProgress.progressValue)}%`}
                </strong>
                <small>
                  {outcomeFormula || translateStatus(data.progress.goalProgress.calculationStatus, lang)}
                </small>
              </article>
              <article className="panel review-stat">
                <span>{t('HÀNH ĐỘNG HOÀN THÀNH', 'ACTIONS COMPLETE')}</span>
                <strong>
                  {data.actions.length
                    ? `${data.actions.filter((action) => action.status === 'COMPLETED').length} / ${data.actions.length}`
                    : t('Chưa có việc', 'No active Actions')}
                </strong>
                <small>{t('Tỷ lệ thực thi đầu việc, tách biệt với KPI kết quả', 'Completed work, separate from Goal outcome')}</small>
              </article>
              <article className="panel review-stat">
                <span>{t('CHỈ SỐ ĐO ĐÃ GHI NHẬN', 'MEASUREMENTS WITH VALUES')}</span>
                <strong>
                  {data.measurements.filter((entry) => entry.history.length > 0).length} / {data.measurements.length}
                </strong>
                <small>{t('Chỉ số KPI thuộc Mục tiêu này', 'Saved records for this Goal')}</small>
              </article>
            </div>

            <section className="panel review-section">
              <div className="panel__heading">
                <h2>{t('Công việc đã lập kế hoạch & hoàn thành', 'Planned and completed work')}</h2>
                <span>
                  {data.schedules.length} {t('khung lịch trong kỳ', 'scheduled sessions in the period')}
                </span>
              </div>
              {data.actions.length ? (
                <ul className="review-list">
                  {data.actions.map((action) => {
                    const execution = data.executions[action.id];
                    const scheduled = data.schedules.filter((schedule) => schedule.actionId === action.id);
                    return (
                      <li key={action.id}>
                        <span className={`review-list__mark ${action.status === 'COMPLETED' ? 'review-list__mark--done' : ''}`}>
                          {action.status === 'COMPLETED' ? '✓' : '·'}
                        </span>
                        <div>
                          <strong>{action.title}</strong>
                          <small>
                            {translateStatus(action.status, lang)}
                            {action.projectId
                              ? ` · ${projects.find((project) => project.id === action.projectId)?.name ?? t('Dự án', 'Project')}`
                              : ` · ${t('Hành động trực tiếp', 'Direct Goal Action')}`}
                            {scheduled.length
                              ? ` · ${scheduled.length} ${t('khung lịch', scheduled.length === 1 ? 'planned session' : 'planned sessions')}`
                              : ''}
                          </small>
                          {execution?.executionNote && <p>{execution.executionNote}</p>}
                          {execution?.actualCompletedAt && (
                            <small>
                              {t('Hoàn thành ngày', 'Completed')} {formatDateLabel(execution.actualCompletedAt, '', lang)}
                            </small>
                          )}
                        </div>
                      </li>
                    );
                  })}
                </ul>
              ) : (
                <p className="empty-line">{t('Chưa có công việc nào gắn với Mục tiêu này.', 'No Actions recorded for this Goal yet.')}</p>
              )}
            </section>

            <section className="panel review-section">
              <div className="panel__heading">
                <h2>{t('Lịch sử Chỉ số đo (KPI)', 'Measurement history')}</h2>
                <span>{t('Mới nhất trước', 'Newest first')}</span>
              </div>
              {data.measurements.length ? (
                data.measurements.map(({ measurement, history }) => {
                  const latest = history[0];
                  const pct =
                    measurement.valueType === 'NUMBER' &&
                    latest &&
                    typeof measurement.targetValue === 'number' &&
                    measurement.targetValue > 0
                      ? Math.min(100, Math.round((Number(latest.value) / measurement.targetValue) * 100))
                      : null;

                  return (
                    <article className="review-measurement" key={measurement.id}>
                      <div>
                        <strong>{measurement.label}</strong>
                        <small>
                          {measurement.targetValue === null
                            ? t('Chưa đặt mục tiêu số', 'No target')
                            : `${t('Mục tiêu', 'Target')} ${measurement.targetValue}${measurement.unit ? ` ${measurement.unit}` : ''}`}
                          {pct !== null ? ` · ${pct}%` : ''}
                        </small>
                        {pct !== null && (
                          <div className="today-progress-bar" style={{ marginTop: 8, maxWidth: 260 }}>
                            <span style={{ width: `${pct}%` }} />
                          </div>
                        )}
                      </div>
                      {history.length ? (
                        <ol>
                          {history.slice(0, 5).map((record) => (
                            <li key={record.id}>
                              <strong>
                                {String(record.value)}
                                {measurement.unit ? ` ${measurement.unit}` : ''}
                              </strong>
                              <time>{formatDateLabel(record.recordedAt, '', lang)}</time>
                              {record.note && <small>{record.note}</small>}
                            </li>
                          ))}
                        </ol>
                      ) : (
                        <p className="empty-line">{t('Chưa có giá trị nào được ghi nhận.', 'No values recorded.')}</p>
                      )}
                    </article>
                  );
                })
              ) : (
                <p className="empty-line">{t('Chưa có Chỉ số đo nào cho Mục tiêu này.', 'No Measurements for this Goal yet.')}</p>
              )}
            </section>
          </>
        )
      )}
    </div>
  );
}
