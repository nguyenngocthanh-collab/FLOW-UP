import { afterEach, describe, expect, it, vi } from "vitest";
import { createApp } from "../../src/server/app.ts";
import { getAgentConfig } from "../../src/modules/ai-orchestration/agent-config.ts";
import {
  AgentModelRegistry,
  GeminiLLMClient,
  LLMProviderError,
  OpenAICompatibleLLMClient,
  clearUnsupportedThinkingModelsCache,
  createConfiguredLLMClient,
  createRoleLLMClient,
  type GeminiModelsLike,
  type LLMJsonClient,
} from "../../src/modules/ai-orchestration/model-registry.ts";
import { VI_EVAL_SCENARIOS } from "../../eval/scenarios.vi.ts";

describe("Phase 0: Role-Based Model Registry, BUG-2, BUG-5, Telemetry & Eval Scenarios", () => {
  const savedEnv = { ...process.env };

  afterEach(() => {
    process.env = { ...savedEnv };
    clearUnsupportedThinkingModelsCache();
    vi.restoreAllMocks();
  });

  it("reads role-based model and thinkingBudget overrides from env and falls back to AI_MODEL / GEMINI_MODEL", () => {
    process.env.AI_PROVIDER = "gemini";
    process.env.AI_MODEL = "gemini-3.8-flash";
    process.env.AI_MODEL_FAST = "gemini-3.5-flash-lite";
    process.env.AI_THINKING_PLANNER = "4096";
    process.env.AI_THINKING_FAST = "0";
    delete process.env.AI_MODEL_SUMMARIZER;

    const cfg = getAgentConfig();
    expect(cfg.roles.planner.model).toBe("gemini-3.8-flash");
    expect(cfg.roles.planner.thinkingBudget).toBe(4096);
    expect(cfg.roles.fast_action.model).toBe("gemini-3.5-flash-lite");
    expect(cfg.roles.fast_action.thinkingBudget).toBe(0);
    expect(cfg.roles.summarizer.model).toBe("gemini-3.8-flash");
    expect(cfg.roles.summarizer.thinkingBudget).toBe(0);
    expect(cfg.roles.proactive.thinkingBudget).toBe(0);

    const registry = new AgentModelRegistry();
    expect(registry.getRoleSpec("fast_action").model).toBe("gemini-3.5-flash-lite");
    const fastClient = createRoleLLMClient("fast_action");
    expect(fastClient.config.model).toBe("gemini-3.5-flash-lite");
    expect(fastClient.config.thinkingBudget).toBe(0);

    const defaultClient = createConfiguredLLMClient();
    expect(defaultClient.config.model).toBe(cfg.roles.planner.model);
    expect(defaultClient.config.thinkingBudget).toBe(4096);
  });

  it("BUG-2 (Gemini): sends thinkingBudget: 0 explicitly, caches HTTP 400 unsupported thinkingConfig fallback, and parses cachedTokens", async () => {
    const calls: Array<{ model: string; config: Record<string, unknown> }> = [];
    let shouldFailFirst = true;

    const fakeModels: GeminiModelsLike = {
      generateContent: async (params) => {
        const p = params as { model: string; config?: Record<string, unknown> };
        calls.push({ model: p.model, config: p.config ?? {} });

        if (shouldFailFirst && p.config?.thinkingConfig) {
          shouldFailFirst = false;
          const err = new Error("400 Invalid argument: thinkingConfig is not supported on this model") as Error & {
            status?: number;
          };
          err.status = 400;
          throw err;
        }

        return {
          text: "Xin chào!",
          candidates: [
            {
              finishReason: "STOP",
              content: { parts: [{ text: "Xin chào!" }] },
            },
          ],
          usageMetadata: {
            promptTokenCount: 120,
            candidatesTokenCount: 15,
            cachedContentTokenCount: 80,
          },
        } as unknown as Awaited<ReturnType<GeminiModelsLike["generateContent"]>>;
      },
    };

    // 1) Verify explicit thinkingBudget: 0 is passed
    const zeroThinkingClient = new GeminiLLMClient(
      {
        provider: "gemini",
        model: "gemini-3.5-flash-lite",
        timeoutMs: 5000,
        thinkingBudget: 0,
        retryDelaysMs: [0],
      },
      { models: fakeModels },
    );

    shouldFailFirst = false;
    const res1 = await zeroThinkingClient.chatWithTools({
      systemPrompt: "Sys",
      messages: [{ role: "user", text: "Hi" }],
      tools: [],
    });
    expect(calls[0].config.thinkingConfig).toEqual({ thinkingBudget: 0 });
    expect(res1.usage?.cachedTokens).toBe(80);
    expect(res1.usage?.inputTokens).toBe(120);

    // 2) Verify HTTP 400 unsupported thinkingConfig triggers immediate retry without thinkingConfig and caches model
    calls.length = 0;
    shouldFailFirst = true;
    const legacyModelClient = new GeminiLLMClient(
      {
        provider: "gemini",
        model: "legacy-no-thinking-model",
        timeoutMs: 5000,
        thinkingBudget: 1024,
        retryDelaysMs: [0],
      },
      { models: fakeModels },
    );

    await legacyModelClient.chatWithTools({
      systemPrompt: "Sys",
      messages: [{ role: "user", text: "Hi" }],
      tools: [],
    });
    expect(calls).toHaveLength(2);
    expect(calls[0].config.thinkingConfig).toEqual({ thinkingBudget: 1024 });
    expect(calls[1].config.thinkingConfig).toBeUndefined();

    // Subsequent call on same model must omit thinkingConfig immediately
    await legacyModelClient.chatWithTools({
      systemPrompt: "Sys",
      messages: [{ role: "user", text: "Hi again" }],
      tools: [],
    });
    expect(calls).toHaveLength(3);
    expect(calls[2].config.thinkingConfig).toBeUndefined();
  });

  it("BUG-2 (OpenAI-compatible): retries on 429/503, falls back to fallbackModels, does not retry 401, and reads cached_tokens", async () => {
    const requestedModels: string[] = [];
    const fetchMock = vi.fn(async (_url: unknown, init?: { body?: string }) => {
      const body = JSON.parse(init?.body ?? "{}") as { model: string };
      requestedModels.push(body.model);

      if (body.model === "primary-oai") {
        return { ok: false, status: 429, json: async () => ({}) } as unknown as Response;
      }
      return {
        ok: true,
        status: 200,
        json: async () => ({
          choices: [{ finish_reason: "stop", message: { content: "OK từ fallback", tool_calls: [] } }],
          usage: {
            prompt_tokens: 200,
            completion_tokens: 25,
            prompt_tokens_details: { cached_tokens: 64 },
          },
        }),
      } as unknown as Response;
    });
    vi.stubGlobal("fetch", fetchMock);

    const oaiClient = new OpenAICompatibleLLMClient({
      provider: "openai-compatible",
      model: "primary-oai",
      fallbackModels: ["fallback-oai"],
      apiKey: "test-key",
      baseUrl: "https://example.invalid/v1",
      timeoutMs: 5000,
      retryDelaysMs: [0, 0],
    });

    const out = await oaiClient.chatWithTools({
      systemPrompt: "Sys",
      messages: [{ role: "user", text: "Hello" }],
      tools: [],
    });
    expect(out.modelUsed).toBe("fallback-oai");
    expect(out.text).toBe("OK từ fallback");
    expect(out.usage).toEqual({ inputTokens: 200, outputTokens: 25, cachedTokens: 64 });
    // 3 attempts on primary-oai (initial + 2 retries), then 1 success on fallback-oai
    expect(requestedModels).toEqual(["primary-oai", "primary-oai", "primary-oai", "fallback-oai"]);

    // 401 must fail immediately without retry or fallback
    requestedModels.length = 0;
    vi.stubGlobal(
      "fetch",
      vi.fn(async (_url: unknown, init?: { body?: string }) => {
        const body = JSON.parse(init?.body ?? "{}") as { model: string };
        requestedModels.push(body.model);
        return { ok: false, status: 401, json: async () => ({}) } as unknown as Response;
      }),
    );

    await expect(
      oaiClient.chatWithTools({ systemPrompt: "Sys", messages: [{ role: "user", text: "Auth" }], tools: [] }),
    ).rejects.toThrowError(LLMProviderError);
    expect(requestedModels).toEqual(["primary-oai"]);
  });

  it("BUG-5 & Telemetry: ignores forged client operations in approveProposal, logs system messages on approve/reject, and tracks undo_triggered", async () => {
    const app = createApp({
      dbPath: ":memory:",
      config: { auth: { devMode: true }, ai: { enableFallback: false } },
    });

    try {
      const reg = await app.container.authService.register({
        email: "bug5@flow-up.vn",
        password: "password-1234",
      });
      if (!reg.success || reg.data.status !== "authenticated") throw new Error("Register failed");
      const ws = await app.container.workspaceService.createWorkspace(reg.data.user, "BUG-5 Workspace");
      if (!ws.success) throw new Error("Workspace failed");
      const user = { ...reg.data.user, workspaceId: ws.data.id };

      const targetAct = await app.container.actionService.createAction(user, { title: "Việc cần xóa" });
      const victimAct = await app.container.actionService.createAction(user, { title: "Việc KHÔNG được xóa" });
      if (!targetAct.success || !victimAct.success) throw new Error("Action setup failed");

      // 1) Proposal approve ignores client forged operations and logs system message
      const llmDelete: LLMJsonClient = {
        config: { provider: "gemini", model: "scripted-bug5", timeoutMs: 5000, thinkingBudget: 0 },
        isConfigured: () => true,
        generateJson: async () => {
          throw new Error("unused");
        },
        chatWithTools: async () => ({
          toolCalls: [
            {
              id: "del-1",
              name: "delete_entity",
              args: { entityType: "action", id: targetAct.data.id, reason: "Dọn dẹp" },
            },
          ],
          modelUsed: "scripted-bug5",
          usage: { inputTokens: 300, outputTokens: 40, cachedTokens: 10 },
        }),
      };

      let step = 0;
      const twoTurnDeleteLLM: LLMJsonClient = {
        ...llmDelete,
        chatWithTools: async (p) => {
          step++;
          if (step === 1) return llmDelete.chatWithTools!(p);
          return { text: "Vui lòng xác nhận xóa.", toolCalls: [], modelUsed: "scripted-bug5" };
        },
      };

      const turnRes = await app.container.universalAgentService.handleTurn(
        user,
        { message: "Xóa việc cần xóa", lang: "vi", today: "2026-12-11" },
        twoTurnDeleteLLM,
      );
      expect(turnRes.status).toBe("NEEDS_CONFIRMATION");
      expect(turnRes.proposalId).toBeTruthy();

      // Forge client `operations` trying to delete victimAct instead of targetAct
      const approved = await app.container.universalAgentService.approveProposal(user, turnRes.proposalId!, {
        optionId: "opt-primary",
        operations: [{ kind: "DELETE_ENTITY", entityType: "action", id: victimAct.data.id, reason: "Forged" }],
        lang: "vi",
      });

      expect(approved.receiptId).toBeTruthy();
      const remaining = await app.container.actionService.listActions(user, {});
      expect(remaining.success).toBe(true);
      if (remaining.success) {
        expect(remaining.data.some((a) => a.id === victimAct.data.id)).toBe(true);
        expect(remaining.data.some((a) => a.id === targetAct.data.id)).toBe(false);
      }

      const msgsAfterApprove = app.container.agentRepository.listMessages(turnRes.sessionId!, 20);
      expect(msgsAfterApprove.some((m) => m.role === "system" && m.contentText.includes("đã duyệt"))).toBe(true);

      // Undo the approved proposal receipt -> telemetry row must have undo_triggered = true
      await app.container.universalAgentService.undoByReceiptId(user, approved.receiptId!);
      const telemetryAfterUndo = app.container.agentRepository.listTelemetry(ws.data.id, { limit: 10 });
      expect(telemetryAfterUndo.length).toBeGreaterThanOrEqual(1);
      expect(telemetryAfterUndo[0].receiptId).toBe(approved.receiptId);
      expect(telemetryAfterUndo[0].undoTriggered).toBe(true);

      // 2) Reject proposal logs system message
      let stepReject = 0;
      const rejectTurnLLM: LLMJsonClient = {
        ...llmDelete,
        chatWithTools: async () => {
          stepReject++;
          if (stepReject === 1) {
            return {
              toolCalls: [{ id: "del-2", name: "delete_entity", args: { entityType: "action", id: victimAct.data.id } }],
              modelUsed: "scripted-bug5",
            };
          }
          return { text: "Xác nhận xóa?", toolCalls: [], modelUsed: "scripted-bug5" };
        },
      };
      const turnReject = await app.container.universalAgentService.handleTurn(
        user,
        { sessionId: turnRes.sessionId, message: "Xóa nốt việc kia", lang: "vi", today: "2026-12-11" },
        rejectTurnLLM,
      );
      const rejectedOk = app.container.universalAgentService.rejectProposal(user, turnReject.proposalId!);
      expect(rejectedOk).toBe(true);
      const msgsAfterReject = app.container.agentRepository.listMessages(turnRes.sessionId!, 20);
      expect(msgsAfterReject.some((m) => m.role === "system" && m.contentText.includes("từ chối"))).toBe(true);

      // 3) Provider error path also records telemetry
      const errLLM: LLMJsonClient = {
        config: { provider: "gemini", model: "broken-model", timeoutMs: 5000, thinkingBudget: 0 },
        isConfigured: () => true,
        generateJson: async () => {
          throw new Error("unused");
        },
        chatWithTools: async () => {
          throw new LLMProviderError("AI_PROVIDER_RATE_LIMITED", "Rate limited 429", 429);
        },
      };
      await app.container.universalAgentService.handleTurn(
        user,
        { message: "Test telemetry error", lang: "vi", today: "2026-12-11" },
        errLLM,
      );
      const telemetryRows = app.container.agentRepository.listTelemetry(ws.data.id, { limit: 10 });
      expect(telemetryRows.some((r) => r.status === "AI_PROVIDER_RATE_LIMITED")).toBe(true);
    } finally {
      await app.close();
    }
  });

  it("Eval harness dataset has exact 80 unique Vietnamese scenarios across 5 categories", () => {
    expect(VI_EVAL_SCENARIOS).toHaveLength(80);
    const ids = new Set(VI_EVAL_SCENARIOS.map((s) => s.id));
    expect(ids.size).toBe(80);

    const counts = VI_EVAL_SCENARIOS.reduce<Record<string, number>>((acc, s) => {
      acc[s.category] = (acc[s.category] ?? 0) + 1;
      return acc;
    }, {});
    expect(counts).toEqual({
      clear_command: 20,
      short_ambiguous: 25,
      long_narrative: 18,
      overload_conflict_emotional: 12,
      mention_coref: 5,
    });
  });
});
