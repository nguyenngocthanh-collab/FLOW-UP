import { afterAll, beforeAll, describe, expect, it } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createSqliteDatabase, type DatabaseConnection } from "../../src/infrastructure/database/sqlite.ts";
import { SqliteAgentRepository } from "../../src/infrastructure/repositories/sqlite-agent.repository.ts";
import { SqliteActionRepository } from "../../src/infrastructure/repositories/sqlite-action.repository.ts";
import { ExecutionSignalsService } from "../../src/modules/planning/execution-signals.service.ts";
import { AdaptiveCapacityEngine, HUMAN_BASELINE_CAPACITY } from "../../src/modules/planning/adaptive-capacity.ts";
import {
  formatDateInTimezone,
  localDateTimeToISO,
  minuteOfDayInTimezone,
} from "../../src/modules/planning/timezone-utils.ts";

describe("Timezone Utils & AdaptiveCapacityEngine", () => {
  let dbPath: string;
  let conn: DatabaseConnection;
  let agentRepo: SqliteAgentRepository;
  let actionRepo: SqliteActionRepository;
  let signals: ExecutionSignalsService;
  let capacity: AdaptiveCapacityEngine;

  beforeAll(() => {
    dbPath = path.join(os.tmpdir(), `flow-up-capacity-${Date.now()}.sqlite`);
    conn = createSqliteDatabase({ dbPath });
    agentRepo = new SqliteAgentRepository(conn);
    actionRepo = new SqliteActionRepository(conn);
    signals = new ExecutionSignalsService(agentRepo, actionRepo);
    capacity = new AdaptiveCapacityEngine(agentRepo, signals);
  });

  afterAll(() => {
    conn?.close();
    try {
      fs.unlinkSync(dbPath);
    } catch {
      /* ignore */
    }
  });

  it("handles Asia/Ho_Chi_Minh 00:30 accurately regardless of host UTC timezone", () => {
    // 2026-12-10 00:30 +07:00 == 2026-12-09T17:30:00.000Z
    const iso = localDateTimeToISO("2026-12-10", 0, 30, "Asia/Ho_Chi_Minh");
    expect(iso).toBe("2026-12-09T17:30:00.000Z");
    expect(formatDateInTimezone(new Date(iso), "Asia/Ho_Chi_Minh")).toBe("2026-12-10");
    expect(minuteOfDayInTimezone(iso, "Asia/Ho_Chi_Minh")).toBe(30);
  });

  it("starts from human baseline and calibrates downward on implicit repeated postpones", async () => {
    const userId = "u-cap-1";
    const wsId = "ws-cap-1";
    const base = await capacity.calibrate({ userId, workspaceId: wsId, actions: [], lang: "vi" });
    expect(base.dailyCapacityMinutes).toBe(HUMAN_BASELINE_CAPACITY.dailyCapacityMinutes);
    expect(base.fatigueSignal).toBe("NONE");

    // Emit implicit repeated postpones + direct feedback
    signals.record({ userId, workspaceId: wsId, actionId: "a1", signalType: "POSTPONED" });
    signals.record({ userId, workspaceId: wsId, actionId: "a1", signalType: "POSTPONED" });
    signals.record({ userId, workspaceId: wsId, actionId: "a2", signalType: "POSTPONED" });

    const calibrated = await capacity.calibrate({ userId, workspaceId: wsId, actions: [], lang: "vi" });
    expect(calibrated.fatigueSignal).not.toBe("NONE");
    expect(calibrated.dailyCapacityMinutes).toBeLessThan(HUMAN_BASELINE_CAPACITY.dailyCapacityMinutes);
    expect(calibrated.calibrationReasons.some((r) => r.includes("dời lịch"))).toBe(true);
  });

  it("calibrates upward gradually on sustained surplus completion without postpones", async () => {
    const userId = "u-cap-2";
    const wsId = "ws-cap-2";
    const nowIso = new Date().toISOString();
    const fakeActions = ["1", "2", "3", "4"].map((i) => ({
      id: `act-${i}`,
      workspaceId: wsId,
      projectId: null,
      goalId: null,
      title: `Task ${i}`,
      description: null,
      status: "COMPLETED" as const,
      priority: "MEDIUM" as const,
      dueDate: "2026-12-10",
      scheduledDate: "2026-12-10",
      estimatedDurationMinutes: 45,
      recurrenceRule: null,
      createdAt: nowIso,
      updatedAt: nowIso,
      completedAt: nowIso,
      archivedAt: null,
    }));

    const calibrated = await capacity.calibrate({
      userId,
      workspaceId: wsId,
      actions: fakeActions,
      lang: "vi",
    });
    expect(calibrated.fatigueSignal).toBe("NONE");
    expect(calibrated.dailyCapacityMinutes).toBeGreaterThan(HUMAN_BASELINE_CAPACITY.dailyCapacityMinutes);
  });

  it("BUG-1: does not compound-decay dailyCapacityMinutes across 10 consecutive persisted calibrate() calls with OVERLOADED feedback", async () => {
    const userId = "u-cap-bug1-over";
    const wsId = "ws-cap-bug1-over";
    signals.recordUserLoadFeedback(userId, wsId, "OVERLOADED", "Hôm nay hơi quá tải");

    const results: number[] = [];
    for (let i = 0; i < 10; i++) {
      const snap = await capacity.calibrate({
        userId,
        workspaceId: wsId,
        actions: [],
        lang: "vi",
        persist: true,
      });
      results.push(snap.dailyCapacityMinutes);
    }

    // 360 * 0.85 = 306 — must stay stable at 306 rather than compounding toward 120
    expect(results).toEqual(Array(10).fill(306));
  });

  it("BUG-1: does not compound-inflate dailyCapacityMinutes across 10 consecutive persisted calibrate() calls with UNDERLOADED feedback", async () => {
    const userId = "u-cap-bug1-under";
    const wsId = "ws-cap-bug1-under";
    signals.recordUserLoadFeedback(userId, wsId, "UNDERLOADED", "Còn dư sức");

    const results: number[] = [];
    for (let i = 0; i < 10; i++) {
      const snap = await capacity.calibrate({
        userId,
        workspaceId: wsId,
        actions: [],
        lang: "vi",
        persist: true,
      });
      results.push(snap.dailyCapacityMinutes);
    }

    // 360 * 1.10 = 396 — must stay stable at 396 rather than compounding toward 540
    expect(results).toEqual(Array(10).fill(396));
  });
});
