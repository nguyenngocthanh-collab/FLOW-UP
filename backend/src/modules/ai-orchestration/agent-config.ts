export type AgentQualityMode = "max_quality" | "economy";

export interface AgentRuntimeConfig {
  mode: AgentQualityMode;
  provider: "gemini" | "openai-compatible";
  primaryModel: string;
  fallbackModels: string[];
  maxOutputTokens: number;
  thinkingBudget: number;
  timeoutMs: number;
  maxAgentTurns: number;
  maxRepairAttempts: number;
  maxAskRoundsPerTopic: number;
  maxHistoryMessages: number;
  webLookupEnabled: boolean;
  webLookupTimeoutMs: number;
  debug: boolean;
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
  const fallbackModels = fallbackRaw
    .split(",")
    .map((s) => s.trim())
    .filter((s) => s.length > 0 && s !== primaryModel);

  if (fallbackModels.length === 0 && provider === "gemini") {
    for (const candidate of ["gemini-3.8-flash", "gemini-3.5-flash", "gemini-3.5-flash-lite"]) {
      if (candidate !== primaryModel) fallbackModels.push(candidate);
    }
  }

  const maxOutputTokens =
    mode === "max_quality"
      ? Math.max(8192, Number(process.env.AI_MAX_OUTPUT_TOKENS || 8192))
      : Math.max(2048, Number(process.env.AI_MAX_OUTPUT_TOKENS || 4096));

  const thinkingBudget =
    mode === "max_quality"
      ? Number(process.env.AI_THINKING_BUDGET || 2048)
      : 0;

  const timeoutMs =
    mode === "max_quality"
      ? Math.max(20000, Number(process.env.AI_TIMEOUT_MS || 75000))
      : Math.max(15000, Number(process.env.AI_TIMEOUT_MS || 40000));

  return {
    mode,
    provider,
    primaryModel,
    fallbackModels,
    maxOutputTokens,
    thinkingBudget,
    timeoutMs,
    maxAgentTurns: 8,
    maxRepairAttempts: 2,
    maxAskRoundsPerTopic: 2,
    maxHistoryMessages: 20,
    webLookupEnabled: process.env.AI_ENABLE_WEB_LOOKUP !== "false",
    webLookupTimeoutMs: Number(process.env.AI_WEB_LOOKUP_TIMEOUT_MS || 9000),
    debug: process.env.AI_DEBUG === "true",
  };
}
