import { Button } from '../../components/ui/Button';
import { Field } from '../../components/ui/Field';
import { Modal } from '../../components/ui/Modal';
import { formatDateLabel } from '../../lib/format';
import { useI18n } from '../../lib/i18n';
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
  onCreateDemoWorkspace: () => Promise<void>;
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
  onCreateDemoWorkspace,
  onOpenWorkspace,
  onDeleteWorkspace,
}: WorkspaceManagerProps) {
  const { lang, t } = useI18n();
  const filteredWorkspaces = workspaces.filter((item) =>
    item.name
      .toLocaleLowerCase()
      .includes(workspaceSearch.trim().toLocaleLowerCase()),
  );

  return (
    <section className="workspace-manager" aria-label={t('Quản lý không gian làm việc', 'Workspace manager')}>
      {showCreateWorkspace && (
        <Modal
          title={t('Tạo Không gian làm việc mới', 'Create a workspace')}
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
              {t(
                'Tách riêng mục tiêu cá nhân, dự án khởi nghiệp hoặc việc học tập vào không gian độc lập.',
                'Keep personal goals, a team initiative, or a side project in its own space.',
              )}
            </p>
            <Field
              label={t('Tên không gian', 'Workspace name')}
              value={workspaceName}
              maxLength={80}
              placeholder={t('VD: Khởi nghiệp 2026, Mục tiêu cá nhân', 'For example, Personal goals')}
              autoFocus
              onChange={(event) => setWorkspaceName(event.target.value)}
            />
            <div className="heading-actions">
              <Button
                type="submit"
                disabled={workspaceBusy || !workspaceName.trim()}
              >
                {workspaceBusy ? t('Đang tạo…', 'Creating…') : t('Tạo không gian', 'Create workspace')}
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
                {t('Hủy', 'Cancel')}
              </Button>
            </div>
          </form>
        </Modal>
      )}

      <div className="workspace-manager__heading">
        <div>
          <h2>{t('Danh sách Không gian', 'Your workspaces')}</h2>
          <span>
            {workspaces.length} {t('không gian', workspaces.length === 1 ? 'workspace' : 'workspaces')}
          </span>
        </div>
        <div className="workspace-manager__tools">
          {workspaces.length > 0 && (
            <Field
              label={t('Tìm không gian', 'Search workspaces')}
              type="search"
              value={workspaceSearch}
              placeholder={t('Tìm theo tên...', 'Find a workspace...')}
              onChange={(event) => setWorkspaceSearch(event.target.value)}
            />
          )}
          <Button
            type="button"
            variant="secondary"
            disabled={workspaceBusy}
            onClick={() => void onCreateDemoWorkspace()}
          >
            ✦ {t('Tạo không gian mẫu', 'Create sample workspace')}
          </Button>
          <Button type="button" onClick={() => setShowCreateWorkspace(true)}>
            ＋ {t('Tạo không gian trống', 'Create workspace')}
          </Button>
        </div>
      </div>

      {filteredWorkspaces.length ? (
        <div className="workspace-manager__grid">
          {filteredWorkspaces.map((item) => (
            <article className="workspace-manager__item" key={item.id}>
              <span className="workspace-manager__mark">⌂</span>
              <div className="workspace-manager__details">
                <h3>{item.name}</h3>
                <p>
                  {t('Tạo ngày', 'Created')} {formatDateLabel(item.createdAt.slice(0, 10), '', lang)}
                  {activeWorkspace?.id === item.id ? t(' · đang mở', ' · currently open') : ''}
                </p>
              </div>
              <div className="workspace-manager__actions">
                <Button
                  variant="primary"
                  disabled={workspaceBusy}
                  onClick={() => void onOpenWorkspace(item)}
                >
                  {t('Mở không gian', 'Open workspace')}
                </Button>
                <Button
                  variant="danger"
                  disabled={workspaceBusy}
                  onClick={() => void onDeleteWorkspace(item)}
                >
                  {t('Xóa', 'Delete')}
                </Button>
              </div>
            </article>
          ))}
        </div>
      ) : workspaces.length > 0 ? (
        <div className="workspace-manager__empty workspace-manager__empty--compact">
          <span>⌕</span>
          <h3>{t('Không tìm thấy không gian phù hợp', 'No matching workspaces')}</h3>
          <p>{t('Thử từ khóa khác hoặc xóa bộ lọc tìm kiếm.', 'Try a different name or clear your search.')}</p>
          <Button
            type="button"
            variant="secondary"
            onClick={() => setWorkspaceSearch('')}
          >
            {t('Xóa tìm kiếm', 'Clear search')}
          </Button>
        </div>
      ) : (
        <div className="workspace-manager__empty">
          <span>⌂</span>
          <h3>{t('Khởi đầu gọn gàng', 'A clean start')}</h3>
          <p>
            {t(
              'Tạo một Không gian trống để tự thiết lập, hoặc khởi tạo ngay Không gian mẫu đầy đủ Mục tiêu, Lịch và KPI để trải nghiệm.',
              'Create a blank workspace, or spin up a sample workspace with realistic Goals, Schedules, and KPIs.',
            )}
          </p>
          <div className="heading-actions" style={{ justifyContent: 'center' }}>
            <Button
              type="button"
              disabled={workspaceBusy}
              onClick={() => void onCreateDemoWorkspace()}
            >
              ✦ {t('Khởi tạo Không gian mẫu ngay', 'Create sample workspace')}
            </Button>
            <Button
              type="button"
              variant="secondary"
              disabled={workspaceBusy}
              onClick={() => setShowCreateWorkspace(true)}
            >
              ＋ {t('Tạo không gian trống', 'Create your first workspace')}
            </Button>
          </div>
        </div>
      )}
    </section>
  );
}
