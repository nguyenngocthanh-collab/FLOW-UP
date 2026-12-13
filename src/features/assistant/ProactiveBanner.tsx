import { useEffect, useState } from 'react';
import { IconSparkles } from '../../components/ui/Icons';
import { api, getStoredWorkspaceId } from '../../lib/api';
import { todayISO } from '../../lib/format';
import { useI18n } from '../../lib/i18n';
import type { ProactiveBriefingDTO } from '../../types/domain';

interface ProactiveBannerProps {
  onOpenAI: (prompt?: string) => void;
}

function getDismissKey(today: string): string {
  const wsId = getStoredWorkspaceId() ?? 'default';
  return `flow-up.proactive-dismiss.${wsId}.${today}`;
}

function getDismissStorage(): Storage | null {
  try {
    if (typeof localStorage !== 'undefined' && typeof localStorage.getItem === 'function') {
      return localStorage;
    }
  } catch {
    // ignore
  }
  try {
    if (typeof sessionStorage !== 'undefined' && typeof sessionStorage.getItem === 'function') {
      return sessionStorage;
    }
  } catch {
    // ignore
  }
  return null;
}

function isDismissedToday(key: string): boolean {
  try {
    return getDismissStorage()?.getItem(key) === '1';
  } catch {
    return false;
  }
}

export function ProactiveBanner({ onOpenAI }: ProactiveBannerProps) {
  const { lang, t } = useI18n();
  const today = todayISO();
  const dismissKey = getDismissKey(today);

  const [dismissed, setDismissed] = useState<boolean>(() => isDismissedToday(dismissKey));
  const [briefing, setBriefing] = useState<ProactiveBriefingDTO | null>(null);

  useEffect(() => {
    const currentDismissed = isDismissedToday(dismissKey);
    setDismissed(currentDismissed);
    if (currentDismissed) {
      setBriefing(null);
      return;
    }

    let cancelled = false;
    const timezone = Intl.DateTimeFormat().resolvedOptions().timeZone;
    void api
      .getProactiveBriefing({ lang, timezone, today })
      .then((res) => {
        if (cancelled) return;
        if (
          res &&
          typeof res === 'object' &&
          !Array.isArray(res) &&
          res.hasBriefing === true &&
          typeof res.title === 'string' &&
          res.title.trim().length > 0
        ) {
          setBriefing(res);
        } else {
          setBriefing(null);
        }
      })
      .catch(() => {
        if (!cancelled) setBriefing(null);
      });

    return () => {
      cancelled = true;
    };
  }, [dismissKey, lang, today]);

  if (dismissed || !briefing) {
    return null;
  }

  function handleDismiss() {
    try {
      getDismissStorage()?.setItem(dismissKey, '1');
    } catch {
      // ignore storage quota errors
    }
    setDismissed(true);
  }

  return (
    <section
      className={`proactive-banner proactive-banner--${briefing.tone}`}
      aria-label={t('Gợi ý chủ động từ trợ lý AI', 'AI Proactive Briefing')}
    >
      <div className="proactive-banner__head">
        <div className="proactive-banner__title-wrap">
          <span className="proactive-banner__badge">
            <IconSparkles size={13} />
            {briefing.tone === 'warning'
              ? t('Cần chú ý', 'Attention')
              : t('Gợi ý hôm nay', 'Daily Briefing')}
          </span>
          <strong className="proactive-banner__title">{briefing.title}</strong>
        </div>
        <button
          type="button"
          className="proactive-banner__dismiss"
          onClick={handleDismiss}
        >
          {t('Ẩn hôm nay', 'Dismiss today')}
        </button>
      </div>

      {briefing.message && (
        <p className="proactive-banner__message">{briefing.message}</p>
      )}

      {briefing.highlights.length > 0 && (
        <ul className="proactive-banner__highlights">
          {briefing.highlights.map((item, idx) => (
            <li key={idx}>{item}</li>
          ))}
        </ul>
      )}

      {briefing.actions.length > 0 && (
        <div className="proactive-banner__actions">
          {briefing.actions.map((act) => (
            <button
              key={act.id}
              type="button"
              className="proactive-banner__action-btn"
              onClick={() => onOpenAI(act.prompt)}
            >
              {act.label}
            </button>
          ))}
        </div>
      )}
    </section>
  );
}
