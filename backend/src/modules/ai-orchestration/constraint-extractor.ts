import {
  addDaysISO,
  nextWeekdayISO,
} from "../planning/timezone-utils.ts";
import { isRecord, nonEmptyStr, optDateStr, optNumber, optStr, strArray } from "./agent-schema.ts";
import { foldVietnamese } from "./thinking-memory.service.ts";

export interface AgentQuickReply {
  id: string;
  label: string;
  value: string;
  isDefault?: boolean;
}

export interface HardDeadlineConstraint {
  label: string;
  dueDate: string;
  targetId?: string;
}

export interface FixedBusySlotConstraint {
  label: string;
  daysOfWeek?: number[];
  date?: string;
  startMinute: number;
  endMinute: number;
}

export interface HardConstraintsInput {
  hardDeadlines?: HardDeadlineConstraint[];
  fixedBusySlots?: FixedBusySlotConstraint[];
  maxDailyMinutes?: number;
  maxContinuousMinutes?: number;
  noWorkAfterMinute?: number;
  noWorkBeforeMinute?: number;
}

export interface HardConstraintViolation {
  kind:
    | "FIXED_BUSY_SLOT"
    | "HARD_DEADLINE"
    | "NO_WORK_AFTER"
    | "NO_WORK_BEFORE"
    | "MAX_CONTINUOUS"
    | "MAX_DAILY_MINUTES";
  message: string;
  operationIndex?: number;
  targetTitle?: string;
  date?: string;
  detail?: Record<string, unknown>;
}

export interface ExtractedConstraints {
  goals: string[];
  hardDeadlines: HardDeadlineConstraint[];
  fixedBusySlots: FixedBusySlotConstraint[];
  energyLevel?: "LOW" | "MEDIUM" | "HIGH";
  maxDailyMinutes?: number;
  maxContinuousMinutes?: number;
  noWorkAfterMinute?: number;
  noWorkBeforeMinute?: number;
  softPreferences: string[];
  intents: string[];
}

function normalizeText(text: string): string {
  return foldVietnamese(text).replace(/\s+/g, " ").trim();
}

function parseClockToMinute(hourStr: string, minStr?: string, periodHint?: string): number | null {
  let hour = Number(hourStr);
  const minute = minStr ? Number(minStr) : 0;
  if (!Number.isFinite(hour) || !Number.isFinite(minute) || hour < 0 || hour > 24 || minute < 0 || minute > 59) {
    return null;
  }
  if (periodHint) {
    const p = periodHint.toLowerCase();
    if ((p === "pm" || p === "chieu" || p === "toi" || p === "dem") && hour >= 1 && hour < 12) {
      hour += 12;
    } else if (p === "am" && hour === 12) {
      hour = 0;
    }
  }
  if (hour === 24 && minute === 0) return 1440;
  if (hour >= 24) return null;
  return hour * 60 + minute;
}

