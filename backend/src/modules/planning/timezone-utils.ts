export const DEFAULT_TIMEZONE = "Asia/Ho_Chi_Minh";

export function normalizeTimezone(tz?: string | null): string {
  const candidate = typeof tz === "string" && tz.trim() ? tz.trim() : DEFAULT_TIMEZONE;
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: candidate }).format(new Date());
    return candidate;
  } catch {
    return DEFAULT_TIMEZONE;
  }
}

function partsInZone(date: Date, timeZone: string): {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
  second: number;
} {
  const tz = normalizeTimezone(timeZone);
  const fmt = new Intl.DateTimeFormat("en-CA", {
    timeZone: tz,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hour12: false,
  });
  const map: Record<string, string> = {};
  for (const part of fmt.formatToParts(date)) {
    if (part.type !== "literal") map[part.type] = part.value;
  }
  const rawHour = Number(map.hour ?? "0");
  return {
    year: Number(map.year),
    month: Number(map.month),
    day: Number(map.day),
    hour: rawHour === 24 ? 0 : rawHour,
    minute: Number(map.minute ?? "0"),
    second: Number(map.second ?? "0"),
  };
}

function pad2(n: number): string {
  return String(n).padStart(2, "0");
}

export function formatDateInTimezone(date: Date = new Date(), timeZone: string = DEFAULT_TIMEZONE): string {
  const p = partsInZone(date, timeZone);
  return `${p.year}-${pad2(p.month)}-${pad2(p.day)}`;
}

export function minuteOfDayInTimezone(iso: string, timeZone: string = DEFAULT_TIMEZONE): number {
  const parsed = new Date(iso);
  if (Number.isNaN(parsed.getTime())) return 0;
  const p = partsInZone(parsed, timeZone);
  return p.hour * 60 + p.minute;
}

export function timeStringInTimezone(iso: string, timeZone: string = DEFAULT_TIMEZONE): string {
  const parsed = new Date(iso);
  if (Number.isNaN(parsed.getTime())) return "00:00";
  const p = partsInZone(parsed, timeZone);
  return `${pad2(p.hour)}:${pad2(p.minute)}`;
}

/**
 * Converts a calendar date ("YYYY-MM-DD") + local hour/minute in `timeZone`
 * into an exact UTC ISO string, independent of the Node server's host OS timezone.
 */
export function localDateTimeToISO(
  dateStr: string,
  hour: number,
  minute = 0,
  timeZone: string = DEFAULT_TIMEZONE,
): string {
  const [y, m, d] = dateStr.split("-").map(Number);
  const targetUtcAsIfLocal = Date.UTC(y, (m || 1) - 1, d || 1, hour, minute, 0, 0);
  // First guess: treat targetUtcAsIfLocal as UTC, observe how `timeZone` renders it, then adjust by diff
  let guess = targetUtcAsIfLocal;
  for (let i = 0; i < 2; i++) {
    const rendered = partsInZone(new Date(guess), timeZone);
    const renderedAsUtc = Date.UTC(
      rendered.year,
      rendered.month - 1,
      rendered.day,
      rendered.hour,
      rendered.minute,
      rendered.second,
      0,
    );
    const delta = targetUtcAsIfLocal - renderedAsUtc;
    if (delta === 0) break;
    guess += delta;
  }
  return new Date(guess).toISOString();
}

export function addDaysISO(baseDate: string, offsetDays: number): string {
  const [y, m, d] = baseDate.split("-").map(Number);
  const dt = new Date(Date.UTC(y, (m || 1) - 1, d || 1));
  dt.setUTCDate(dt.getUTCDate() + offsetDays);
  return `${dt.getUTCFullYear()}-${pad2(dt.getUTCMonth() + 1)}-${pad2(dt.getUTCDate())}`;
}

export function weekdayOfDate(dateStr: string): number {
  const [y, m, d] = dateStr.split("-").map(Number);
  return new Date(Date.UTC(y, (m || 1) - 1, d || 1)).getUTCDay();
}

export function nextWeekdayISO(baseDate: string, targetDow: number): string {
  const cur = weekdayOfDate(baseDate);
  const diff = (targetDow - cur + 7) % 7;
  return addDaysISO(baseDate, diff);
}

export function diffDaysISO(fromDate: string, toDate: string): number {
  const [y1, m1, d1] = fromDate.split("-").map(Number);
  const [y2, m2, d2] = toDate.split("-").map(Number);
  const t1 = Date.UTC(y1, (m1 || 1) - 1, d1 || 1);
  const t2 = Date.UTC(y2, (m2 || 1) - 1, d2 || 1);
  return Math.round((t2 - t1) / 86400000);
}
