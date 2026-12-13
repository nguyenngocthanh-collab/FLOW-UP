import { randomUUID } from "node:crypto";
import type { DatabaseConnection } from "../database/sqlite.ts";

export interface WorkingMemoryState {
  lastCreatedGoalId?: string;
  lastCreatedProjectId?: string;
  lastCreatedMilestoneId?: string;
  lastCreatedActionId?: string;
  lastCreatedScheduleId?: string;
  recentEntities: Array<{ type: string; id: string; title: string; updatedAt: string }>;
  rollingSummary?: string;
  rollingSummaryUpdatedAt?: string;
  summarizedUpToMessageId?: string;
  summarizedMessageCount?: number;
}

export interface AgentSessionRow {
  id: string;
  userId: string;
  workspaceId: string;
  title: string | null;
  workingMemory: WorkingMemoryState;
  createdAt: string;
  updatedAt: string;
}

export interface AgentMessageRow {
  id: string;
  sessionId: string;
  role: "user" | "assistant" | "system";
  contentText: string;
  payload: unknown;
  createdAt: string;
}

export interface AgentProposalOption {
  optionId: string;
  label: string;
  rationale: string;
  impactSummary?: string;
  isRecommended?: boolean;
  operations: unknown[];
}

export interface AgentProposalRecord {
  id: string;
  sessionId: string | null;
  userId: string;
  workspaceId: string;
  kind: string;
  status: "PENDING" | "APPROVED" | "REJECTED" | "EXPIRED" | "FAILED";
  riskLevel: "LOW" | "MODERATE" | "HIGH";
  title: string | null;
  summary: string | null;
  impact: unknown;
  options: AgentProposalOption[];
  selectedOptionId: string | null;
  createdAt: string;
  updatedAt: string;
  expiresAt: string | null;
}

export interface AgentReceiptRecord {
  id: string;
  sessionId: string | null;
  proposalId: string | null;
  userId: string;
  workspaceId: string;
  summary: string;
  items: Array<{ label: string; detail?: string; success?: boolean; error?: string }>;
  undoPayload: unknown;
  revertedAt: string | null;
  createdAt: string;
}

export type ThinkingKind = "USER_CONTEXT" | "ANALYSIS" | "DECISION";
export type ThinkingProvenance = "USER_CONFIRMED" | "SYSTEM_DERIVED" | "AI_INFERRED";
export type ThinkingStatus = "DRAFT_INFERRED" | "CONFIRMED" | "REVISIT_DUE" | "SUPERSEDED" | "ARCHIVED";
export type ThinkingImpactLevel = "SOFT" | "COMMITTED";

export interface ThinkingRecordLink {
  id: string;
  recordId: string;
  targetType: "GOAL" | "PROJECT" | "MILESTONE" | "ACTION" | "SCHEDULE" | "THINKING_RECORD";
  targetId: string;
  relation: "INFORMS" | "MOTIVATES" | "CONSTRAINS" | "SUPERSEDES" | "DEFERRED_FROM" | "RELATED";
  createdAt: string;
}

export interface ThinkingRecord {
  id: string;
  userId: string;
  workspaceId: string;
  kind: ThinkingKind;
  title: string;
  summary: string;
  body: Record<string, unknown>;
  provenance: ThinkingProvenance;
  status: ThinkingStatus;
  impactLevel: ThinkingImpactLevel;
  revisitConditions: string[];
  revisitAfterDate: string | null;
  supersededById: string | null;
  sourceSessionId: string | null;
  createdAt: string;
  updatedAt: string;
  links?: ThinkingRecordLink[];
}

export interface BusyWindow {
  daysOfWeek: number[]; // 0=Sun..6=Sat
  startMinute: number;
  endMinute: number;
  label: string;
}

export interface CapacityCalibrationMeta {
  baseDailyCapacityMinutes?: number;
  lastCalibratedAt?: string;
  fatigueSignal?: "NONE" | "MILD" | "HIGH";
  reasons?: string[];
  manualAdjustmentMinutes?: number;
  durationCalibrationFactor?: number;
  durationSampleCount?: number;
}

export interface UserCapacityProfile {
  userId: string;
  workspaceId: string;
  dailyCapacityMinutes: number;
  workStartHour: number;
  workEndHour: number;
  maxContinuousMinutes: number;
  bufferMinutes: number;
  busyWindows: BusyWindow[];
  calibrationMeta: CapacityCalibrationMeta;
  updatedAt: string;
}

export type ExecutionSignalType =
  | "POSTPONED"
  | "COMPLETED_ON_TIME"
  | "COMPLETED_LATE"
  | "MISSED_DEADLINE"
  | "MILESTONE_COMPLETED"
  | "MILESTONE_MISSED"
  | "USER_LOAD_FEEDBACK";

export interface ExecutionSignal {
  id: string;
  userId: string;
  workspaceId: string;
  actionId: string | null;
  goalId: string | null;
  signalType: ExecutionSignalType;
  metadata: Record<string, unknown>;
  createdAt: string;
}

