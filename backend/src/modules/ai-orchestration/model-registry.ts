import { GoogleGenAI } from "@google/genai";

export type AIProviderKind = "gemini" | "openai-compatible";

export interface AIModelConfig {
  provider: AIProviderKind;
  model: string;
  apiKey?: string;
  baseUrl?: string;
  timeoutMs: number;
}

export interface LLMJsonClient {
  readonly config: AIModelConfig;
  isConfigured(): boolean;
  generateJson<T>(systemPrompt: string, userPrompt: string, jsonSchema?: Record<string, unknown>): Promise<T>;
}

export class GeminiLLMClient implements LLMJsonClient {
  private readonly client: GoogleGenAI | null;

  constructor(public readonly config: AIModelConfig) {
    this.client = config.apiKey
      ? new GoogleGenAI({ apiKey: config.apiKey, httpOptions: { timeout: config.timeoutMs } })
      : null;
  }

  isConfigured(): boolean {
    return this.client !== null;
  }

  async generateJson<T>(
    systemPrompt: string,
    userPrompt: string,
    jsonSchema?: Record<string, unknown>,
  ): Promise<T> {
    if (!this.client) throw new Error("AI_PROVIDER_UNAVAILABLE");
    const response = await this.client.models.generateContent({
      model: this.config.model,
      contents: `${systemPrompt}\n\n${userPrompt}`,
      config: {
        responseMimeType: "application/json",
        ...(jsonSchema ? { responseJsonSchema: jsonSchema } : {}),
        maxOutputTokens: 2048,
      },
    });
    const text = response.text?.trim();
    if (!text) throw new Error("AI_EMPTY_RESPONSE");
    return JSON.parse(text) as T;
  }
}

export class OpenAICompatibleLLMClient implements LLMJsonClient {
  constructor(public readonly config: AIModelConfig) {}

  isConfigured(): boolean {
    return Boolean(this.config.apiKey && this.config.baseUrl);
  }

  async generateJson<T>(systemPrompt: string, userPrompt: string): Promise<T> {
    if (!this.isConfigured()) throw new Error("AI_PROVIDER_UNAVAILABLE");
    const endpoint = `${this.config.baseUrl!.replace(/\/+$/, "")}/chat/completions`;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.config.timeoutMs);
    try {
      const res = await fetch(endpoint, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${this.config.apiKey}`,
        },
        body: JSON.stringify({
          model: this.config.model,
          response_format: { type: "json_object" },
          messages: [
            { role: "system", content: systemPrompt },
            { role: "user", content: userPrompt },
          ],
          temperature: 0.3,
        }),
        signal: controller.signal,
      });
      if (!res.ok) throw new Error(`OPENAI_COMPAT_HTTP_${res.status}`);
      const json = (await res.json()) as { choices?: Array<{ message?: { content?: string } }> };
      const content = json.choices?.[0]?.message?.content?.trim();
      if (!content) throw new Error("AI_EMPTY_RESPONSE");
      return JSON.parse(content) as T;
    } finally {
      clearTimeout(timer);
    }
  }
}

/**
 * Single developer-controlled entry point for swapping models/providers.
 * Set AI_PROVIDER=gemini | openai-compatible, AI_MODEL=..., AI_API_KEY=..., AI_BASE_URL=... in .env
 */
export function createConfiguredLLMClient(overrides?: Partial<AIModelConfig>): LLMJsonClient {
  const rawProvider = (overrides?.provider ?? process.env.AI_PROVIDER ?? "gemini").toLowerCase();
  const provider: AIProviderKind = rawProvider === "openai-compatible" ? "openai-compatible" : "gemini";
  const model =
    overrides?.model ??
    process.env.AI_MODEL ??
    process.env.GEMINI_MODEL ??
    (provider === "gemini" ? "gemini-2.5-flash" : "gpt-4o-mini");
  const apiKey = overrides?.apiKey ?? process.env.AI_API_KEY ?? process.env.GEMINI_API_KEY;
  const baseUrl = overrides?.baseUrl ?? process.env.AI_BASE_URL ?? "https://api.openai.com/v1";
  const timeoutMs = overrides?.timeoutMs ?? Number(process.env.AI_TIMEOUT_MS || 20000);

  const config: AIModelConfig = { provider, model, apiKey, baseUrl, timeoutMs };
  return provider === "openai-compatible"
    ? new OpenAICompatibleLLMClient(config)
    : new GeminiLLMClient(config);
}
