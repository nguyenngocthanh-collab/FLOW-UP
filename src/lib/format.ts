export function messageOf(error: unknown): string {
  return error instanceof Error
    ? error.message
    : 'Something went wrong. Please try again.';
}

export function formatDateLabel(
  value?: string | null,
  fallback = 'No target date',
): string {
  return value
    ? new Date(`${value.slice(0, 10)}T12:00:00`).toLocaleDateString(undefined, {
        month: 'short',
        day: 'numeric',
        year: 'numeric',
      })
    : fallback;
}

export function todayISO(): string {
  return new Date().toISOString().slice(0, 10);
}

export function localDateTimeInput(value?: string | null): string {
  if (!value) return '';
  const date = new Date(value);
  const pad = (part: number) => String(part).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

export function initials(value?: string | null): string {
  return (value?.split('@')[0] ?? 'U').slice(0, 2).toUpperCase();
}
