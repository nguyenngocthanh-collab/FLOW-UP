import type { FormEvent } from 'react';
import { Button } from '../../components/ui/Button';
import { Field, TextArea } from '../../components/ui/Field';
import { Modal } from '../../components/ui/Modal';
import { translateStatus, useI18n } from '../../lib/i18n';
import type { Goal, ProjectStatus } from '../../types/domain';

interface ProjectFormModalProps {
  busy: boolean;
  goals: Goal[];
  defaultGoalId?: string | null;
  onClose: () => void;
  onSubmit: (event: FormEvent<HTMLFormElement>) => Promise<void>;
}

const PROJECT_STATUS_IDS: ProjectStatus[] = ['ACTIVE', 'ON_HOLD', 'COMPLETED', 'CANCELLED'];

export function ProjectFormModal({
  busy,
  goals,
  defaultGoalId = null,
  onClose,
  onSubmit,
}: ProjectFormModalProps) {
  const { lang, t } = useI18n();

  return (
    <Modal title={t('Tạo Dự án mới', 'Create a project')} onClose={onClose}>
      <form className="form-stack" onSubmit={onSubmit}>
        <Field
          label={t('Tên dự án', 'Project name')}
          name="name"
          placeholder={t(
            'VD: Hoàn thiện FLOW-UP v1.0 hoặc Ôn thi Cơ sở dữ liệu',
            'e.g. Build FLOW-UP MVP or Prepare for Database Exam',
          )}
          required
          maxLength={120}
          autoFocus
        />
        <TextArea
          label={t('Mô tả đầu ra', 'Description')}
          name="description"
          placeholder={t(
            'Dự án này sẽ bàn giao sản phẩm hoặc kết quả cụ thể nào?',
            'What concrete deliverable will this project produce?',
          )}
        />
        <label className="field">
          <span>{t('Gắn với Mục tiêu (tùy chọn)', 'Primary Goal (optional)')}</span>
          <select name="goalId" defaultValue={defaultGoalId ?? ''}>
            <option value="">
              {t('Dự án độc lập (không gắn Mục tiêu)', 'Independent project (no Goal)')}
            </option>
            {goals
              .filter((g) => !g.archivedAt && g.status !== 'ARCHIVED')
              .map((g) => (
                <option key={g.id} value={g.id}>
                  {g.title}
                </option>
              ))}
          </select>
        </label>
        <div className="gw-form-row">
          <Field label={t('Ngày bắt đầu', 'Start date')} name="startDate" type="date" />
          <Field label={t('Hạn chót', 'Deadline')} name="deadline" type="date" />
        </div>
        <label className="field">
          <span>{t('Trạng thái', 'Status')}</span>
          <select name="status" defaultValue="ACTIVE">
            {PROJECT_STATUS_IDS.map((s) => (
              <option key={s} value={s}>
                {translateStatus(s, lang)}
              </option>
            ))}
          </select>
        </label>
        <div className="modal__actions">
          <Button type="button" variant="quiet" onClick={onClose}>
            {t('Hủy', 'Cancel')}
          </Button>
          <Button disabled={busy}>
            {busy ? t('Đang tạo…', 'Creating…') : t('Tạo dự án', 'Create project')}
          </Button>
        </div>
      </form>
    </Modal>
  );
}