function resolveDayMonthYear(day: number, month: number, yearRaw: string | undefined, today: string): string | null {
  if (day < 1 || day > 31 || month < 1 || month > 12) return null;
  const [todayY, todayM, todayD] = today.split("-").map(Number);
  let year = yearRaw ? Number(yearRaw) : todayY;
  if (yearRaw && yearRaw.length === 2) year += 2000;
  if (!yearRaw && (month < todayM || (month === todayM && day < todayD))) {
    year = todayY + 1;
  }
  const iso = `${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
  const dt = new Date(`${iso}T00:00:00Z`);
  if (Number.isNaN(dt.getTime()) || dt.getUTCMonth() + 1 !== month || dt.getUTCDate() !== day) {
    return null;
  }
  return iso;
}

function extractDaysOfWeekFromClause(foldedClause: string, today: string): {
  daysOfWeek?: number[];
  date?: string;
} {
  // Explicit YYYY-MM-DD
  const isoMatch = foldedClause.match(/\b(20\d{2}-\d{2}-\d{2})\b/);
  if (isoMatch) {
    return { date: isoMatch[1] };
  }
  // Explicit DD/MM(/YYYY)
  const dmMatch = foldedClause.match(/\b(\d{1,2})\/(\d{1,2})(?:\/(\d{2,4}))?\b/);
  if (dmMatch) {
    const resolved = resolveDayMonthYear(Number(dmMatch[1]), Number(dmMatch[2]), dmMatch[3], today);
    if (resolved) return { date: resolved };
  }

  // Relative single days (when not paired with recurring cues like "hang tuan" / "moi")
  const isRecurring = /\b(moi|hang|tuan nao|weekdays?|weekends?|ca tuan)\b/.test(foldedClause);
  if (!isRecurring) {
    if (/\b(hom nay|today)\b/.test(foldedClause)) return { date: today };
    if (/\b(ngay mai|sang mai|chieu mai|toi mai|mai)\b/.test(foldedClause)) return { date: addDaysISO(today, 1) };
    if (/\b(ngay kia|mot)\b/.test(foldedClause)) return { date: addDaysISO(today, 2) };
  }

  // Weekday ranges: T2-T6, thu 2 den thu 6, weekdays
  if (
    /\b(?:thu|t)\s*2\s*(?:-|–|den|toi|to)\s*(?:thu|t)\s*6\b/.test(foldedClause) ||
    /\b(t2-t6|ngay thuong|weekdays?)\b/.test(foldedClause)
  ) {
    return { daysOfWeek: [1, 2, 3, 4, 5] };
  }
  if (
    /\b(?:thu|t)\s*2\s*(?:-|–|den|toi|to)\s*(?:thu|t)\s*7\b/.test(foldedClause) ||
    /\bt2-t7\b/.test(foldedClause)
  ) {
    return { daysOfWeek: [1, 2, 3, 4, 5, 6] };
  }
  if (/\b(cuoi tuan|weekends?)\b/.test(foldedClause)) {
    return { daysOfWeek: [0, 6] };
  }

  // Individual weekdays in clause
  const found = new Set<number>();
  const wdPatterns: Array<{ pat: RegExp; dow: number }> = [
    { pat: /\b(?:thu\s*2|t2|monday|mon)\b/g, dow: 1 },
    { pat: /\b(?:thu\s*3|t3|tuesday|tue)\b/g, dow: 2 },
    { pat: /\b(?:thu\s*4|t4|wednesday|wed)\b/g, dow: 3 },
    { pat: /\b(?:thu\s*5|t5|thursday|thu)\b/g, dow: 4 },
    { pat: /\b(?:thu\s*6|t6|friday|fri)\b/g, dow: 5 },
    { pat: /\b(?:thu\s*7|t7|saturday|sat)\b/g, dow: 6 },
    { pat: /\b(?:chu\s*nhat|cn|sunday|sun)\b/g, dow: 0 },
  ];
  for (const item of wdPatterns) {
    if (item.pat.test(foldedClause)) {
      found.add(item.dow);
    }
  }
  if (found.size > 0) {
    // If single weekday + explicit "tuan nay" / "tuan sau" / "sang mai" without recurring cue and clause looks one-off
    if (found.size === 1 && !isRecurring && /\b(tuan nay|sap toi|toi nay|sang thu|chieu thu|toi thu)\b/.test(foldedClause)) {
      const targetDow = Array.from(found)[0];
      return { date: nextWeekdayISO(today, targetDow) };
    }
    return { daysOfWeek: Array.from(found).sort((a, b) => a - b) };
  }

  if (/\b(moi ngay|hang ngay|every day|daily)\b/.test(foldedClause)) {
    return { daysOfWeek: [0, 1, 2, 3, 4, 5, 6] };
  }

  return { daysOfWeek: [0, 1, 2, 3, 4, 5, 6] };
}

function inferBusyLabel(rawClause: string, foldedClause: string): string {
  if (/\b(yoga|gym|tap|the duc|boi)\b/.test(foldedClause)) return "Lịch tập/Sức khỏe";
  if (/\b(hop|meeting|khach hang|doi tac|sprint)\b/.test(foldedClause)) return "Lịch họp cố định";
  if (/\b(di lam|full-time|cong ty|van phong|ca sang|ca chieu|ca toi|truc)\b/.test(foldedClause)) {
    return "Giờ làm việc cố định";
  }
  if (/\b(lop|hoc them|truong|giang duong|class)\b/.test(foldedClause)) return "Lịch học cố định";
  if (/\b(dua don|gia dinh|con)\b/.test(foldedClause)) return "Việc gia đình cố định";
  return rawClause.trim().slice(0, 60) || "Khung giờ bận cố định";
}

function splitIntoClauses(rawText: string): string[] {
  const result: string[] = [];
  const majorParts = rawText.split(/[.!?\n;]+/).map((s) => s.trim()).filter(Boolean);
  const commaBoundaryCue =
    /^(?:toi|sang|chieu|dem|thu|t\d|ngay|cuoi tuan|moi|hang|tu|tuan|muc tieu|hien|nhung|va|con|con lai|ngoai ra)\b/;

  for (const part of majorParts) {
    const commaSegments = part.split(/\s*,\s*/);
    let current = commaSegments[0] ?? "";
    for (let i = 1; i < commaSegments.length; i++) {
      const seg = commaSegments[i];
      if (!seg) continue;
      const foldedSeg = normalizeText(seg);
      if (commaBoundaryCue.test(foldedSeg)) {
        if (current.trim()) result.push(current.trim());
        current = seg;
      } else {
        current = `${current}, ${seg}`;
      }
    }
    if (current.trim()) result.push(current.trim());
  }
  return result;
}

function extractTimeRangesAndBusySlots(
  rawText: string,
  today: string,
): { busySlots: FixedBusySlotConstraint[]; softPrefs: string[] } {
  const busySlots: FixedBusySlotConstraint[] = [];
  const softPrefs: string[] = [];

  const clauses = splitIntoClauses(rawText);

  const rangeRegex =
    /(?:tu\s+)?(\d{1,2})\s*(?:h|:|g)\s*(\d{2})?\s*(am|pm|sang|chieu|toi|dem)?\s*(?:-|–|—|den|toi|to)\s*(\d{1,2})\s*(?:h|:|g)\s*(\d{2})?\s*(am|pm|sang|chieu|toi|dem)?/gi;

  for (const rawClause of clauses) {
    const foldedClause = normalizeText(rawClause);
    const hasFreeCue = /\b(ranh tu|trong tu|free from|co the lam tu|ranh khoang)\b/.test(foldedClause);
    const hasBusyCue =
      /\b(di lam|full-time|ca sang|ca chieu|ca toi|ban|hop|lop|hoc them|yoga|gym|khong the|khong lam duoc|khong ranh|tranh|dua don|truc|busy|meeting|class|work|tap)\b/.test(
        foldedClause,
      );

    if (hasFreeCue && !hasBusyCue) {
      softPrefs.push(rawClause.slice(0, 100));
      continue;
    }

    const matches = Array.from(foldedClause.matchAll(rangeRegex));
    if (matches.length === 0) continue;
    if (!hasBusyCue) continue;

    const scope = extractDaysOfWeekFromClause(foldedClause, today);
    const label = inferBusyLabel(rawClause, foldedClause);

    for (const m of matches) {
      const matchIdx = m.index ?? 0;
      const beforeMatch = foldedClause.slice(Math.max(0, matchIdx - 28), matchIdx);
      const afterMatch = foldedClause.slice(matchIdx, Math.min(foldedClause.length, matchIdx + m[0].length + 24));
      const localContext = `${beforeMatch} ${afterMatch}`;
      const localPeriod = /\b(toi|dem)\b/.test(localContext)
        ? "toi"
        : /\bchieu\b/.test(localContext)
          ? "chieu"
          : undefined;

      const startHint = m[3] ?? (Number(m[1]) <= 11 ? localPeriod : undefined);
      let startMin = parseClockToMinute(m[1], m[2], startHint);
      let endMin = parseClockToMinute(m[4], m[5], m[6] ?? (Number(m[4]) <= 11 ? localPeriod : undefined));
      if (startMin === null || endMin === null) continue;
      if (endMin <= startMin && Number(m[4]) <= 12) {
        endMin += 12 * 60;
      }
      if (endMin <= startMin || endMin > 1440) continue;

      busySlots.push({
        label,
        ...(scope.date ? { date: scope.date } : { daysOfWeek: scope.daysOfWeek ?? [0, 1, 2, 3, 4, 5, 6] }),
        startMinute: startMin,
        endMinute: endMin,
      });
    }
  }

  return { busySlots, softPrefs };
}

function extractDeadlines(rawText: string, today: string): HardDeadlineConstraint[] {
  const results: HardDeadlineConstraint[] = [];
  const seen = new Set<string>();
  const clauses = rawText
    .split(/[.!?\n;]+/)
    .map((c) => c.trim())
    .filter(Boolean);

  for (const rawClause of clauses) {
    const folded = normalizeText(rawClause);
    const hasDeadlineCue = /\b(truoc|han|deadline|chot|xong|hoan thanh|ra mat|launch|nop|thi|by|before|trong)\b/.test(
      folded,
    );
    if (!hasDeadlineCue) continue;

    // 1. Explicit YYYY-MM-DD
    for (const m of folded.matchAll(/\b(truoc|han|deadline|chot|xong|by|before)\b[^0-9]{0,20}(20\d{2}-\d{2}-\d{2})\b/g)) {
      const dueDate = m[2];
      if (!seen.has(dueDate)) {
        seen.add(dueDate);
        results.push({ label: rawClause.slice(0, 80), dueDate });
      }
    }

    // 2. Explicit DD/MM(/YYYY)
    for (const m of folded.matchAll(/\b(truoc|han|deadline|chot|xong|ngay|by|before)\b[^0-9]{0,16}(\d{1,2})\/(\d{1,2})(?:\/(\d{2,4}))?\b/g)) {
      const resolved = resolveDayMonthYear(Number(m[2]), Number(m[3]), m[4], today);
      if (resolved && !seen.has(resolved)) {
        seen.add(resolved);
        results.push({ label: rawClause.slice(0, 80), dueDate: resolved });
      }
    }

    // 3. Relative duration: "trong 3 tuan", "trong 2 thang", "trong 5 ngay"
    const relMatch = folded.match(/\b(?:trong|sau|vong)\s+(\d+)\s+(ngay|tuan|thang|days?|weeks?|months?)\b/);
    if (relMatch) {
      const n = Number(relMatch[1]);
      const unit = relMatch[2];
      if (Number.isFinite(n) && n > 0 && n <= 365) {
        const days = unit.startsWith("thang") || unit.startsWith("month")
          ? n * 30
          : unit.startsWith("tuan") || unit.startsWith("week")
            ? n * 7
            : n;
        const dueDate = addDaysISO(today, days);
        if (!seen.has(dueDate)) {
          seen.add(dueDate);
          results.push({ label: rawClause.slice(0, 80), dueDate });
        }
      }
    }

    // 4. Relative day: "xong ngay mai", "truoc thu 6"
    if (results.length === 0) {
      if (/\b(?:truoc|han|xong|chot|nop)\b.{0,20}\b(ngay mai|mai)\b/.test(folded)) {
        const dueDate = addDaysISO(today, 1);
        if (!seen.has(dueDate)) {
          seen.add(dueDate);
          results.push({ label: rawClause.slice(0, 80), dueDate });
        }
      } else if (/\b(?:truoc|han|xong|chot|nop)\b.{0,20}\b(hom nay|toi nay)\b/.test(folded)) {
        if (!seen.has(today)) {
          seen.add(today);
          results.push({ label: rawClause.slice(0, 80), dueDate: today });
        }
      }
    }
  }

  return results;
}

function durationUnitToMinutes(amountRaw: string, unit: string): number {
  const num = Number(amountRaw.replace(",", "."));
  if (!Number.isFinite(num) || num <= 0) return 0;
  const u = unit.toLowerCase();
  if (u === "h" || u.startsWith("tieng") || u.startsWith("gio") || u.startsWith("hour") || u === "hr") {
    return Math.round(num * 60);
  }
  return Math.round(num);
}

/**
 * Deterministic <2ms extractor for Vietnamese and English narrative constraints.
 * Extracts goals, hard deadlines, fixed busy slots, daily/continuous caps, curfews, energy & intents.
 */
export function extractConstraintsFromText(
  text: string,
  ctx: { today: string; timeZone: string },
): ExtractedConstraints {
  const raw = (text ?? "").trim();
  const folded = normalizeText(raw);
  const { busySlots, softPrefs } = extractTimeRangesAndBusySlots(raw, ctx.today);
  const hardDeadlines = extractDeadlines(raw, ctx.today);

  // Curfew: "không thức khuya sau 22h", "tránh làm sau 21h30", "no work after 22:00"
  let noWorkAfterMinute: number | undefined;
  const afterMatch = folded.match(
    /\b(?:khong|dung|tranh|ngung|no work|stop)\b[^.]{0,35}\bsau\s+(\d{1,2})\s*(?:h|:|g)\s*(\d{2})?\b|\bafter\s+(\d{1,2})\s*(?::|h)\s*(\d{2})?\b/,
  );
  if (afterMatch) {
    const h = afterMatch[1] ?? afterMatch[3];
    const m = afterMatch[2] ?? afterMatch[4];
    const min = parseClockToMinute(h, m, Number(h) <= 11 ? "toi" : undefined);
    if (min !== null && min >= 12 * 60 && min <= 1440) {
      noWorkAfterMinute = min;
    }
  }

  // Morning floor: "không làm trước 8h", "tránh xếp trước 9h"
  let noWorkBeforeMinute: number | undefined;
  const beforeMatch = folded.match(
    /\b(?:khong|dung|tranh|no work)\b[^.]{0,35}\btruoc\s+(\d{1,2})\s*(?:h|:|g)\s*(\d{2})?\b/,
  );
  if (beforeMatch) {
    const min = parseClockToMinute(beforeMatch[1], beforeMatch[2]);
    if (min !== null && min >= 0 && min <= 13 * 60) {
      noWorkBeforeMinute = min;
    }
  }

  // Max continuous minutes: "không làm việc liên tục quá 45 phút"
  let maxContinuousMinutes: number | undefined;
  const contMatch = folded.match(
    /\b(?:khong|tranh|toi da|max)\b[^.!?;]{0,48}?\blien tuc\b[^.!?;]{0,18}?(\d+(?:[.,]\d+)?)\s*(phut|p|tieng|gio|h|min|minutes?|hours?)\b/,
  );
  if (contMatch) {
    const mins = durationUnitToMinutes(contMatch[1], contMatch[2]);
    if (mins >= 15 && mins <= 240) {
      maxContinuousMinutes = mins;
    }
  }

  // Max daily minutes: "chỉ rảnh khoảng 45 phút mỗi tối", "chỉ còn 1 tiếng", "tối đa 2 tiếng/ngày"
  let maxDailyMinutes: number | undefined;
  const dailyRegexes = [
    /\b(?:chi ranh|chi con|toi da|danh duoc|ranh khoang|chi co|moi ngay chi|moi toi chi|only have)\b[^.]{0,28}(\d+(?:[.,]\d+)?)\s*(phut|p|tieng|gio|h|min|minutes?|hours?)\b/,
    /(\d+(?:[.,]\d+)?)\s*(phut|p|tieng|gio|h|min|minutes?|hours?)\s*(?:\/|\s*moi\s*|\s*per\s*)(?:ngay|toi|buoi|day)\b/,
  ];
  for (const pat of dailyRegexes) {
    const m = folded.match(pat);
    if (m) {
      const mins = durationUnitToMinutes(m[1], m[2]);
      if (mins >= 15 && mins <= 720) {
        maxDailyMinutes = maxDailyMinutes === undefined ? mins : Math.min(maxDailyMinutes, mins);
      }
    }
  }

  // Energy level
  let energyLevel: ExtractedConstraints["energyLevel"];
  if (
    /\b(om day|vua om|phuc hoi|met|kiet suc|stress|cang thang|ap luc|burnout|exhausted|tired|nhe nhang|khong thuc khuya)\b/.test(
      folded,
    )
  ) {
    energyLevel = "LOW";
  } else if (/\b(sung suc|tang toc|nang suat cao|energized|high energy)\b/.test(folded)) {
    energyLevel = "HIGH";
  }

  // Goals
  const goals: string[] = [];
  const goalRegex =
    /(?:muc tieu(?:\s+cua\s+minh|\s+cua\s+toi)?\s+la|muon(?:\s+dat|\s+hoc|\s+ra mat|\s+xay|\s+chuyen)?|can\s+launch|goal\s+is)\s+([^.,;!?\n]{5,90})/gi;
  for (const m of raw.matchAll(goalRegex)) {
    const candidate = m[1].trim();
    if (candidate && !goals.includes(candidate)) {
      goals.push(candidate);
    }
  }

  // Soft preferences
  if (/\b(cuoi tuan|thu 7|chu nhat)\b[^.]{0,30}\b(hay ban|giu trong|khong lam|nghi)\b/.test(folded)) {
    softPrefs.push("Hạn chế xếp việc vào cuối tuần");
  }
  if (/\b(buoi sang|sang som)\b[^.]{0,25}\b(tap trung|uu tien|hoc|di bo|tot nhat)\b/.test(folded)) {
    softPrefs.push("Ưu tiên hoạt động quan trọng/sức khỏe vào buổi sáng");
  }
  if (/\b(buoi toi|cuoi ngay)\b[^.]{0,25}\b(hoc|on|luyen|chi ranh)\b/.test(folded)) {
    softPrefs.push("Chỉ xếp việc cá nhân vào buổi tối trống");
  }

  // Intents
  const intents: string[] = [];
  if (/\b(lap ke hoach|lo trinh|ke hoach|cot moc|muc tieu|roadmap|plan)\b/.test(folded)) intents.push("GOAL_PLAN");
  if (/\b(xep lich|chuyen|doi lich|sap xep|can bang|schedule|reschedule)\b/.test(folded)) intents.push("SCHEDULE_ADJUST");
  if (/\b(co nen|qua tai|du phong|danh doi|kiem tra tai|workload|feasible)\b/.test(folded)) intents.push("FEASIBILITY_CHECK");
  if (/\b(tam hoan|quyet dinh|ghi nho|luu y|remember)\b/.test(folded)) intents.push("SAVE_DECISION_OR_CONTEXT");

  return {
    goals: goals.slice(0, 5),
    hardDeadlines: hardDeadlines.slice(0, 6),
    fixedBusySlots: busySlots.slice(0, 8),
    ...(energyLevel ? { energyLevel } : {}),
    ...(maxDailyMinutes !== undefined ? { maxDailyMinutes } : {}),
    ...(maxContinuousMinutes !== undefined ? { maxContinuousMinutes } : {}),
    ...(noWorkAfterMinute !== undefined ? { noWorkAfterMinute } : {}),
    ...(noWorkBeforeMinute !== undefined ? { noWorkBeforeMinute } : {}),
    softPreferences: Array.from(new Set(softPrefs)).slice(0, 6),
    intents: Array.from(new Set(intents)),
  };
}

export function parseDeclareConstraintsArgs(rawArgs: unknown): Partial<ExtractedConstraints> {
  if (!isRecord(rawArgs)) return {};
  const out: Partial<ExtractedConstraints> = {};

  if (Array.isArray(rawArgs.goals)) {
    out.goals = strArray(rawArgs.goals, 5);
  }
  if (Array.isArray(rawArgs.softPreferences)) {
    out.softPreferences = strArray(rawArgs.softPreferences, 6);
  }
  if (Array.isArray(rawArgs.intents)) {
    out.intents = strArray(rawArgs.intents, 6);
  }
  if (rawArgs.energyLevel === "LOW" || rawArgs.energyLevel === "MEDIUM" || rawArgs.energyLevel === "HIGH") {
    out.energyLevel = rawArgs.energyLevel;
  }
  const maxDaily = optNumber(rawArgs.maxDailyMinutes, 15, 720);
  if (maxDaily !== undefined) out.maxDailyMinutes = maxDaily;

  const maxCont = optNumber(rawArgs.maxContinuousMinutes, 15, 240);
  if (maxCont !== undefined) out.maxContinuousMinutes = maxCont;

  const noAfter = optNumber(rawArgs.noWorkAfterMinute, 600, 1440);
  if (noAfter !== undefined) out.noWorkAfterMinute = noAfter;

  const noBefore = optNumber(rawArgs.noWorkBeforeMinute, 0, 840);
  if (noBefore !== undefined) out.noWorkBeforeMinute = noBefore;

  if (Array.isArray(rawArgs.hardDeadlines)) {
    const list: HardDeadlineConstraint[] = [];
    for (const item of rawArgs.hardDeadlines.slice(0, 6)) {
      if (!isRecord(item)) continue;
      const dueDate = optDateStr(item.dueDate);
      const label = nonEmptyStr(item.label, 120);
      if (!dueDate || !label) continue;
      const targetId = optStr(item.targetId, 120) ?? undefined;
      list.push({ label, dueDate, ...(targetId ? { targetId } : {}) });
    }
    out.hardDeadlines = list;
  }

  if (Array.isArray(rawArgs.fixedBusySlots)) {
    const list: FixedBusySlotConstraint[] = [];
    for (const item of rawArgs.fixedBusySlots.slice(0, 8)) {
      if (!isRecord(item)) continue;
      const label = nonEmptyStr(item.label, 100) ?? "Fixed busy slot";
      const startMinute = optNumber(item.startMinute, 0, 1425);
      const endMinute = optNumber(item.endMinute, 15, 1440);
      if (startMinute === undefined || endMinute === undefined || endMinute <= startMinute) continue;
      const date = optDateStr(item.date) ?? undefined;
      const daysOfWeek = Array.isArray(item.daysOfWeek)
        ? item.daysOfWeek.filter((d): d is number => typeof d === "number" && Number.isInteger(d) && d >= 0 && d <= 6)
        : undefined;
      list.push({
        label,
        startMinute,
        endMinute,
        ...(date ? { date } : { daysOfWeek: daysOfWeek && daysOfWeek.length ? daysOfWeek : [0, 1, 2, 3, 4, 5, 6] }),
      });
    }
    out.fixedBusySlots = list;
  }

  return out;
}

export function mergeExtractedConstraints(
  base: ExtractedConstraints,
  declared?: Partial<ExtractedConstraints>,
): ExtractedConstraints {
  if (!declared) return base;

  const dedupeSlots = (slots: FixedBusySlotConstraint[]): FixedBusySlotConstraint[] => {
    const map = new Map<string, FixedBusySlotConstraint>();
    for (const s of slots) {
      const key = `${s.date ?? (s.daysOfWeek ?? []).join(",")}:${s.startMinute}:${s.endMinute}`;
      if (!map.has(key)) map.set(key, s);
    }
    return Array.from(map.values()).slice(0, 10);
  };

  const dedupeDeadlines = (deadlines: HardDeadlineConstraint[]): HardDeadlineConstraint[] => {
    const map = new Map<string, HardDeadlineConstraint>();
    for (const d of deadlines) {
      const key = `${d.targetId ?? ""}:${d.dueDate}:${d.label.toLowerCase()}`;
      if (!map.has(key)) map.set(key, d);
    }
    return Array.from(map.values()).slice(0, 8);
  };

  const pickMin = (a?: number, b?: number) =>
    a !== undefined && b !== undefined ? Math.min(a, b) : (b ?? a);
  const pickMax = (a?: number, b?: number) =>
    a !== undefined && b !== undefined ? Math.max(a, b) : (b ?? a);

  return {
    goals: Array.from(new Set([...base.goals, ...(declared.goals ?? [])])).slice(0, 6),
    hardDeadlines: dedupeDeadlines([...base.hardDeadlines, ...(declared.hardDeadlines ?? [])]),
    fixedBusySlots: dedupeSlots([...base.fixedBusySlots, ...(declared.fixedBusySlots ?? [])]),
    energyLevel: declared.energyLevel ?? base.energyLevel,
    maxDailyMinutes: pickMin(base.maxDailyMinutes, declared.maxDailyMinutes),
    maxContinuousMinutes: pickMin(base.maxContinuousMinutes, declared.maxContinuousMinutes),
    noWorkAfterMinute: pickMin(base.noWorkAfterMinute, declared.noWorkAfterMinute),
    noWorkBeforeMinute: pickMax(base.noWorkBeforeMinute, declared.noWorkBeforeMinute),
    softPreferences: Array.from(new Set([...base.softPreferences, ...(declared.softPreferences ?? [])])).slice(0, 8),
    intents: Array.from(new Set([...base.intents, ...(declared.intents ?? [])])).slice(0, 6),
  };
}

export function toHardConstraintsInput(c: ExtractedConstraints): HardConstraintsInput {
  return {
    ...(c.hardDeadlines.length > 0 ? { hardDeadlines: c.hardDeadlines } : {}),
    ...(c.fixedBusySlots.length > 0 ? { fixedBusySlots: c.fixedBusySlots } : {}),
    ...(c.maxDailyMinutes !== undefined ? { maxDailyMinutes: c.maxDailyMinutes } : {}),
    ...(c.maxContinuousMinutes !== undefined ? { maxContinuousMinutes: c.maxContinuousMinutes } : {}),
    ...(c.noWorkAfterMinute !== undefined ? { noWorkAfterMinute: c.noWorkAfterMinute } : {}),
    ...(c.noWorkBeforeMinute !== undefined ? { noWorkBeforeMinute: c.noWorkBeforeMinute } : {}),
  };
}

export function hasMeaningfulConstraints(c: ExtractedConstraints): boolean {
  return (
    c.hardDeadlines.length > 0 ||
    c.fixedBusySlots.length > 0 ||
    c.maxDailyMinutes !== undefined ||
    c.maxContinuousMinutes !== undefined ||
    c.noWorkAfterMinute !== undefined ||
    c.noWorkBeforeMinute !== undefined ||
    c.energyLevel !== undefined ||
    c.goals.length > 0 ||
    c.softPreferences.length > 0
  );
}

export function formatConstraintsForPrompt(c: ExtractedConstraints): string {
  const parts: string[] = [];
  if (c.hardDeadlines.length > 0) {
    parts.push(`HardDeadlines=[${c.hardDeadlines.map((d) => d.dueDate).join(", ")}]`);
  }
  if (c.fixedBusySlots.length > 0) {
    const fmt = (m: number) => `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;
    parts.push(
      `FixedBusy=[${c.fixedBusySlots
        .slice(0, 4)
        .map((s) => `${s.date ?? `dow(${(s.daysOfWeek ?? []).join(",")})`} ${fmt(s.startMinute)}-${fmt(s.endMinute)}`)
        .join("; ")}]`,
    );
  }
  if (c.maxDailyMinutes !== undefined) parts.push(`MaxDaily=${c.maxDailyMinutes}m`);
  if (c.maxContinuousMinutes !== undefined) parts.push(`MaxCont=${c.maxContinuousMinutes}m`);
  if (c.noWorkAfterMinute !== undefined) {
    parts.push(`NoWorkAfter=${Math.floor(c.noWorkAfterMinute / 60)}:${String(c.noWorkAfterMinute % 60).padStart(2, "0")}`);
  }
  if (c.noWorkBeforeMinute !== undefined) {
    parts.push(`NoWorkBefore=${Math.floor(c.noWorkBeforeMinute / 60)}:${String(c.noWorkBeforeMinute % 60).padStart(2, "0")}`);
  }
  if (c.energyLevel) parts.push(`Energy=${c.energyLevel}`);
  return parts.length > 0 ? `Constraints: ${parts.join(" | ")}` : "";
}

