import { useState, type FormEvent } from 'react';
import { Button } from '../../components/ui/Button';
import { Field } from '../../components/ui/Field';
import { IconMoon, IconSparkles, IconSun } from '../../components/ui/Icons';
import type { Notice } from '../../hooks/useNotice';
import { api, saveToken } from '../../lib/api';
import { messageOf } from '../../lib/format';
import { useI18n } from '../../lib/i18n';
import { useTheme } from '../../lib/theme';
import type { UserContext } from '../../types/domain';
import './auth.css';

interface AuthScreenProps {
  onAuthenticated: (user: UserContext, options?: { seedDemo?: boolean }) => void;
  notify: (notice: Notice) => void;
}

export function AuthScreen({ onAuthenticated, notify }: AuthScreenProps) {
  const { lang, toggleLang, t } = useI18n();
  const { theme, toggleTheme } = useTheme();
  const [mode, setMode] = useState<'login' | 'register'>('login');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [demoBusy, setDemoBusy] = useState(false);
  const [confirmation, setConfirmation] = useState('');

  async function submit(event: FormEvent) {
    event.preventDefault();
    setConfirmation('');
    if (
      !email.trim() ||
      !/^\S+@\S+\.\S+$/.test(email.trim()) ||
      !password.trim()
    ) {
      notify({
        kind: 'error',
        text: t('Vui lòng nhập email hợp lệ và mật khẩu.', 'Enter a valid email and password.'),
      });
      return;
    }
    setBusy(true);
    try {
      if (mode === 'login') {
        const result = await api.login(email.trim(), password);
        saveToken(result.token);
        onAuthenticated(result.user);
      } else {
        const result = await api.register(email.trim(), password);
        if (!result.token) {
          setConfirmation(
            t(
              'Kiểm tra email để xác nhận tài khoản, sau đó đăng nhập lại.',
              'Check your email to confirm your account, then sign in.',
            ),
          );
          return;
        }
        saveToken(result.token);
        const session = await api.session();
        onAuthenticated(session.user);
      }
    } catch (error) {
      notify({ kind: 'error', text: messageOf(error, lang) });
    } finally {
      setBusy(false);
    }
  }

  async function enterDemoMode() {
    setDemoBusy(true);
    try {
      const demoEmail = 'demo@flow-up.vn';
      const demoPass = 'flowup-demo-2026';
      try {
        const result = await api.login(demoEmail, demoPass);
        saveToken(result.token);
        onAuthenticated(result.user, { seedDemo: true });
        return;
      } catch {
        const registered = await api.register(demoEmail, demoPass);
        if (registered.token) {
          saveToken(registered.token);
          const session = await api.session();
          onAuthenticated(session.user, { seedDemo: true });
          return;
        }
        const retry = await api.login(demoEmail, demoPass);
        saveToken(retry.token);
        onAuthenticated(retry.user, { seedDemo: true });
      }
    } catch (error) {
      notify({ kind: 'error', text: messageOf(error, lang) });
    } finally {
      setDemoBusy(false);
    }
  }

  return (
    <main className="auth-page">
      <div className="auth-art">
        <div className="brand brand--large">
          <span className="brand__mark">f</span>
          <span>flow-up</span>
        </div>
        <div className="auth-art__copy">
          <h1>
            {t('Biết rõ hôm nay cần làm gì.', 'Know what matters today.')}
          </h1>
          <p>
            {t(
              'Mục tiêu, lịch trình và trợ lý AI gọn gàng trong một không gian duy nhất.',
              'Goals, schedule, and AI planning in one calm workspace.',
            )}
          </p>
        </div>
        <div className="auth-art__orbit auth-art__orbit--one" />
        <div className="auth-art__orbit auth-art__orbit--two" />
      </div>

      <section className="auth-panel">
        <div className="auth-panel__top">
          <button type="button" className="topbar-pill" onClick={toggleLang}>
            {lang === 'vi' ? 'VI' : 'EN'}
          </button>
          <button
            type="button"
            className="topbar-pill topbar-pill--icon"
            onClick={toggleTheme}
            aria-label={t('Đổi giao diện', 'Toggle theme')}
          >
            {theme === 'light' ? <IconMoon size={15} /> : <IconSun size={15} />}
          </button>
        </div>

        <div className="auth-panel__inner">
          <h2>
            {mode === 'login'
              ? t('Đăng nhập', 'Sign in')
              : t('Tạo tài khoản', 'Create account')}
          </h2>

          <form onSubmit={submit} className="form-stack">
            <Field
              label={t('Email', 'Email')}
              type="email"
              autoComplete="email"
              placeholder="ban@example.com"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              required
            />
            <Field
              label={t('Mật khẩu', 'Password')}
              type="password"
              autoComplete={mode === 'login' ? 'current-password' : 'new-password'}
              placeholder="••••••••"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              required
            />
            {confirmation && <p className="inline-success">{confirmation}</p>}
            <Button disabled={busy || demoBusy}>
              {busy
                ? t('Đang xử lý…', 'Please wait…')
                : mode === 'login'
                  ? t('Đăng nhập', 'Sign in')
                  : t('Tạo tài khoản', 'Create account')}
            </Button>
          </form>

          <div className="auth-demo-box">
            <Button
              type="button"
              variant="secondary"
              disabled={busy || demoBusy}
              onClick={() => void enterDemoMode()}
            >
              <IconSparkles size={14} />{' '}
              {demoBusy
                ? t('Đang tạo dữ liệu mẫu…', 'Preparing sample workspace…')
                : t('Dùng thử nhanh (Dữ liệu mẫu)', 'Try quick demo')}
            </Button>
          </div>

          <p className="auth-switch">
            {mode === 'login'
              ? t('Chưa có tài khoản?', 'New to FLOW-UP?')
              : t('Đã có tài khoản?', 'Already have an account?')}{' '}
            <button
              type="button"
              onClick={() => {
                setMode(mode === 'login' ? 'register' : 'login');
                setConfirmation('');
              }}
            >
              {mode === 'login'
                ? t('Đăng ký', 'Create an account')
                : t('Đăng nhập', 'Sign in')}
            </button>
          </p>
        </div>
      </section>
    </main>
  );
}
