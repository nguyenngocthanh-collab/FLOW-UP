import { type FormEvent, type ReactNode } from 'react';
import { formatDateLabel } from '../../lib/format';
import { translateStatus, useI18n } from '../../lib/i18n';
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

const GOAL_TIER_IDS: GoalPriorityTier[] = ['TIER_1', 'TIER_2', 'MAINTENANCE', 'ON_HOLD', 'SOMEDAY'];
const GOAL_STATUS_IDS: GoalStatus[] = ['ACTIVE', 'ON_HOLD', 'COMPLETED', 'CANCELLED'];
const PROJECT_STATUS_IDS: ProjectStatus[] = ['ACTIVE', 'ON_HOLD', 'COMPLETED', 'CANCELLED'];
const ACTION_PRIORITY_IDS: ActionPriority[] = ['LOW', 'MEDIUM', 'HIGH', 'URGENT'];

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
  const { t } = useI18n();
  return (
    <div className="gw-editor-footer">
      <span className={`gw-dirty ${b.dirty ? 'on' : ''}`}>
        {b.dirty ? t('Có thay đổi chưa lưu', 'Unsaved changes') : t('Đã lưu tất cả', 'All changes saved')}
      </span>
      <div className="gw-editor-actions">
        {children}
        <button
          type="button"
          className="gw-button"
          disabled={!b.dirty}
          onClick={() => onRevert(b.key)}
        >
          {t('Hoàn tác', 'Revert')}
        </button>
        <button
          type="button"
          className="gw-button primary"
          disabled={!b.dirty || busy}
          onClick={() => onSave(b.key)}
        >
          {t('Lưu', 'Save')} {label}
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
  const { lang, t } = useI18n();
  const { goal, bind: b } = props;
  const doneActions = props.allGoalActions.filter((a) => a.status === 'COMPLETED').length;
  const doneMilestones = props.milestones.filter((m) => m.status === 'COMPLETED').length;
  const progressFormula = String(props.progress?.goalProgress.calculationContext?.formula ?? '');

  return (
    <div className="gw-editor">
      <div className="gw-editor-head">
        <div>
          <span className="gw-kind goal">{t('Mục tiêu · Kết quả mong muốn', 'Goal · Desired Outcome')}</span>
          <h2>{b.get('title') || t('Mục tiêu chưa đặt tên', 'Untitled Goal')}</h2>
        </div>
        <span className="gw-status">{translateStatus(b.get('status'), lang)}</span>
      </div>

      <div className="gw-fields">
        <label>
          {t('Tiêu đề', 'Title')}
          <input
            value={b.get('title')}
            onChange={(e) => b.set('title', e.target.value)}
          />
        </label>
        <label>
          {t('Mô tả', 'Description')}
          <textarea
            rows={2}
            value={b.get('description')}
            onChange={(e) => b.set('description', e.target.value)}
            placeholder={t('Vì sao mục tiêu này quan trọng với bạn?', 'Why does this outcome matter?')}
          />
        </label>
        <label>
          {t('Tiêu chí thành công', 'Success criteria')}
          <input
            value={b.get('successCriteria')}
            onChange={(e) => b.set('successCriteria', e.target.value)}
            placeholder={t('Dấu hiệu kiểm chứng khi hoàn thành', 'How will you verify achievement?')}
          />
        </label>
        <div className="gw-field-grid">
          <label>
            {t('Hạng ưu tiên', 'Priority tier')}
            <select
              value={b.get('priorityTier')}
              onChange={(e) => b.set('priorityTier', e.target.value)}
            >
              {GOAL_TIER_IDS.map((tier) => (
                <option key={tier} value={tier}>
                  {translateStatus(tier, lang)}
                </option>
              ))}
            </select>
          </label>
          <label>
            {t('Phân bổ thời gian %', 'Time allocation %')}
            <input
              type="number"
              min={0}
              max={100}
              value={b.get('timeAllocationWeight')}
              placeholder="VD: 50"
              onChange={(e) => b.set('timeAllocationWeight', e.target.value)}
            />
          </label>
        </div>
        <div className="gw-field-grid">
          <label>
            {t('Trạng thái', 'Status')}
            <select
              value={b.get('status')}
              onChange={(e) => b.set('status', e.target.value)}
            >
              {GOAL_STATUS_IDS.map((s) => (
                <option key={s} value={s}>
                  {translateStatus(s, lang)}
                </option>
              ))}
            </select>
          </label>
          <label>
            {t('Ngày mục tiêu', 'Target date')}
            <input
              type="date"
              value={b.get('targetDate')}
              onChange={(e) => b.set('targetDate', e.target.value)}
            />
          </label>
        </div>
        <label>
          {t('Lĩnh vực', 'Category / domain')}
          <input
            value={b.get('category')}
            placeholder={t('VD: Khởi nghiệp, Sức khỏe, Học tập', 'e.g. Career, Startup, Health')}
            onChange={(e) => b.set('category', e.target.value)}
          />
        </label>
      </div>

      {/* Progress & Execution Distinction */}
      <div className="gw-editor-section">
        <div className="gw-section-title">
          <h3>{t('Tiến độ & Thực thi', 'Progress & execution')}</h3>
          <span>{progressFormula || t('Tách bạch Kết quả và Hành động', 'Outcome separate from activity')}</span>
        </div>
        <div className="gw-metric-grid">
          <div className="gw-metric-box">
            <small>{t('Tiến độ kết quả', 'Outcome progress')}</small>
            <strong>
              {props.progress?.goalProgress.progressValue == null
                ? t('Chưa có dữ liệu', 'No data yet')
                : `${Math.round(props.progress.goalProgress.progressValue)}%`}
            </strong>
          </div>
          <div className="gw-metric-box">
            <small>{t('Cột mốc', 'Milestones')}</small>
            <strong>
              {doneMilestones} / {props.milestones.length}
            </strong>
          </div>
          <div className="gw-metric-box">
            <small>{t('Hành động xong', 'Actions done')}</small>
            <strong>
              {doneActions} / {props.allGoalActions.length}
            </strong>
          </div>
        </div>
        {props.allGoalActions.length > 0 && (
          <div className="gw-inline-progress">
            <ProgressBar value={(doneActions / props.allGoalActions.length) * 100} />
            <span>
              {Math.round((doneActions / props.allGoalActions.length) * 100)}% {t('việc đã xong', 'tasks done')}
            </span>
          </div>
        )}
      </div>

      {/* Inside this Goal */}
      <div className="gw-editor-section">
        <div className="gw-section-title">
          <h3>{t('Dự án & mục trực tiếp', 'Projects & direct items')}</h3>
          <div className="gw-mini-actions">
            <button type="button" className="gw-chip-btn" onClick={props.onAddProject}>
              + {t('Dự án', 'Project')}
            </button>
            <button type="button" className="gw-chip-btn" onClick={props.onAddMilestone}>
              + {t('Cột mốc', 'Milestone')}
            </button>
            <button type="button" className="gw-chip-btn" onClick={props.onAddAction}>
              + {t('Việc', 'Action')}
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
                  {t('Dự án', 'Project')} · {translateStatus(pr.status, lang)}
                  {pr.deadline ? ` · ${t('Hạn', 'Due')} ${formatDateLabel(pr.deadline, '', lang)}` : ''}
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
                <small>{t('Cột mốc', 'Milestone')} · {translateStatus(m.status, lang)}</small>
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
                  {t('Hành động trực tiếp', 'Direct Action')}
                  {a.recurrenceRule ? ` · ↻ ${a.recurrenceRule}` : ''} ·{' '}
                  {translateStatus(a.status, lang)}
                </small>
              </span>
              <b>›</b>
            </button>
          ))}
          {!props.projects.length && !props.milestones.length && !props.directActions.length && (
            <p className="gw-muted-note">
              {t(
                `Mục tiêu "${goal.title}" hiện mới là dự định — chưa có Dự án, Cột mốc hay Hành động nào.`,
                `No Projects, Milestones, or direct Actions under ${goal.title} yet.`,
              )}
            </p>
          )}
        </div>
      </div>

      {/* Measurements */}
      <div className="gw-editor-section">
        <div className="gw-section-title">
          <h3>{t('Chỉ số đo (KPI)', 'Measurements')}</h3>
          <button
            type="button"
            className="gw-chip-btn"
            onClick={() => props.setMeasurementFormOpen((open) => !open)}
          >
            {props.measurementFormOpen ? t('Đóng', 'Close') : t('+ Thêm chỉ số', '+ Add measurement')}
          </button>
        </div>

        {props.measurementFormOpen && (
          <form className="gw-measure-form" onSubmit={props.onSaveMeasurement}>
            <label>
              {t('Bạn muốn đo lường chỉ số nào?', 'What will you measure?')}
              <input
                value={props.measurementLabel}
                onChange={(e) => props.setMeasurementLabel(e.target.value)}
                placeholder={t('VD: Số buổi chạy/tuần, Người dùng thử nghiệm', 'e.g. Runs per week, Beta users')}
                required
              />
            </label>
            <div className="gw-field-grid">
              <label>
                {t('Loại dữ liệu', 'Type')}
                <select
                  value={props.measurementType}
                  onChange={(e) =>
                    props.setMeasurementType(e.target.value as Measurement['valueType'])
                  }
                >
                  <option value="NUMBER">{t('Số lượng', 'Number')}</option>
                  <option value="BOOLEAN">{t('Đạt / Chưa đạt', 'Yes / No')}</option>
                  <option value="TEXT">{t('Ghi chú chữ', 'Text')}</option>
                </select>
              </label>
              <label>
                {t('Đơn vị (tùy chọn)', 'Unit (optional)')}
                <input
                  value={props.measurementUnit}
                  disabled={props.measurementType !== 'NUMBER'}
                  onChange={(e) => props.setMeasurementUnit(e.target.value)}
                  placeholder={t('VD: buổi, km, %, người', 'e.g. runs, km, %')}
                />
              </label>
            </div>
            <label>
              {t('Mục tiêu cần đạt (tùy chọn)', 'Target (optional)')}
              <input
                value={props.measurementTarget}
                onChange={(e) => props.setMeasurementTarget(e.target.value)}
                placeholder="VD: 20"
              />
            </label>
            <button type="submit" className="gw-button primary" disabled={props.busy}>
              {t('Lưu chỉ số', 'Save measurement')}
            </button>
          </form>
        )}

        {props.measurementLoadState === 'ERROR' && (
          <p className="gw-muted-note">
            {t('Không tải được chỉ số đo.', 'Measurements unavailable.')}{' '}
            <button type="button" className="text-link" onClick={props.onRefreshMeasurements}>
              {t('Thử lại', 'Retry')}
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
                        : t('Chưa ghi số liệu', 'No records yet')}
                      {m.targetValue !== null
                        ? ` · ${t('Mục tiêu', 'Target')} ${m.targetValue}${m.unit ? ` ${m.unit}` : ''}`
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
                    {t('Sửa', 'Edit')}
                  </button>
                </div>

                {props.editingMeasurement === m.id && (
                  <form
                    className="gw-measure-edit"
                    onSubmit={(e) => void props.onSaveMeasurementEdit(e, m)}
                  >
                    <input name="label" defaultValue={m.label} required />
                    {m.valueType === 'NUMBER' && (
                      <input name="unit" defaultValue={m.unit ?? ''} placeholder={t('Đơn vị', 'Unit')} />
                    )}
                    <input
                      name="targetValue"
                      defaultValue={m.targetValue === null ? '' : String(m.targetValue)}
                      placeholder={t('Mục tiêu', 'Target')}
                    />
                    <button type="submit" className="gw-button">
                      {t('Cập nhật', 'Update')}
                    </button>
                  </form>
                )}

                <div className="gw-measure-record">
                  <input
                    aria-label={t('Ghi nhận giá trị', 'Record value')}
                    placeholder={`${t('Nhập giá trị mới cho', 'Record')} ${m.label.toLowerCase()}…`}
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
                    {t('Ghi nhận', 'Record')}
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
        label={t('Mục tiêu', 'Goal')}
        onSave={props.onSave}
        onRevert={props.onRevert}
      >
        <button type="button" className="gw-button" onClick={props.onArchive}>
          {t('Lưu trữ', 'Archive')}
        </button>
        <button type="button" className="gw-button danger" onClick={props.onDelete}>
          {t('Xóa', 'Delete')}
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
  const { lang, t } = useI18n();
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
            {parentGoal ? t('Dự án · Thuộc Mục tiêu', 'Project · Goal deliverable') : t('Dự án độc lập', 'Independent Project')}
          </span>
          <h2>{b.get('name') || t('Dự án chưa đặt tên', 'Untitled Project')}</h2>
        </div>
        <span className="gw-status">{translateStatus(b.get('status'), lang)}</span>
      </div>

      {parentGoal && (
        <button
          type="button"
          className="gw-parent-pill"
          onClick={() => props.onSelect({ kind: 'goal', id: parentGoal.id })}
        >
          <span>{t('Mục tiêu cha:', 'Parent Goal:')}</span> <strong>{parentGoal.title}</strong> →
        </button>
      )}

      <div className="gw-fields">
        <label>
          {t('Tên dự án', 'Name')}
          <input
            value={b.get('name')}
            onChange={(e) => b.set('name', e.target.value)}
          />
        </label>
        <label>
          {t('Mô tả', 'Description')}
          <textarea
            rows={2}
            value={b.get('description')}
            onChange={(e) => b.set('description', e.target.value)}
            placeholder={t('Sản phẩm hoặc phạm vi bàn giao cụ thể', 'Concrete outcome or deliverable scope')}
          />
        </label>
        <label>
          {t('Gắn với Mục tiêu', 'Primary Goal')}
          <select
            value={project.goalId ?? ''}
            onChange={(e) => props.onMoveToGoal(e.target.value || null)}
          >
            <option value="">{t('Dự án độc lập (không gắn Mục tiêu)', 'Independent project (no Goal)')}</option>
            {props.goals.map((g) => (
              <option key={g.id} value={g.id}>
                {g.title}
              </option>
            ))}
          </select>
        </label>
        <div className="gw-field-grid">
          <label>
            {t('Ngày bắt đầu', 'Start date')}
            <input
              type="date"
              value={b.get('startDate')}
              onChange={(e) => b.set('startDate', e.target.value)}
            />
          </label>
          <label>
            {t('Hạn chót', 'Deadline')}
            <input
              type="date"
              value={b.get('deadline')}
              onChange={(e) => b.set('deadline', e.target.value)}
            />
          </label>
        </div>
        <label>
          {t('Trạng thái', 'Status')}
          <select
            value={b.get('status')}
            onChange={(e) => b.set('status', e.target.value)}
          >
            {PROJECT_STATUS_IDS.map((s) => (
              <option key={s} value={s}>
                {translateStatus(s, lang)}
              </option>
            ))}
          </select>
        </label>
      </div>

      <div className="gw-editor-section">
        <div className="gw-section-title">
          <h3>{t('Tiến độ bàn giao', 'Deliverable progress')}</h3>
          <span>
            {doneActions}/{props.actions.length} {t('việc', 'actions')} · {doneMilestones}/{props.milestones.length} {t('cột mốc', 'milestones')}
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
            + {t('Cột mốc', 'Milestone')}
          </button>
          <button type="button" className="gw-chip-btn" onClick={props.onAddAction}>
            + {t('Việc', 'Action')}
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
                <small>{t('Cột mốc', 'Milestone')} · {translateStatus(m.status, lang)}</small>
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
                <small>{t('Hành động', 'Action')} · {translateStatus(a.status, lang)}</small>
              </span>
              <b>›</b>
            </button>
          ))}
        </div>
      </div>

      <EditorFooter
        b={b}
        busy={props.busy}
        label={t('Dự án', 'Project')}
        onSave={props.onSave}
        onRevert={props.onRevert}
      >
        <button type="button" className="gw-button" onClick={props.onArchive}>
          {t('Lưu trữ', 'Archive')}
        </button>
        <button type="button" className="gw-button danger" onClick={props.onDelete}>
          {t('Xóa', 'Delete')}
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
  const { lang, t } = useI18n();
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
          <span className="gw-kind milestone">{t('Cột mốc · Điểm kiểm chứng', 'Milestone · Verifiable Checkpoint')}</span>
          <h2>{b.get('title') || t('Cột mốc chưa đặt tên', 'Untitled Milestone')}</h2>
        </div>
        <span className="gw-status">{translateStatus(milestone.status, lang)}</span>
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
          <span>{parentGoal ? t('Mục tiêu cha:', 'Parent Goal:') : t('Dự án cha:', 'Parent Project:')}</span>{' '}
          <strong>{parentGoal?.title ?? parentProject?.name}</strong> →
        </button>
      )}

      <div className="gw-fields">
        <label>
          {t('Tiêu đề', 'Title')}
          <input
            value={b.get('title')}
            onChange={(e) => b.set('title', e.target.value)}
          />
        </label>
        <label>
          {t('Điều kiện hoàn thành', 'Completion criteria')}
          <input
            value={b.get('completionCriteria')}
            onChange={(e) => b.set('completionCriteria', e.target.value)}
            placeholder={t('Bằng chứng kiểm chứng đã hoàn thành', 'Verifiable proof of completion')}
          />
        </label>
        <label>
          {t('Mô tả', 'Description')}
          <textarea
            rows={2}
            value={b.get('description')}
            onChange={(e) => b.set('description', e.target.value)}
          />
        </label>
        <label>
          {t('Ngày mục tiêu', 'Target date')}
          <input
            type="date"
            value={b.get('targetDate')}
            onChange={(e) => b.set('targetDate', e.target.value)}
          />
        </label>
        <label>
          {t('Thuộc Mục tiêu hoặc Dự án', 'Parent (Goal or Project)')}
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
            <optgroup label={t('Mục tiêu', 'Goals')}>
              {props.goals.map((g) => (
                <option key={g.id} value={`goal:${g.id}`}>
                  {t('Mục tiêu', 'Goal')}: {g.title}
                </option>
              ))}
            </optgroup>
            <optgroup label={t('Dự án', 'Projects')}>
              {props.projects.map((pr) => (
                <option key={pr.id} value={`project:${pr.id}`}>
                  {t('Dự án', 'Project')}: {pr.name}
                </option>
              ))}
            </optgroup>
          </select>
        </label>
      </div>

      <EditorFooter
        b={b}
        busy={props.busy}
        label={t('Cột mốc', 'Milestone')}
        onSave={props.onSave}
        onRevert={props.onRevert}
      >
        <button type="button" className="gw-button" onClick={props.onToggleComplete}>
          {milestone.status === 'PENDING' ? t('Đánh dấu đạt', 'Mark completed') : t('Mở lại', 'Reopen')}
        </button>
        <button type="button" className="gw-button danger" onClick={props.onDelete}>
          {t('Xóa', 'Delete')}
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
  const { lang, t } = useI18n();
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
              ? t('Công việc thuộc Dự án', 'Project Action')
              : action.goalId
                ? t('Hành động trực tiếp của Mục tiêu', 'Direct Goal Action')
                : t('Công việc lẻ', 'Standalone Action')}
          </span>
          <h2>{b.get('title') || t('Việc chưa đặt tên', 'Untitled Action')}</h2>
        </div>
        <span className="gw-status">{translateStatus(action.status, lang)}</span>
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
          <span>{parentProject ? t('Dự án cha:', 'Parent Project:') : t('Mục tiêu cha:', 'Parent Goal:')}</span>{' '}
          <strong>{parentProject?.name ?? parentGoal?.title}</strong> →
        </button>
      )}

      <div className="gw-fields">
        <label>
          {t('Tên công việc', 'Title')}
          <input
            value={b.get('title')}
            onChange={(e) => b.set('title', e.target.value)}
          />
        </label>
        <label>
          {t('Ghi chú', 'Notes')} <span className="gw-optional">{t('tùy chọn', 'optional')}</span>
          <textarea
            rows={2}
            value={b.get('description')}
            onChange={(e) => b.set('description', e.target.value)}
            placeholder={t('Các bước thực hiện, ngữ cảnh hoặc đường dẫn', 'Steps, context, or links')}
          />
        </label>
        <div className="gw-field-label">
          {t('Trạng thái', 'Status')}
          <StatusPills
            value={action.status}
            onChange={props.onStatus}
            options={[
              { id: 'TODO', label: t('Cần làm', 'To do') },
              { id: 'IN_PROGRESS', label: t('Đang làm', 'In progress') },
              { id: 'COMPLETED', label: t('Hoàn thành', 'Done') },
              { id: 'CANCELLED', label: t('Hủy', 'Cancelled') },
            ]}
          />
        </div>
        <label>
          {t('Thuộc về', 'Belongs to')}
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
            <option value="">{t('Công việc lẻ (không gắn Dự án/Mục tiêu)', 'Standalone (no Project or Goal)')}</option>
            <optgroup label={t('Dự án', 'Projects')}>
              {props.projects.map((pr) => (
                <option key={pr.id} value={`project:${pr.id}`}>
                  {t('Dự án', 'Project')}: {pr.name}
                </option>
              ))}
            </optgroup>
            <optgroup label={t('Hành động trực tiếp của Mục tiêu', 'Direct Goal Actions')}>
              {props.goals.map((g) => (
                <option key={g.id} value={`goal:${g.id}`}>
                  {t('Mục tiêu', 'Goal')}: {g.title}
                </option>
              ))}
            </optgroup>
          </select>
        </label>
        <div className="gw-field-grid">
          <label>
            {t('Mức ưu tiên', 'Priority')}
            <select
              value={b.get('priority')}
              onChange={(e) => b.set('priority', e.target.value)}
            >
              {ACTION_PRIORITY_IDS.map((p) => (
                <option key={p} value={p}>
                  {translateStatus(p, lang)}
                </option>
              ))}
            </select>
          </label>
          <label>
            {t('Lặp lại', 'Recurrence')}
            <select
              value={b.get('recurrenceRule')}
              onChange={(e) => b.set('recurrenceRule', e.target.value)}
            >
              <option value="">{t('Một lần', 'One-time')}</option>
              <option value="DAILY">{t('Hằng ngày', 'Daily')}</option>
              <option value="WEEKLY">{t('Hằng tuần', 'Weekly')}</option>
              <option value="MONTHLY">{t('Hằng tháng', 'Monthly')}</option>
            </select>
          </label>
        </div>
        <div className="gw-field-grid">
          <label>
            {t('Hạn chót', 'Due date')}
            <input
              type="date"
              value={b.get('dueDate')}
              onChange={(e) => b.set('dueDate', e.target.value)}
            />
          </label>
          <label>
            {t('Ngày dự kiến làm', 'Scheduled date')}
            <input
              type="date"
              value={b.get('scheduledDate')}
              onChange={(e) => b.set('scheduledDate', e.target.value)}
            />
          </label>
        </div>
        <label>
          {t('Thời lượng ước tính (phút)', 'Estimated duration (minutes)')}
          <input
            type="number"
            min={1}
            max={1440}
            value={b.get('estimatedDurationMinutes')}
            placeholder="VD: 30"
            onChange={(e) => b.set('estimatedDurationMinutes', e.target.value)}
          />
        </label>
      </div>

      <EditorFooter
        b={b}
        busy={props.busy}
        label={t('Hành động', 'Action')}
        onSave={props.onSave}
        onRevert={props.onRevert}
      >
        <button type="button" className="gw-button" onClick={props.onLog}>
          {t('Ghi nhận', 'Log execution')}
        </button>
        <button type="button" className="gw-button" onClick={props.onDuplicate}>
          {t('Nhân bản', 'Duplicate')}
        </button>
        <button type="button" className="gw-button danger" onClick={props.onDelete}>
          {t('Xóa', 'Delete')}
        </button>
      </EditorFooter>
    </div>
  );
}