/**
 * Identifies short ambiguous requests that lack concrete target/time parameters
 * so server enforces draft-first Preview Card (requiresConfirmation = true) instead of blind auto-execute.
 */
export function detectAmbiguousShortInput(
  message: string,
  opts: { hasAnswers?: boolean; hasHistory?: boolean; routeSignals?: string[] } = {},
): { isAmbiguousShort: boolean; defaultAssumptions: string[] } {
  const raw = (message ?? "").trim();
  if (!raw || opts.hasAnswers || raw.length > 65) {
    return { isAmbiguousShort: false, defaultAssumptions: [] };
  }
  if (/@\[[^\]]+\]/.test(raw)) {
    return { isAmbiguousShort: false, defaultAssumptions: [] };
  }

  const folded = normalizeText(raw);

  // Explicit clock time or calendar date makes the request concrete
  if (/\b\d{1,2}\s*(?:h|:|g)\d{0,2}\b/.test(folded) || /\b20\d{2}-\d{2}-\d{2}\b|\b\d{1,2}\/\d{1,2}\b/.test(folded)) {
    return { isAmbiguousShort: false, defaultAssumptions: [] };
  }

  // Explicit single-step completion/reopen/memory/KPI/goal-create with target
  if (/\b(hoan thanh|danh dau|xong roi|mo lai|complete|reopen|hay ban|ghi nho|them kpi cho)\b/.test(folded)) {
    return { isAmbiguousShort: false, defaultAssumptions: [] };
  }

  // Coreference follow-up with prior history (e.g., "dời nó sang chiều mai")
  if (opts.hasHistory && /\b(no|cai do|viec do|muc tieu nay|du an nay|it|that)\b/.test(folded)) {
    return { isAmbiguousShort: false, defaultAssumptions: [] };
  }

  const hasAmbiguousSignal = Boolean(opts.routeSignals?.includes("ambiguous_short_plan"));
  const isUnderspecifiedPlanOrSchedule =
    /^(sap xep lai|toi uu|can bang|gian lich|chia nho|giam bot viec|chuyen het|doi het|len lich)\b/.test(folded) ||
    (/^(xep viec|xep lich|dat lich|doi viec|doi lich|nhac toi|tap gym|lap ke hoach|muon hoc)\b/.test(folded) &&
      !/@\[/.test(raw));

  if (hasAmbiguousSignal || isUnderspecifiedPlanOrSchedule) {
    return {
      isAmbiguousShort: true,
      defaultAssumptions: [
        "Giả định chọn khung giờ trống gần nhất trong sức chứa ngày an toàn.",
        "Bạn có thể chỉnh lại thời lượng hoặc ngày/giờ trước khi duyệt.",
      ],
    };
  }

  return { isAmbiguousShort: false, defaultAssumptions: [] };
}

