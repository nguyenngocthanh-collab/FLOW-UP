export type AgentQualityMode = "max_quality" | "economy";
export type AgentModelRole = "planner" | "fast_action" | "summarizer" | "proactive";

export interface RoleModelSpec {
  role: AgentModelRole;
  provider: "gemini" | "openai-compatible";
  model: string;
  fallbackModels: string[];
  thinkingBudget: number; // 0 = disabled explicitly, >0 = token budget
  maxOutputTokens: number;
  timeoutMs: number;
}

export interface AgentRuntimeConfig {
  mode: AgentQualityMode;
  provider: "gemini" | "openai-compatible";
  primaryModel: string;
  fallbackModels: string[];
  maxOutputTokens: number;
  thinkingBudget: number;
  timeoutMs: number;
  roles: Record<AgentModelRole, RoleModelSpec>;
  maxAgentTurns: number;
  maxRepairAttempts: number;
  maxAskRoundsPerTopic: number;
  maxHistoryMessages: number;
  webLookupEnabled: boolean;
  webLookupTimeoutMs: number;
  debug: boolean;
}

function parseNonNegativeInt(raw: string | undefined, fallback: number): number {
  if (raw === undefined) return fallback;
  const trimmed = raw.trim();
  if (!trimmed) return fallback;
  const parsed = Number(trimmed);
  if (!Number.isFinite(parsed) || parsed < 0) return fallback;
  return Math.trunc(parsed);
}

function buildFallbackModelsFor(
  model: string,
  configuredFallbacks: string[],
  provider: "gemini" | "openai-compatible",
): string[] {
  const list = configuredFallbacks.filter((s) => s.length > 0 && s !== model);
  if (list.length === 0 && provider === "gemini") {
    for (const candidate of ["gemini-3.8-flash", "gemini-3.5-flash", "gemini-3.5-flash-lite"]) {
      if (candidate !== model) list.push(candidate);
    }
  }
  return list;
}

export function getAgentConfig(): AgentRuntimeConfig {
  const rawMode = (process.env.AI_AGENT_MODE ?? "max_quality").toLowerCase();
  const mode: AgentQualityMode = rawMode === "economy" ? "economy" : "max_quality";
  const rawProvider = (process.env.AI_PROVIDER ?? "gemini").toLowerCase();
  const provider: "gemini" | "openai-compatible" =
    rawProvider === "openai-compatible" ? "openai-compatible" : "gemini";

  const defaultPrimary = provider === "gemini" ? "gemini-3.8-flash" : "gpt-4o-mini";
  const primaryModel = process.env.AI_MODEL?.trim() || process.env.GEMINI_MODEL?.trim() || defaultPrimary;

  const fallbackRaw = process.env.AI_FALLBACK_MODELS ?? "";
  const configuredFallbacks = fallbackRaw
    .split(",")
    .map((s) => s.trim())
    .filter((s) => s.length > 0);
  const fallbackModels = buildFallbackModelsFor(primaryModel, configuredFallbacks, provider);

  const maxOutputTokens =
    mode === "max_quality"
      ? Math.max(8192, Number(process.env.AI_MAX_OUTPUT_TOKENS || 8192))
      : Math.max(2048, Number(process.env.AI_MAX_OUTPUT_TOKENS || 4096));

  const thinkingBudget =
    mode === "max_quality"
      ? parseNonNegativeInt(process.env.AI_THINKING_BUDGET, 2048)
      : 0;

  const timeoutMs =
    mode === "max_quality"
      ? Math.max(20000, Number(process.env.AI_TIMEOUT_MS || 75000))
      : Math.max(15000, Number(process.env.AI_TIMEOUT_MS || 40000));

  const plannerModel = process.env.AI_MODEL_PLANNER?.trim() || primaryModel;
  const fastModel = process.env.AI_MODEL_FAST?.trim() || primaryModel;
  const summarizerModel = process.env.AI_MODEL_SUMMARIZER?.trim() || primaryModel;
  const proactiveModel = process.env.AI_MODEL_PROACTIVE?.trim() || primaryModel;

  const roles: Record<AgentModelRole, RoleModelSpec> = {
    planner: {
      role: "planner",
      provider,
      model: plannerModel,
      fallbackModels: buildFallbackModelsFor(plannerModel, configuredFallbacks, provider),
      thinkingBudget: parseNonNegativeInt(process.env.AI_THINKING_PLANNER, thinkingBudget),
      maxOutputTokens,
      timeoutMs,
    },
    fast_action: {
      role: "fast_action",
      provider,
      model: fastModel,
      fallbackModels: buildFallbackModelsFor(fastModel, configuredFallbacks, provider),
      thinkingBudget: parseNonNegativeInt(process.env.AI_THINKING_FAST, 0),
      maxOutputTokens: Math.min(maxOutputTokens, 4096),
      timeoutMs: Math.min(timeoutMs, 35000),
    },
    summarizer: {
      role: "summarizer",
      provider,
      model: summarizerModel,
      fallbackModels: buildFallbackModelsFor(summarizerModel, configuredFallbacks, provider),
      thinkingBudget: parseNonNegativeInt(process.env.AI_THINKING_SUMMARIZER, 0),
      maxOutputTokens: Math.min(maxOutputTokens, 2048),
      timeoutMs: Math.min(timeoutMs, 30000),
    },
    proactive: {
      role: "proactive",
      provider,
      model: proactiveModel,
      fallbackModels: buildFallbackModelsFor(proactiveModel, configuredFallbacks, provider),
      thinkingBudget: parseNonNegativeInt(process.env.AI_THINKING_PROACTIVE, 0),
      maxOutputTokens: Math.min(maxOutputTokens, 2048),
      timeoutMs: Math.min(timeoutMs, 30000),
    },
  };

  return {
    mode,
    provider,
    primaryModel,
    fallbackModels,
    maxOutputTokens,
    thinkingBudget,
    timeoutMs,
    roles,
    maxAgentTurns: 8,
    maxRepairAttempts: 2,
    maxAskRoundsPerTopic: 2,
    maxHistoryMessages: 20,
    webLookupEnabled: process.env.AI_ENABLE_WEB_LOOKUP !== "false",
    webLookupTimeoutMs: Number(process.env.AI_WEB_LOOKUP_TIMEOUT_MS || 9000),
    debug: process.env.AI_DEBUG === "true",
  };
}
