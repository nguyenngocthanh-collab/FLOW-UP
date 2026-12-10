import { useState, type ReactNode } from 'react';
import { Sidebar } from '../components/layout/Sidebar';
import { Topbar } from '../components/layout/Topbar';
import { Toast } from '../components/ui/Toast';
import AssistantPanel from '../features/assistant/AssistantPanel';
import FloatingAIButton from '../features/assistant/FloatingAIButton';
import type { Notice } from '../hooks/useNotice';
import { useI18n } from '../lib/i18n';
import type { UserContext, Workspace } from '../types/domain';
import { getPageMeta, type Page } from './navigation';

interface AppLayoutProps {
  page: Page;
  setPage: (page: Page) => void;
  user: UserContext;
  workspace: Workspace | null;
  selectedProjectName?: string | null;
  todayPendingCount?: number;
  overdueCount?: number;
  unscheduledCount?: number;
  headingActions?: ReactNode;
  notice: Notice;
  onDismissNotice: () => void;
  onLogout: () => void;
  onManageWorkspaces: () => void;
  onLaunchAIDiscovery: (prompt: string) => void;
  onLaunchAISmartSchedule: () => void;
  children: ReactNode;
}

export function AppLayout({
  page,
  setPage,
  user,
  workspace,
  selectedProjectName,
  todayPendingCount = 0,
  overdueCount = 0,
  unscheduledCount = 0,
  headingActions,
  notice,
  onDismissNotice,
  onLogout,
  onManageWorkspaces,
  onLaunchAIDiscovery,
  onLaunchAISmartSchedule,
  children,
}: AppLayoutProps) {
  const { lang } = useI18n();
  const [mobileOpen, setMobileOpen] = useState(false);
  const [isAIOpen, setIsAIOpen] = useState(false);
  const pageMeta = getPageMeta(page, lang);

  const breadcrumbTitle =
    page === 'goals' && selectedProjectName
      ? selectedProjectName
      : pageMeta.title;

  return (
    <div
      className={`app-layout ${page === 'workspaces' ? 'app-layout--workspace-manager' : 'app-layout--workspace-dashboard'}`}
    >
      {page !== 'workspaces' && (
        <Sidebar
          page={page}
          setPage={setPage}
          user={user}
          workspace={workspace}
          todayPendingCount={todayPendingCount}
          onLogout={onLogout}
          mobileOpen={mobileOpen}
          closeMobile={() => setMobileOpen(false)}
          onManageWorkspaces={onManageWorkspaces}
        />
      )}
      <main className="main-area">
        <Topbar
          title={breadcrumbTitle}
          user={user}
          showSignOut={page === 'workspaces'}
          onOpenMobileMenu={() => setMobileOpen(true)}
          onLogout={onLogout}
        />
        <section className="page-content">
          <div className="page-heading">
            <div>
              <span className="eyebrow">{pageMeta.eyebrow}</span>
              <h1>{pageMeta.title}</h1>
              <p>{pageMeta.subtitle}</p>
            </div>
            {headingActions}
          </div>

          {children}

          <Toast notice={notice} onDismiss={onDismissNotice} />
        </section>
      </main>
      {page !== 'workspaces' && !isAIOpen && (
        <FloatingAIButton onClick={() => setIsAIOpen(true)} />
      )}
      {page !== 'workspaces' && (
        <AssistantPanel
          isOpen={isAIOpen}
          onClose={() => setIsAIOpen(false)}
          overdueCount={overdueCount}
          unscheduledCount={unscheduledCount}
          onLaunchDiscovery={onLaunchAIDiscovery}
          onLaunchSmartSchedule={onLaunchAISmartSchedule}
        />
      )}
    </div>
  );
}
