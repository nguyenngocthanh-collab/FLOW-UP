import type { FormEvent } from 'react';
import { Button } from '../../components/ui/Button';
import { Field, TextArea } from '../../components/ui/Field';
import { Modal } from '../../components/ui/Modal';
import { localDateTimeInput } from '../../lib/format';
import type { Action, Execution, Milestone } from '../../types/domain';

export type GoalModalType = 'goal' | 'child' | 'milestone' | 'action' | 'execution';

interface GoalModalsProps {
  modal: GoalModalType | null;
  busy: boolean;
  milestones: Milestone[];
  executionAction: Action | null;
  executionData: Execution | null;
  onClose: () => void;
  onSubmitGoal: (event: FormEvent<HTMLFormElement>, child?: boolean) => Promise<void>;
  onSubmitMilestone: (event: FormEvent<HTMLFormElement>) => Promise<void>;
  onSubmitAction: (event: FormEvent<HTMLFormElement>) => Promise<void>;
  onSubmitExecution: (event: FormEvent<HTMLFormElement>) => Promise<void>;
}

export function GoalModals({
  modal,
  busy,
  milestones,
  executionAction,
  executionData,
  onClose,
  onSubmitGoal,
  onSubmitMilestone,
  onSubmitAction,
  onSubmitExecution,
}: GoalModalsProps) {
  return (
    <>
      {(modal === 'goal' || modal === 'child') && (
        <Modal
          title={modal === 'child' ? 'Add a child goal' : 'Create a goal'}
          onClose={onClose}
        >
          <form
            className="form-stack"
            onSubmit={(event) => onSubmitGoal(event, modal === 'child')}
          >
            <Field
              label="Goal title"
              name="title"
              placeholder="What do you want to achieve?"
              required
              maxLength={200}
              autoFocus
            />
            <TextArea
              label="Description"
              name="description"
              placeholder="Why does this matter to you?"
            />
            <Field label="Target date" name="targetDate" type="date" />
            <div className="modal__actions">
              <Button type="button" variant="quiet" onClick={onClose}>
                Cancel
              </Button>
              <Button disabled={busy}>{busy ? 'Saving…' : 'Save goal'}</Button>
            </div>
          </form>
        </Modal>
      )}

      {modal === 'milestone' && (
        <Modal title="Add a milestone" onClose={onClose}>
          <form className="form-stack" onSubmit={onSubmitMilestone}>
            <Field
              label="Milestone name"
              name="title"
              placeholder="A meaningful checkpoint"
              required
              maxLength={200}
              autoFocus
            />
            <TextArea
              label="Description"
              name="description"
              placeholder="What will be true when you reach it?"
            />
            <Field label="Target date" name="targetDate" type="date" />
            <div className="modal__actions">
              <Button type="button" variant="quiet" onClick={onClose}>
                Cancel
              </Button>
              <Button disabled={busy}>Add milestone</Button>
            </div>
          </form>
        </Modal>
      )}

      {modal === 'action' && (
        <Modal title="Add an action" onClose={onClose}>
          <form className="form-stack" onSubmit={onSubmitAction}>
            <Field
              label="Action"
              name="title"
              placeholder="A small next step"
              required
              maxLength={200}
              autoFocus
            />
            <TextArea
              label="Details"
              name="description"
              placeholder="Optional details"
            />
            <label className="field">
              <span>Milestone</span>
              <select name="milestoneId" defaultValue="">
                <option value="">No milestone</option>
                {milestones
                  .filter((item) => item.status !== 'COMPLETED')
                  .map((item) => (
                    <option key={item.id} value={item.id}>
                      {item.title}
                    </option>
                  ))}
              </select>
            </label>
            <div className="modal__actions">
              <Button type="button" variant="quiet" onClick={onClose}>
                Cancel
              </Button>
              <Button disabled={busy}>Add action</Button>
            </div>
          </form>
        </Modal>
      )}

      {modal === 'execution' && executionAction && (
        <Modal
          title={`Log execution · ${executionAction.title}`}
          onClose={onClose}
        >
          <form className="form-stack" onSubmit={onSubmitExecution}>
            {executionData?.executionNote && (
              <p className="inline-success">
                Existing note: {executionData.executionNote}
              </p>
            )}
            <Field
              label="Started at"
              name="actualStartedAt"
              type="datetime-local"
              defaultValue={localDateTimeInput(executionData?.actualStartedAt)}
            />
            <Field
              label="Completed at"
              name="actualCompletedAt"
              type="datetime-local"
              defaultValue={localDateTimeInput(
                executionData?.actualCompletedAt,
              )}
            />
            <TextArea
              label="Execution note"
              name="executionNote"
              placeholder="What happened while working on this action?"
              defaultValue={executionData?.executionNote ?? ''}
            />
            <div className="modal__actions">
              <Button type="button" variant="quiet" onClick={onClose}>
                Cancel
              </Button>
              <Button disabled={busy}>
                {busy ? 'Saving…' : 'Save execution'}
              </Button>
            </div>
          </form>
        </Modal>
      )}
    </>
  );
}