export function buildEmotionalQuickReplies(lang: "vi" | "en", hasTasksToday: boolean): AgentQuickReply[] {
  if (lang === "en") {
    return [
      {
        id: "qr-defer-low",
        label: "Move low-priority tasks to tomorrow",
        value: "Dời các việc ưu tiên thấp hôm nay sang ngày mai hoặc ngày thoáng hơn giúp tôi",
        isDefault: true,
      },
      ...(hasTasksToday
        ? [
            {
              id: "qr-top-1",
              label: "Pick 1 smallest task today",
              value: "Chọn giúp tôi đúng 1 việc nhỏ nhất hôm nay để giữ nhịp nhẹ nhàng",
            },
          ]
        : []),
      {
        id: "qr-rebalance",
        label: "Rebalance this week",
        value: "Cân bằng lại tải lịch tuần này giúp tôi bớt áp lực",
      },
    ];
  }

  return [
    {
      id: "qr-defer-low",
      label: "Dời việc nhẹ sang ngày mai",
      value: "Dời các việc ưu tiên thấp hôm nay sang ngày mai hoặc ngày thoáng hơn giúp tôi",
      isDefault: true,
    },
    ...(hasTasksToday
      ? [
          {
            id: "qr-top-1",
            label: "Chọn 1 việc nhỏ nhất hôm nay",
            value: "Chọn giúp tôi đúng 1 việc nhỏ nhất hôm nay để giữ nhịp nhẹ nhàng",
          },
        ]
      : []),
    {
      id: "qr-rebalance",
      label: "Giãn tải cả tuần",
      value: "Cân bằng lại tải lịch tuần này giúp tôi bớt áp lực",
    },
  ];
}

