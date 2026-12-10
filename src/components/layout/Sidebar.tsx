import { NAV_ITEMS, type Page } from '../../app/navigation';
import { initials } from '../../lib/format';
import { useI18n } from '../../lib/i18n';
import type { UserContext, Workspace } from '../../types/domain';
import {
  IconCalendar,
  IconChart,
  IconGrid,
  IconLogOut,
  IconTarget,
  IconToday,
  IconWorkspace,
} from '../ui/Icons';
import './layout.css';

interface SidebarProps {
  page: Page;
  setPage: (page: Page) => void;
  user: UserContext;
  workspace: Workspace | null;
  todayPendingCount?: number;
  onLogout: () => void;
  mobileOpen: boolean;
  closeMobile: () => void;
  onManageWorkspaces: () => void;
}

function NavIcon({ id }: { id: Exclude<Page, 'workspaces'> }) {
  switch (id) {
    case 'home':
      return <IconToday size={16} />;
    case 'goals':
      return <IconTarget size={16} />;
    case 'planning':
      return <IconCalendar size={16} />;
    case 'review':
      return <IconChart size={16} />;
    case 'widgets':
      return <IconGrid size={16} />;
  }
}

export function Sidebar({
  page,
  setPage,
  user,
  workspace,
  todayPendingCount = 0,
  onLogout,
  mobileOpen,
  closeMobile,
  onManageWorkspaces,
}: SidebarProps) {
  const { lang, t } = useI18n();

  return (
    <>
      <aside className={`sidebar ${mobileOpen ? 'sidebar--open' : ''}`}>
        <div className="brand">
          <span className="brand__mark">f</span>
          <span>flow-up</span>
        </div>

        <button
          type="button"
          className="workspace-switch"
          aria-label={t('Quản lý không gian', 'Manage workspaces')}
          onClick={() => {
            onManageWorkspaces();
            closeMobile();
          }}
        >
          <span className="workspace-switch__icon">
            <IconWorkspace size={15} />
          </span>
          <strong>{workspace?.name ?? t('Không gian', 'Workspace')}</strong>
          <span className="workspace-switch__chevron">⌄</span>
        </button>

        <nav className="nav-list" aria-label={t('Điều hướng chính', 'Main navigation')}>
          {NAV_ITEMS.map((item) => (
            <button
              key={item.id}
              type="button"
              className={`nav-item ${page === item.id ? 'nav-item--active' : ''}`}
              onClick={() => {
                setPage(item.id);
                closeMobile();
              }}
            >
              <span className="nav-item__icon">
                <NavIcon id={item.id} />
              </span>
              <span>{lang === 'vi' ? item.labelVi : item.labelEn}</span>
              {item.id === 'home' && todayPendingCount > 0 ? (
                <span className="nav-item__badge">{todayPendingCount}</span>
              ) : null}
            </button>
          ))}
        </nav>

        <div className="sidebar__bottom">
          <button
            type="button"
            className="profile-button"
            onClick={onLogout}
            title={t('Đăng xuất', 'Sign out')}
          >
            <span className="avatar">{initials(user.email)}</span>
            <span className="profile-button__info">
              <strong>{user.email ?? t('Tài khoản', 'Account')}</strong>
            </span>
            <span className="profile-button__menu">
              <IconLogOut size={14} />
            </span>
          </button>
        </div>
      </aside>
      {mobileOpen && (
        <button
          type="button"
          aria-label={t('Đóng menu', 'Close menu')}
          className="mobile-scrim"
          onClick={closeMobile}
        />
      )}
    </>
  );
}
