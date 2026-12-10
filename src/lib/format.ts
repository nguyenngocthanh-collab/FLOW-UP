import type { Lang } from './i18n';

export function messageOf(error: unknown, lang: Lang = 'vi'): string {
  if (error instanceof Error && error.message) return error.message;
  return lang === 'vi'
    ? 'Đã xảy ra lỗi. Vui lòng thử lại.'
    : 'Something went wrong. Please try again.';
}

export function formatDateLabel(
  value?: string | null,
  fallback?: string,
  lang: Lang = 'vi',
): string {
  const defaultFallback = fallback ?? (lang === 'vi' ? 'Chưa đặt hạn' : 'No target date');
  if (!value) return defaultFallback;
  const locale = lang === 'vi' ? 'vi-VN' : 'en-US';
  return new Date(`${value.slice(0, 10)}T12:00:00`).toLocaleDateString(locale, {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  });
}

export function todayISO(): string {
  const now = new Date();
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
}

export function localDateTimeInput(value?: string | null): string {
  if (!value) return '';
  const date = new Date(value);
  const pad = (part: number) => String(part).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

export function initials(value?: string | null): string {
  return (value?.split('@')[0] ?? 'FU').slice(0, 2).toUpperCase();
}

export function formatMinutes(minutes: number | null | undefined, lang: Lang = 'vi'): string {
  if (!minutes || minutes <= 0) return lang === 'vi' ? '0 phút' : '0m';
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  if (h === 0) return lang === 'vi' ? `${m} phút` : `${m}m`;
  if (m === 0) return lang === 'vi' ? `${h} giờ` : `${h}h`;
  return lang === 'vi' ? `${h}g ${m}p` : `${h}h ${m}m`;
}
