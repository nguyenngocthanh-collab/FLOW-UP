import type {
  AgentTelemetryRecord,
  AgentTelemetryToolCall,
  SqliteAgentRepository,
} from "../../infrastructure/repositories/sqlite-agent.repository.ts";

export interface RecordAgentTurnInput {
  requestId: string;
  sessionId?: string | null;
  userId: string;
  workspaceId: string;
  receiptId?: string | null;
  route: string;
  model: string;
  thinkingBudget?: number;
  ttftMs?: number | null;
  totalLatencyMs: number;
  inputTokens?: number;
  outputTokens?: number;
  cachedTokens?: number;
  stepCount?: number;
  toolCalls?: AgentTelemetryToolCall[];
  toolValid?: boolean;
  escalated?: boolean;
  undoTriggered?: boolean;
  status: string;
}

export interface TelemetrySummary {
  totalTurns: number;
  avgLatencyMs: number;
  avgInputTokens: number;
  avgOutputTokens: number;
  avgCachedTokens: number;
  toolValidRate: number;
  undoRate: number;
}

/**
 * Safely persists and aggregates agent telemetry records without interrupting user turns.
 */
export class AgentTelemetryService {
  constructor(private readonly agentRepo: SqliteAgentRepository) {}

  recordTurn(input: RecordAgentTurnInput): AgentTelemetryRecord | null {
    try {
      return this.agentRepo.recordTelemetry(input);
    } catch (err) {
      console.error("[AgentTelemetryError]", err instanceof Error ? err.message : String(err));
      return null;
    }
  }

  markUndoneByReceipt(userId: string, workspaceId: string, receiptId: string): boolean {
    try {
      return this.agentRepo.markTelemetryUndoneByReceipt(userId, workspaceId, receiptId);
    } catch (err) {
      console.error("[AgentTelemetryUndoError]", err instanceof Error ? err.message : String(err));
      return false;
    }
  }

  attachReceiptToLatestSessionTelemetry(
    userId: string,
    workspaceId: string,
    sessionId: string,
    receiptId: string,
  ): boolean {
    try {
      return this.agentRepo.attachReceiptToLatestSessionTelemetry(userId, workspaceId, sessionId, receiptId);
    } catch (err) {
      console.error("[AgentTelemetryAttachError]", err instanceof Error ? err.message : String(err));
      return false;
    }
  }

  listRecent(workspaceId: string, options?: { limit?: number; sinceIso?: string }): AgentTelemetryRecord[] {
    return this.agentRepo.listTelemetry(workspaceId, options);
  }

  summarize(workspaceId: string, options?: { limit?: number; sinceIso?: string }): TelemetrySummary {
    const rows = this.agentRepo.listTelemetry(workspaceId, options);
    const totalTurns = rows.length;
    if (totalTurns === 0) {
      return {
        totalTurns: 0,
        avgLatencyMs: 0,
        avgInputTokens: 0,
        avgOutputTokens: 0,
        avgCachedTokens: 0,
        toolValidRate: 1,
        undoRate: 0,
      };
    }
    const sumLatency = rows.reduce((s, r) => s + r.totalLatencyMs, 0);
    const sumIn = rows.reduce((s, r) => s + r.inputTokens, 0);
    const sumOut = rows.reduce((s, r) => s + r.outputTokens, 0);
    const sumCached = rows.reduce((s, r) => s + r.cachedTokens, 0);
    const validCount = rows.filter((r) => r.toolValid).length;
    const receiptRows = rows.filter((r) => r.receiptId !== null);
    const undoCount = receiptRows.filter((r) => r.undoTriggered).length;

    return {
      totalTurns,
      avgLatencyMs: Math.round(sumLatency / totalTurns),
      avgInputTokens: Math.round(sumIn / totalTurns),
      avgOutputTokens: Math.round(sumOut / totalTurns),
      avgCachedTokens: Math.round(sumCached / totalTurns),
      toolValidRate: Number((validCount / totalTurns).toFixed(4)),
      undoRate: receiptRows.length > 0 ? Number((undoCount / receiptRows.length).toFixed(4)) : 0,
    };
  }
}
