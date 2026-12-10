import { initials } from '../../lib/format';
import { useI18n } from '../../lib/i18n';
import { useTheme } from '../../lib/theme';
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
  const { lang, toggleLang, t, locale } = useI18n();
  const { theme, toggleTheme } = useTheme();

  return (
    <header className="topbar">
      <button
        type="button"
        className="menu-toggle"
        aria-label={t('Mở menu', 'Open menu')}
        onClick={onOpenMobileMenu}
      >
        ☰
      </button>
      <div className="breadcrumbs">
        <span>{t('Không gian', 'Workspace')}</span>
        <b>/</b>
        <strong>{title}</strong>
      </div>
      <div className="topbar__right">
        <button
          type="button"
          className="topbar-pill"
          onClick={toggleLang}
          aria-label={t('Đổi ngôn ngữ sang Tiếng Anh', 'Switch language to Vietnamese')}
          title={t('Chuyển ngôn ngữ Việt / Anh', 'Switch language VI / EN')}
        >
          {lang === 'vi' ? 'VI' : 'EN'}
        </button>
        <button
          type="button"
          className="topbar-pill"
          onClick={toggleTheme}
          aria-label={
            theme === 'light'
              ? t('Chuyển sang giao diện tối', 'Switch to dark mode')
              : t('Chuyển sang giao diện sáng', 'Switch to light mode')
          }
          title={theme === 'light' ? t('Chế độ tối', 'Dark mode') : t('Chế độ sáng', 'Light mode')}
        >
          {theme === 'light' ? '☾' : '☀'}
        </button>
        {showSignOut && (
          <Button type="button" variant="quiet" onClick={onLogout}>
            {t('Đăng xuất', 'Sign out')}
          </Button>
        )}
        <span className="topbar-date">
          {new Date().toLocaleDateString(locale, {
            weekday: 'short',
            day: 'numeric',
            month: 'short',
          })}
        </span>
        <span className="avatar avatar--small">{initials(user.email)}</span>
      </div>
    </header>
  );
}
