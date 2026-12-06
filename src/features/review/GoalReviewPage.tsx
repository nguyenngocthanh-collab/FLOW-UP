import { useEffect, useState } from 'react';
import { Button } from '../../components/ui/Button';
import { api } from '../../lib/api';
import { formatDateLabel, messageOf, todayISO } from '../../lib/format';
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
      .then(async ([progress, workspaceActions, measurements, schedules]) => {
        const projectIds = new Set(projects.filter((project) => project.goalId === goalId).map((project) => project.id));
        const actions = workspaceActions.filter((action) => action.goalId === goalId || (action.projectId !== null && projectIds.has(action.projectId)));
        const [executionEntries, measurementEntries] = await Promise.all([
          Promise.all(
            actions
              .filter((action) => !action.archivedAt)
              .map(
                async (action) =>
                  [action.id, await api.execution(action.id)] as const,
              ),
          ),
          Promise.all(
            measurements
              .filter((measurement) => !measurement.archivedAt)
              .map(
                async (measurement) =>
                  [
                    measurement,
                    await api.measurementHistory(measurement.id),
                  ] as const,
              ),
          ),
        ]);
        if (!active) return;
        setData({
          progress,
          actions: actions.filter((action) => !action.archivedAt),
          executions: Object.fromEntries(executionEntries),
          measurements: measurementEntries.map(([measurement, history]) => ({
            measurement,
            history,
          })),
          schedules,
        });
      })
      .catch((reason: unknown) => {
        if (active) {
          setData(null);
          setError(messageOf(reason));
        }
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [goalId, refresh, projects]);

  const selectedGoal = goals.find((goal) => goal.id === goalId);
  const weekStart = new Date(`${todayISO()}T00:00:00`);
  weekStart.setDate(weekStart.getDate() - 6);
  const completedThisWeek = workspaceActions.filter((action) =>
    action.status === 'COMPLETED' && action.completedAt !== null &&
    new Date(action.completedAt) >= weekStart,
  ).length;
  const overdueActions = workspaceActions.filter((action) =>
    action.status !== 'COMPLETED' && action.status !== 'CANCELLED' &&
    action.dueDate !== null && action.dueDate < todayISO(),
  ).length;
  const milestonesThisWeek = workspaceMilestones.filter((milestone) =>
    milestone.status === 'COMPLETED' && milestone.completedAt !== null &&
    new Date(milestone.completedAt) >= weekStart,
  ).length;
  const standaloneWork = workspaceActions.filter((action) =>
    !action.projectId && !action.goalId && action.status !== 'COMPLETED' && action.status !== 'CANCELLED',
  ).length;

  return (
    <div className="review-page">
      <div className="review-page__toolbar">
        <label className="field">
          <span>Goal</span>
          <select
            aria-label="Review Goal"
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
          {loading ? 'Updating…' : 'Refresh evidence'}
        </Button>
      </div>
      <section className="review-page__summary" aria-label="Workspace weekly review">
        <article className="panel review-stat"><span>COMPLETED THIS WEEK</span><strong>{completedThisWeek}</strong><small>Actions with a recorded completion date</small></article>
        <article className="panel review-stat"><span>OVERDUE ACTIONS</span><strong>{overdueActions}</strong><small>Open work past its due date</small></article>
        <article className="panel review-stat"><span>MILESTONES ACHIEVED</span><strong>{milestonesThisWeek}</strong><small>Checkpoints completed this week</small></article>
        <article className="panel review-stat"><span>OPEN STANDALONE TASKS</span><strong>{standaloneWork}</strong><small>Obligations without a Goal or Project</small></article>
        <article className="panel review-stat"><span>ACTIVE PROJECTS</span><strong>{projects.filter((project) => project.status === 'ACTIVE').length}</strong><small>{projects.filter((project) => project.status === 'COMPLETED').length} completed</small></article>
        <article className="panel review-stat"><span>OPEN WORKLOAD</span><strong>{workspaceActions.filter((action) => action.status === 'TODO' || action.status === 'IN_PROGRESS').length}</strong><small>Actions to do or in progress</small></article>
      </section>
      {!goals.length ? (
        <section className="panel">
          <h2>No Goals to review</h2>
          <p>
            Create a Goal to see its execution and measurement evidence here.
          </p>
        </section>
      ) : error ? (
        <section className="panel inline-error" role="alert">
          Review evidence could not be loaded: {error}
        </section>
      ) : loading && !data ? (
        <section className="panel">
          <p>Loading saved evidence…</p>
        </section>
      ) : (
        data && (
          <>
            <section className="panel review-page__intro">
              <span className="eyebrow">GOAL REVIEW · LAST 30 DAYS</span>
              <h2>{selectedGoal?.title ?? 'Goal review'}</h2>
              <p>
                Review recorded work and measurements. Outcome progress appears
                only when a calculation rule is configured.
              </p>
            </section>
            <div className="review-page__summary">
              <article className="panel review-stat">
                <span>OUTCOME PROGRESS</span>
                <strong>
                  {data.progress.goalProgress.progressValue == null
                    ? 'Not configured'
                    : `${Math.round(data.progress.goalProgress.progressValue)}%`}
                </strong>
                <small>
                  {data.progress.goalProgress.calculationStatus
                    .replaceAll('_', ' ')
                    .toLowerCase()}
                </small>
              </article>
              <article className="panel review-stat">
                <span>ACTIONS COMPLETE</span>
                <strong>
                  {data.actions.length
                    ? `${data.actions.filter((action) => action.status === 'COMPLETED').length} / ${data.actions.length}`
                    : 'No active Actions'}
                </strong>
                <small>Completed work, separate from Goal outcome</small>
              </article>
              <article className="panel review-stat">
                <span>MEASUREMENTS WITH VALUES</span>
                <strong>
                  {
                    data.measurements.filter((entry) => entry.history.length > 0)
                      .length
                  }{' '}
                  / {data.measurements.length}
                </strong>
                <small>Saved records for this Goal</small>
              </article>
            </div>
            <section className="panel review-section">
              <div className="panel__heading">
                <h2>Planned and completed work</h2>
                <span>
                  {data.schedules.length} scheduled sessions in the period
                </span>
              </div>
              {data.actions.length ? (
                <ul className="review-list">
                  {data.actions.map((action) => {
                    const execution = data.executions[action.id];
                    const scheduled = data.schedules.filter(
                      (schedule) => schedule.actionId === action.id,
                    );
                    return (
                      <li key={action.id}>
                        <span
                          className={`review-list__mark ${action.status === 'COMPLETED' ? 'review-list__mark--done' : ''}`}
                        >
                          {action.status === 'COMPLETED' ? '✓' : '·'}
                        </span>
                        <div>
                          <strong>{action.title}</strong>
                          <small>
                            {action.status.replaceAll('_', ' ').toLowerCase()}
                            {action.projectId ? ` · ${projects.find((project) => project.id === action.projectId)?.name ?? 'Project'}` : ' · Direct Goal Action'}
                            {scheduled.length
                              ? ` · ${scheduled.length} planned session${scheduled.length === 1 ? '' : 's'}`
                              : ''}
                          </small>
                          {execution?.executionNote && (
                            <p>{execution.executionNote}</p>
                          )}
                          {execution?.actualCompletedAt && (
                            <small>
                              Completed{' '}
                              {formatDateLabel(execution.actualCompletedAt)}
                            </small>
                          )}
                        </div>
                      </li>
                    );
                  })}
                </ul>
              ) : (
                <p className="empty-line">
                  No Actions recorded for this Goal yet.
                </p>
              )}
            </section>
            <section className="panel review-section">
              <div className="panel__heading">
                <h2>Measurement history</h2>
                <span>Recorded values, newest first</span>
              </div>
              {data.measurements.length ? (
                data.measurements.map(({ measurement, history }) => (
                  <article
                    className="review-measurement"
                    key={measurement.id}
                  >
                    <div>
                      <strong>{measurement.label}</strong>
                      <small>
                        {measurement.targetValue === null
                          ? 'No target'
                          : `Target ${measurement.targetValue}${measurement.unit ? ` ${measurement.unit}` : ''}`}
                      </small>
                    </div>
                    {history.length ? (
                      <ol>
                        {history.slice(0, 5).map((record) => (
                          <li key={record.id}>
                            <strong>
                              {record.value}
                              {measurement.unit ? ` ${measurement.unit}` : ''}
                            </strong>
                            <time>{formatDateLabel(record.recordedAt)}</time>
                            {record.note && <small>{record.note}</small>}
                          </li>
                        ))}
                      </ol>
                    ) : (
                      <p className="empty-line">No values recorded.</p>
                    )}
                  </article>
                ))
              ) : (
                <p className="empty-line">
                  No Measurements for this Goal yet.
                </p>
              )}
            </section>
          </>
        )
      )}
    </div>
  );
}
