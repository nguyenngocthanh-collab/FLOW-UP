import { useEffect, useState, type FormEvent } from 'react';
import { Button } from '../../components/ui/Button';
import { Field, TextArea } from '../../components/ui/Field';
import { Modal } from '../../components/ui/Modal';
import { localDateTimeInput } from '../../lib/format';
import { translateStatus, useI18n } from '../../lib/i18n';
import type {
  Action,
  ActionPriority,
  Execution,
  Goal,
  GoalPriorityTier,
  Project,
} from '../../types/domain';

export type GoalModalType = 'goal' | 'milestone' | 'action' | 'execution';

export type CreationParentContext = {
  goalId?: string | null;
  projectId?: string | null;
};

interface GoalModalsProps {
  modal: GoalModalType | null;
  busy: boolean;
  goals: Goal[];
  projects: Project[];
  defaultParent?: CreationParentContext;
  executionAction: Action | null;
  executionData: Execution | null;
  onClose: () => void;
  onSubmitGoal: (event: FormEvent<HTMLFormElement>) => Promise<void>;
  onSubmitMilestone: (event: FormEvent<HTMLFormElement>) => Promise<void>;
  onSubmitAction: (event: FormEvent<HTMLFormElement>) => Promise<void>;
  onSubmitExecution: (event: FormEvent<HTMLFormElement>) => Promise<void>;
}

const PRIORITY_TIER_IDS: GoalPriorityTier[] = [
  'TIER_1',
  'TIER_2',
  'MAINTENANCE',
  'ON_HOLD',
  'SOMEDAY',
];

const ACTION_PRIORITY_IDS: ActionPriority[] = ['LOW', 'MEDIUM', 'HIGH', 'URGENT'];

