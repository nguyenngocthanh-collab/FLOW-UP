import {
  GoogleGenAI,
  createPartFromFunctionResponse,
  type Content,
  type FunctionDeclaration,
  type GenerateContentResponse,
  type Part,
} from "@google/genai";
import {
  getAgentConfig,
  type AgentModelRole,
  type RoleModelSpec,
} from "./agent-config.ts";

export type AIProviderKind = "gemini" | "openai-compatible";

export interface AIModelConfig {
  provider: AIProviderKind;
  model: string;
  fallbackModels?: string[];
  apiKey?: string;
  baseUrl?: string;
  timeoutMs: number;
  maxOutputTokens?: number;
  thinkingBudget?: number;
  retryDelaysMs?: number[];
}

export interface LLMToolDeclaration {
  name: string;
  description: string;
  parametersJsonSchema: Record<string, unknown>;
}

export interface LLMToolCall {
  id: string;
  name: string;
  args: Record<string, unknown>;
}

export type LLMConversationMessage =
  | { role: "user"; text: string }
  | {
      role: "assistant";
      text?: string;
      toolCalls?: LLMToolCall[];
      rawParts?: unknown;
    }
  | {
      role: "tool";
      results: Array<{ id: string; name: string; response: Record<string, unknown> }>;
    };

export interface LLMToolTurnResult {
  text?: string;
  toolCalls: LLMToolCall[];
  finishReason?: string;
  modelUsed: string;
  usage?: { inputTokens?: number; outputTokens?: number; cachedTokens?: number };
  rawParts?: unknown;
}

export interface GroundedCitation {
  title: string;
  url: string;
  snippet?: string;
}

export interface GroundedLookupResult {
  available: boolean;
  summary?: string;
  citations: GroundedCitation[];
  reason?: string;
}

export interface LLMStreamOptions {
  onTextDelta?: (text: string) => void;
  signal?: AbortSignal;
}

export interface LLMChatParams {
  systemPrompt: string;
  messages: LLMConversationMessage[];
  tools: LLMToolDeclaration[];
  maxOutputTokens?: number;
  thinkingBudget?: number;
}

export interface LLMJsonClient {
  readonly config: AIModelConfig;
  isConfigured(): boolean;
  generateJson<T>(systemPrompt: string, userPrompt: string, jsonSchema?: Record<string, unknown>): Promise<T>;
  chatWithTools?(params: {
    systemPrompt: string;
    messages: LLMConversationMessage[];
    tools: LLMToolDeclaration[];
    maxOutputTokens?: number;
    thinkingBudget?: number;
  }): Promise<LLMToolTurnResult>;
  chatWithToolsStream?(params: LLMChatParams, options: LLMStreamOptions): Promise<LLMToolTurnResult>;
  groundedLookup?(query: string, lang: "vi" | "en"): Promise<GroundedLookupResult>;
}

export class LLMProviderError extends Error {
  constructor(
    public readonly code:
      | "AI_PROVIDER_UNAVAILABLE"
      | "AI_PROVIDER_RATE_LIMITED"
      | "AI_REQUEST_TIMEOUT"
      | "AI_PROVIDER_AUTH_FAILED"
      | "AI_OUTPUT_TRUNCATED"
      | "AI_OUTPUT_INVALID"
      | "AI_PROVIDER_ERROR",
    message: string,
    public readonly statusCode?: number,
    public readonly causeError?: unknown,
  ) {
    super(message);
    this.name = "LLMProviderError";
  }
}

const DEFAULT_RETRY_DELAYS_MS = [400, 1200] as const;
const modelsWithoutThinkingConfig = new Set<string>();

export function clearUnsupportedThinkingModelsCache(): void {
  modelsWithoutThinkingConfig.clear();
}

