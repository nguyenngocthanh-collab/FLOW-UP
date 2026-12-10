import { afterAll, beforeAll, describe, expect, it } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createSqliteDatabase, type DatabaseConnection } from "../../src/infrastructure/database/sqlite.ts";
import { SqliteAgentRepository } from "../../src/infrastructure/repositories/sqlite-agent.repository.ts";
import { ThinkingMemoryService } from "../../src/modules/ai-orchestration/thinking-memory.service.ts";
import type { AuthenticatedUserContext } from "../../src/modules/auth/auth.types.ts";

describe("ThinkingMemoryService", () => {
  let dbPath: string;
  let conn: DatabaseConnection;
  let memory: ThinkingMemoryService;

  const userA: AuthenticatedUserContext = { userId: "user-a", isAuthenticated: true, workspaceId: "ws-a" };
  const userB: AuthenticatedUserContext = { userId: "user-b", isAuthenticated: true, workspaceId: "ws-b" };

  beforeAll(() => {
    dbPath = path.join(os.tmpdir(), `flow-up-memory-${Date.now()}.sqlite`);
    conn = createSqliteDatabase({ dbPath });
    const repo = new SqliteAgentRepository(conn);
    memory = new ThinkingMemoryService(repo);
  });

  afterAll(() => {
    conn?.close();
    try {
      fs.unlinkSync(dbPath);
    } catch {
      /* ignore */
    }
  });

  it("stores standalone decisions with revisit conditions, folds Vietnamese accents in search, and enforces workspace isolation", () => {
    const decision = memory.saveRecord(userA, {
      kind: "DECISION",
      title: "Hoãn mua laptop mới trong quý này",
      summary: "Máy hiện tại vẫn chạy ổn; ưu tiên giữ quỹ dự phòng 3 tháng trước.",
      impactLevel: "COMMITTED",
      revisitConditions: ["Quỹ dự phòng đạt 60 triệu", "Máy cũ hỏng nặng"],
      revisitAfterDate: "2026-12-01",
    });

    expect(decision.status).toBe("DRAFT_INFERRED");
    const confirmed = memory.confirmRecord(userA, decision.id);
    expect(confirmed?.status).toBe("CONFIRMED");
    expect(confirmed?.provenance).toBe("USER_CONFIRMED");

    // Accent-insensitive search finds it
    const hits = memory.searchRelevantContext(userA, { query: "mua laptop moi", today: "2026-12-10" });
    expect(hits.some((h) => h.id === decision.id)).toBe(true);

    // Another user/workspace cannot see it
    const otherHits = memory.searchRelevantContext(userB, { query: "laptop" });
    expect(otherHits).toHaveLength(0);
    expect(memory.getRecord(userB, decision.id)).toBeNull();
  });

  it("supports superseding an older decision while keeping linked trail", () => {
    const older = memory.saveRecord(userA, {
      kind: "ANALYSIS",
      title: "Phân tích chuyển việc",
      summary: "Chưa nên nghỉ việc trước Tết.",
      impactLevel: "SOFT",
    });
    const newer = memory.saveRecord(userA, {
      kind: "DECISION",
      title: "Chốt lộ trình nhảy việc Q2",
      summary: "Đã đủ quỹ dự phòng và có 2 offer phỏng vấn.",
      impactLevel: "COMMITTED",
      provenance: "USER_CONFIRMED",
      supersedesRecordId: older.id,
      links: [{ targetType: "THINKING_RECORD", targetId: older.id, relation: "SUPERSEDES" }],
    });

    const olderAfter = memory.getRecord(userA, older.id);
    expect(olderAfter?.status).toBe("SUPERSEDED");
    expect(olderAfter?.supersededById).toBe(newer.id);
    expect(newer.links).toHaveLength(1);
  });
});
