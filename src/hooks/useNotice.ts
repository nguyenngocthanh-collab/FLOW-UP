import { useCallback, useEffect, useRef, useState } from 'react';

export type Notice = { kind: 'success' | 'error'; text: string } | null;

export function useNotice() {
  const [notice, setNotice] = useState<Notice>(null);
  const timerRef = useRef<number | null>(null);

  const dismissNotice = useCallback(() => {
    if (timerRef.current !== null) {
      window.clearTimeout(timerRef.current);
      timerRef.current = null;
    }
    setNotice(null);
  }, []);

  const notify = useCallback((next: Notice) => {
    if (timerRef.current !== null) {
      window.clearTimeout(timerRef.current);
      timerRef.current = null;
    }
    setNotice(next);
    if (next) {
      timerRef.current = window.setTimeout(() => {
        timerRef.current = null;
        setNotice(null);
      }, 4800);
    }
  }, []);

  useEffect(() => {
    return () => {
      if (timerRef.current !== null) {
        window.clearTimeout(timerRef.current);
      }
    };
  }, []);

  return { notice, notify, dismissNotice };
}
