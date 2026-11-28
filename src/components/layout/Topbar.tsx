import { initials } from '../../lib/format';
import type { UserContext } from '../../types/domain';
import { Button } from '../ui/Button';
import './layout.css';

interface TopbarProps {
  title: string;
  user: UserContext;
  showSignOut: boolean;
  onOpenMobileMenu: () => void;
  onLogout: () => void;
}

export function Topbar({
  title,
  user,
  showSignOut,
  onOpenMobileMenu,
  onLogout,
}: TopbarProps) {
  return (
    <header className="topbar">
      <button
        className="menu-toggle"
        aria-label="Open menu"
        onClick={onOpenMobileMenu}
      >
        ☰
      </button>
      <div className="breadcrumbs">
        <span>Workspace</span>
        <b>/</b>
        <strong>{title}</strong>
      </div>
      <div className="topbar__right">
        {showSignOut && (
          <Button type="button" variant="quiet" onClick={onLogout}>
            Sign out
          </Button>
        )}
        <span className="topbar-date">
          {new Date().toLocaleDateString(undefined, {
            weekday: 'short',
            month: 'short',
            day: 'numeric',
          })}
        </span>
        <span className="avatar avatar--small">{initials(user.email)}</span>
      </div>
    </header>
  );
}
