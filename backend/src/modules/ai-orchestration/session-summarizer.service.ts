import type {
  AgentMessageRow,
  SqliteAgentRepository,
} from "../../infrastructure/repositories/sqlite-agent.repository.ts";
import type {
  AgentModelRegistry,
  LLMConversationMessage,
  LLMJsonClient,
} from "./model-registry.ts";

export const RECENT_HISTORY_WINDOW = 6;
export const SUMMARIZE_UNSUMMARIZED_THRESHOLD = 6;
export const MAX_ROLLING_SUMMARY_CHARS = 1400;
export const MAX_HISTORY_MESSAGE_CHARS = 600;

function truncateWithEllipsis(text: string, maxChars: number): string {
  const normalized = text.replace(/\s+/g, " ").trim();
  if (normalized.length <= maxChars) return normalized;
  return `${normalized.slice(0, Math.max(1, maxChars - 1)).trimEnd()}…`;
}

export function buildDeterministicRollingSummary(
  previousSummary: string | undefined,
  messages: AgentMessageRow[],
  lang: "vi" | "en",
): string {
  const vi = lang === "vi";
  const prevLines = (previousSummary ?? "")
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.length > 0);

  const newLines: string[] = [];
  for (const m of messages) {
    const clean = truncateWithEllipsis(m.contentText ?? "", 160);
    if (!clean) continue;
    const prefix =
      m.role === "user"
        ? vi
          ? "User"
          : "User"
        : m.role === "assistant"
          ? "AI"
          : "System";
    newLines.push(`- ${prefix}: ${clean}`);
  }

  // Keep previous bullets trimmed to leave room for the newest turns
  const combined = [...prevLines, ...newLines];
  const kept: string[] = [];
  let charCount = 0;
  for (let i = combined.length - 1; i >= 0; i--) {
    const line = combined[i];
    const addLen = line.length + (kept.length > 0 ? 1 : 0);
    if (charCount + addLen > MAX_ROLLING_SUMMARY_CHARS) break;
    kept.unshift(line);
    charCount += addLen;
  }

  return kept.join("\n").slice(0, MAX_ROLLING_SUMMARY_CHARS);
}

export function buildBoundedHistoryMessages(params: {
  rollingSummary?: string;
  recentMessages: Array<{ role: "user" | "assistant" | "system"; text: string }>;
  lang: "vi" | "en";
}): LLMConversationMessage[] {
  const out: LLMConversationMessage[] = [];
  const summary = params.rollingSummary?.trim();
  if (summary) {
    const header =
      params.lang === "vi"
        ? "[Tóm tắt hội thoại trước đó]\n"
        : "[Previous conversation summary]\n";
    out.push({
      role: "user",
      text: `${header}${summary.slice(0, MAX_ROLLING_SUMMARY_CHARS)}`,
    });
  }

  const tail = params.recentMessages.slice(-RECENT_HISTORY_WINDOW);
  for (const msg of tail) {
    const raw = msg.text?.trim();
    if (!raw) continue;
    if (msg.role === "system") {
      out.push({
        role: "user",
        text: truncateWithEllipsis(`[System] ${raw}`, MAX_HISTORY_MESSAGE_CHARS),
      });
    } else {
      out.push({
        role: msg.role,
        text: truncateWithEllipsis(raw, MAX_HISTORY_MESSAGE_CHARS),
      });
    }
  }
  return out;
}

export class SessionSummarizerService {
  private readonly pendingJobs = new Map<string, Promise<void>>();
  private customClient?: LLMJsonClient;

  constructor(
    private readonly agentRepo: SqliteAgentRepository,
    private readonly modelRegistry: AgentModelRegistry,
    customClient?: LLMJsonClient,
  ) {
    this.customClient = customClient;
  }

  setClient(client?: LLMJsonClient): void {
    this.customClient = client;
  }

