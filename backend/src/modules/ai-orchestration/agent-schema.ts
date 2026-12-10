import { foldVietnamese } from "./thinking-memory.service.ts";

export interface ValidationOutcome<T> {
  valid: true;
  value: T;
}

export interface ValidationFailure {
  valid: false;
  errors: string[];
}

export type SchemaResult<T> = ValidationOutcome<T> | ValidationFailure;

export function isRecord(v: unknown): v is Record<string, unknown> {
  return v !== null && typeof v === "object" && !Array.isArray(v);
}

export function nonEmptyStr(v: unknown, maxLen = 500): string | null {
  if (typeof v !== "string") return null;
  const trimmed = v.trim();
  if (!trimmed || trimmed.length > maxLen) return null;
  return trimmed;
}

export function optStr(v: unknown, maxLen = 1200): string | null | undefined {
  if (v === undefined) return undefined;
  if (v === null) return null;
  if (typeof v !== "string") return undefined;
  const trimmed = v.trim();
  return trimmed.length > maxLen ? trimmed.slice(0, maxLen) : trimmed;
}

export function optDateStr(v: unknown): string | null | undefined {
  if (v === undefined) return undefined;
  if (v === null || v === "") return null;
  if (typeof v !== "string") return undefined;
  const trimmed = v.trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) return undefined;
  return trimmed;
}

export function optPriority(v: unknown): "LOW" | "MEDIUM" | "HIGH" | "URGENT" | undefined {
  if (v === undefined) return undefined;
  const s = String(v).toUpperCase();
  if (s === "LOW" || s === "MEDIUM" || s === "HIGH" || s === "URGENT") return s;
  return undefined;
}

export function optNumber(v: unknown, min: number, max: number): number | undefined {
  if (typeof v !== "number" || !Number.isFinite(v)) return undefined;
  return Math.max(min, Math.min(max, v));
}

export function strArray(v: unknown, maxItems = 12): string[] {
  if (!Array.isArray(v)) return [];
  return v
    .filter((item) => typeof item === "string" && item.trim().length > 0)
    .map((item) => (item as string).trim())
    .slice(0, maxItems);
}

export function normalizeViText(text: string): string {
  return foldVietnamese(text)
    .replace(/[^a-z0-9\s]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

export function scoreTitleMatch(query: string, title: string, description?: string | null): number {
  const nq = normalizeViText(query);
  const nt = normalizeViText(title);
  if (!nq || !nt) return 0;
  if (nt === nq) return 1.0;
  if (nt.includes(nq)) return 0.92;
  if (nq.includes(nt) && nt.length >= 4) return 0.85;

  const qTokens = nq.split(" ").filter((t) => t.length >= 2);
  const tTokens = nt.split(" ").filter((t) => t.length >= 2);
  if (!qTokens.length || !tTokens.length) return 0;

  let hits = 0;
  for (const qt of qTokens) {
    if (tTokens.some((tt) => tt === qt || tt.includes(qt) || qt.includes(tt))) {
      hits++;
    }
  }
  const recall = hits / qTokens.length;
  const precision = hits / tTokens.length;
  let score = recall * 0.7 + precision * 0.25;

  if (description) {
    const nd = normalizeViText(description);
    const descHits = qTokens.filter((qt) => nd.includes(qt)).length;
    score = Math.max(score, (descHits / qTokens.length) * 0.55);
  }
  return Number(Math.min(0.89, score).toFixed(2));
}

export interface AskQuestionItem {
  id: string;
  question: string;
  options: string[];
  recommendedOption?: string;
  allowCustom: boolean;
  why?: string;
}

export function validateAskUserArgs(args: unknown): SchemaResult<{ reply?: string; questions: AskQuestionItem[] }> {
  if (!isRecord(args)) return { valid: false, errors: ["ask_user arguments must be an object."] };
  if (!Array.isArray(args.questions) || args.questions.length === 0 || args.questions.length > 4) {
    return { valid: false, errors: ["ask_user.questions must be an array of 1 to 4 questions."] };
  }
  const questions: AskQuestionItem[] = [];
  const errors: string[] = [];

  args.questions.forEach((raw, idx) => {
    if (!isRecord(raw)) {
      errors.push(`questions[${idx}] must be an object.`);
      return;
    }
    const question = nonEmptyStr(raw.question, 400);
    if (!question) errors.push(`questions[${idx}].question is required.`);
    const options = strArray(raw.options, 5);
    if (options.length < 2) errors.push(`questions[${idx}].options must have 2 to 5 choices.`);
    const id = nonEmptyStr(raw.id, 64) ?? `q${idx + 1}`;
    const recommendedOption = optStr(raw.recommendedOption, 200) ?? options[0];
    const why = optStr(raw.why, 240) ?? undefined;
    if (question && options.length >= 2) {
      questions.push({
        id,
        question,
        options,
        recommendedOption,
        allowCustom: raw.allowCustom !== false,
        why,
      });
    }
  });

  if (errors.length > 0) return { valid: false, errors };
  return {
    valid: true,
    value: {
      reply: optStr(args.reply, 600) ?? undefined,
      questions,
    },
  };
}