function sleep(ms: number): Promise<void> {
  if (ms <= 0) return Promise.resolve();
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function computeRetryDelayMs(attempt: number, customDelays?: number[]): number {
  const delays = customDelays && customDelays.length > 0 ? customDelays : DEFAULT_RETRY_DELAYS_MS;
  const base = delays[attempt] ?? delays[delays.length - 1] ?? 0;
  if (base <= 0) return 0;
  return base + Math.floor(Math.random() * 150);
}

function isThinkingConfigUnsupportedError(error: unknown): boolean {
  const candidate = error as { status?: number; code?: number; message?: string };
  const status = candidate?.status ?? candidate?.code;
  const msg = candidate?.message ?? "";
  const isBadRequest = status === 400 || /\b400\b/.test(msg);
  if (!isBadRequest) return false;
  return /thinking|thinking_?config|thinking_?budget|invalid argument|not supported|unsupported/i.test(msg);
}

function classifyProviderError(error: unknown): LLMProviderError {
  if (error instanceof LLMProviderError) return error;
  const candidate = error as { status?: number; code?: number; name?: string; message?: string };
  const status = candidate?.status ?? candidate?.code;
  const msg = candidate?.message ?? "AI provider request failed.";
  if (candidate?.name === "TimeoutError" || candidate?.name === "AbortError" || /timeout|aborted/i.test(msg)) {
    return new LLMProviderError("AI_REQUEST_TIMEOUT", "Yêu cầu AI quá thời gian chờ.", 504, error);
  }
  if (status === 429 || /429|quota|rate.?limit/i.test(msg)) {
    return new LLMProviderError("AI_PROVIDER_RATE_LIMITED", "AI đang chạm giới hạn lưu lượng (429).", 429, error);
  }
  if (status === 401 || status === 403 || /401|403|api key/i.test(msg)) {
    return new LLMProviderError("AI_PROVIDER_AUTH_FAILED", "API key của AI bị từ chối.", status, error);
  }
  if (status === 503 || /503|overloaded|unavailable/i.test(msg)) {
    return new LLMProviderError("AI_PROVIDER_ERROR", "Dịch vụ AI tạm quá tải (503).", 503, error);
  }
  return new LLMProviderError("AI_PROVIDER_ERROR", msg, typeof status === "number" ? status : undefined, error);
}

function isRetryable(err: LLMProviderError): boolean {
  return (
    err.code === "AI_PROVIDER_RATE_LIMITED" ||
    err.code === "AI_REQUEST_TIMEOUT" ||
    (typeof err.statusCode === "number" && err.statusCode >= 500)
  );
}

function toGeminiContents(messages: LLMConversationMessage[]): Content[] {
  const contents: Content[] = [];
  for (const m of messages) {
    if (m.role === "user") {
      contents.push({ role: "user", parts: [{ text: m.text }] });
    } else if (m.role === "assistant") {
      if (Array.isArray(m.rawParts) && m.rawParts.length > 0) {
        contents.push({ role: "model", parts: m.rawParts as Part[] });
      } else {
        const parts: Part[] = [];
        if (m.text) parts.push({ text: m.text });
        for (const tc of m.toolCalls ?? []) {
          parts.push({ functionCall: { id: tc.id, name: tc.name, args: tc.args } });
        }
        if (parts.length > 0) contents.push({ role: "model", parts });
      }
    } else if (m.role === "tool") {
      const parts: Part[] = m.results.map((r) =>
        createPartFromFunctionResponse(r.id, r.name, r.response),
      );
      contents.push({ role: "user", parts });
    }
  }
  return contents;
}

export interface GeminiModelsLike {
  generateContent: GoogleGenAI["models"]["generateContent"];
  generateContentStream?: GoogleGenAI["models"]["generateContentStream"];
}

function abortedError(): LLMProviderError {
  return new LLMProviderError("AI_PROVIDER_ERROR", "AI_STREAM_ABORTED", 499);
}

export class GeminiLLMClient implements LLMJsonClient {
  private readonly client: { models: GeminiModelsLike } | null;

  constructor(
    public readonly config: AIModelConfig,
    clientOverride?: { models: GeminiModelsLike } | null,
  ) {
    if (clientOverride !== undefined) {
      this.client = clientOverride;
    } else {
      this.client = config.apiKey
        ? new GoogleGenAI({ apiKey: config.apiKey, httpOptions: { timeout: config.timeoutMs } })
        : null;
    }
  }

  isConfigured(): boolean {
    return this.client !== null;
  }

  private async callGenerateContentWithThinkingFallback(
    model: string,
    thinkingBudget: number | undefined,
    buildParams: (includeThinking: boolean) => Parameters<GeminiModelsLike["generateContent"]>[0],
  ): Promise<GenerateContentResponse> {
    const canSendThinking = typeof thinkingBudget === "number" && !modelsWithoutThinkingConfig.has(model);
    try {
      return await this.client!.models.generateContent(buildParams(canSendThinking));
    } catch (err) {
      if (canSendThinking && isThinkingConfigUnsupportedError(err)) {
        modelsWithoutThinkingConfig.add(model);
        return await this.client!.models.generateContent(buildParams(false));
      }
      throw err;
    }
  }

  private async runWithRetryAndFallback<T>(
    operation: (model: string, maxTokens: number) => Promise<{ result: T; finishReason?: string }>,
    initialMaxTokens: number,
    shouldStop?: () => boolean,
  ): Promise<T> {
    const models = [this.config.model, ...(this.config.fallbackModels ?? [])];
    const delays = this.config.retryDelaysMs ?? [...DEFAULT_RETRY_DELAYS_MS];
    const maxAttempts = Math.max(1, delays.length + 1);
    let lastErr: LLMProviderError = new LLMProviderError("AI_PROVIDER_ERROR", "AI request failed.");

    for (let mIdx = 0; mIdx < models.length; mIdx++) {
      const model = models[mIdx];
      let budget = initialMaxTokens;
      for (let attempt = 0; attempt < maxAttempts; attempt++) {
        try {
          const { result, finishReason } = await operation(model, budget);
          if (finishReason === "MAX_TOKENS") {
            if (budget < 16384 && attempt === 0) {
              budget = Math.min(16384, budget * 2);
              continue;
            }
            throw new LLMProviderError(
              "AI_OUTPUT_TRUNCATED",
              "Phản hồi của AI bị cắt do vượt giới hạn token (MAX_TOKENS).",
            );
          }
          return result;
        } catch (err) {
          const classified = classifyProviderError(err);
          lastErr = classified;
          if (classified.code === "AI_PROVIDER_AUTH_FAILED" || shouldStop?.()) throw classified;
          if (isRetryable(classified) && attempt < maxAttempts - 1) {
            await sleep(computeRetryDelayMs(attempt, this.config.retryDelaysMs));
            continue;
          }
          break;
        }
      }
    }
    throw lastErr;
  }

  async generateJson<T>(
    systemPrompt: string,
    userPrompt: string,
    jsonSchema?: Record<string, unknown>,
  ): Promise<T> {
    if (!this.client) {
      throw new LLMProviderError("AI_PROVIDER_UNAVAILABLE", "Chưa cấu hình GEMINI_API_KEY / AI_API_KEY.");
    }
    const baseTokens = this.config.maxOutputTokens ?? 8192;
    const thinkingBudget = this.config.thinkingBudget;
    return this.runWithRetryAndFallback<T>(async (model, maxTokens) => {
      const response = await this.callGenerateContentWithThinkingFallback(
        model,
        thinkingBudget,
        (includeThinking) => ({
          model,
          contents: userPrompt,
          config: {
            systemInstruction: systemPrompt,
            responseMimeType: "application/json",
            ...(jsonSchema ? { responseJsonSchema: jsonSchema } : {}),
            ...(includeThinking && typeof thinkingBudget === "number"
              ? { thinkingConfig: { thinkingBudget } }
              : {}),
            maxOutputTokens: maxTokens,
          },
        }),
      );
      const finishReason = response.candidates?.[0]?.finishReason;
      if (finishReason === "MAX_TOKENS") {
        return { result: null as unknown as T, finishReason };
      }
      const text = response.text?.trim();
      if (!text) {
        throw new LLMProviderError("AI_OUTPUT_INVALID", "AI trả về phản hồi rỗng.");
      }
      try {
        return { result: JSON.parse(text) as T, finishReason };
      } catch (parseErr) {
        throw new LLMProviderError("AI_OUTPUT_INVALID", "JSON trả về từ AI không hợp lệ.", undefined, parseErr);
      }
    }, baseTokens);
  }

  async chatWithTools(params: {
    systemPrompt: string;
    messages: LLMConversationMessage[];
    tools: LLMToolDeclaration[];
    maxOutputTokens?: number;
    thinkingBudget?: number;
  }): Promise<LLMToolTurnResult> {
    if (!this.client) {
      throw new LLMProviderError("AI_PROVIDER_UNAVAILABLE", "Chưa cấu hình GEMINI_API_KEY / AI_API_KEY.");
    }
    const baseTokens = params.maxOutputTokens ?? this.config.maxOutputTokens ?? 8192;
    const thinkingBudget = params.thinkingBudget ?? this.config.thinkingBudget;
    const contents = toGeminiContents(params.messages);
    const declarations: FunctionDeclaration[] = params.tools.map((t) => ({
      name: t.name,
      description: t.description,
      parametersJsonSchema: t.parametersJsonSchema,
    }));

    return this.runWithRetryAndFallback<LLMToolTurnResult>(async (model, maxTokens) => {
      const response: GenerateContentResponse = await this.callGenerateContentWithThinkingFallback(
        model,
        thinkingBudget,
        (includeThinking) => ({
          model,
          contents,
          config: {
            systemInstruction: params.systemPrompt,
            tools: declarations.length > 0 ? [{ functionDeclarations: declarations }] : undefined,
            ...(includeThinking && typeof thinkingBudget === "number"
              ? { thinkingConfig: { thinkingBudget } }
              : {}),
            maxOutputTokens: maxTokens,
          },
        }),
      );
      const candidate = response.candidates?.[0];
      const finishReason = candidate?.finishReason;
      if (finishReason === "MAX_TOKENS") {
        return {
          result: { toolCalls: [], finishReason, modelUsed: model },
          finishReason,
        };
      }

      const rawParts = candidate?.content?.parts ?? [];
      const toolCalls: LLMToolCall[] = [];
      const textChunks: string[] = [];

      for (const p of rawParts) {
        if (p.functionCall?.name) {
          toolCalls.push({
            id: p.functionCall.id || `${p.functionCall.name}-${toolCalls.length}`,
            name: p.functionCall.name,
            args: (p.functionCall.args ?? {}) as Record<string, unknown>,
          });
        } else if (typeof p.text === "string" && !(p as { thought?: boolean }).thought) {
          textChunks.push(p.text);
        }
      }

      const text = textChunks.join("").trim() || response.text?.trim() || undefined;
      return {
        finishReason,
        result: {
          text,
          toolCalls,
          finishReason,
          modelUsed: model,
          usage: {
            inputTokens: response.usageMetadata?.promptTokenCount,
            outputTokens: response.usageMetadata?.candidatesTokenCount,
            cachedTokens: response.usageMetadata?.cachedContentTokenCount,
          },
          rawParts,
        },
      };
    }, baseTokens);
  }

  async chatWithToolsStream(params: LLMChatParams, options: LLMStreamOptions): Promise<LLMToolTurnResult> {
    if (!this.client) {
      throw new LLMProviderError("AI_PROVIDER_UNAVAILABLE", "Chưa cấu hình GEMINI_API_KEY / AI_API_KEY.");
    }
    const streamFn = this.client.models.generateContentStream;
    if (typeof streamFn !== "function") {
      const full = await this.chatWithTools(params);
      if (full.text && full.toolCalls.length === 0) options.onTextDelta?.(full.text);
      return full;
    }
    const baseTokens = params.maxOutputTokens ?? this.config.maxOutputTokens ?? 8192;
    const thinkingBudget = params.thinkingBudget ?? this.config.thinkingBudget;
    const contents = toGeminiContents(params.messages);
    const declarations: FunctionDeclaration[] = params.tools.map((t) => ({
      name: t.name,
      description: t.description,
      parametersJsonSchema: t.parametersJsonSchema,
    }));
    const signal = options.signal;
    let emitted = false;
    let fatal = false;

    const buildParams = (model: string, maxTokens: number, includeThinking: boolean) => ({
      model,
      contents,
      config: {
        systemInstruction: params.systemPrompt,
        tools: declarations.length > 0 ? [{ functionDeclarations: declarations }] : undefined,
        ...(includeThinking && typeof thinkingBudget === "number" ? { thinkingConfig: { thinkingBudget } } : {}),
        maxOutputTokens: maxTokens,
      },
    });

    return this.runWithRetryAndFallback<LLMToolTurnResult>(
      async (model, maxTokens) => {
        if (signal?.aborted) {
          fatal = true;
          throw abortedError();
        }
        const canSendThinking = typeof thinkingBudget === "number" && !modelsWithoutThinkingConfig.has(model);
        const open = async (includeThinking: boolean) =>
          streamFn.call(this.client!.models, buildParams(model, maxTokens, includeThinking));
        let stream: AsyncGenerator<GenerateContentResponse>;
        try {
          stream = await open(canSendThinking);
        } catch (err) {
          if (canSendThinking && isThinkingConfigUnsupportedError(err)) {
            modelsWithoutThinkingConfig.add(model);
            stream = await open(false);
          } else {
            throw err;
          }
        }

        const rawParts: Part[] = [];
        const toolCalls: LLMToolCall[] = [];
        const textChunks: string[] = [];
        let finishReason: string | undefined;
        let usage: GenerateContentResponse["usageMetadata"];
        try {
          for await (const chunk of stream) {
            if (signal?.aborted) {
              fatal = true;
              throw abortedError();
            }
            const candidate = chunk.candidates?.[0];
            if (candidate?.finishReason) finishReason = candidate.finishReason;
            if (chunk.usageMetadata) usage = chunk.usageMetadata;
            for (const p of candidate?.content?.parts ?? []) {
              if ((p as { thought?: boolean }).thought) continue;
              if (p.functionCall?.name) {
                toolCalls.push({
                  id: p.functionCall.id || `${p.functionCall.name}-${toolCalls.length}`,
                  name: p.functionCall.name,
                  args: (p.functionCall.args ?? {}) as Record<string, unknown>,
                });
                rawParts.push(p);
              } else if (typeof p.text === "string" && p.text.length > 0) {
                textChunks.push(p.text);
                rawParts.push(p);
                emitted = true;
                options.onTextDelta?.(p.text);
              }
            }
          }
        } catch (err) {
          if (emitted) fatal = true;
          throw err;
        }

        if (finishReason === "MAX_TOKENS" && !emitted) {
          return { result: { toolCalls: [], finishReason, modelUsed: model }, finishReason };
        }
        return {
          finishReason: finishReason === "MAX_TOKENS" ? undefined : finishReason,
          result: {
            text: textChunks.join("").trim() || undefined,
            toolCalls,
            finishReason,
            modelUsed: model,
            usage: {
              inputTokens: usage?.promptTokenCount,
              outputTokens: usage?.candidatesTokenCount,
              cachedTokens: usage?.cachedContentTokenCount,
            },
            rawParts,
          },
        };
      },
      baseTokens,
      () => fatal || Boolean(signal?.aborted),
    );
  }

  async groundedLookup(query: string, lang: "vi" | "en"): Promise<GroundedLookupResult> {
    if (!this.client) {
      return { available: false, citations: [], reason: "NO_API_KEY" };
    }
    const cfg = getAgentConfig();
    if (!cfg.webLookupEnabled) {
      return { available: false, citations: [], reason: "WEB_LOOKUP_DISABLED" };
    }
    try {
      const prompt =
        lang === "vi"
          ? `Tra cứu nhanh và tóm tắt ngắn gọn (tối đa 5 ý thực tế kèm con số/định mức/phương pháp tham khảo cụ thể nếu có) cho truy vấn sau nhằm phục vụ lập kế hoạch: ${query}`
          : `Briefly summarize up to 5 practical facts, benchmarks, or reference estimates useful for planning this query: ${query}`;
      const response = await this.client.models.generateContent({
        model: this.config.model,
        contents: prompt,
        config: {
          tools: [{ googleSearch: {} }],
          maxOutputTokens: 1500,
          httpOptions: { timeout: cfg.webLookupTimeoutMs },
        },
      });
      const summary = response.text?.trim();
      const chunks = response.candidates?.[0]?.groundingMetadata?.groundingChunks ?? [];
      const citations: GroundedCitation[] = [];
      const seenUrls = new Set<string>();
      for (const ch of chunks) {
        const uri = ch.web?.uri;
        const title = ch.web?.title || uri;
        if (uri && !seenUrls.has(uri)) {
          seenUrls.add(uri);
          citations.push({ title: title ?? uri, url: uri });
        }
      }
      if (!summary) {
        return { available: false, citations: [], reason: "EMPTY_GROUNDED_RESPONSE" };
      }
      return { available: true, summary, citations: citations.slice(0, 6) };
    } catch (error) {
      const classified = classifyProviderError(error);
      return {
        available: false,
        citations: [],
        reason: `${classified.code}: ${classified.message}`,
      };
    }
  }
}

export class OpenAICompatibleLLMClient implements LLMJsonClient {
  constructor(public readonly config: AIModelConfig) {}

  isConfigured(): boolean {
    return Boolean(this.config.apiKey && this.config.baseUrl);
  }

  private async postChat(body: Record<string, unknown>): Promise<Record<string, unknown>> {
    if (!this.isConfigured()) {
      throw new LLMProviderError("AI_PROVIDER_UNAVAILABLE", "Chưa cấu hình OpenAI-compatible provider.");
    }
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
        body: JSON.stringify(body),
        signal: controller.signal,
      });
      if (!res.ok) {
        const err = new Error(`OPENAI_COMPAT_HTTP_${res.status}`) as Error & { status?: number };
        err.status = res.status;
        throw classifyProviderError(err);
      }
      return (await res.json()) as Record<string, unknown>;
    } catch (e) {
      throw classifyProviderError(e);
    } finally {
      clearTimeout(timer);
    }
  }

  private async runWithRetryAndFallback<T>(
    operation: (model: string, maxTokens: number) => Promise<{ result: T; finishReason?: string }>,
    initialMaxTokens: number,
    shouldStop?: () => boolean,
  ): Promise<T> {
    const models = [this.config.model, ...(this.config.fallbackModels ?? [])];
    const delays = this.config.retryDelaysMs ?? [...DEFAULT_RETRY_DELAYS_MS];
    const maxAttempts = Math.max(1, delays.length + 1);
    let lastErr: LLMProviderError = new LLMProviderError("AI_PROVIDER_ERROR", "AI request failed.");

    for (let mIdx = 0; mIdx < models.length; mIdx++) {
      const model = models[mIdx];
      let budget = initialMaxTokens;
      for (let attempt = 0; attempt < maxAttempts; attempt++) {
        try {
          const { result, finishReason } = await operation(model, budget);
          if (finishReason === "length") {
            if (budget < 16384 && attempt === 0) {
              budget = Math.min(16384, budget * 2);
              continue;
            }
            throw new LLMProviderError("AI_OUTPUT_TRUNCATED", "Phản hồi bị cắt do vượt giới hạn token.");
          }
          return result;
        } catch (err) {
          const classified = classifyProviderError(err);
          lastErr = classified;
          if (classified.code === "AI_PROVIDER_AUTH_FAILED" || classified.code === "AI_PROVIDER_UNAVAILABLE" || shouldStop?.()) {
            throw classified;
          }
          if (isRetryable(classified) && attempt < maxAttempts - 1) {
            await sleep(computeRetryDelayMs(attempt, this.config.retryDelaysMs));
            continue;
          }
          break;
        }
      }
    }
    throw lastErr;
  }

  async generateJson<T>(systemPrompt: string, userPrompt: string): Promise<T> {
    const baseTokens = this.config.maxOutputTokens ?? 8192;
    return this.runWithRetryAndFallback<T>(async (model, maxTokens) => {
      const json = await this.postChat({
        model,
        response_format: { type: "json_object" },
        messages: [
          { role: "system", content: systemPrompt },
          { role: "user", content: userPrompt },
        ],
        max_tokens: maxTokens,
        temperature: 0.3,
      });
      const choices = (json.choices as Array<{ finish_reason?: string; message?: { content?: string } }>) ?? [];
      const finishReason = choices[0]?.finish_reason;
      if (finishReason === "length") {
        return { result: null as unknown as T, finishReason };
      }
      const content = choices[0]?.message?.content?.trim();
      if (!content) throw new LLMProviderError("AI_OUTPUT_INVALID", "AI trả về rỗng.");
      try {
        return { result: JSON.parse(content) as T, finishReason };
      } catch (parseErr) {
        throw new LLMProviderError("AI_OUTPUT_INVALID", "JSON trả về từ AI không hợp lệ.", undefined, parseErr);
      }
    }, baseTokens);
  }

  async chatWithTools(params: {
    systemPrompt: string;
    messages: LLMConversationMessage[];
    tools: LLMToolDeclaration[];
    maxOutputTokens?: number;
  }): Promise<LLMToolTurnResult> {
    const messages: Array<Record<string, unknown>> = [
      { role: "system", content: params.systemPrompt },
    ];
    for (const m of params.messages) {
      if (m.role === "user") {
        messages.push({ role: "user", content: m.text });
      } else if (m.role === "assistant") {
        messages.push({
          role: "assistant",
          content: m.text ?? null,
          ...(m.toolCalls?.length
            ? {
                tool_calls: m.toolCalls.map((tc) => ({
                  id: tc.id,
                  type: "function",
                  function: { name: tc.name, arguments: JSON.stringify(tc.args) },
                })),
              }
            : {}),
        });
      } else if (m.role === "tool") {
        for (const r of m.results) {
          messages.push({
            role: "tool",
            tool_call_id: r.id,
            content: JSON.stringify(r.response),
          });
        }
      }
    }

    const baseTokens = params.maxOutputTokens ?? this.config.maxOutputTokens ?? 8192;
    return this.runWithRetryAndFallback<LLMToolTurnResult>(async (model, maxTokens) => {
      const json = await this.postChat({
        model,
        messages,
        ...(params.tools.length > 0
          ? {
              tools: params.tools.map((t) => ({
                type: "function",
                function: {
                  name: t.name,
                  description: t.description,
                  parameters: t.parametersJsonSchema,
                },
              })),
            }
          : {}),
        max_tokens: maxTokens,
        temperature: 0.3,
      });

      const choices = (json.choices as Array<{
        finish_reason?: string;
        message?: {
          content?: string | null;
          tool_calls?: Array<{ id?: string; function?: { name?: string; arguments?: string } }>;
        };
      }>) ?? [];
      const first = choices[0];
      const finishReason = first?.finish_reason;
      if (finishReason === "length") {
        return {
          result: { toolCalls: [], finishReason, modelUsed: model },
          finishReason,
        };
      }
      const toolCalls: LLMToolCall[] = (first?.message?.tool_calls ?? [])
        .filter((tc) => Boolean(tc.function?.name))
        .map((tc, idx) => {
          let parsedArgs: Record<string, unknown> = {};
          try {
            parsedArgs = tc.function?.arguments ? (JSON.parse(tc.function.arguments) as Record<string, unknown>) : {};
          } catch {
            parsedArgs = {};
          }
          return {
            id: tc.id || `tc-${idx}`,
            name: tc.function!.name!,
            args: parsedArgs,
          };
        });

      const usageRaw = json.usage as
        | {
            prompt_tokens?: number;
            completion_tokens?: number;
            prompt_tokens_details?: { cached_tokens?: number };
          }
        | undefined;

      return {
        finishReason,
        result: {
          text: first?.message?.content?.trim() || undefined,
          toolCalls,
          finishReason,
          modelUsed: model,
          usage: usageRaw
            ? {
                inputTokens: usageRaw.prompt_tokens,
                outputTokens: usageRaw.completion_tokens,
                cachedTokens: usageRaw.prompt_tokens_details?.cached_tokens,
              }
            : undefined,
        },
      };
    }, baseTokens);
  }

  async chatWithToolsStream(params: LLMChatParams, options: LLMStreamOptions): Promise<LLMToolTurnResult> {
    if (!this.isConfigured()) {
      throw new LLMProviderError("AI_PROVIDER_UNAVAILABLE", "Chưa cấu hình OpenAI-compatible provider.");
    }
    const messages = this.toOpenAIMessages(params);
    const baseTokens = params.maxOutputTokens ?? this.config.maxOutputTokens ?? 8192;
    const endpoint = `${this.config.baseUrl!.replace(/\/+$/, "")}/chat/completions`;
    const signal = options.signal;
    let emitted = false;
    let fatal = false;

    return this.runWithRetryAndFallback<LLMToolTurnResult>(
      async (model, maxTokens) => {
        if (signal?.aborted) {
          fatal = true;
          throw abortedError();
        }
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), this.config.timeoutMs);
        const onAbort = () => controller.abort();
        signal?.addEventListener("abort", onAbort, { once: true });
        try {
          const res = await fetch(endpoint, {
            method: "POST",
            headers: { "Content-Type": "application/json", Authorization: `Bearer ${this.config.apiKey}` },
            body: JSON.stringify({
              model,
              messages,
              ...(params.tools.length > 0
                ? {
                    tools: params.tools.map((t) => ({
                      type: "function",
                      function: { name: t.name, description: t.description, parameters: t.parametersJsonSchema },
                    })),
                  }
                : {}),
              max_tokens: maxTokens,
              temperature: 0.3,
              stream: true,
              stream_options: { include_usage: true },
            }),
            signal: controller.signal,
          });
          if (!res.ok || !res.body) {
            const err = new Error(`OPENAI_COMPAT_HTTP_${res.status}`) as Error & { status?: number };
            err.status = res.status;
            throw classifyProviderError(err);
          }

          const textChunks: string[] = [];
          const toolAcc = new Map<number, { id?: string; name?: string; args: string }>();
          let finishReason: string | undefined;
          let usageRaw:
            | { prompt_tokens?: number; completion_tokens?: number; prompt_tokens_details?: { cached_tokens?: number } }
            | undefined;

          const handleData = (payload: string) => {
            if (payload === "[DONE]") return;
            let json: {
              choices?: Array<{
                finish_reason?: string | null;
                delta?: {
                  content?: string | null;
                  tool_calls?: Array<{ index?: number; id?: string; function?: { name?: string; arguments?: string } }>;
                };
              }>;
              usage?: typeof usageRaw;
            };
            try {
              json = JSON.parse(payload);
            } catch {
              return;
            }
            if (json.usage) usageRaw = json.usage;
            const choice = json.choices?.[0];
            if (!choice) return;
            if (choice.finish_reason) finishReason = choice.finish_reason;
            const content = choice.delta?.content;
            if (typeof content === "string" && content.length > 0) {
              textChunks.push(content);
              emitted = true;
              options.onTextDelta?.(content);
            }
            for (const tc of choice.delta?.tool_calls ?? []) {
              const idx = tc.index ?? 0;
              const acc = toolAcc.get(idx) ?? { args: "" };
              if (tc.id) acc.id = tc.id;
              if (tc.function?.name) acc.name = tc.function.name;
              if (tc.function?.arguments) acc.args += tc.function.arguments;
              toolAcc.set(idx, acc);
            }
          };

          const reader = res.body.getReader();
          const decoder = new TextDecoder();
          let buffer = "";
          try {
            for (;;) {
              const { done, value } = await reader.read();
              if (done) break;
              buffer += decoder.decode(value, { stream: true });
              let nl: number;
              while ((nl = buffer.indexOf("\n")) >= 0) {
                const line = buffer.slice(0, nl).replace(/\r$/, "").trim();
                buffer = buffer.slice(nl + 1);
                if (line.startsWith("data:")) handleData(line.slice(5).trim());
              }
            }
            const tail = buffer.trim();
            if (tail.startsWith("data:")) handleData(tail.slice(5).trim());
          } catch (err) {
            if (signal?.aborted) {
              fatal = true;
              throw abortedError();
            }
            if (emitted) fatal = true;
            throw err;
          }

          if (finishReason === "length" && !emitted) {
            return { result: { toolCalls: [], finishReason, modelUsed: model }, finishReason };
          }
          const toolCalls: LLMToolCall[] = [...toolAcc.entries()]
            .sort((a, b) => a[0] - b[0])
            .filter(([, v]) => Boolean(v.name))
            .map(([idx, v]) => {
              let parsedArgs: Record<string, unknown> = {};
              try {
                parsedArgs = v.args ? (JSON.parse(v.args) as Record<string, unknown>) : {};
              } catch {
                parsedArgs = {};
              }
              return { id: v.id || `tc-${idx}`, name: v.name!, args: parsedArgs };
            });
          return {
            finishReason: finishReason === "length" ? undefined : finishReason,
            result: {
              text: textChunks.join("").trim() || undefined,
              toolCalls,
              finishReason,
              modelUsed: model,
              usage: usageRaw
                ? {
                    inputTokens: usageRaw.prompt_tokens,
                    outputTokens: usageRaw.completion_tokens,
                    cachedTokens: usageRaw.prompt_tokens_details?.cached_tokens,
                  }
                : undefined,
            },
          };
        } catch (err) {
          if (signal?.aborted) {
            fatal = true;
            throw abortedError();
          }
          throw classifyProviderError(err);
        } finally {
          clearTimeout(timer);
          signal?.removeEventListener("abort", onAbort);
        }
      },
      baseTokens,
      () => fatal || Boolean(signal?.aborted),
    );
  }

  private toOpenAIMessages(params: LLMChatParams): Array<Record<string, unknown>> {
    const messages: Array<Record<string, unknown>> = [{ role: "system", content: params.systemPrompt }];
    for (const m of params.messages) {
      if (m.role === "user") {
        messages.push({ role: "user", content: m.text });
      } else if (m.role === "assistant") {
        messages.push({
          role: "assistant",
          content: m.text ?? null,
          ...(m.toolCalls?.length
            ? {
                tool_calls: m.toolCalls.map((tc) => ({
                  id: tc.id,
                  type: "function",
                  function: { name: tc.name, arguments: JSON.stringify(tc.args) },
                })),
              }
            : {}),
        });
      } else if (m.role === "tool") {
        for (const r of m.results) {
          messages.push({ role: "tool", tool_call_id: r.id, content: JSON.stringify(r.response) });
        }
      }
    }
    return messages;
  }

  async groundedLookup(): Promise<GroundedLookupResult> {
    return { available: false, citations: [], reason: "NOT_SUPPORTED_ON_PROVIDER" };
  }
}

