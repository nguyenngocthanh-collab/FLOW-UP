import { useState, type FormEvent } from 'react';
import { Button } from '../../components/ui/Button';
import { Field } from '../../components/ui/Field';
import type { Notice } from '../../hooks/useNotice';
import { api, saveToken } from '../../lib/api';
import { messageOf } from '../../lib/format';
import type { UserContext } from '../../types/domain';
import './auth.css';

interface AuthScreenProps {
  onAuthenticated: (user: UserContext) => void;
  notify: (notice: Notice) => void;
}

export function AuthScreen({ onAuthenticated, notify }: AuthScreenProps) {
  const [mode, setMode] = useState<'login' | 'register'>('login');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [confirmation, setConfirmation] = useState('');

  async function submit(event: FormEvent) {
    event.preventDefault();
    setConfirmation('');
    if (
      !email.trim() ||
      !/^\S+@\S+\.\S+$/.test(email.trim()) ||
      !password.trim()
    ) {
      notify({ kind: 'error', text: 'Enter a valid email and password.' });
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
            'Check your email to confirm your account, then sign in.',
          );
          return;
        }
        saveToken(result.token);
        const session = await api.session();
        onAuthenticated(session.user);
      }
    } catch (error) {
      notify({ kind: 'error', text: messageOf(error) });
    } finally {
      setBusy(false);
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
          <span className="eyebrow">MAKE ROOM FOR WHAT MATTERS</span>
          <h1>
            Small steps.
            <br />
            <em>Meaningful</em> progress.
          </h1>
          <p>Bring your goals, plans, and daily actions into one calm place.</p>
        </div>
        <div className="auth-art__orbit auth-art__orbit--one" />
        <div className="auth-art__orbit auth-art__orbit--two" />
        <span className="auth-art__spark">✳</span>
      </div>
      <section className="auth-panel">
        <div className="auth-panel__inner">
          <span className="eyebrow">YOUR PERSONAL WORKSPACE</span>
          <h2>{mode === 'login' ? 'Welcome back' : 'Create your account'}</h2>
          <p className="muted">
            {mode === 'login'
              ? 'Sign in to continue your momentum.'
              : 'Start turning your intentions into progress.'}
          </p>
          <form onSubmit={submit} className="form-stack">
            <Field
              label="Email address"
              type="email"
              autoComplete="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              required
            />
            <Field
              label="Password"
              type="password"
              autoComplete={
                mode === 'login' ? 'current-password' : 'new-password'
              }
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              required
            />
            {confirmation && <p className="inline-success">{confirmation}</p>}
            <Button disabled={busy}>
              {busy
                ? 'Please wait…'
                : mode === 'login'
                  ? 'Sign in'
                  : 'Create account'}
            </Button>
          </form>
          <p className="auth-switch">
            {mode === 'login' ? 'New to FLOW-UP?' : 'Already have an account?'}{' '}
            <button
              onClick={() => {
                setMode(mode === 'login' ? 'register' : 'login');
                setConfirmation('');
              }}
            >
              {mode === 'login' ? 'Create an account' : 'Sign in'}
            </button>
          </p>
          <p className="auth-footnote">
            Your session stays in this browser tab and is cleared when you sign
            out.
          </p>
        </div>
      </section>
    </main>
  );
}
