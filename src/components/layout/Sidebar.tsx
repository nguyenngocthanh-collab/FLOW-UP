import { NAV_ITEMS, type Page } from '../../app/navigation';
import { initials } from '../../lib/format';
import type { UserContext, Workspace } from '../../types/domain';
import './layout.css';

interface SidebarProps {
  page: Page;
  setPage: (page: Page) => void;
  user: UserContext;
  workspace: Workspace | null;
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
  onLogout,
  mobileOpen,
  closeMobile,
  onManageWorkspaces,
}: SidebarProps) {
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
          aria-label="Manage workspaces"
          title="Back to workspace manager"
          onClick={() => {
            onManageWorkspaces();
            closeMobile();
          }}
        >
          <span className="workspace-switch__icon">⌂</span>
          <span>
            <small>WORKSPACE · MANAGE</small>
            <strong>{workspace?.name ?? 'Your workspace'}</strong>
          </span>
          <span className="workspace-switch__chevron">⌄</span>
        </button>
        <nav className="nav-list" aria-label="Main navigation">
          <span className="nav-label">MENU</span>
          {NAV_ITEMS.map((item) => (
            <button
              key={item.id}
              className={`nav-item ${page === item.id ? 'nav-item--active' : ''}`}
              onClick={() => {
                setPage(item.id);
                closeMobile();
              }}
            >
              <span className="nav-item__icon">{item.icon}</span>
              {item.label}
              {page === item.id && <span className="nav-item__active-dot" />}
            </button>
          ))}
        </nav>
        <div className="sidebar__bottom">
          <div className="sidebar-tip">
            <span>✦</span>
            <strong>Keep going</strong>
            <p>Progress grows from the steps you take each day.</p>
          </div>
          <button className="profile-button" onClick={onLogout}>
            <span className="avatar">{initials(user.email)}</span>
            <span className="profile-button__info">
              <strong>{user.email ?? 'Your account'}</strong>
              <small>Personal account</small>
            </span>
            <span className="profile-button__menu">↗</span>
          </button>
        </div>
      </aside>
      {mobileOpen && (
        <button
          aria-label="Close menu"
          className="mobile-scrim"
          onClick={closeMobile}
        />
      )}
    </>
  );
}
