import { NAV_ITEMS, type Page } from '../../app/navigation';
import { initials } from '../../lib/format';
import { useI18n } from '../../lib/i18n';
import type { UserContext, Workspace } from '../../types/domain';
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
          title={t('Chuyển hoặc quản lý không gian làm việc', 'Switch or manage workspaces')}
          onClick={() => {
            onManageWorkspaces();
            closeMobile();
          }}
        >
          <span className="workspace-switch__icon">⌂</span>
          <span>
            <small>{t('KHÔNG GIAN · CHUYỂN', 'WORKSPACE · SWITCH')}</small>
            <strong>{workspace?.name ?? t('Không gian của bạn', 'Your workspace')}</strong>
          </span>
          <span className="workspace-switch__chevron">⌄</span>
        </button>
        <nav className="nav-list" aria-label={t('Điều hướng chính', 'Main navigation')}>
          <span className="nav-label">{t('ĐIỀU HƯỚNG', 'NAVIGATION')}</span>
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
              <span className="nav-item__icon">{item.icon}</span>
              <span>{lang === 'vi' ? item.labelVi : item.labelEn}</span>
              {item.id === 'home' && todayPendingCount > 0 ? (
                <span className="nav-item__badge">{todayPendingCount}</span>
              ) : page === item.id ? (
                <span className="nav-item__active-dot" />
              ) : null}
            </button>
          ))}
        </nav>
        <div className="sidebar__bottom">
          <div className="sidebar-tip">
            <span>✦</span>
            <strong>{t('Nhịp độ bền vững', 'Sustainable pace')}</strong>
            <p>
              {t(
                'Mục tiêu lớn luôn bắt đầu từ 1 hành động rõ ràng hôm nay.',
                'Big outcomes start from one clear action today.',
              )}
            </p>
          </div>
          <button
            type="button"
            className="profile-button"
            onClick={onLogout}
            title={t('Đăng xuất khỏi tài khoản', 'Sign out')}
          >
            <span className="avatar">{initials(user.email)}</span>
            <span className="profile-button__info">
              <strong>{user.email ?? t('Tài khoản của bạn', 'Your account')}</strong>
              <small>{t('Đăng xuất', 'Sign out')}</small>
            </span>
            <span className="profile-button__menu">↗</span>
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
