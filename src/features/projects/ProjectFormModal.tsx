import type { FormEvent } from 'react';
import { Button } from '../../components/ui/Button';
import { Field, TextArea } from '../../components/ui/Field';
import { Modal } from '../../components/ui/Modal';
import type { Goal, ProjectStatus } from '../../types/domain';

interface ProjectFormModalProps {
  busy: boolean;
  goals: Goal[];
  defaultGoalId?: string | null;
  onClose: () => void;
  onSubmit: (event: FormEvent<HTMLFormElement>) => Promise<void>;
}

const PROJECT_STATUSES: { value: ProjectStatus; label: string }[] = [
  { value: 'ACTIVE', label: 'Active' },
  { value: 'ON_HOLD', label: 'On hold' },
  { value: 'COMPLETED', label: 'Completed' },
  { value: 'CANCELLED', label: 'Cancelled' },
];

export function ProjectFormModal({
  busy,
  goals,
  defaultGoalId = null,
  onClose,
  onSubmit,
}: ProjectFormModalProps) {
  return (
    <Modal title="Create a project" onClose={onClose}>
      <form className="form-stack" onSubmit={onSubmit}>
        <Field
          label="Project name"
          name="name"
          placeholder="e.g. Build FLOW-UP MVP or Prepare for Database Exam"
          required
          maxLength={120}
          autoFocus
        />
        <TextArea
          label="Description"
          name="description"
          placeholder="What concrete deliverable will this project produce?"
        />
        <label className="field">
          <span>Primary Goal (optional)</span>
          <select name="goalId" defaultValue={defaultGoalId ?? ''}>
            <option value="">Independent project (no Goal)</option>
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
          <Field label="Start date" name="startDate" type="date" />
          <Field label="Deadline" name="deadline" type="date" />
        </div>
        <label className="field">
          <span>Status</span>
          <select name="status" defaultValue="ACTIVE">
            {PROJECT_STATUSES.map((s) => (
              <option key={s.value} value={s.value}>
                {s.label}
              </option>
            ))}
          </select>
        </label>
        <div className="modal__actions">
          <Button type="button" variant="quiet" onClick={onClose}>
            Cancel
          </Button>
          <Button disabled={busy}>
            {busy ? 'Creating…' : 'Create project'}
          </Button>
        </div>
      </form>
    </Modal>
  );
}
