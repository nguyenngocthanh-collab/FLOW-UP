import type { FormEvent } from 'react';
import { Button } from '../../components/ui/Button';
import { Field, TextArea } from '../../components/ui/Field';
import { Modal } from '../../components/ui/Modal';

interface ProjectFormModalProps {
  busy: boolean;
  onClose: () => void;
  onSubmit: (event: FormEvent<HTMLFormElement>) => Promise<void>;
}

export function ProjectFormModal({
  busy,
  onClose,
  onSubmit,
}: ProjectFormModalProps) {
  return (
    <Modal title="Create a project" onClose={onClose}>
      <form className="form-stack" onSubmit={onSubmit}>
        <Field
          label="Project name"
          name="name"
          placeholder="e.g. Build a healthier routine"
          required
          maxLength={120}
          autoFocus
        />
        <TextArea
          label="Description"
          name="description"
          placeholder="What would you like to make happen?"
        />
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
