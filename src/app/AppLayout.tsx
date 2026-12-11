import { useEffect, useState, type ReactNode } from 'react';
import { Sidebar } from '../components/layout/Sidebar';
import { Topbar } from '../components/layout/Topbar';
import { Toast } from '../components/ui/Toast';
import AssistantPanel from '../features/assistant/AssistantPanel';
import type { Notice } from '../hooks/useNotice';
import { useI18n } from '../lib/i18n';
import type { AgentMentionable, MutatedScope, UserContext, Workspace } from '../types/domain';
import { getPageTitle, type Page } from './navigation';

interface AppLayoutProps {
  page: Page;
  setPage: (page: Page) => void;
  user: UserContext;
  workspace: Workspace | null;
  selectedProjectName?: string | null;
  todayPendingCount?: number;
  isAIOpen: boolean;
  setIsAIOpen: (open: boolean | ((prev: boolean) => boolean)) => void;
  aiSeedPrompt: string;
  onClearAISeedPrompt: () => void;
  onAIDataMutated: (scopes?: MutatedScope[]) => Promise<void>;
  mentionables?: AgentMentionable[];
  screenContext?: {
    page: Page;
    selectedGoalId: string | null;
    selectedProjectId: string | null;
    planningDate: string;
  };
  notice: Notice;
  onDismissNotice: () => void;
  onLogout: () => void;
  onManageWorkspaces: () => void;
  children: ReactNode;
}

export function AppLayout({
  page,
  setPage,
  user,
  workspace,
  selectedProjectName,
  todayPendingCount = 0,
  isAIOpen,
  setIsAIOpen,
  aiSeedPrompt,
  onClearAISeedPrompt,
  onAIDataMutated,
  mentionables,
  screenContext,
  notice,
  onDismissNotice,
  onLogout,
  onManageWorkspaces,
  children,
}: AppLayoutProps) {
  const { lang } = useI18n();
  const [mobileOpen, setMobileOpen] = useState(false);
  const pageTitle = getPageTitle(page, lang);
  const topbarTitle = page === 'goals' && selectedProjectName ? selectedProjectName : pageTitle;

  useEffect(() => {
    if (page === 'workspaces') return;
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setIsAIOpen((open) => !open);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [page, setIsAIOpen]);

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
          title={topbarTitle}
          user={user}
          showSignOut={page === 'workspaces'}
          showAIButton={page !== 'workspaces'}
          onOpenAI={() => setIsAIOpen(true)}
          onOpenMobileMenu={() => setMobileOpen(true)}
          onLogout={onLogout}
        />
        <section className="page-content">
          {children}
          <Toast notice={notice} onDismiss={onDismissNotice} />
        </section>
      </main>
      {page !== 'workspaces' && (
        <AssistantPanel
          isOpen={isAIOpen}
          onClose={() => setIsAIOpen(false)}
          seedPrompt={aiSeedPrompt}
          onClearSeedPrompt={onClearAISeedPrompt}
          onDataMutated={onAIDataMutated}
          mentionables={mentionables}
          screenContext={screenContext}
        />
      )}
    </div>
  );
}