function nonEmptyEnv(val?: string): string | undefined {
  const trimmed = val?.trim();
  return trimmed ? trimmed : undefined;
}

export function createRoleLLMClient(
  role: AgentModelRole,
  overrides?: Partial<AIModelConfig>,
): LLMJsonClient {
  const agentCfg = getAgentConfig();
  const roleSpec = agentCfg.roles[role];
  const provider: AIProviderKind = overrides?.provider ?? roleSpec.provider;
  const model = nonEmptyEnv(overrides?.model) ?? roleSpec.model;
  const apiKey =
    nonEmptyEnv(overrides?.apiKey) ??
    nonEmptyEnv(process.env.AI_API_KEY) ??
    nonEmptyEnv(process.env.GEMINI_API_KEY) ??
    nonEmptyEnv(process.env.GOOGLE_API_KEY);
  const baseUrl = nonEmptyEnv(overrides?.baseUrl) ?? nonEmptyEnv(process.env.AI_BASE_URL) ?? "https://api.openai.com/v1";
  const timeoutMs = overrides?.timeoutMs ?? roleSpec.timeoutMs;

  const config: AIModelConfig = {
    provider,
    model,
    fallbackModels: overrides?.fallbackModels ?? roleSpec.fallbackModels,
    apiKey,
    baseUrl,
    timeoutMs,
    maxOutputTokens: overrides?.maxOutputTokens ?? roleSpec.maxOutputTokens,
    thinkingBudget: overrides?.thinkingBudget ?? roleSpec.thinkingBudget,
    retryDelaysMs: overrides?.retryDelaysMs,
  };
  return provider === "openai-compatible"
    ? new OpenAICompatibleLLMClient(config)
    : new GeminiLLMClient(config);
}

export class AgentModelRegistry {
  getRoleSpec(role: AgentModelRole): RoleModelSpec {
    return getAgentConfig().roles[role];
  }

  listRoleSpecs(): Record<AgentModelRole, RoleModelSpec> {
    return getAgentConfig().roles;
  }

  getClient(role: AgentModelRole, overrides?: Partial<AIModelConfig>): LLMJsonClient {
    return createRoleLLMClient(role, overrides);
  }
}

/**
 * Single developer-controlled entry point for swapping models/providers.
 * Defaults to the `planner` role from `agent-config.ts`.
 */
export function createConfiguredLLMClient(overrides?: Partial<AIModelConfig>): LLMJsonClient {
  return createRoleLLMClient("planner", overrides);
}
