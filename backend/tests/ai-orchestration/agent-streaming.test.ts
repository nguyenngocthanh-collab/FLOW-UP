import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createApp, type AppInstance } from "../../src/server/app.ts";
import { initSseStream, writeSseEvent } from "../../src/api/http.ts";
import {
  GeminiLLMClient,
  OpenAICompatibleLLMClient,
  clearUnsupportedThinkingModelsCache,
  type GeminiModelsLike,
  type LLMChatParams,
  type LLMJsonClient,
  type LLMStreamOptions,
  type LLMToolTurnResult,
} from "../../src/modules/ai-orchestration/model-registry.ts";
import { getToolStatusLabel, isAgentDebugTraceEnabled } from "../../src/modules/ai-orchestration/agent-stream.types.ts";
import type { AuthenticatedUserContext } from "../../src/modules/auth/auth.types.ts";

const BASE_PARAMS: LLMChatParams = {
  systemPrompt: "sys",
  messages: [{ role: "user", text: "hi" }],
  tools: [],
};

async function* geminiChunks(chunks: unknown[]) {
  for (const c of chunks) yield c;
}

describe("Phase 3: Provider streaming", () => {
  afterEach(() => {
    clearUnsupportedThinkingModelsCache();
    vi.restoreAllMocks();
  });

  it("Gemini: streams text deltas, skips thought parts, merges usage and tool calls", async () => {
    const deltas: string[] = [];
    const fake = {
      generateContent: async () => {
        throw new Error("non-stream path must not run");
      },
      generateContentStream: async () =>
        geminiChunks([
          { candidates: [{ content: { parts: [{ text: "suy nghĩ", thought: true }] } }] },
          { candidates: [{ content: { parts: [{ text: "Xin " }] } }] },
          {
            candidates: [{ content: { parts: [{ text: "chào" }] }, finishReason: "STOP" }],
            usageMetadata: { promptTokenCount: 120, candidatesTokenCount: 7, cachedContentTokenCount: 80 },
          },
        ]),
    } as unknown as GeminiModelsLike;
    const client = new GeminiLLMClient(
      { provider: "gemini", model: "m", timeoutMs: 1000, thinkingBudget: 0, retryDelaysMs: [0] },
      { models: fake },
    );
    const res = await client.chatWithToolsStream(BASE_PARAMS, { onTextDelta: (t) => deltas.push(t) });
    expect(deltas).toEqual(["Xin ", "chào"]);
    expect(res.text).toBe("Xin chào");
    expect(res.toolCalls).toEqual([]);
    expect(res.usage).toEqual({ inputTokens: 120, outputTokens: 7, cachedTokens: 80 });
  });

  it("Gemini: collects function calls and never retries after text was emitted", async () => {
    let opens = 0;
    const fake = {
      generateContent: async () => ({}),
      generateContentStream: async () => {
        opens++;
        return (async function* () {
          yield { candidates: [{ content: { parts: [{ text: "partial" }] } }] };
          throw Object.assign(new Error("503 overloaded"), { status: 503 });
        })();
      },
    } as unknown as GeminiModelsLike;
    const client = new GeminiLLMClient(
      { provider: "gemini", model: "m", fallbackModels: ["m2"], timeoutMs: 1000, retryDelaysMs: [0, 0] },
      { models: fake },
    );
    const deltas: string[] = [];
    await expect(client.chatWithToolsStream(BASE_PARAMS, { onTextDelta: (t) => deltas.push(t) })).rejects.toThrow();
    expect(opens).toBe(1);
    expect(deltas).toEqual(["partial"]);

    const fakeTool = {
      generateContent: async () => ({}),
      generateContentStream: async () =>
        geminiChunks([
          { candidates: [{ content: { parts: [{ functionCall: { name: "get_schedule", args: { a: 1 } } }] } }] },
        ]),
    } as unknown as GeminiModelsLike;
    const toolClient = new GeminiLLMClient({ provider: "gemini", model: "m", timeoutMs: 1000 }, { models: fakeTool });
    const toolRes = await toolClient.chatWithToolsStream(BASE_PARAMS, {});
    expect(toolRes.toolCalls).toHaveLength(1);
    expect(toolRes.toolCalls[0]).toMatchObject({ name: "get_schedule", args: { a: 1 } });
  });

  it("Gemini: aborted signal stops before calling the provider", async () => {
    const fake = {
      generateContent: async () => ({}),
      generateContentStream: vi.fn(),
    } as unknown as GeminiModelsLike;
    const client = new GeminiLLMClient({ provider: "gemini", model: "m", timeoutMs: 1000, retryDelaysMs: [0] }, { models: fake });
    const ctrl = new AbortController();
    ctrl.abort();
    await expect(client.chatWithToolsStream(BASE_PARAMS, { signal: ctrl.signal })).rejects.toThrow(/ABORTED/);
    expect(fake.generateContentStream).not.toHaveBeenCalled();
  });

  it("OpenAI-compatible: parses SSE chunks into deltas, tool calls and usage", async () => {
    const enc = new TextEncoder();
    const lines = [
      `data: ${JSON.stringify({ choices: [{ delta: { content: "Chào " } }] })}\n\n`,
      `data: ${JSON.stringify({ choices: [{ delta: { content: "bạn" } }] })}\n\n`,
      `data: ${JSON.stringify({
        choices: [{ delta: { tool_calls: [{ index: 0, id: "c1", function: { name: "get_schedule", arguments: "{\"a\":" } }] } }],
      })}\n\n`,
      `data: ${JSON.stringify({ choices: [{ delta: { tool_calls: [{ index: 0, function: { arguments: "2}" } }] }, finish_reason: "tool_calls" }] })}\n\n`,
      `data: ${JSON.stringify({ choices: [], usage: { prompt_tokens: 50, completion_tokens: 9, prompt_tokens_details: { cached_tokens: 10 } } })}\n\n`,
      "data: [DONE]\n\n",
    ];
    const joined = lines.join("");
    // Split mid-line to exercise buffering across network chunks.
    const mid = Math.floor(joined.length / 2);
    const body = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(enc.encode(joined.slice(0, mid)));
        controller.enqueue(enc.encode(joined.slice(mid)));
        controller.close();
      },
    });
    const fetchMock = vi.fn(async (_url: unknown, init?: { body?: string }) => {
      expect(JSON.parse(init!.body!).stream).toBe(true);
      return new Response(body, { status: 200, headers: { "Content-Type": "text/event-stream" } });
    });
    vi.stubGlobal("fetch", fetchMock);
    try {
      const client = new OpenAICompatibleLLMClient({
        provider: "openai-compatible",
        model: "x",
        apiKey: "k",
        baseUrl: "http://llm.test/v1",
        timeoutMs: 2000,
        retryDelaysMs: [0],
      });
      const deltas: string[] = [];
      const res = await client.chatWithToolsStream(BASE_PARAMS, { onTextDelta: (t) => deltas.push(t) });
      expect(deltas.join("")).toBe("Chào bạn");
      expect(res.toolCalls).toEqual([{ id: "c1", name: "get_schedule", args: { a: 2 } }]);
      expect(res.usage).toEqual({ inputTokens: 50, outputTokens: 9, cachedTokens: 10 });
    } finally {
      vi.unstubAllGlobals();
    }
  });
});

