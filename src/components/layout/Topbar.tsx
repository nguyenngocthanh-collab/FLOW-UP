import { initials } from '../../lib/format';
import { useI18n } from '../../lib/i18n';
import { useTheme } from '../../lib/theme';
import type { UserContext } from '../../types/domain';
import { Button } from '../ui/Button';
import { IconMenu, IconMoon, IconSparkles, IconSun } from '../ui/Icons';
import './layout.css';

interface TopbarProps {
  title: string;
  user: UserContext;
  showSignOut: boolean;
  showAIButton: boolean;
  onOpenAI: () => void;
  onOpenMobileMenu: () => void;
  onLogout: () => void;
}

export function Topbar({
  title,
  user,
  showSignOut,
  showAIButton,
  onOpenAI,
  onOpenMobileMenu,
  onLogout,
}: TopbarProps) {
  const { lang, toggleLang, t } = useI18n();
  const { theme, toggleTheme } = useTheme();

  return (
    <header className="topbar">
      <div className="topbar__left">
        <button
          type="button"
          className="menu-toggle"
          aria-label={t('Mở menu', 'Open menu')}
          onClick={onOpenMobileMenu}
        >
          <IconMenu size={18} />
        </button>
        <h1 className="topbar__title">{title}</h1>
      </div>

      <div className="topbar__right">
        {showAIButton && (
          <button
            type="button"
            className="topbar-ai-btn"
            onClick={onOpenAI}
            aria-label={t('Mở Trợ lý AI', 'Open AI Assistant')}
            title="Ctrl + K"
          >
            <IconSparkles size={14} />
            <span>{t('Trợ lý AI', 'AI')}</span>
            <kbd>Ctrl K</kbd>
          </button>
        )}
        <button
          type="button"
          className="topbar-pill"
          onClick={toggleLang}
          aria-label={t('Đổi ngôn ngữ', 'Switch language')}
        >
          {lang === 'vi' ? 'VI' : 'EN'}
        </button>
        <button
          type="button"
          className="topbar-pill"
          onClick={toggleTheme}
          aria-label={
            theme === 'light'
              ? t('Chế độ tối', 'Dark mode')
              : t('Chế độ sáng', 'Light mode')
          }
        >
          {theme === 'light' ? <IconMoon size={14} /> : <IconSun size={14} />}
        </button>
        {showSignOut && (
          <Button type="button" variant="quiet" onClick={onLogout}>
            {t('Đăng xuất', 'Sign out')}
          </Button>
        )}
        <span className="avatar avatar--small">{initials(user.email)}</span>
      </div>
    </header>
  );
}