  scheduleIfNeeded(params: {
    userId: string;
    workspaceId: string;
    sessionId: string;
    lang: "vi" | "en";
    allowRealNetwork?: boolean;
  }): boolean {
    if (this.pendingJobs.has(params.sessionId)) return false;

    const session = this.agentRepo.getSession(params.userId, params.workspaceId, params.sessionId);
    if (!session) return false;

    const allMessages = this.agentRepo.listAllMessages(params.sessionId, 300);
    if (allMessages.length === 0) return false;

    const upToId = session.workingMemory.summarizedUpToMessageId;
    let unsummarized = allMessages;
    if (upToId) {
      const idx = allMessages.findIndex((m) => m.id === upToId);
      if (idx >= 0) {
        unsummarized = allMessages.slice(idx + 1);
      }
    }

    if (unsummarized.length < SUMMARIZE_UNSUMMARIZED_THRESHOLD) {
      return false;
    }

    const previousSummary = session.workingMemory.rollingSummary;
    const job = new Promise<void>((resolve) => {
      setImmediate(() => {
        void this.runSummarizeJob({
          userId: params.userId,
          workspaceId: params.workspaceId,
          sessionId: params.sessionId,
          lang: params.lang,
          previousSummary,
          unsummarized,
          totalMessageCount: allMessages.length,
          allowRealNetwork: params.allowRealNetwork,
        }).finally(() => {
          this.pendingJobs.delete(params.sessionId);
          resolve();
        });
      });
    });

    this.pendingJobs.set(params.sessionId, job);
    return true;
  }

  private async runSummarizeJob(params: {
    userId: string;
    workspaceId: string;
    sessionId: string;
    lang: "vi" | "en";
    previousSummary?: string;
    unsummarized: AgentMessageRow[];
    totalMessageCount: number;
    allowRealNetwork?: boolean;
  }): Promise<void> {
    try {
      const lastMsg = params.unsummarized[params.unsummarized.length - 1];
      if (!lastMsg) return;

      let summary = "";
      const client =
        this.customClient ??
        (params.allowRealNetwork !== false ? this.modelRegistry.getClient("summarizer") : undefined);

      if (client && client.isConfigured() && typeof client.chatWithTools === "function") {
        try {
          const vi = params.lang === "vi";
          const transcript = params.unsummarized
            .map((m) => `${m.role.toUpperCase()}: ${truncateWithEllipsis(m.contentText, 300)}`)
            .join("\n");
          const systemPrompt = vi
            ? "Bạn là bộ nén ngữ cảnh hội thoại. Hãy hợp nhất bản tóm tắt cũ (nếu có) và các lượt chat mới thành một bản tóm tắt ngắn gọn bằng gạch đầu dòng tiếng Việt (tối đa 1200 ký tự), giữ lại mục tiêu, quyết định đã chốt, ràng buộc thời gian và thực thể quan trọng."
            : "You are a conversation context compressor. Merge the previous summary (if any) with the new messages into concise bullet points (max 1200 chars), preserving goals, committed decisions, time constraints, and key entity names.";
          const userPrompt = [
            params.previousSummary
              ? `${vi ? "Tóm tắt trước đó" : "Previous summary"}:\n${params.previousSummary}`
              : "",
            `${vi ? "Các tin nhắn mới" : "New messages"}:\n${transcript}`,
          ]
            .filter(Boolean)
            .join("\n\n");

          const res = await client.chatWithTools({
            systemPrompt,
            messages: [{ role: "user", text: userPrompt }],
            tools: [],
            thinkingBudget: 0,
            maxOutputTokens: 600,
          });
          if (res.text?.trim()) {
            summary = res.text.trim().slice(0, MAX_ROLLING_SUMMARY_CHARS);
          }
        } catch {
          // Fall back cleanly to deterministic summary when LLM fails
        }
      }

      if (!summary) {
        summary = buildDeterministicRollingSummary(
          params.previousSummary,
          params.unsummarized,
          params.lang,
        );
      }

      if (!summary) return;

      this.agentRepo.updateRollingSummary(params.userId, params.workspaceId, params.sessionId, {
        rollingSummary: summary,
        summarizedUpToMessageId: lastMsg.id,
        summarizedMessageCount: params.totalMessageCount,
      });
    } catch {
      // Swallow background summarizer errors (e.g. closed DB in tests)
    }
  }

  async flushPending(sessionId?: string): Promise<void> {
    if (sessionId) {
      const p = this.pendingJobs.get(sessionId);
      if (p) await p;
      return;
    }
    const all = [...this.pendingJobs.values()];
    if (all.length > 0) {
      await Promise.all(all);
    }
  }
}