describe("Phase 3: SSE helpers & labels", () => {
  it("initSseStream sets streaming headers and writeSseEvent frames JSON data", () => {
    const written: string[] = [];
    let head: { status: number; headers: Record<string, string> } | null = null;
    let flushed = false;
    const res = {
      writableEnded: false,
      destroyed: false,
      writeHead: (status: number, headers: Record<string, string>) => {
        head = { status, headers };
      },
      flushHeaders: () => {
        flushed = true;
      },
      write: (chunk: string) => {
        written.push(chunk);
        return true;
      },
    };
    initSseStream(res as never, "http://localhost:5173");
    writeSseEvent(res as never, "delta", { text: "xin chào" });
    expect(head!.status).toBe(200);
    expect(head!.headers["Content-Type"]).toContain("text/event-stream");
    expect(head!.headers["Cache-Control"]).toBe("no-cache, no-transform");
    expect(head!.headers["X-Accel-Buffering"]).toBe("no");
    expect(head!.headers["Access-Control-Allow-Origin"]).toBe("http://localhost:5173");
    expect(flushed).toBe(true);
    expect(written[0]).toBe('event: delta\ndata: {"text":"xin chào"}\n\n');
  });

  it("maps tool names to localized status labels and gates debug traces by env", () => {
    expect(getToolStatusLabel("search_entities", "vi")).toBe("Đang tìm kiếm công việc...");
    expect(getToolStatusLabel("find_free_slots", "vi")).toBe("Đang kiểm tra lịch trống...");
    expect(getToolStatusLabel("simulate_changes", "vi")).toBe("Đang mô phỏng xung đột...");
    expect(getToolStatusLabel("simulate_changes", "en")).toBe("Simulating conflicts...");
    const saved = { ...process.env };
    try {
      process.env.NODE_ENV = "production";
      delete process.env.AI_DEBUG;
      expect(isAgentDebugTraceEnabled()).toBe(false);
      process.env.AI_DEBUG = "true";
      expect(isAgentDebugTraceEnabled()).toBe(true);
    } finally {
      process.env = saved;
    }
  });
});