export interface AgentTelemetryToolCall {
  name: string;
  durationMs: number;
  cached?: boolean;
  ok: boolean;
}

export interface AgentTelemetryRecord {
  id: string;
  requestId: string;
  sessionId: string | null;
  userId: string;
  workspaceId: string;
  receiptId: string | null;
  route: string;
  model: string;
  thinkingBudget: number;
  ttftMs: number | null;
  totalLatencyMs: number;
  inputTokens: number;
  outputTokens: number;
  cachedTokens: number;
  stepCount: number;
  toolCalls: AgentTelemetryToolCall[];
  toolValid: boolean;
  escalated: boolean;
  undoTriggered: boolean;
  status: string;
  createdAt: string;
}

function parseJsonSafe<T>(raw: string | null | undefined, fallback: T): T {
  if (!raw) return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

export class SqliteAgentRepository {
  constructor(private readonly connection: DatabaseConnection) {}

  // --- Sessions & Messages ---

  createSession(userId: string, workspaceId: string, title?: string | null, sessionId?: string): AgentSessionRow {
    const id = sessionId?.trim() || randomUUID();
    const now = new Date().toISOString();
    const workingMemory: WorkingMemoryState = { recentEntities: [] };
    this.connection.db
      .prepare(
        `INSERT INTO agent_sessions (id, user_id, workspace_id, title, working_memory_json, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(id, userId, workspaceId, title ?? null, JSON.stringify(workingMemory), now, now);
    return { id, userId, workspaceId, title: title ?? null, workingMemory, createdAt: now, updatedAt: now };
  }

  getSession(userId: string, workspaceId: string, sessionId: string): AgentSessionRow | null {
    const row = this.connection.db
      .prepare(
        `SELECT id, user_id, workspace_id, title, working_memory_json, created_at, updated_at
         FROM agent_sessions WHERE id = ? AND user_id = ? AND workspace_id = ?`,
      )
      .get(sessionId, userId, workspaceId) as
      | {
          id: string;
          user_id: string;
          workspace_id: string;
          title: string | null;
          working_memory_json: string;
          created_at: string;
          updated_at: string;
        }
      | undefined;
    if (!row) return null;
    const wm = parseJsonSafe<WorkingMemoryState>(row.working_memory_json, { recentEntities: [] });
    if (!Array.isArray(wm.recentEntities)) wm.recentEntities = [];
    return {
      id: row.id,
      userId: row.user_id,
      workspaceId: row.workspace_id,
      title: row.title,
      workingMemory: wm,
      createdAt: row.created_at,
      updatedAt: row.updated_at,
    };
  }

  getOrCreateSession(userId: string, workspaceId: string, sessionId?: string, title?: string | null): AgentSessionRow {
    if (sessionId) {
      const existing = this.getSession(userId, workspaceId, sessionId);
      if (existing) return existing;
    }
    return this.createSession(userId, workspaceId, title, sessionId);
  }

  listSessions(userId: string, workspaceId: string, limit = 15): AgentSessionRow[] {
    const rows = this.connection.db
      .prepare(
        `SELECT id, user_id, workspace_id, title, working_memory_json, created_at, updated_at
         FROM agent_sessions WHERE user_id = ? AND workspace_id = ?
         ORDER BY updated_at DESC LIMIT ?`,
      )
      .all(userId, workspaceId, limit) as Array<{
      id: string;
      user_id: string;
      workspace_id: string;
      title: string | null;
      working_memory_json: string;
      created_at: string;
      updated_at: string;
    }>;
    return rows.map((row) => {
      const wm = parseJsonSafe<WorkingMemoryState>(row.working_memory_json, { recentEntities: [] });
      if (!Array.isArray(wm.recentEntities)) wm.recentEntities = [];
      return {
        id: row.id,
        userId: row.user_id,
        workspaceId: row.workspace_id,
        title: row.title,
        workingMemory: wm,
        createdAt: row.created_at,
        updatedAt: row.updated_at,
      };
    });
  }

  updateSessionMeta(
    userId: string,
    workspaceId: string,
    sessionId: string,
    patch: { title?: string | null; workingMemory?: WorkingMemoryState },
  ): void {
    const now = new Date().toISOString();
    const current = this.getSession(userId, workspaceId, sessionId);
    if (!current) return;
    const nextTitle = patch.title !== undefined ? patch.title : current.title;
    const nextWm = patch.workingMemory ?? current.workingMemory;
    this.connection.db
      .prepare(
        `UPDATE agent_sessions SET title = ?, working_memory_json = ?, updated_at = ?
         WHERE id = ? AND user_id = ? AND workspace_id = ?`,
      )
      .run(nextTitle, JSON.stringify(nextWm), now, sessionId, userId, workspaceId);
  }

  updateRollingSummary(
    userId: string,
    workspaceId: string,
    sessionId: string,
    patch: {
      rollingSummary: string;
      summarizedUpToMessageId: string;
      summarizedMessageCount: number;
    },
  ): void {
    const now = new Date().toISOString();
    const current = this.getSession(userId, workspaceId, sessionId);
    if (!current) return;
    const nextWm: WorkingMemoryState = {
      ...current.workingMemory,
      rollingSummary: patch.rollingSummary,
      rollingSummaryUpdatedAt: now,
      summarizedUpToMessageId: patch.summarizedUpToMessageId,
      summarizedMessageCount: patch.summarizedMessageCount,
    };
    this.connection.db
      .prepare(
        `UPDATE agent_sessions SET working_memory_json = ?, updated_at = ?
         WHERE id = ? AND user_id = ? AND workspace_id = ?`,
      )
      .run(JSON.stringify(nextWm), now, sessionId, userId, workspaceId);
  }

  appendMessage(
    sessionId: string,
    role: "user" | "assistant" | "system",
    contentText: string,
    payload?: unknown,
  ): AgentMessageRow {
    const id = randomUUID();
    const now = new Date().toISOString();
    const payloadJson = payload !== undefined ? JSON.stringify(payload) : null;
    this.connection.db
      .prepare(
        `INSERT INTO agent_messages (id, session_id, role, content_text, payload_json, created_at)
         VALUES (?, ?, ?, ?, ?, ?)`,
      )
      .run(id, sessionId, role, contentText, payloadJson, now);
    this.connection.db
      .prepare(`UPDATE agent_sessions SET updated_at = ? WHERE id = ?`)
      .run(now, sessionId);
    return { id, sessionId, role, contentText, payload: payload ?? null, createdAt: now };
  }

  listMessages(sessionId: string, limit = 30): AgentMessageRow[] {
    const rows = this.connection.db
      .prepare(
        `SELECT id, session_id, role, content_text, payload_json, created_at
         FROM (
           SELECT id, session_id, role, content_text, payload_json, created_at, rowid AS _rid
           FROM agent_messages WHERE session_id = ?
           ORDER BY created_at DESC, rowid DESC LIMIT ?
         ) ORDER BY created_at ASC, _rid ASC`,
      )
      .all(sessionId, limit) as Array<{
      id: string;
      session_id: string;
      role: "user" | "assistant" | "system";
      content_text: string;
      payload_json: string | null;
      created_at: string;
    }>;
    return rows.map((r) => ({
      id: r.id,
      sessionId: r.session_id,
      role: r.role,
      contentText: r.content_text,
      payload: parseJsonSafe<unknown>(r.payload_json, null),
      createdAt: r.created_at,
    }));
  }

  listAllMessages(sessionId: string, limit = 200): AgentMessageRow[] {
    const rows = this.connection.db
      .prepare(
        `SELECT id, session_id, role, content_text, payload_json, created_at
         FROM agent_messages WHERE session_id = ?
         ORDER BY created_at ASC, rowid ASC LIMIT ?`,
      )
      .all(sessionId, limit) as Array<{
      id: string;
      session_id: string;
      role: "user" | "assistant" | "system";
      content_text: string;
      payload_json: string | null;
      created_at: string;
    }>;
    return rows.map((r) => ({
      id: r.id,
      sessionId: r.session_id,
      role: r.role,
      contentText: r.content_text,
      payload: parseJsonSafe<unknown>(r.payload_json, null),
      createdAt: r.created_at,
    }));
  }

  // --- Server-Owned Proposals ---

  createProposal(input: {
    sessionId?: string | null;
    userId: string;
    workspaceId: string;
    kind: string;
    riskLevel: "LOW" | "MODERATE" | "HIGH";
    title?: string | null;
    summary?: string | null;
    impact?: unknown;
    options: AgentProposalOption[];
    expiresAt?: string | null;
  }): AgentProposalRecord {
    const id = randomUUID();
    const now = new Date().toISOString();
    this.connection.db
      .prepare(
        `INSERT INTO agent_proposals (
          id, session_id, user_id, workspace_id, kind, status, risk_level,
          title, summary, impact_json, options_json, selected_option_id,
          created_at, updated_at, expires_at
        ) VALUES (?, ?, ?, ?, ?, 'PENDING', ?, ?, ?, ?, ?, NULL, ?, ?, ?)`,
      )
      .run(
        id,
        input.sessionId ?? null,
        input.userId,
        input.workspaceId,
        input.kind,
        input.riskLevel,
        input.title ?? null,
        input.summary ?? null,
        input.impact !== undefined ? JSON.stringify(input.impact) : null,
        JSON.stringify(input.options),
        now,
        now,
        input.expiresAt ?? null,
      );
    return {
      id,
      sessionId: input.sessionId ?? null,
      userId: input.userId,
      workspaceId: input.workspaceId,
      kind: input.kind,
      status: "PENDING",
      riskLevel: input.riskLevel,
      title: input.title ?? null,
      summary: input.summary ?? null,
      impact: input.impact ?? null,
      options: input.options,
      selectedOptionId: null,
      createdAt: now,
      updatedAt: now,
      expiresAt: input.expiresAt ?? null,
    };
  }

  getProposal(userId: string, workspaceId: string, proposalId: string): AgentProposalRecord | null {
    const row = this.connection.db
      .prepare(
        `SELECT * FROM agent_proposals WHERE id = ? AND user_id = ? AND workspace_id = ?`,
      )
      .get(proposalId, userId, workspaceId) as
      | {
          id: string;
          session_id: string | null;
          user_id: string;
          workspace_id: string;
          kind: string;
          status: AgentProposalRecord["status"];
          risk_level: AgentProposalRecord["riskLevel"];
          title: string | null;
          summary: string | null;
          impact_json: string | null;
          options_json: string;
          selected_option_id: string | null;
          created_at: string;
          updated_at: string;
          expires_at: string | null;
        }
      | undefined;
    if (!row) return null;
    return {
      id: row.id,
      sessionId: row.session_id,
      userId: row.user_id,
      workspaceId: row.workspace_id,
      kind: row.kind,
      status: row.status,
      riskLevel: row.risk_level,
      title: row.title,
      summary: row.summary,
      impact: parseJsonSafe<unknown>(row.impact_json, null),
      options: parseJsonSafe<AgentProposalOption[]>(row.options_json, []),
      selectedOptionId: row.selected_option_id,
      createdAt: row.created_at,
      updatedAt: row.updated_at,
      expiresAt: row.expires_at,
    };
  }

  updateProposalStatus(
    userId: string,
    workspaceId: string,
    proposalId: string,
    status: AgentProposalRecord["status"],
    selectedOptionId?: string | null,
  ): AgentProposalRecord | null {
    const now = new Date().toISOString();
    this.connection.db
      .prepare(
        `UPDATE agent_proposals SET status = ?, selected_option_id = COALESCE(?, selected_option_id), updated_at = ?
         WHERE id = ? AND user_id = ? AND workspace_id = ?`,
      )
      .run(status, selectedOptionId ?? null, now, proposalId, userId, workspaceId);
    return this.getProposal(userId, workspaceId, proposalId);
  }

  // --- Execution Receipts ---

  createReceipt(input: {
    sessionId?: string | null;
    proposalId?: string | null;
    userId: string;
    workspaceId: string;
    summary: string;
    items: Array<{ label: string; detail?: string; success?: boolean; error?: string }>;
    undoPayload: unknown;
  }): AgentReceiptRecord {
    const id = randomUUID();
    const now = new Date().toISOString();
    this.connection.db
      .prepare(
        `INSERT INTO agent_execution_receipts (
          id, session_id, proposal_id, user_id, workspace_id, summary,
          items_json, undo_payload_json, reverted_at, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, NULL, ?)`,
      )
      .run(
        id,
        input.sessionId ?? null,
        input.proposalId ?? null,
        input.userId,
        input.workspaceId,
        input.summary,
        JSON.stringify(input.items),
        JSON.stringify(input.undoPayload),
        now,
      );
    return {
      id,
      sessionId: input.sessionId ?? null,
      proposalId: input.proposalId ?? null,
      userId: input.userId,
      workspaceId: input.workspaceId,
      summary: input.summary,
      items: input.items,
      undoPayload: input.undoPayload,
      revertedAt: null,
      createdAt: now,
    };
  }

  getReceipt(userId: string, workspaceId: string, receiptId: string): AgentReceiptRecord | null {
    const row = this.connection.db
      .prepare(
        `SELECT * FROM agent_execution_receipts WHERE id = ? AND user_id = ? AND workspace_id = ?`,
      )
      .get(receiptId, userId, workspaceId) as
      | {
          id: string;
          session_id: string | null;
          proposal_id: string | null;
          user_id: string;
          workspace_id: string;
          summary: string;
          items_json: string;
          undo_payload_json: string;
          reverted_at: string | null;
          created_at: string;
        }
      | undefined;
    if (!row) return null;
    return {
      id: row.id,
      sessionId: row.session_id,
      proposalId: row.proposal_id,
      userId: row.user_id,
      workspaceId: row.workspace_id,
      summary: row.summary,
      items: parseJsonSafe(row.items_json, []),
      undoPayload: parseJsonSafe(row.undo_payload_json, {}),
      revertedAt: row.reverted_at,
      createdAt: row.created_at,
    };
  }

  markReceiptReverted(userId: string, workspaceId: string, receiptId: string): boolean {
    const now = new Date().toISOString();
    const res = this.connection.db
      .prepare(
        `UPDATE agent_execution_receipts SET reverted_at = ?
         WHERE id = ? AND user_id = ? AND workspace_id = ? AND reverted_at IS NULL`,
      )
      .run(now, receiptId, userId, workspaceId);
    return Number(res.changes) > 0;
  }

  // --- Thinking & Decision Memory ---

  createThinkingRecord(input: {
    userId: string;
    workspaceId: string;
    kind: ThinkingKind;
    title: string;
    summary: string;
    body?: Record<string, unknown>;
    provenance: ThinkingProvenance;
    status: ThinkingStatus;
    impactLevel: ThinkingImpactLevel;
    revisitConditions?: string[];
    revisitAfterDate?: string | null;
    supersededById?: string | null;
    sourceSessionId?: string | null;
    links?: Array<{
      targetType: ThinkingRecordLink["targetType"];
      targetId: string;
      relation: ThinkingRecordLink["relation"];
    }>;
  }): ThinkingRecord {
    const id = randomUUID();
    const now = new Date().toISOString();
    this.connection.db
      .prepare(
        `INSERT INTO agent_thinking_records (
          id, user_id, workspace_id, kind, title, summary, body_json,
          provenance, status, impact_level, revisit_conditions_json, revisit_after_date,
          superseded_by_id, source_session_id, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        id,
        input.userId,
        input.workspaceId,
        input.kind,
        input.title.trim(),
        input.summary.trim(),
        JSON.stringify(input.body ?? {}),
        input.provenance,
        input.status,
        input.impactLevel,
        JSON.stringify(input.revisitConditions ?? []),
        input.revisitAfterDate ?? null,
        input.supersededById ?? null,
        input.sourceSessionId ?? null,
        now,
        now,
      );

    const links: ThinkingRecordLink[] = [];
    for (const l of input.links ?? []) {
      const linkId = randomUUID();
      this.connection.db
        .prepare(
          `INSERT INTO agent_record_links (id, record_id, target_type, target_id, relation, created_at)
           VALUES (?, ?, ?, ?, ?, ?)`,
        )
        .run(linkId, id, l.targetType, l.targetId, l.relation, now);
      links.push({ id: linkId, recordId: id, ...l, createdAt: now });
    }

    return {
      id,
      userId: input.userId,
      workspaceId: input.workspaceId,
      kind: input.kind,
      title: input.title.trim(),
      summary: input.summary.trim(),
      body: input.body ?? {},
      provenance: input.provenance,
      status: input.status,
      impactLevel: input.impactLevel,
      revisitConditions: input.revisitConditions ?? [],
      revisitAfterDate: input.revisitAfterDate ?? null,
      supersededById: input.supersededById ?? null,
      sourceSessionId: input.sourceSessionId ?? null,
      createdAt: now,
      updatedAt: now,
      links,
    };
  }

  private mapThinkingRow(row: {
    id: string;
    user_id: string;
    workspace_id: string;
    kind: ThinkingKind;
    title: string;
    summary: string;
    body_json: string;
    provenance: ThinkingProvenance;
    status: ThinkingStatus;
    impact_level: ThinkingImpactLevel;
    revisit_conditions_json: string;
    revisit_after_date: string | null;
    superseded_by_id: string | null;
    source_session_id: string | null;
    created_at: string;
    updated_at: string;
  }): ThinkingRecord {
    return {
      id: row.id,
      userId: row.user_id,
      workspaceId: row.workspace_id,
      kind: row.kind,
      title: row.title,
      summary: row.summary,
      body: parseJsonSafe<Record<string, unknown>>(row.body_json, {}),
      provenance: row.provenance,
      status: row.status,
      impactLevel: row.impact_level,
      revisitConditions: parseJsonSafe<string[]>(row.revisit_conditions_json, []),
      revisitAfterDate: row.revisit_after_date,
      supersededById: row.superseded_by_id,
      sourceSessionId: row.source_session_id,
      createdAt: row.created_at,
      updatedAt: row.updated_at,
    };
  }

  getThinkingRecord(userId: string, workspaceId: string, recordId: string): ThinkingRecord | null {
    const row = this.connection.db
      .prepare(
        `SELECT * FROM agent_thinking_records WHERE id = ? AND user_id = ? AND workspace_id = ?`,
      )
      .get(recordId, userId, workspaceId) as Parameters<SqliteAgentRepository["mapThinkingRow"]>[0] | undefined;
    if (!row) return null;
    const links = this.listLinksForRecords([row.id]).get(row.id) ?? [];
    return { ...this.mapThinkingRow(row), links };
  }

  listLinksForRecords(recordIds: string[]): Map<string, ThinkingRecordLink[]> {
    const map = new Map<string, ThinkingRecordLink[]>();
    if (!recordIds.length) return map;
    const placeholders = recordIds.map(() => "?").join(", ");
    const rows = this.connection.db
      .prepare(`SELECT * FROM agent_record_links WHERE record_id IN (${placeholders}) ORDER BY created_at ASC`)
      .all(...recordIds) as Array<{
      id: string;
      record_id: string;
      target_type: ThinkingRecordLink["targetType"];
      target_id: string;
      relation: ThinkingRecordLink["relation"];
      created_at: string;
    }>;
    for (const r of rows) {
      const list = map.get(r.record_id) ?? [];
      list.push({
        id: r.id,
        recordId: r.record_id,
        targetType: r.target_type,
        targetId: r.target_id,
        relation: r.relation,
        createdAt: r.created_at,
      });
      map.set(r.record_id, list);
    }
    return map;
  }

  listThinkingRecords(
    userId: string,
    workspaceId: string,
    filter?: { kinds?: ThinkingKind[]; statuses?: ThinkingStatus[]; includeArchived?: boolean; limit?: number },
  ): ThinkingRecord[] {
    let sql = `SELECT * FROM agent_thinking_records WHERE user_id = ? AND workspace_id = ?`;
    const params: (string | number)[] = [userId, workspaceId];
    if (filter?.kinds?.length) {
      sql += ` AND kind IN (${filter.kinds.map(() => "?").join(", ")})`;
      params.push(...filter.kinds);
    }
    if (filter?.statuses?.length) {
      sql += ` AND status IN (${filter.statuses.map(() => "?").join(", ")})`;
      params.push(...filter.statuses);
    } else if (!filter?.includeArchived) {
      sql += ` AND status != 'ARCHIVED'`;
    }
    sql += ` ORDER BY updated_at DESC LIMIT ?`;
    params.push(filter?.limit ?? 100);
    const rows = this.connection.db.prepare(sql).all(...params) as Array<
      Parameters<SqliteAgentRepository["mapThinkingRow"]>[0]
    >;
    const linkMap = this.listLinksForRecords(rows.map((r) => r.id));
    return rows.map((r) => ({ ...this.mapThinkingRow(r), links: linkMap.get(r.id) ?? [] }));
  }

  updateThinkingRecord(
    userId: string,
    workspaceId: string,
    recordId: string,
    patch: Partial<{
      title: string;
      summary: string;
      body: Record<string, unknown>;
      provenance: ThinkingProvenance;
      status: ThinkingStatus;
      impactLevel: ThinkingImpactLevel;
      revisitConditions: string[];
      revisitAfterDate: string | null;
      supersededById: string | null;
    }>,
  ): ThinkingRecord | null {
    const existing = this.getThinkingRecord(userId, workspaceId, recordId);
    if (!existing) return null;
    const now = new Date().toISOString();
    const nextTitle = patch.title !== undefined ? patch.title.trim() : existing.title;
    const nextSummary = patch.summary !== undefined ? patch.summary.trim() : existing.summary;
    const nextBody = patch.body !== undefined ? patch.body : existing.body;
    const nextProvenance = patch.provenance ?? existing.provenance;
    const nextStatus = patch.status ?? existing.status;
    const nextImpact = patch.impactLevel ?? existing.impactLevel;
    const nextConds = patch.revisitConditions ?? existing.revisitConditions;
    const nextRevisitDate = patch.revisitAfterDate !== undefined ? patch.revisitAfterDate : existing.revisitAfterDate;
    const nextSuperseded = patch.supersededById !== undefined ? patch.supersededById : existing.supersededById;

    this.connection.db
      .prepare(
        `UPDATE agent_thinking_records
         SET title = ?, summary = ?, body_json = ?, provenance = ?, status = ?,
             impact_level = ?, revisit_conditions_json = ?, revisit_after_date = ?,
             superseded_by_id = ?, updated_at = ?
         WHERE id = ? AND user_id = ? AND workspace_id = ?`,
      )
      .run(
        nextTitle,
        nextSummary,
        JSON.stringify(nextBody),
        nextProvenance,
        nextStatus,
        nextImpact,
        JSON.stringify(nextConds),
        nextRevisitDate,
        nextSuperseded,
        now,
        recordId,
        userId,
        workspaceId,
      );
    return this.getThinkingRecord(userId, workspaceId, recordId);
  }

  deleteThinkingRecord(userId: string, workspaceId: string, recordId: string): boolean {
    const res = this.connection.db
      .prepare(`DELETE FROM agent_thinking_records WHERE id = ? AND user_id = ? AND workspace_id = ?`)
      .run(recordId, userId, workspaceId);
    return Number(res.changes) > 0;
  }

  // --- Capacity Profiles & Execution Signals ---

  getCapacityProfile(userId: string, workspaceId: string): UserCapacityProfile | null {
    const row = this.connection.db
      .prepare(`SELECT * FROM user_capacity_profiles WHERE user_id = ? AND workspace_id = ?`)
      .get(userId, workspaceId) as
      | {
          user_id: string;
          workspace_id: string;
          daily_capacity_minutes: number;
          work_start_hour: number;
          work_end_hour: number;
          max_continuous_minutes: number;
          buffer_minutes: number;
          busy_windows_json: string;
          calibration_meta_json: string;
          updated_at: string;
        }
      | undefined;
    if (!row) return null;
    return {
      userId: row.user_id,
      workspaceId: row.workspace_id,
      dailyCapacityMinutes: row.daily_capacity_minutes,
      workStartHour: row.work_start_hour,
      workEndHour: row.work_end_hour,
      maxContinuousMinutes: row.max_continuous_minutes,
      bufferMinutes: row.buffer_minutes,
      busyWindows: parseJsonSafe<BusyWindow[]>(row.busy_windows_json, []),
      calibrationMeta: parseJsonSafe<CapacityCalibrationMeta>(row.calibration_meta_json, {}),
      updatedAt: row.updated_at,
    };
  }

  upsertCapacityProfile(profile: Omit<UserCapacityProfile, "updatedAt">): UserCapacityProfile {
    const now = new Date().toISOString();
    this.connection.db
      .prepare(
        `INSERT INTO user_capacity_profiles (
          user_id, workspace_id, daily_capacity_minutes, work_start_hour, work_end_hour,
          max_continuous_minutes, buffer_minutes, busy_windows_json, calibration_meta_json, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(user_id, workspace_id) DO UPDATE SET
          daily_capacity_minutes = excluded.daily_capacity_minutes,
          work_start_hour = excluded.work_start_hour,
          work_end_hour = excluded.work_end_hour,
          max_continuous_minutes = excluded.max_continuous_minutes,
          buffer_minutes = excluded.buffer_minutes,
          busy_windows_json = excluded.busy_windows_json,
          calibration_meta_json = excluded.calibration_meta_json,
          updated_at = excluded.updated_at`,
      )
      .run(
        profile.userId,
        profile.workspaceId,
        profile.dailyCapacityMinutes,
        profile.workStartHour,
        profile.workEndHour,
        profile.maxContinuousMinutes,
        profile.bufferMinutes,
        JSON.stringify(profile.busyWindows),
        JSON.stringify(profile.calibrationMeta),
        now,
      );
    return { ...profile, updatedAt: now };
  }

  recordSignal(input: {
    userId: string;
    workspaceId: string;
    actionId?: string | null;
    goalId?: string | null;
    signalType: ExecutionSignalType;
    metadata?: Record<string, unknown>;
    createdAt?: string;
  }): ExecutionSignal {
    const id = randomUUID();
    const createdAt = input.createdAt ?? new Date().toISOString();
    this.connection.db
      .prepare(
        `INSERT INTO execution_signals (
          id, user_id, workspace_id, action_id, goal_id, signal_type, metadata_json, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        id,
        input.userId,
        input.workspaceId,
        input.actionId ?? null,
        input.goalId ?? null,
        input.signalType,
        JSON.stringify(input.metadata ?? {}),
        createdAt,
      );
    return {
      id,
      userId: input.userId,
      workspaceId: input.workspaceId,
      actionId: input.actionId ?? null,
      goalId: input.goalId ?? null,
      signalType: input.signalType,
      metadata: input.metadata ?? {},
      createdAt,
    };
  }

  listSignalsSince(userId: string, workspaceId: string, sinceIso: string): ExecutionSignal[] {
    const rows = this.connection.db
      .prepare(
        `SELECT * FROM execution_signals
         WHERE user_id = ? AND workspace_id = ? AND created_at >= ?
         ORDER BY created_at DESC`,
      )
      .all(userId, workspaceId, sinceIso) as Array<{
      id: string;
      user_id: string;
      workspace_id: string;
      action_id: string | null;
      goal_id: string | null;
      signal_type: ExecutionSignalType;
      metadata_json: string;
      created_at: string;
    }>;
    return rows.map((r) => ({
      id: r.id,
      userId: r.user_id,
      workspaceId: r.workspace_id,
      actionId: r.action_id,
      goalId: r.goal_id,
      signalType: r.signal_type,
      metadata: parseJsonSafe<Record<string, unknown>>(r.metadata_json, {}),
      createdAt: r.created_at,
    }));
  }

  // --- Agent Telemetry ---

  private mapTelemetryRow(row: {
    id: string;
    request_id: string;
    session_id: string | null;
    user_id: string;
    workspace_id: string;
    receipt_id: string | null;
    route: string;
    model: string;
    thinking_budget: number;
    ttft_ms: number | null;
    total_latency_ms: number;
    input_tokens: number;
    output_tokens: number;
    cached_tokens: number;
    step_count: number;
    tool_calls_json: string;
    tool_valid: number;
    escalated: number;
    undo_triggered: number;
    status: string;
    created_at: string;
  }): AgentTelemetryRecord {
    return {
      id: row.id,
      requestId: row.request_id,
      sessionId: row.session_id,
      userId: row.user_id,
      workspaceId: row.workspace_id,
      receiptId: row.receipt_id,
      route: row.route,
      model: row.model,
      thinkingBudget: row.thinking_budget,
      ttftMs: row.ttft_ms,
      totalLatencyMs: row.total_latency_ms,
      inputTokens: row.input_tokens,
      outputTokens: row.output_tokens,
      cachedTokens: row.cached_tokens,
      stepCount: row.step_count,
      toolCalls: parseJsonSafe<AgentTelemetryToolCall[]>(row.tool_calls_json, []),
      toolValid: row.tool_valid === 1,
      escalated: row.escalated === 1,
      undoTriggered: row.undo_triggered === 1,
      status: row.status,
      createdAt: row.created_at,
    };
  }

  recordTelemetry(input: {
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
    createdAt?: string;
  }): AgentTelemetryRecord {
    const id = randomUUID();
    const createdAt = input.createdAt ?? new Date().toISOString();
    const thinkingBudget = input.thinkingBudget ?? 0;
    const ttftMs = input.ttftMs ?? null;
    const totalLatencyMs = Math.max(0, Math.round(input.totalLatencyMs));
    const inputTokens = Math.max(0, Math.round(input.inputTokens ?? 0));
    const outputTokens = Math.max(0, Math.round(input.outputTokens ?? 0));
    const cachedTokens = Math.max(0, Math.round(input.cachedTokens ?? 0));
    const stepCount = Math.max(0, Math.round(input.stepCount ?? 0));
    const toolCalls = input.toolCalls ?? [];
    const toolValid = input.toolValid !== false;
    const escalated = Boolean(input.escalated);
    const undoTriggered = Boolean(input.undoTriggered);

    this.connection.db
      .prepare(
        `INSERT INTO agent_telemetry (
          id, request_id, session_id, user_id, workspace_id, receipt_id, route, model,
          thinking_budget, ttft_ms, total_latency_ms, input_tokens, output_tokens, cached_tokens,
          step_count, tool_calls_json, tool_valid, escalated, undo_triggered, status, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        id,
        input.requestId,
        input.sessionId ?? null,
        input.userId,
        input.workspaceId,
        input.receiptId ?? null,
        input.route,
        input.model,
        thinkingBudget,
        ttftMs,
        totalLatencyMs,
        inputTokens,
        outputTokens,
        cachedTokens,
        stepCount,
        JSON.stringify(toolCalls),
        toolValid ? 1 : 0,
        escalated ? 1 : 0,
        undoTriggered ? 1 : 0,
        input.status,
        createdAt,
      );

    return {
      id,
      requestId: input.requestId,
      sessionId: input.sessionId ?? null,
      userId: input.userId,
      workspaceId: input.workspaceId,
      receiptId: input.receiptId ?? null,
      route: input.route,
      model: input.model,
      thinkingBudget,
      ttftMs,
      totalLatencyMs,
      inputTokens,
      outputTokens,
      cachedTokens,
      stepCount,
      toolCalls,
      toolValid,
      escalated,
      undoTriggered,
      status: input.status,
      createdAt,
    };
  }

  markTelemetryUndoneByReceipt(userId: string, workspaceId: string, receiptId: string): boolean {
    const res = this.connection.db
      .prepare(
        `UPDATE agent_telemetry SET undo_triggered = 1
         WHERE receipt_id = ? AND user_id = ? AND workspace_id = ?`,
      )
      .run(receiptId, userId, workspaceId);
    return Number(res.changes) > 0;
  }

  attachReceiptToLatestSessionTelemetry(
    userId: string,
    workspaceId: string,
    sessionId: string,
    receiptId: string,
  ): boolean {
    const latest = this.connection.db
      .prepare(
        `SELECT id FROM agent_telemetry
         WHERE user_id = ? AND workspace_id = ? AND session_id = ?
           AND status = 'NEEDS_CONFIRMATION' AND receipt_id IS NULL
         ORDER BY created_at DESC LIMIT 1`,
      )
      .get(userId, workspaceId, sessionId) as { id: string } | undefined;
    if (!latest) return false;
    const res = this.connection.db
      .prepare(`UPDATE agent_telemetry SET receipt_id = ? WHERE id = ?`)
      .run(receiptId, latest.id);
    return Number(res.changes) > 0;
  }

  listTelemetry(
    workspaceId: string,
    options?: { limit?: number; sinceIso?: string },
  ): AgentTelemetryRecord[] {
    let sql = `SELECT * FROM agent_telemetry WHERE workspace_id = ?`;
    const params: Array<string | number> = [workspaceId];
    if (options?.sinceIso) {
      sql += ` AND created_at >= ?`;
      params.push(options.sinceIso);
    }
    sql += ` ORDER BY created_at DESC LIMIT ?`;
    params.push(options?.limit ?? 100);
    const rows = this.connection.db.prepare(sql).all(...params) as Array<
      Parameters<SqliteAgentRepository["mapTelemetryRow"]>[0]
    >;
    return rows.map((r) => this.mapTelemetryRow(r));
  }

  getTelemetryByRequestId(requestId: string): AgentTelemetryRecord | null {
    const row = this.connection.db
      .prepare(`SELECT * FROM agent_telemetry WHERE request_id = ? ORDER BY created_at DESC LIMIT 1`)
      .get(requestId) as Parameters<SqliteAgentRepository["mapTelemetryRow"]>[0] | undefined;
    return row ? this.mapTelemetryRow(row) : null;
  }
}
