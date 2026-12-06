import { type FormEvent, type ReactNode } from 'react';
import { formatDateLabel } from '../../lib/format';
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

export type ItemKind = 'goal' | 'project' | 'milestone' | 'action';
export type Selection = { kind: ItemKind; id: string } | null;

export interface FieldBinding {
  key: string;
  get: (name: string) => string;
  set: (name: string, value: string) => void;
  dirty: boolean;
}

const GOAL_TIERS: { id: GoalPriorityTier; label: string }[] = [
  { id: 'TIER_1', label: 'Tier 1 — Primary focus' },
  { id: 'TIER_2', label: 'Tier 2 — Secondary focus' },
  { id: 'MAINTENANCE', label: 'Maintenance' },
  { id: 'ON_HOLD', label: 'On hold' },
  { id: 'SOMEDAY', label: 'Someday' },
];

const GOAL_STATUSES: { id: GoalStatus; label: string }[] = [
  { id: 'ACTIVE', label: 'Active' },
  { id: 'ON_HOLD', label: 'On hold' },
  { id: 'COMPLETED', label: 'Completed' },
  { id: 'CANCELLED', label: 'Cancelled' },
];

const PROJECT_STATUSES: { id: ProjectStatus; label: string }[] = [
  { id: 'ACTIVE', label: 'Active' },
  { id: 'ON_HOLD', label: 'On hold' },
  { id: 'COMPLETED', label: 'Completed' },
  { id: 'CANCELLED', label: 'Cancelled' },
];

const ACTION_PRIORITIES: { id: ActionPriority; label: string }[] = [
  { id: 'LOW', label: 'Low' },
  { id: 'MEDIUM', label: 'Medium' },
  { id: 'HIGH', label: 'High' },
  { id: 'URGENT', label: 'Urgent' },
];

const statusLabel = (v: string) => v.toLowerCase().replaceAll('_', ' ');

function ProgressBar({ value }: { value: number }) {
  return (
    <div className="gw-progress">
      <span style={{ width: `${Math.max(0, Math.min(100, value))}%` }} />
    </div>
  );
}

function EditorFooter({
  b,
  busy,
  label,
  onSave,
  onRevert,
  children,
}: {
  b: FieldBinding;
  busy: boolean;
  label: string;
  onSave: (k: string) => void;
  onRevert: (k: string) => void;
  children?: ReactNode;
}) {
  return (
    <div className="gw-editor-footer">
      <span className={`gw-dirty ${b.dirty ? 'on' : ''}`}>
        {b.dirty ? 'Unsaved changes' : 'All changes saved'}
      </span>
      <div className="gw-editor-actions">
        {children}
        <button
          type="button"
          className="gw-button"
          disabled={!b.dirty}
          onClick={() => onRevert(b.key)}
        >
          Revert
        </button>
        <button
          type="button"
          className="gw-button primary"
          disabled={!b.dirty || busy}
          onClick={() => onSave(b.key)}
        >
          Save {label}
        </button>
      </div>
    </div>
  );
}