describe("Phase 3: handleTurn streaming", () => {
  let app: AppInstance;
  let dbPath: string;
  let user: AuthenticatedUserContext;

  beforeAll(async () => {
    dbPath = path.join(os.tmpdir(), `flow-up-phase3-${Date.now()}.sqlite`);
    app = createApp({ dbPath, config: { auth: { devMode: true }, ai: { enableFallback: false } } });
    const reg = await app.container.authService.register({ email: "phase3-test@flow-up.vn", password: "password-1234" });
    if (!reg.success || reg.data.status !== "authenticated") throw new Error("Register failed");
    const ws = await app.container.workspaceService.createWorkspace(reg.data.user, "Phase 3 Space");
    if (!ws.success) throw new Error("Workspace create failed");
    user = { ...reg.data.user, workspaceId: ws.data.id };
  });

  afterAll(async () => {
    await app?.close();
    try {
      fs.unlinkSync(dbPath);
    } catch {
      /* ignore */
    }
  });

  function streamingClient(steps: Array<(opts: LLMStreamOptions) => Promise<LLMToolTurnResult> | LLMToolTurnResult>): LLMJsonClient {
    let i = 0;
    return {
      config: { provider: "gemini", model: "phase3-stream", timeoutMs: 5000, thinkingBudget: 0 },
      isConfigured: () => true,
      generateJson: async () => {
        throw new Error("unused");
      },
      chatWithTools: async () => {
        throw new Error("non-stream path must not run when streaming is available");
      },
      chatWithToolsStream: async (_params, opts) => {
        const fn = steps[i++];
        if (!fn) return { text: "Xong.", toolCalls: [], modelUsed: "phase3-stream" };
        return fn(opts);
      },
    };
  }

  it("emits meta → status → delta, records ttft in telemetry and attaches debugTrace", async () => {
    const events: string[] = [];
    const client = streamingClient([
      async () => {
        await new Promise((r) => setTimeout(r, 15));
        return {
          toolCalls: [{ id: "t1", name: "get_workspace_overview", args: {} }],
          modelUsed: "phase3-stream",
          usage: { inputTokens: 100, outputTokens: 5, cachedTokens: 40 },
        };
      },
      (opts) => {
        opts.onTextDelta?.("Bạn ");
        opts.onTextDelta?.("ổn.");
        return { text: "Bạn ổn.", toolCalls: [], modelUsed: "phase3-stream", usage: { inputTokens: 150, outputTokens: 9 } };
      },
    ]);
    const res = await app.container.universalAgentService.handleTurn(
      user,
      { message: "Tổng quan workspace của tôi thế nào?", lang: "vi", today: "2026-12-11", timezone: "Asia/Ho_Chi_Minh" },
      client,
      {
        onMeta: (m) => events.push(`meta:${m.route}`),
        onStatus: (s) => events.push(`status:${s.step}`),
        onTextDelta: (t) => events.push(`delta:${t}`),
      },
    );
    expect(events[0]).toMatch(/^meta:/);
    expect(events).toContain("status:thinking");
    expect(events).toContain("status:get_workspace_overview");
    expect(events.filter((e) => e.startsWith("delta:")).join("")).toBe("delta:Bạn delta:ổn.");
    expect(events.indexOf("status:get_workspace_overview")).toBeLessThan(events.indexOf("delta:Bạn "));
    expect(res.reply).toBe("Bạn ổn.");
    expect(res.debugTrace).toBeDefined();
    expect(res.debugTrace!.ttftMs).not.toBeNull();
    expect(res.debugTrace!.inputTokens).toBe(250);
    expect(res.debugTrace!.cachedTokens).toBe(40);
    expect(res.debugTrace!.toolsCalled.map((t) => t.name)).toEqual(["get_workspace_overview"]);

    const rows = app.container.universalAgentService["telemetryService"].listRecent(user.workspaceId!, { limit: 5 });
    const row = rows.find((r) => r.requestId === res.debugTrace!.requestId);
    expect(row?.ttftMs).not.toBeNull();
    expect(row!.ttftMs!).toBeLessThan(row!.totalLatencyMs + 1);
  });

  it("falls back to chatWithTools for clients without streaming and still emits one delta", async () => {
    const deltas: string[] = [];
    const client: LLMJsonClient = {
      config: { provider: "gemini", model: "plain", timeoutMs: 5000, thinkingBudget: 0 },
      isConfigured: () => true,
      generateJson: async () => {
        throw new Error("unused");
      },
      chatWithTools: async () => ({ text: "Chào bạn!", toolCalls: [], modelUsed: "plain" }),
    };
    const res = await app.container.universalAgentService.handleTurn(
      user,
      { message: "Xin chào", lang: "vi", today: "2026-12-11" },
      client,
      { onTextDelta: (t) => deltas.push(t) },
    );
    expect(deltas).toEqual(["Chào bạn!"]);
    expect(res.reply).toBe("Chào bạn!");
  });

  it("stops cleanly when the signal is aborted", async () => {
    const ctrl = new AbortController();
    const client = streamingClient([
      () => {
        ctrl.abort();
        throw new Error("AI_STREAM_ABORTED");
      },
    ]);
    const res = await app.container.universalAgentService.handleTurn(
      user,
      { message: "Xin chào", lang: "vi", today: "2026-12-11" },
      client,
      { signal: ctrl.signal },
    );
    expect(res.status).toBe("INFO");
    expect(res.reply).toMatch(/dừng/);
  });

  it("POST /api/ai/agent/chat/stream emits ordered SSE frames over real HTTP", async () => {
    let sawSignal: AbortSignal | undefined;
    const spy = vi
      .spyOn(app.container.universalAgentService, "handleTurn")
      .mockImplementation(async (_u, input, _c, opts) => {
        sawSignal = opts?.signal;
        opts?.onMeta?.({ requestId: "rq1", sessionId: "s1", route: "CHITCHAT_INFO", model: "m" });
        opts?.onStatus?.({ step: "find_free_slots", label: "Đang kiểm tra lịch trống..." });
        opts?.onTextDelta?.("Xin ");
        opts?.onTextDelta?.("chào");
        return { status: "INFO", intent: "UNIVERSAL", reply: `Xin chào ${input.message}`, sessionId: "s1" };
      });

    await new Promise<void>((resolve) => app.server.listen(0, "127.0.0.1", resolve));
    try {
      const port = (app.server.address() as { port: number }).port;
      const base = `http://127.0.0.1:${port}`;
      const regRes = await fetch(`${base}/api/auth/register`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: "phase3-http@flow-up.vn", password: "password-1234" }),
      });
      const token = ((await regRes.json()) as { data: { token: string } }).data.token;
      const wsRes = await fetch(`${base}/api/workspaces`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
        body: JSON.stringify({ name: "Phase 3 HTTP" }),
      });
      const wsId = ((await wsRes.json()) as { data: { id: string } }).data.id;
      const headers = {
        "Content-Type": "application/json",
        Authorization: `Bearer ${token}`,
        "X-Workspace-Id": wsId,
      };

      const bad = await fetch(`http://127.0.0.1:${port}/api/ai/agent/chat/stream`, { method: "POST", headers, body: "{}" });
      expect(bad.status).toBe(400);

      const res = await fetch(`http://127.0.0.1:${port}/api/ai/agent/chat/stream`, {
        method: "POST",
        headers,
        body: JSON.stringify({ message: "bạn" }),
      });
      expect(res.status).toBe(200);
      expect(res.headers.get("content-type")).toContain("text/event-stream");
      expect(res.headers.get("cache-control")).toBe("no-cache, no-transform");
      const text = await res.text();
      const order = [...text.matchAll(/^event: (\w+)$/gm)].map((m) => m[1]);
      expect(order).toEqual(["meta", "status", "delta", "delta", "final"]);
      expect(text).toContain('"reply":"Xin chào bạn"');
      expect(spy).toHaveBeenCalledTimes(1);
      expect(sawSignal?.aborted).toBe(false);
    } finally {
      spy.mockRestore();
      await new Promise<void>((resolve) => app.server.close(() => resolve()));
    }
  });

  it("does not attach debugTrace or streaming side effects on the legacy non-stream path in production", async () => {
    const saved = { ...process.env };
    try {
      process.env.NODE_ENV = "production";
      delete process.env.AI_DEBUG;
      const client: LLMJsonClient = {
        config: { provider: "gemini", model: "plain", timeoutMs: 5000, thinkingBudget: 0 },
        isConfigured: () => true,
        generateJson: async () => {
          throw new Error("unused");
        },
        chatWithTools: async () => ({ text: "Chào!", toolCalls: [], modelUsed: "plain" }),
      };
      const res = await app.container.universalAgentService.handleTurn(
        user,
        { message: "Xin chào", lang: "vi", today: "2026-12-11" },
        client,
      );
      expect(res.debugTrace).toBeUndefined();
      expect(res.reply).toBe("Chào!");
    } finally {
      process.env = saved;
    }
  });
});
