import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from 'react';

export type Lang = 'vi' | 'en';

const LANG_KEY = 'flow-up.lang';

interface I18nContextValue {
  lang: Lang;
  setLang: (lang: Lang) => void;
  toggleLang: () => void;
  t: (vi: string, en: string) => string;
  locale: string;
}

const I18nContext = createContext<I18nContextValue>({
  lang: 'vi',
  setLang: () => {},
  toggleLang: () => {},
  t: (vi) => vi,
  locale: 'vi-VN',
});

function readStoredLang(): Lang {
  try {
    const saved = localStorage.getItem(LANG_KEY);
    return saved === 'en' ? 'en' : 'vi';
  } catch {
    return 'vi';
  }
}

export function I18nProvider({ children }: { children: ReactNode }) {
  const [lang, setLangState] = useState<Lang>(readStoredLang);

  const setLang = useCallback((next: Lang) => {
    setLangState(next);
    try {
      localStorage.setItem(LANG_KEY, next);
    } catch {
      /* ignore */
    }
  }, []);

  const toggleLang = useCallback(() => {
    setLang(lang === 'vi' ? 'en' : 'vi');
  }, [lang, setLang]);

  useEffect(() => {
    document.documentElement.lang = lang;
  }, [lang]);

  const t = useCallback((vi: string, en: string) => (lang === 'vi' ? vi : en), [lang]);
  const locale = lang === 'vi' ? 'vi-VN' : 'en-US';

  return (
    <I18nContext.Provider value={{ lang, setLang, toggleLang, t, locale }}>
      {children}
    </I18nContext.Provider>
  );
}

export function useI18n(): I18nContextValue {
  return useContext(I18nContext);
}

export function translateStatus(status: string | null | undefined, lang: Lang): string {
  if (!status) return '';
  const map: Record<string, [string, string]> = {
    ACTIVE: ['Đang thực hiện', 'Active'],
    ON_HOLD: ['Tạm dừng', 'On hold'],
    COMPLETED: ['Hoàn thành', 'Completed'],
    CANCELLED: ['Đã hủy', 'Cancelled'],
    ARCHIVED: ['Lưu trữ', 'Archived'],
    TODO: ['Cần làm', 'To do'],
    IN_PROGRESS: ['Đang làm', 'In progress'],
    PENDING: ['Chờ hoàn thành', 'Pending'],
    LOW: ['Thấp', 'Low'],
    MEDIUM: ['Trung bình', 'Medium'],
    HIGH: ['Cao', 'High'],
    URGENT: ['Khẩn cấp', 'Urgent'],
    TIER_1: ['Ưu tiên 1 · Trọng tâm', 'Tier 1 · Primary'],
    TIER_2: ['Ưu tiên 2 · Hỗ trợ', 'Tier 2 · Secondary'],
    MAINTENANCE: ['Duy trì ổn định', 'Maintenance'],
    SOMEDAY: ['Dự định tương lai', 'Someday'],
    FEASIBLE: ['Khả thi', 'Feasible'],
    CONCERN: ['Cần lưu ý rủi ro', 'Needs attention'],
    INSUFFICIENT_INFORMATION: ['Cần thêm thông tin', 'Needs more info'],
    CALCULATED: ['Đã tính từ dữ liệu thật', 'Calculated'],
    INSUFFICIENT_DATA: ['Chưa đủ dữ liệu', 'Insufficient data'],
    NOT_APPLICABLE: ['Chưa áp dụng', 'Not applicable'],
    RULE_NOT_CONFIGURED: ['Chưa cấu hình', 'Not configured'],
  };
  const pair = map[status];
  if (pair) return lang === 'vi' ? pair[0] : pair[1];
  return status.toLowerCase().replaceAll('_', ' ');
}

export function translateRecurrence(rule: string | null | undefined, lang: Lang): string {
  if (!rule) return lang === 'vi' ? 'Một lần' : 'One-time';
  const map: Record<string, [string, string]> = {
    DAILY: ['Hằng ngày', 'Daily'],
    WEEKLY: ['Hằng tuần', 'Weekly'],
    MONTHLY: ['Hằng tháng', 'Monthly'],
  };
  const pair = map[rule];
  return pair ? (lang === 'vi' ? pair[0] : pair[1]) : rule;
}