function StatusPills<T extends string>({
  value,
  options,
  onChange,
}: {
  value: string;
  options: { id: T; label: string }[];
  onChange: (v: T) => void;
}) {
  return (
    <div className="gw-pills" role="radiogroup">
      {options.map((o) => (
        <button
          key={o.id}
          type="button"
          role="radio"
          aria-checked={value === o.id}
          className={value === o.id ? 'on' : ''}
          onClick={() => onChange(o.id)}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}

export function GoalEditor(props: {
  goal: Goal;
  bind: FieldBinding;
  projects: Project[];
  milestones: Milestone[];
  directActions: Action[];
  allGoalActions: Action[];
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
  onSelect: (s: Selection) => void;
  onAddProject: () => void;
  onAddMilestone: () => void;
  onAddAction: () => void;
  onArchive: () => void;
  onDelete: () => void;
  busy: boolean;
  onSave: (k: string) => void;
  onRevert: (k: string) => void;
}) {
  const { goal, bind: b } = props;
  const doneActions = props.allGoalActions.filter((a) => a.status === 'COMPLETED').length;
  const doneMilestones = props.milestones.filter((m) => m.status === 'COMPLETED').length;

  return (
    <div className="gw-editor">
      <div className="gw-editor-head">
        <div>
          <span className="gw-kind goal">Goal · Desired Outcome</span>
          <h2>{b.get('title') || 'Untitled Goal'}</h2>
        </div>
        <span className="gw-status">{statusLabel(b.get('status'))}</span>
      </div>

      <div className="gw-fields">
        <label>
          Title
          <input
            value={b.get('title')}
            onChange={(e) => b.set('title', e.target.value)}
          />
        </label>
        <label>
          Description
          <textarea
            rows={2}
            value={b.get('description')}
            onChange={(e) => b.set('description', e.target.value)}
            placeholder="Why does this outcome matter?"
          />
        </label>
        <label>
          Success criteria
          <input
            value={b.get('successCriteria')}
            onChange={(e) => b.set('successCriteria', e.target.value)}
            placeholder="How will you verify achievement?"
          />
        </label>
        <div className="gw-field-grid">
          <label>
            Priority tier
            <select
              value={b.get('priorityTier')}
              onChange={(e) => b.set('priorityTier', e.target.value)}
            >
              {GOAL_TIERS.map((tier) => (
                <option key={tier.id} value={tier.id}>
                  {tier.label}
                </option>
              ))}
            </select>
          </label>
          <label>
            Time allocation %
            <input
              type="number"
              min={0}
              max={100}
              value={b.get('timeAllocationWeight')}
              placeholder="e.g. 60"
              onChange={(e) => b.set('timeAllocationWeight', e.target.value)}
            />
          </label>
        </div>
        <div className="gw-field-grid">
          <label>
            Status
            <select
              value={b.get('status')}
              onChange={(e) => b.set('status', e.target.value)}
            >
              {GOAL_STATUSES.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.label}
                </option>
              ))}
            </select>
          </label>
          <label>
            Target date
            <input
              type="date"
              value={b.get('targetDate')}
              onChange={(e) => b.set('targetDate', e.target.value)}
            />
          </label>
        </div>
        <label>
          Category / domain
          <input
            value={b.get('category')}
            placeholder="e.g. Career, Startup, Health"
            onChange={(e) => b.set('category', e.target.value)}
          />
        </label>
      </div>

      {/* Progress & Execution Distinction */}
      <div className="gw-editor-section">
        <div className="gw-section-title">
          <h3>Progress & execution</h3>
          <span>Outcome separate from activity</span>
        </div>
        <div className="gw-metric-grid">
          <div className="gw-metric-box">
            <small>Outcome progress</small>
            <strong>
              {props.progress?.goalProgress.progressValue == null
                ? 'Criteria-based'
                : `${Math.round(props.progress.goalProgress.progressValue)}%`}
            </strong>
          </div>
          <div className="gw-metric-box">
            <small>Milestones</small>
            <strong>
              {doneMilestones} / {props.milestones.length}
            </strong>
          </div>
          <div className="gw-metric-box">
            <small>Actions executed</small>
            <strong>
              {doneActions} / {props.allGoalActions.length}
            </strong>
          </div>
        </div>
        {props.allGoalActions.length > 0 && (
          <div className="gw-inline-progress">
            <ProgressBar value={(doneActions / props.allGoalActions.length) * 100} />
            <span>
              {Math.round((doneActions / props.allGoalActions.length) * 100)}% tasks done
            </span>
          </div>
        )}
      </div>

      {/* Inside this Goal */}
      <div className="gw-editor-section">
        <div className="gw-section-title">
          <h3>Projects & direct items</h3>
          <div className="gw-mini-actions">
            <button type="button" className="gw-chip-btn" onClick={props.onAddProject}>
              + Project
            </button>
            <button type="button" className="gw-chip-btn" onClick={props.onAddMilestone}>
              + Milestone
            </button>
            <button type="button" className="gw-chip-btn" onClick={props.onAddAction}>
              + Action
            </button>
          </div>
        </div>
        <div className="gw-related-list">
          {props.projects.map((pr) => (
            <button
              type="button"
              key={pr.id}
              onClick={() => props.onSelect({ kind: 'project', id: pr.id })}
            >
              <span className="gw-item-icon project">▦</span>
              <span>
                <strong>{pr.name}</strong>
                <small>
                  Project · {statusLabel(pr.status)}
                  {pr.deadline ? ` · Due ${formatDateLabel(pr.deadline)}` : ''}
                </small>
              </span>
              <b>›</b>
            </button>
          ))}
          {props.milestones.map((m) => (
            <button
              type="button"
              key={m.id}
              onClick={() => props.onSelect({ kind: 'milestone', id: m.id })}
            >
              <span className="gw-item-icon milestone">◇</span>
              <span>
                <strong>{m.title}</strong>
                <small>Milestone · {statusLabel(m.status)}</small>
              </span>
              <b>›</b>
            </button>
          ))}
          {props.directActions.map((a) => (
            <button
              type="button"
              key={a.id}
              onClick={() => props.onSelect({ kind: 'action', id: a.id })}
            >
              <span className="gw-item-icon action">✓</span>
              <span>
                <strong>{a.title}</strong>
                <small>
                  Direct Action
                  {a.recurrenceRule ? ` · ↻ ${a.recurrenceRule}` : ''} ·{' '}
                  {statusLabel(a.status)}
                </small>
              </span>
              <b>›</b>
            </button>
          ))}
          {!props.projects.length && !props.milestones.length && !props.directActions.length && (
            <p className="gw-muted-note">
              No Projects, Milestones, or direct Actions under {goal.title} yet.
            </p>
          )}
        </div>
      </div>

      {/* Measurements */}
      <div className="gw-editor-section">
        <div className="gw-section-title">
          <h3>Measurements</h3>
          <button
            type="button"
            className="gw-chip-btn"
            onClick={() => props.setMeasurementFormOpen((open) => !open)}
          >
            {props.measurementFormOpen ? 'Close' : '+ Add measurement'}
          </button>
        </div>

        {props.measurementFormOpen && (
          <form className="gw-measure-form" onSubmit={props.onSaveMeasurement}>
            <label>
              What will you measure?
              <input
                value={props.measurementLabel}
                onChange={(e) => props.setMeasurementLabel(e.target.value)}
                placeholder="e.g. Runs per week, Monthly revenue"
                required
              />
            </label>
            <div className="gw-field-grid">
              <label>
                Type
                <select
                  value={props.measurementType}
                  onChange={(e) =>
                    props.setMeasurementType(e.target.value as Measurement['valueType'])
                  }
                >
                  <option value="NUMBER">Number</option>
                  <option value="BOOLEAN">Yes / No</option>
                  <option value="TEXT">Text</option>
                </select>
              </label>
              <label>
                Unit (optional)
                <input
                  value={props.measurementUnit}
                  disabled={props.measurementType !== 'NUMBER'}
                  onChange={(e) => props.setMeasurementUnit(e.target.value)}
                  placeholder="e.g. runs, km, USD"
                />
              </label>
            </div>
            <label>
              Target (optional)
              <input
                value={props.measurementTarget}
                onChange={(e) => props.setMeasurementTarget(e.target.value)}
                placeholder="e.g. 3"
              />
            </label>
            <button type="submit" className="gw-button primary" disabled={props.busy}>
              Save measurement
            </button>
          </form>
        )}

        {props.measurementLoadState === 'ERROR' && (
          <p className="gw-muted-note">
            Measurements unavailable.{' '}
            <button type="button" className="text-link" onClick={props.onRefreshMeasurements}>
              Retry
            </button>
          </p>
        )}

        <div className="gw-measure-list">
          {props.measurements.map((m) => {
            const history = props.measurementHistory[m.id] ?? [];
            const latest = history[0];
            return (
              <div key={m.id} className="gw-measure-card">
                <div className="gw-measure-head">
                  <div>
                    <strong>{m.label}</strong>
                    <small>
                      {latest
                        ? `${latest.value}${m.unit ? ` ${m.unit}` : ''}`
                        : 'No records yet'}
                      {m.targetValue !== null
                        ? ` · Target ${m.targetValue}${m.unit ? ` ${m.unit}` : ''}`
                        : ''}
                    </small>
                  </div>
                  <button
                    type="button"
                    className="gw-chip-btn"
                    onClick={() =>
                      props.setEditingMeasurement((cur) => (cur === m.id ? null : m.id))
                    }
                  >
                    Edit
                  </button>
                </div>

                {props.editingMeasurement === m.id && (
                  <form
                    className="gw-measure-edit"
                    onSubmit={(e) => void props.onSaveMeasurementEdit(e, m)}
                  >
                    <input name="label" defaultValue={m.label} required />
                    {m.valueType === 'NUMBER' && (
                      <input name="unit" defaultValue={m.unit ?? ''} placeholder="Unit" />
                    )}
                    <input
                      name="targetValue"
                      defaultValue={m.targetValue === null ? '' : String(m.targetValue)}
                      placeholder="Target"
                    />
                    <button type="submit" className="gw-button">
                      Update
                    </button>
                  </form>
                )}

                <div className="gw-measure-record">
                  <input
                    aria-label="Record value"
                    placeholder={`Record ${m.label.toLowerCase()}…`}
                    value={props.measurementValues[m.id] ?? ''}
                    onChange={(e) =>
                      props.setMeasurementValues((prev) => ({
                        ...prev,
                        [m.id]: e.target.value,
                      }))
                    }
                  />
                  <button
                    type="button"
                    className="gw-button"
                    onClick={() => void props.onRecordMeasurement(m)}
                  >
                    Record
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      </div>

      <EditorFooter
        b={b}
        busy={props.busy}
        label="Goal"
        onSave={props.onSave}
        onRevert={props.onRevert}
      >
        <button type="button" className="gw-button" onClick={props.onArchive}>
          Archive
        </button>
        <button type="button" className="gw-button danger" onClick={props.onDelete}>
          Delete
        </button>
      </EditorFooter>
    </div>
  );
}

export function ProjectEditor(props: {
  project: Project;
  bind: FieldBinding;
  goals: Goal[];
  milestones: Milestone[];
  actions: Action[];
  onSelect: (s: Selection) => void;
  onMoveToGoal: (goalId: string | null) => void;
  onAddMilestone: () => void;
  onAddAction: () => void;
  onArchive: () => void;
  onDelete: () => void;
  busy: boolean;
  onSave: (k: string) => void;
  onRevert: (k: string) => void;
}) {
  const { project, bind: b } = props;
  const doneActions = props.actions.filter((a) => a.status === 'COMPLETED').length;
  const doneMilestones = props.milestones.filter((m) => m.status === 'COMPLETED').length;
  const parentGoal = project.goalId
    ? props.goals.find((g) => g.id === project.goalId) ?? null
    : null;

  return (
    <div className="gw-editor">
      <div className="gw-editor-head">
        <div>
          <span className="gw-kind project">
            {parentGoal ? 'Project · Goal deliverable' : 'Independent Project'}
          </span>
          <h2>{b.get('name') || 'Untitled Project'}</h2>
        </div>
        <span className="gw-status">{statusLabel(b.get('status'))}</span>
      </div>

      {parentGoal && (
        <button
          type="button"
          className="gw-parent-pill"
          onClick={() => props.onSelect({ kind: 'goal', id: parentGoal.id })}
        >
          <span>Parent Goal:</span> <strong>{parentGoal.title}</strong> →
        </button>
      )}

      <div className="gw-fields">
        <label>
          Name
          <input
            value={b.get('name')}
            onChange={(e) => b.set('name', e.target.value)}
          />
        </label>
        <label>
          Description
          <textarea
            rows={2}
            value={b.get('description')}
            onChange={(e) => b.set('description', e.target.value)}
            placeholder="Concrete outcome or deliverable scope"
          />
        </label>
        <label>
          Primary Goal
          <select
            value={project.goalId ?? ''}
            onChange={(e) => props.onMoveToGoal(e.target.value || null)}
          >
            <option value="">Independent project (no Goal)</option>
            {props.goals.map((g) => (
              <option key={g.id} value={g.id}>
                {g.title}
              </option>
            ))}
          </select>
        </label>
        <div className="gw-field-grid">
          <label>
            Start date
            <input
              type="date"
              value={b.get('startDate')}
              onChange={(e) => b.set('startDate', e.target.value)}
            />
          </label>
          <label>
            Deadline
            <input
              type="date"
              value={b.get('deadline')}
              onChange={(e) => b.set('deadline', e.target.value)}
            />
          </label>
        </div>
        <label>
          Status
          <select
            value={b.get('status')}
            onChange={(e) => b.set('status', e.target.value)}
          >
            {PROJECT_STATUSES.map((s) => (
              <option key={s.id} value={s.id}>
                {s.label}
              </option>
            ))}
          </select>
        </label>
      </div>

      <div className="gw-editor-section">
        <div className="gw-section-title">
          <h3>Deliverable progress</h3>
          <span>
            {doneActions}/{props.actions.length} actions · {doneMilestones}/{props.milestones.length} milestones
          </span>
        </div>
        {props.actions.length > 0 && (
          <div className="gw-inline-progress">
            <ProgressBar value={(doneActions / props.actions.length) * 100} />
            <span>{Math.round((doneActions / props.actions.length) * 100)}%</span>
          </div>
        )}
        <div className="gw-mini-actions">
          <button type="button" className="gw-chip-btn" onClick={props.onAddMilestone}>
            + Milestone
          </button>
          <button type="button" className="gw-chip-btn" onClick={props.onAddAction}>
            + Action
          </button>
        </div>
        <div className="gw-related-list">
          {props.milestones.map((m) => (
            <button
              type="button"
              key={m.id}
              onClick={() => props.onSelect({ kind: 'milestone', id: m.id })}
            >
              <span className="gw-item-icon milestone">◇</span>
              <span>
                <strong>{m.title}</strong>
                <small>Milestone · {statusLabel(m.status)}</small>
              </span>
              <b>›</b>
            </button>
          ))}
          {props.actions.map((a) => (
            <button
              type="button"
              key={a.id}
              onClick={() => props.onSelect({ kind: 'action', id: a.id })}
            >
              <span className="gw-item-icon action">✓</span>
              <span>
                <strong>{a.title}</strong>
                <small>Action · {statusLabel(a.status)}</small>
              </span>
              <b>›</b>
            </button>
          ))}
        </div>
      </div>

      <EditorFooter
        b={b}
        busy={props.busy}
        label="Project"
        onSave={props.onSave}
        onRevert={props.onRevert}
      >
        <button type="button" className="gw-button" onClick={props.onArchive}>
          Archive
        </button>
        <button type="button" className="gw-button danger" onClick={props.onDelete}>
          Delete
        </button>
      </EditorFooter>
    </div>
  );
}

export function MilestoneEditor(props: {
  milestone: Milestone;
  bind: FieldBinding;
  goals: Goal[];
  projects: Project[];
  onSelect: (s: Selection) => void;
  onMoveParent: (parent: { goalId?: string | null; projectId?: string | null }) => void;
  onToggleComplete: () => void;
  onDelete: () => void;
  busy: boolean;
  onSave: (k: string) => void;
  onRevert: (k: string) => void;
}) {
  const { milestone, bind: b } = props;
  const parentValue = milestone.goalId
    ? `goal:${milestone.goalId}`
    : milestone.projectId
      ? `project:${milestone.projectId}`
      : '';
  const parentGoal = milestone.goalId
    ? props.goals.find((g) => g.id === milestone.goalId)
    : null;
  const parentProject = milestone.projectId
    ? props.projects.find((pr) => pr.id === milestone.projectId)
    : null;

  return (
    <div className="gw-editor">
      <div className="gw-editor-head">
        <div>
          <span className="gw-kind milestone">Milestone · Verifiable Checkpoint</span>
          <h2>{b.get('title') || 'Untitled Milestone'}</h2>
        </div>
        <span className="gw-status">{statusLabel(milestone.status)}</span>
      </div>

      {(parentGoal || parentProject) && (
        <button
          type="button"
          className="gw-parent-pill"
          onClick={() =>
            props.onSelect(
              parentGoal
                ? { kind: 'goal', id: parentGoal.id }
                : { kind: 'project', id: parentProject!.id },
            )
          }
        >
          <span>Parent {parentGoal ? 'Goal' : 'Project'}:</span>{' '}
          <strong>{parentGoal?.title ?? parentProject?.name}</strong> →
        </button>
      )}

      <div className="gw-fields">
        <label>
          Title
          <input
            value={b.get('title')}
            onChange={(e) => b.set('title', e.target.value)}
          />
        </label>
        <label>
          Completion criteria
          <input
            value={b.get('completionCriteria')}
            onChange={(e) => b.set('completionCriteria', e.target.value)}
            placeholder="Verifiable proof of completion"
          />
        </label>
        <label>
          Description
          <textarea
            rows={2}
            value={b.get('description')}
            onChange={(e) => b.set('description', e.target.value)}
          />
        </label>
        <label>
          Target date
          <input
            type="date"
            value={b.get('targetDate')}
            onChange={(e) => b.set('targetDate', e.target.value)}
          />
        </label>
        <label>
          Parent (Goal or Project)
          <select
            value={parentValue}
            onChange={(e) => {
              const val = e.target.value;
              if (val.startsWith('goal:')) {
                props.onMoveParent({ goalId: val.slice(5), projectId: null });
              } else if (val.startsWith('project:')) {
                props.onMoveParent({ projectId: val.slice(8), goalId: null });
              }
            }}
          >
            <optgroup label="Goals">
              {props.goals.map((g) => (
                <option key={g.id} value={`goal:${g.id}`}>
                  Goal: {g.title}
                </option>
              ))}
            </optgroup>
            <optgroup label="Projects">
              {props.projects.map((pr) => (
                <option key={pr.id} value={`project:${pr.id}`}>
                  Project: {pr.name}
                </option>
              ))}
            </optgroup>
          </select>
        </label>
      </div>

      <EditorFooter
        b={b}
        busy={props.busy}
        label="Milestone"
        onSave={props.onSave}
        onRevert={props.onRevert}
      >
        <button type="button" className="gw-button" onClick={props.onToggleComplete}>
          {milestone.status === 'PENDING' ? 'Mark completed' : 'Reopen'}
        </button>
        <button type="button" className="gw-button danger" onClick={props.onDelete}>
          Delete
        </button>
      </EditorFooter>
    </div>
  );
}

export function ActionEditor(props: {
  action: Action;
  bind: FieldBinding;
  goals: Goal[];
  projects: Project[];
  onSelect: (s: Selection) => void;
  onStatus: (s: ActionStatus) => void;
  onMoveParent: (parent: { projectId: string | null; goalId: string | null }) => void;
  onLog: () => void;
  onDuplicate: () => void;
  onDelete: () => void;
  busy: boolean;
  onSave: (k: string) => void;
  onRevert: (k: string) => void;
}) {
  const { action, bind: b } = props;
  const parentValue = action.projectId
    ? `project:${action.projectId}`
    : action.goalId
      ? `goal:${action.goalId}`
      : '';
  const parentProject = action.projectId
    ? props.projects.find((pr) => pr.id === action.projectId)
    : null;
  const parentGoal = action.goalId
    ? props.goals.find((g) => g.id === action.goalId)
    : null;

  return (
    <div className="gw-editor">
      <div className="gw-editor-head">
        <div>
          <span className="gw-kind action">
            {action.projectId
              ? 'Project Action'
              : action.goalId
                ? 'Direct Goal Action'
                : 'Standalone Action'}
          </span>
          <h2>{b.get('title') || 'Untitled Action'}</h2>
        </div>
        <span className="gw-status">{statusLabel(action.status)}</span>
      </div>

      {(parentProject || parentGoal) && (
        <button
          type="button"
          className="gw-parent-pill"
          onClick={() =>
            props.onSelect(
              parentProject
                ? { kind: 'project', id: parentProject.id }
                : { kind: 'goal', id: parentGoal!.id },
            )
          }
        >
          <span>Parent {parentProject ? 'Project' : 'Goal'}:</span>{' '}
          <strong>{parentProject?.name ?? parentGoal?.title}</strong> →
        </button>
      )}

      <div className="gw-fields">
        <label>
          Title
          <input
            value={b.get('title')}
            onChange={(e) => b.set('title', e.target.value)}
          />
        </label>
        <label>
          Notes <span className="gw-optional">optional</span>
          <textarea
            rows={2}
            value={b.get('description')}
            onChange={(e) => b.set('description', e.target.value)}
            placeholder="Steps, context, or links"
          />
        </label>
        <div className="gw-field-label">
          Status
          <StatusPills
            value={action.status}
            onChange={props.onStatus}
            options={[
              { id: 'TODO', label: 'To do' },
              { id: 'IN_PROGRESS', label: 'In progress' },
              { id: 'COMPLETED', label: 'Done' },
              { id: 'CANCELLED', label: 'Cancelled' },
            ]}
          />
        </div>
        <label>
          Belongs to
          <select
            value={parentValue}
            onChange={(e) => {
              const val = e.target.value;
              if (!val) {
                props.onMoveParent({ projectId: null, goalId: null });
              } else if (val.startsWith('project:')) {
                props.onMoveParent({ projectId: val.slice(8), goalId: null });
              } else if (val.startsWith('goal:')) {
                props.onMoveParent({ projectId: null, goalId: val.slice(5) });
              }
            }}
          >
            <option value="">Standalone (no Project or Goal)</option>
            <optgroup label="Projects">
              {props.projects.map((pr) => (
                <option key={pr.id} value={`project:${pr.id}`}>
                  Project: {pr.name}
                </option>
              ))}
            </optgroup>
            <optgroup label="Direct Goal Actions">
              {props.goals.map((g) => (
                <option key={g.id} value={`goal:${g.id}`}>
                  Goal: {g.title}
                </option>
              ))}
            </optgroup>
          </select>
        </label>
        <div className="gw-field-grid">
          <label>
            Priority
            <select
              value={b.get('priority')}
              onChange={(e) => b.set('priority', e.target.value)}
            >
              {ACTION_PRIORITIES.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.label}
                </option>
              ))}
            </select>
          </label>
          <label>
            Recurrence
            <select
              value={b.get('recurrenceRule')}
              onChange={(e) => b.set('recurrenceRule', e.target.value)}
            >
              <option value="">One-time</option>
              <option value="DAILY">Daily</option>
              <option value="WEEKLY">Weekly</option>
              <option value="MONTHLY">Monthly</option>
            </select>
          </label>
        </div>
        <div className="gw-field-grid">
          <label>
            Due date
            <input
              type="date"
              value={b.get('dueDate')}
              onChange={(e) => b.set('dueDate', e.target.value)}
            />
          </label>
          <label>
            Scheduled date
            <input
              type="date"
              value={b.get('scheduledDate')}
              onChange={(e) => b.set('scheduledDate', e.target.value)}
            />
          </label>
        </div>
        <label>
          Estimated duration (minutes)
          <input
            type="number"
            min={1}
            max={1440}
            value={b.get('estimatedDurationMinutes')}
            placeholder="e.g. 30"
            onChange={(e) => b.set('estimatedDurationMinutes', e.target.value)}
          />
        </label>
      </div>

      <EditorFooter
        b={b}
        busy={props.busy}
        label="Action"
        onSave={props.onSave}
        onRevert={props.onRevert}
      >
        <button type="button" className="gw-button" onClick={props.onLog}>
          Log execution
        </button>
        <button type="button" className="gw-button" onClick={props.onDuplicate}>
          Duplicate
        </button>
        <button type="button" className="gw-button danger" onClick={props.onDelete}>
          Delete
        </button>
      </EditorFooter>
    </div>
  );
}