export function GoalModals({
  modal,
  busy,
  goals,
  projects,
  defaultParent,
  executionAction,
  executionData,
  onClose,
  onSubmitGoal,
  onSubmitMilestone,
  onSubmitAction,
  onSubmitExecution,
}: GoalModalsProps) {
  const { lang, t } = useI18n();
  const activeGoals = goals.filter((g) => !g.archivedAt && g.status !== 'ARCHIVED');
  const activeProjects = projects.filter((p) => !p.archivedAt && p.status !== 'ARCHIVED');

  const initialActionParent = defaultParent?.projectId
    ? `project:${defaultParent.projectId}`
    : defaultParent?.goalId
      ? `goal:${defaultParent.goalId}`
      : '';

  const initialMilestoneParent = defaultParent?.projectId
    ? `project:${defaultParent.projectId}`
    : defaultParent?.goalId
      ? `goal:${defaultParent.goalId}`
      : activeGoals[0]
        ? `goal:${activeGoals[0].id}`
        : activeProjects[0]
          ? `project:${activeProjects[0].id}`
          : '';

  const [actionParent, setActionParent] = useState(initialActionParent);
  const [milestoneParent, setMilestoneParent] = useState(initialMilestoneParent);

  useEffect(() => {
    if (modal === 'action') {
      setActionParent(initialActionParent);
    } else if (modal === 'milestone') {
      setMilestoneParent(initialMilestoneParent);
    }
  }, [modal, initialActionParent, initialMilestoneParent]);

  return (
    <>
      {modal === 'goal' && (
        <Modal title={t('Tạo Mục tiêu mới', 'Create a Goal')} onClose={onClose}>
          <form className="form-stack" onSubmit={onSubmitGoal}>
            <Field
              label={t('Tên mục tiêu', 'Goal title')}
              name="title"
              placeholder={t(
                'VD: Ra mắt sản phẩm khởi nghiệp, Chạy bền 5km',
                'e.g. Launch startup MVP, Run a 5K',
              )}
              required
              maxLength={160}
              autoFocus
            />
            <TextArea
              label={t('Mô tả', 'Description')}
              name="description"
              placeholder={t(
                'Kết quả hoặc trạng thái bạn muốn đạt tới là gì?',
                'What future outcome or state do you want to achieve?',
              )}
            />
            <Field
              label={t('Tiêu chí thành công (tùy chọn)', 'Success criteria (optional)')}
              name="successCriteria"
              placeholder={t(
                'Làm sao để kiểm chứng bạn đã đạt mục tiêu này?',
                'How will you verify this Goal is achieved?',
              )}
              maxLength={2000}
            />
            <div className="gw-form-row">
              <label className="field">
                <span>{t('Hạng ưu tiên', 'Priority tier')}</span>
                <select name="priorityTier" defaultValue="TIER_1">
                  {PRIORITY_TIER_IDS.map((tier) => (
                    <option key={tier} value={tier}>
                      {translateStatus(tier, lang)}
                    </option>
                  ))}
                </select>
              </label>
              <Field
                label={t('Phân bổ thời gian % (tùy chọn)', 'Time allocation % (optional)')}
                name="timeAllocationWeight"
                type="number"
                min={0}
                max={100}
                placeholder="VD: 50"
              />
            </div>
            <div className="gw-form-row">
              <Field
                label={t('Lĩnh vực (tùy chọn)', 'Category (optional)')}
                name="category"
                placeholder={t('VD: Khởi nghiệp, Sức khỏe, Học tập', 'e.g. Startup, Health, Study')}
                maxLength={80}
              />
              <Field
                label={t('Ngày mục tiêu (tùy chọn)', 'Target date (optional)')}
                name="targetDate"
                type="date"
              />
            </div>
            <div className="modal__actions">
              <Button type="button" variant="quiet" onClick={onClose}>
                {t('Hủy', 'Cancel')}
              </Button>
              <Button disabled={busy}>
                {busy ? t('Đang lưu…', 'Saving…') : t('Lưu Mục tiêu', 'Save Goal')}
              </Button>
            </div>
          </form>
        </Modal>
      )}

      {modal === 'milestone' && (
        <Modal title={t('Thêm Cột mốc kiểm chứng', 'Add a Milestone')} onClose={onClose}>
          <form className="form-stack" onSubmit={onSubmitMilestone}>
            <Field
              label={t('Tên cột mốc', 'Milestone title')}
              name="title"
              placeholder={t(
                'VD: Hoàn thiện bản MVP dùng được, Đạt 20 người dùng thử',
                'e.g. MVP usable, First 20 beta users',
              )}
              required
              maxLength={160}
              autoFocus
            />
            <label className="field">
              <span>{t('Thuộc Mục tiêu hoặc Dự án', 'Parent (Goal or Project)')}</span>
              <select
                name="parentRef"
                value={milestoneParent}
                onChange={(e) => setMilestoneParent(e.target.value)}
                required
              >
                {activeGoals.length > 0 && (
                  <optgroup label={t('Mục tiêu', 'Goals')}>
                    {activeGoals.map((g) => (
                      <option key={g.id} value={`goal:${g.id}`}>
                        {t('Mục tiêu', 'Goal')}: {g.title}
                      </option>
                    ))}
                  </optgroup>
                )}
                {activeProjects.length > 0 && (
                  <optgroup label={t('Dự án', 'Projects')}>
                    {activeProjects.map((pr) => (
                      <option key={pr.id} value={`project:${pr.id}`}>
                        {t('Dự án', 'Project')}: {pr.name}
                      </option>
                    ))}
                  </optgroup>
                )}
              </select>
            </label>
            <Field
              label={t('Điều kiện hoàn thành (tùy chọn)', 'Completion criteria (optional)')}
              name="completionCriteria"
              placeholder={t(
                'Bằng chứng cụ thể xác nhận đã vượt qua cột mốc này',
                'Verifiable proof this checkpoint is met',
              )}
              maxLength={2000}
            />
            <TextArea
              label={t('Mô tả thêm (tùy chọn)', 'Description (optional)')}
              name="description"
              placeholder={t('Ghi chú bổ sung cho cột mốc', 'Additional notes about this checkpoint')}
            />
            <Field
              label={t('Ngày mục tiêu (tùy chọn)', 'Target date (optional)')}
              name="targetDate"
              type="date"
            />
            <div className="modal__actions">
              <Button type="button" variant="quiet" onClick={onClose}>
                {t('Hủy', 'Cancel')}
              </Button>
              <Button disabled={busy || (!activeGoals.length && !activeProjects.length)}>
                {t('Thêm Cột mốc', 'Add Milestone')}
              </Button>
            </div>
          </form>
        </Modal>
      )}

      {modal === 'action' && (
        <Modal title={t('Thêm Hành động / Công việc', 'Add an Action')} onClose={onClose}>
          <form className="form-stack" onSubmit={onSubmitAction}>
            <Field
              label={t('Tên công việc', 'Action')}
              name="title"
              placeholder={t(
                'VD: Viết slide demo, Họp đột xuất 15h, Mua dây mạng',
                'e.g. Draft demo slides, Team sync at 3pm',
              )}
              required
              maxLength={160}
              autoFocus
            />
            <label className="field">
              <span>{t('Gắn với (tùy chọn)', 'Belongs to (optional)')}</span>
              <select
                name="parentRef"
                value={actionParent}
                onChange={(e) => setActionParent(e.target.value)}
              >
                <option value="">
                  {t('Công việc lẻ (không thuộc Mục tiêu hay Dự án)', 'Standalone Action (no Goal or Project)')}
                </option>
                {activeProjects.length > 0 && (
                  <optgroup label={t('Dự án (Công việc bàn giao)', 'Projects (Deliverable work)')}>
                    {activeProjects.map((pr) => (
                      <option key={pr.id} value={`project:${pr.id}`}>
                        {t('Dự án', 'Project')}: {pr.name}
                      </option>
                    ))}
                  </optgroup>
                )}
                {activeGoals.length > 0 && (
                  <optgroup label={t('Hành động trực tiếp của Mục tiêu (Thói quen / duy trì)', 'Direct Goal Actions (Habits & maintenance)')}>
                    {activeGoals.map((g) => (
                      <option key={g.id} value={`goal:${g.id}`}>
                        {t('Mục tiêu', 'Goal')}: {g.title}
                      </option>
                    ))}
                  </optgroup>
                )}
              </select>
            </label>
            <div className="gw-form-row">
              <label className="field">
                <span>{t('Mức ưu tiên', 'Priority')}</span>
                <select name="priority" defaultValue="MEDIUM">
                  {ACTION_PRIORITY_IDS.map((pr) => (
                    <option key={pr} value={pr}>
                      {translateStatus(pr, lang)}
                    </option>
                  ))}
                </select>
              </label>
              <label className="field">
                <span>{t('Lặp lại (tùy chọn)', 'Recurrence (optional)')}</span>
                <select name="recurrenceRule" defaultValue="">
                  <option value="">{t('Một lần', 'One-time')}</option>
                  <option value="DAILY">{t('Hằng ngày', 'Daily')}</option>
                  <option value="WEEKLY">{t('Hằng tuần', 'Weekly')}</option>
                  <option value="MONTHLY">{t('Hằng tháng', 'Monthly')}</option>
                </select>
              </label>
            </div>
            <div className="gw-form-row">
              <Field label={t('Hạn chót (tùy chọn)', 'Due date (optional)')} name="dueDate" type="date" />
              <Field label={t('Ngày dự kiến làm (tùy chọn)', 'Scheduled date (optional)')} name="scheduledDate" type="date" />
            </div>
            <Field
              label={t('Thời lượng ước tính theo phút (tùy chọn)', 'Estimated duration in minutes (optional)')}
              name="estimatedDurationMinutes"
              type="number"
              min={1}
              max={1440}
              placeholder="VD: 45"
            />
            <TextArea
              label={t('Ghi chú (tùy chọn)', 'Notes (optional)')}
              name="description"
              placeholder={t('Các bước nhỏ hoặc ngữ cảnh cần nhớ', 'Helpful details or steps')}
            />
            <div className="modal__actions">
              <Button type="button" variant="quiet" onClick={onClose}>
                {t('Hủy', 'Cancel')}
              </Button>
              <Button disabled={busy}>{t('Thêm công việc', 'Add Action')}</Button>
            </div>
          </form>
        </Modal>
      )}

      {modal === 'execution' && executionAction && (
        <Modal
          title={`${t('Ghi nhận thực thi', 'Log execution')} · ${executionAction.title}`}
          onClose={onClose}
        >
          <form className="form-stack" onSubmit={onSubmitExecution}>
            {executionData?.executionNote && (
              <p className="inline-success">
                {t('Ghi chú gần nhất', 'Existing note')}: {executionData.executionNote}
              </p>
            )}
            <Field
              label={t('Bắt đầu lúc', 'Started at')}
              name="actualStartedAt"
              type="datetime-local"
              defaultValue={localDateTimeInput(executionData?.actualStartedAt)}
            />
            <Field
              label={t('Hoàn thành lúc', 'Completed at')}
              name="actualCompletedAt"
              type="datetime-local"
              defaultValue={localDateTimeInput(executionData?.actualCompletedAt)}
            />
            <TextArea
              label={t('Ghi chú kết quả thực thi', 'Execution note')}
              name="executionNote"
              placeholder={t(
                'Điều gì đã diễn ra thuận lợi hoặc còn vướng mắc?',
                'What happened while working on this action?',
              )}
              defaultValue={executionData?.executionNote ?? ''}
            />
            <div className="modal__actions">
              <Button type="button" variant="quiet" onClick={onClose}>
                {t('Hủy', 'Cancel')}
              </Button>
              <Button disabled={busy}>
                {busy ? t('Đang lưu…', 'Saving…') : t('Lưu ghi nhận', 'Save execution')}
              </Button>
            </div>
          </form>
        </Modal>
      )}
    </>
  );
}
