import { Button } from '../../components/ui/Button';
import { Field } from '../../components/ui/Field';
import { Modal } from '../../components/ui/Modal';
import { formatDateLabel } from '../../lib/format';
import type { Workspace } from '../../types/domain';
import './workspace-manager.css';

interface WorkspaceManagerProps {
  workspaces: Workspace[];
  activeWorkspace: Workspace | null;
  workspaceName: string;
  setWorkspaceName: (value: string) => void;
  workspaceSearch: string;
  setWorkspaceSearch: (value: string) => void;
  showCreateWorkspace: boolean;
  setShowCreateWorkspace: (value: boolean) => void;
  workspaceBusy: boolean;
  onCreateWorkspace: () => Promise<void>;
  onOpenWorkspace: (workspace: Workspace) => Promise<void>;
  onDeleteWorkspace: (workspace: Workspace) => Promise<void>;
}

export function WorkspaceManager({
  workspaces,
  activeWorkspace,
  workspaceName,
  setWorkspaceName,
  workspaceSearch,
  setWorkspaceSearch,
  showCreateWorkspace,
  setShowCreateWorkspace,
  workspaceBusy,
  onCreateWorkspace,
  onOpenWorkspace,
  onDeleteWorkspace,
}: WorkspaceManagerProps) {
  const filteredWorkspaces = workspaces.filter((item) =>
    item.name
      .toLocaleLowerCase()
      .includes(workspaceSearch.trim().toLocaleLowerCase()),
  );

  return (
    <section className="workspace-manager" aria-label="Workspace manager">
      {showCreateWorkspace && (
        <Modal
          title="Create a workspace"
          onClose={() => {
            if (workspaceBusy) return;
            setShowCreateWorkspace(false);
            setWorkspaceName('');
          }}
        >
          <form
            className="form-stack"
            onSubmit={(event) => {
              event.preventDefault();
              void onCreateWorkspace();
            }}
          >
            <p className="muted">
              Keep personal goals, a team initiative, or a side project in its
              own space.
            </p>
            <Field
              label="Workspace name"
              value={workspaceName}
              maxLength={80}
              placeholder="For example, Personal goals"
              autoFocus
              onChange={(event) => setWorkspaceName(event.target.value)}
            />
            <div className="heading-actions">
              <Button
                type="submit"
                disabled={workspaceBusy || !workspaceName.trim()}
              >
                {workspaceBusy ? 'Creating…' : 'Create workspace'}
              </Button>
              <Button
                type="button"
                variant="secondary"
                disabled={workspaceBusy}
                onClick={() => {
                  setShowCreateWorkspace(false);
                  setWorkspaceName('');
                }}
              >
                Cancel
              </Button>
            </div>
          </form>
        </Modal>
      )}

      <div className="workspace-manager__heading">
        <div>
          <h2>Your workspaces</h2>
          <span>
            {workspaces.length}{' '}
            {workspaces.length === 1 ? 'workspace' : 'workspaces'}
          </span>
        </div>
        {workspaces.length > 0 && (
          <div className="workspace-manager__tools">
            <Field
              label="Search workspaces"
              type="search"
              value={workspaceSearch}
              placeholder="Find a workspace..."
              onChange={(event) => setWorkspaceSearch(event.target.value)}
            />
            <Button type="button" onClick={() => setShowCreateWorkspace(true)}>
              + Create workspace
            </Button>
          </div>
        )}
      </div>

      {filteredWorkspaces.length ? (
        <div className="workspace-manager__grid">
          {filteredWorkspaces.map((item) => (
            <article className="workspace-manager__item" key={item.id}>
              <span className="workspace-manager__mark">⌂</span>
              <div className="workspace-manager__details">
                <h3>{item.name}</h3>
                <p>
                  Created {formatDateLabel(item.createdAt.slice(0, 10))}
                  {activeWorkspace?.id === item.id ? ' · currently open' : ''}
                </p>
              </div>
              <div className="workspace-manager__actions">
                <Button
                  variant="primary"
                  disabled={workspaceBusy}
                  onClick={() => void onOpenWorkspace(item)}
                >
                  Open workspace
                </Button>
                <Button
                  variant="danger"
                  disabled={workspaceBusy}
                  onClick={() => void onDeleteWorkspace(item)}
                >
                  Delete
                </Button>
              </div>
            </article>
          ))}
        </div>
      ) : workspaces.length > 0 ? (
        <div className="workspace-manager__empty workspace-manager__empty--compact">
          <span>⌕</span>
          <h3>No matching workspaces</h3>
          <p>Try a different name or clear your search.</p>
          <Button
            type="button"
            variant="secondary"
            onClick={() => setWorkspaceSearch('')}
          >
            Clear search
          </Button>
        </div>
      ) : (
        <div className="workspace-manager__empty">
          <span>⌂</span>
          <h3>A clean start</h3>
          <p>
            Create a workspace when you are ready. Your goals and projects will
            live inside it.
          </p>
          <Button type="button" onClick={() => setShowCreateWorkspace(true)}>
            Create your first workspace
          </Button>
        </div>
      )}
    </section>
  );
}