export function buildAmbiguousDraftQuickReplies(lang: "vi" | "en"): AgentQuickReply[] {
  if (lang === "en") {
    return [
      {
        id: "qr-shift-afternoon",
        label: "Move to afternoon",
        value: "Đổi bản nháp này sang khung trống buổi chiều giúp tôi",
        isDefault: true,
      },
      {
        id: "qr-shift-tomorrow",
        label: "Move to tomorrow",
        value: "Chuyển bản nháp này sang ngày mai cho thoáng hơn",
      },
      {
        id: "qr-high-only",
        label: "Keep high-priority only",
        value: "Chỉ giữ lại các việc ưu tiên cao trong đề xuất này",
      },
    ];
  }
  return [
    {
      id: "qr-shift-afternoon",
      label: "Đổi sang buổi chiều",
      value: "Đổi bản nháp này sang khung trống buổi chiều giúp tôi",
      isDefault: true,
    },
    {
      id: "qr-shift-tomorrow",
      label: "Giãn sang ngày mai",
      value: "Chuyển bản nháp này sang ngày mai cho thoáng hơn",
    },
    {
      id: "qr-high-only",
      label: "Chỉ giữ việc ưu tiên cao",
      value: "Chỉ giữ lại các việc ưu tiên cao trong đề xuất này",
    },
  ];
}
