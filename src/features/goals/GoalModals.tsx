import { useEffect, useState, type FormEvent } from 'react';
import { Button } from '../../components/ui/Button';
import { Field, TextArea } from '../../components/ui/Field';
import { Modal } from '../../components/ui/Modal';
import { localDateTimeInput } from '../../lib/format';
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

const PRIORITY_TIERS: { value: GoalPriorityTier; label: string }[] = [
  { value: 'TIER_1', label: 'Tier 1 — Primary focus' },
  { value: 'TIER_2', label: 'Tier 2 — Secondary focus' },
  { value: 'MAINTENANCE', label: 'Maintenance — Keep stable' },
  { value: 'ON_HOLD', label: 'On hold — Paused' },
  { value: 'SOMEDAY', label: 'Someday — Future' },
];

const ACTION_PRIORITIES: { value: ActionPriority; label: string }[] = [
  { value: 'LOW', label: 'Low' },
  { value: 'MEDIUM', label: 'Medium' },
  { value: 'HIGH', label: 'High' },
  { value: 'URGENT', label: 'Urgent' },
];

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
        <Modal title="Create a Goal" onClose={onClose}>
          <form className="form-stack" onSubmit={onSubmitGoal}>
            <Field
              label="Goal title"
              name="title"
              placeholder="e.g. Become a startup founder, Build financial security"
              required
              maxLength={160}
              autoFocus
            />
            <TextArea
              label="Description"
              name="description"
              placeholder="What future outcome or state do you want to achieve?"
            />
            <Field
              label="Success criteria (optional)"
              name="successCriteria"
              placeholder="How will you verify this Goal is achieved?"
              maxLength={2000}
            />
            <div className="gw-form-row">
              <label className="field">
                <span>Priority tier</span>
                <select name="priorityTier" defaultValue="TIER_1">
                  {PRIORITY_TIERS.map((tier) => (
                    <option key={tier.value} value={tier.value}>
                      {tier.label}
                    </option>
                  ))}
                </select>
              </label>
              <Field
                label="Time allocation % (optional)"
                name="timeAllocationWeight"
                type="number"
                min={0}
                max={100}
                placeholder="e.g. 60"
              />
            </div>
            <div className="gw-form-row">
              <Field
                label="Category / domain (optional)"
                name="category"
                placeholder="e.g. Career, Health, Startup"
                maxLength={80}
              />
              <Field label="Target date (optional)" name="targetDate" type="date" />
            </div>
            <div className="modal__actions">
              <Button type="button" variant="quiet" onClick={onClose}>
                Cancel
              </Button>
              <Button disabled={busy}>{busy ? 'Saving…' : 'Save Goal'}</Button>
            </div>
          </form>
        </Modal>
      )}

      {modal === 'milestone' && (
        <Modal title="Add a Milestone" onClose={onClose}>
          <form className="form-stack" onSubmit={onSubmitMilestone}>
            <Field
              label="Milestone title"
              name="title"
              placeholder="e.g. MVP usable, First 5 users, Exam revision complete"
              required
              maxLength={160}
              autoFocus
            />
            <label className="field">
              <span>Parent (Goal or Project)</span>
              <select
                name="parentRef"
                value={milestoneParent}
                onChange={(e) => setMilestoneParent(e.target.value)}
                required
              >
                {activeGoals.length > 0 && (
                  <optgroup label="Goals">
                    {activeGoals.map((g) => (
                      <option key={g.id} value={`goal:${g.id}`}>
                        Goal: {g.title}
                      </option>
                    ))}
                  </optgroup>
                )}
                {activeProjects.length > 0 && (
                  <optgroup label="Projects">
                    {activeProjects.map((pr) => (
                      <option key={pr.id} value={`project:${pr.id}`}>
                        Project: {pr.name}
                      </option>
                    ))}
                  </optgroup>
                )}
              </select>
            </label>
            <Field
              label="Completion criteria (optional)"
              name="completionCriteria"
              placeholder="Verifiable condition proving this checkpoint is met"
              maxLength={2000}
            />
            <TextArea
              label="Description (optional)"
              name="description"
              placeholder="Additional notes about this checkpoint"
            />
            <Field label="Target date (optional)" name="targetDate" type="date" />
            <div className="modal__actions">
              <Button type="button" variant="quiet" onClick={onClose}>
                Cancel
              </Button>
              <Button disabled={busy || (!activeGoals.length && !activeProjects.length)}>
                Add Milestone
              </Button>
            </div>
          </form>
        </Modal>
      )}

      {modal === 'action' && (
        <Modal title="Add an Action" onClose={onClose}>
          <form className="form-stack" onSubmit={onSubmitAction}>
            <Field
              label="Action"
              name="title"
              placeholder="e.g. Write preprocessing script, Buy network cable"
              required
              maxLength={160}
              autoFocus
            />
            <label className="field">
              <span>Belongs to (optional)</span>
              <select
                name="parentRef"
                value={actionParent}
                onChange={(e) => setActionParent(e.target.value)}
              >
                <option value="">Standalone Action (no Goal or Project)</option>
                {activeProjects.length > 0 && (
                  <optgroup label="Projects (Deliverable work)">
                    {activeProjects.map((pr) => (
                      <option key={pr.id} value={`project:${pr.id}`}>
                        Project: {pr.name}
                      </option>
                    ))}
                  </optgroup>
                )}
                {activeGoals.length > 0 && (
                  <optgroup label="Direct Goal Actions (Habits & maintenance)">
                    {activeGoals.map((g) => (
                      <option key={g.id} value={`goal:${g.id}`}>
                        Goal: {g.title}
                      </option>
                    ))}
                  </optgroup>
                )}
              </select>
            </label>
            <div className="gw-form-row">
              <label className="field">
                <span>Priority</span>
                <select name="priority" defaultValue="MEDIUM">
                  {ACTION_PRIORITIES.map((p) => (
                    <option key={p.value} value={p.value}>
                      {p.label}
                    </option>
                  ))}
                </select>
              </label>
              <label className="field">
                <span>Recurrence (optional)</span>
                <select name="recurrenceRule" defaultValue="">
                  <option value="">One-time</option>
                  <option value="DAILY">Daily</option>
                  <option value="WEEKLY">Weekly</option>
                  <option value="MONTHLY">Monthly</option>
                </select>
              </label>
            </div>
            <div className="gw-form-row">
              <Field label="Due date (optional)" name="dueDate" type="date" />
              <Field label="Scheduled date (optional)" name="scheduledDate" type="date" />
            </div>
            <Field
              label="Estimated duration in minutes (optional)"
              name="estimatedDurationMinutes"
              type="number"
              min={1}
              max={1440}
              placeholder="e.g. 45"
            />
            <TextArea
              label="Notes (optional)"
              name="description"
              placeholder="Helpful details or steps"
            />
            <div className="modal__actions">
              <Button type="button" variant="quiet" onClick={onClose}>
                Cancel
              </Button>
              <Button disabled={busy}>Add Action</Button>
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
