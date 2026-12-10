import type { SqliteAgentRepository } from "../../infrastructure/repositories/sqlite-agent.repository.ts";
import type { AuthenticatedUserContext } from "../auth/auth.types.ts";
import type {
  SaveThinkingInput,
  ThinkingKind,
  ThinkingRecord,
  ThinkingStatus,
} from "./thinking-memory.types.ts";

export function foldVietnamese(text: string): string {
  return text
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/đ/g, "d")
    .replace(/Đ/g, "D")
    .toLowerCase();
}

export class ThinkingMemoryService {
  constructor(private readonly repo: SqliteAgentRepository) {}

  private requireWorkspaceId(user: AuthenticatedUserContext): string {
    if (!user?.isAuthenticated || !user.userId || !user.workspaceId) {
      throw new Error("THINKING_MEMORY_ACCESS_DENIED");
    }
    return user.workspaceId;
  }

  saveRecord(user: AuthenticatedUserContext, input: SaveThinkingInput): ThinkingRecord {
    const workspaceId = this.requireWorkspaceId(user);
    const impactLevel = input.impactLevel ?? (input.kind === "DECISION" ? "COMMITTED" : "SOFT");
    const status: ThinkingStatus = impactLevel === "COMMITTED" && input.provenance !== "USER_CONFIRMED"
      ? "DRAFT_INFERRED"
      : input.provenance === "USER_CONFIRMED"
        ? "CONFIRMED"
        : "DRAFT_INFERRED";

    const created = this.repo.createThinkingRecord({
      userId: user.userId,
      workspaceId,
      kind: input.kind,
      title: input.title,
      summary: input.summary,
      body: input.body,
      provenance: input.provenance ?? (impactLevel === "SOFT" ? "AI_INFERRED" : "USER_CONFIRMED"),
      status,
      impactLevel,
      revisitConditions: input.revisitConditions,
      revisitAfterDate: input.revisitAfterDate ?? null,
      sourceSessionId: input.sourceSessionId ?? null,
      links: input.links,
    });

    if (input.supersedesRecordId) {
      this.repo.updateThinkingRecord(user.userId, workspaceId, input.supersedesRecordId, {
        status: "SUPERSEDED",
        supersededById: created.id,
      });
    }

    return created;
  }

  listRecords(
    user: AuthenticatedUserContext,
    filter?: { kinds?: ThinkingKind[]; statuses?: ThinkingStatus[]; includeArchived?: boolean; limit?: number },
  ): ThinkingRecord[] {
    const workspaceId = this.requireWorkspaceId(user);
    return this.repo.listThinkingRecords(user.userId, workspaceId, filter);
  }

  getRecord(user: AuthenticatedUserContext, recordId: string): ThinkingRecord | null {
    const workspaceId = this.requireWorkspaceId(user);
    return this.repo.getThinkingRecord(user.userId, workspaceId, recordId);
  }

  confirmRecord(user: AuthenticatedUserContext, recordId: string): ThinkingRecord | null {
    const workspaceId = this.requireWorkspaceId(user);
    return this.repo.updateThinkingRecord(user.userId, workspaceId, recordId, {
      status: "CONFIRMED",
      provenance: "USER_CONFIRMED",
    });
  }

  updateRecord(
    user: AuthenticatedUserContext,
    recordId: string,
    patch: Partial<{
      title: string;
      summary: string;
      body: Record<string, unknown>;
      status: ThinkingStatus;
      revisitConditions: string[];
      revisitAfterDate: string | null;
    }>,
  ): ThinkingRecord | null {
    const workspaceId = this.requireWorkspaceId(user);
    return this.repo.updateThinkingRecord(user.userId, workspaceId, recordId, patch);
  }

  deleteRecord(user: AuthenticatedUserContext, recordId: string): boolean {
    const workspaceId = this.requireWorkspaceId(user);
    return this.repo.deleteThinkingRecord(user.userId, workspaceId, recordId);
  }

  searchRelevantContext(
    user: AuthenticatedUserContext,
    params: { query?: string; kinds?: ThinkingKind[]; today?: string; limit?: number } = {},
  ): ThinkingRecord[] {
    const workspaceId = this.requireWorkspaceId(user);
    const all = this.repo.listThinkingRecords(user.userId, workspaceId, {
      kinds: params.kinds,
      statuses: ["CONFIRMED", "DRAFT_INFERRED", "REVISIT_DUE"],
      limit: 100,
    });
    const today = params.today;
    const rawQuery = params.query?.trim() ?? "";
    const terms = rawQuery ? foldVietnamese(rawQuery).split(/\s+/).filter((t) => t.length >= 2) : [];

    const scored = all.map((r) => {
      let score = 0;
      if (r.status === "CONFIRMED") score += 3;
      if (r.kind === "USER_CONTEXT") score += 2;
      if (today && r.revisitAfterDate && r.revisitAfterDate <= today) score += 5;

      if (terms.length > 0) {
        const haystack = foldVietnamese(`${r.title} ${r.summary} ${r.revisitConditions.join(" ")}`);
        let hits = 0;
        for (const t of terms) {
          if (haystack.includes(t)) hits++;
        }
        score += hits * 4;
      } else {
        score += 1;
      }
      return { record: r, score };
    });

    const filtered = terms.length > 0 ? scored.filter((s) => s.score > 3) : scored;
    return filtered
      .sort((a, b) => b.score - a.score || b.record.updatedAt.localeCompare(a.record.updatedAt))
      .slice(0, params.limit ?? 8)
      .map((s) => s.record);
  }
}
