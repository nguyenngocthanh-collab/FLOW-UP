import { DatabaseSync } from "node:sqlite";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { createSqliteDatabase } from "../../src/infrastructure/database/sqlite";

describe("SQLite database migrations", () => {
  let directory = "";

  afterEach(() => {
    if (directory) fs.rmSync(directory, { recursive: true, force: true });
    directory = "";
  });

  it("preserves existing workspace relationships and allows another workspace per user", () => {
    directory = fs.mkdtempSync(path.join(os.tmpdir(), "flow-up-workspaces-"));
    const dbPath = path.join(directory, "legacy.db");
    const legacy = new DatabaseSync(dbPath);
    legacy.exec(`
      PRAGMA foreign_keys = ON;
      CREATE TABLE workspaces (id TEXT PRIMARY KEY, user_id TEXT NOT NULL UNIQUE, name TEXT NOT NULL, created_at TEXT NOT NULL, updated_at TEXT NOT NULL);
      CREATE TABLE projects (id TEXT PRIMARY KEY, workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE, name TEXT NOT NULL, description TEXT, created_at TEXT NOT NULL, updated_at TEXT NOT NULL);
      INSERT INTO workspaces VALUES ('workspace-old', 'user-1', 'Existing space', '2026-01-01', '2026-01-01');
      INSERT INTO projects VALUES ('project-old', 'workspace-old', 'Existing project', NULL, '2026-01-01', '2026-01-01');
    `);
    legacy.close();

    const connection = createSqliteDatabase({ dbPath });
    try {
      connection.db.prepare("INSERT INTO workspaces VALUES (?, ?, ?, ?, ?)").run("workspace-new", "user-1", "Another space", "2026-02-01", "2026-02-01");
      expect(connection.db.prepare("SELECT name FROM workspaces WHERE id = ?").get("workspace-old")).toEqual({ name: "Existing space" });
      expect(connection.db.prepare("SELECT name FROM projects WHERE id = ?").get("project-old")).toEqual({ name: "Existing project" });
      expect(connection.db.prepare("PRAGMA foreign_key_check").all()).toEqual([]);
    } finally {
      connection.close();
    }
  });

  it("migrates legacy parent_goal_id and goal.project_id structures safely without losing records", () => {
    directory = fs.mkdtempSync(path.join(os.tmpdir(), "flow-up-domain-mig-"));
    const dbPath = path.join(directory, "legacy-domain.db");
    const legacy = new DatabaseSync(dbPath);
    legacy.exec(`
      PRAGMA foreign_keys = ON;
      CREATE TABLE workspaces (id TEXT PRIMARY KEY, user_id TEXT NOT NULL, name TEXT NOT NULL, created_at TEXT NOT NULL, updated_at TEXT NOT NULL);
      CREATE TABLE projects (id TEXT PRIMARY KEY, workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE, name TEXT NOT NULL, description TEXT, created_at TEXT NOT NULL, updated_at TEXT NOT NULL);
      CREATE TABLE goals (id TEXT PRIMARY KEY, workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE, project_id TEXT REFERENCES projects(id) ON DELETE SET NULL, parent_goal_id TEXT REFERENCES goals(id) ON DELETE CASCADE, title TEXT NOT NULL, description TEXT, target_date TEXT, status TEXT NOT NULL DEFAULT 'ACTIVE', created_at TEXT NOT NULL, updated_at TEXT NOT NULL, archived_at TEXT);
      CREATE TABLE milestones (id TEXT PRIMARY KEY, goal_id TEXT NOT NULL REFERENCES goals(id) ON DELETE CASCADE, title TEXT NOT NULL, description TEXT, target_date TEXT, status TEXT NOT NULL DEFAULT 'PENDING', created_at TEXT NOT NULL, updated_at TEXT, completed_at TEXT);
      CREATE TABLE actions (id TEXT PRIMARY KEY, goal_id TEXT NOT NULL REFERENCES goals(id) ON DELETE CASCADE, milestone_id TEXT REFERENCES milestones(id) ON DELETE SET NULL, title TEXT NOT NULL, description TEXT, status TEXT NOT NULL DEFAULT 'TODO', created_at TEXT NOT NULL, updated_at TEXT NOT NULL, completed_at TEXT, archived_at TEXT);
      CREATE TABLE measurements (id TEXT PRIMARY KEY, goal_id TEXT NOT NULL REFERENCES goals(id) ON DELETE CASCADE, label TEXT NOT NULL, description TEXT, value_type TEXT NOT NULL, unit TEXT, target_value TEXT, created_at TEXT NOT NULL, updated_at TEXT NOT NULL, archived_at TEXT);

      INSERT INTO workspaces VALUES ('ws-1', 'user-1', 'Main', '2026-01-01', '2026-01-01');
      INSERT INTO projects VALUES ('proj-legacy', 'ws-1', 'Legacy Container', NULL, '2026-01-01', '2026-01-01');
      INSERT INTO goals VALUES ('goal-root', 'ws-1', 'proj-legacy', NULL, 'Become Healthy', NULL, '2027-01-01', 'ACTIVE', '2026-01-01', '2026-01-01', NULL);
      INSERT INTO goals VALUES ('goal-child', 'ws-1', 'proj-legacy', 'goal-root', 'Nutrition Plan', NULL, NULL, 'ACTIVE', '2026-01-02', '2026-01-02', NULL);
      INSERT INTO goals VALUES ('goal-child-measured', 'ws-1', 'proj-legacy', 'goal-root', 'Weight Metric', NULL, NULL, 'ACTIVE', '2026-01-02', '2026-01-02', NULL);
      INSERT INTO milestones VALUES ('ms-1', 'goal-root', 'First checkpoint', NULL, NULL, 'PENDING', '2026-01-03', '2026-01-03', NULL);
      INSERT INTO actions VALUES ('act-child', 'goal-child', NULL, 'Buy veggies', NULL, 'TODO', '2026-01-04', '2026-01-04', NULL, NULL);
      INSERT INTO measurements VALUES ('meas-1', 'goal-child-measured', 'Weight', NULL, 'NUMBER', 'kg', '70', '2026-01-05', '2026-01-05', NULL);
    `);
    legacy.close();

    const connection = createSqliteDatabase({ dbPath });
    try {
      expect(connection.db.prepare("PRAGMA foreign_key_check").all()).toEqual([]);

      // Root goal preserved with priority_tier
      const root = connection.db.prepare("SELECT id, title, priority_tier FROM goals WHERE id = 'goal-root'").get() as Record<string, unknown>;
      expect(root).toEqual({ id: "goal-root", title: "Become Healthy", priority_tier: "TIER_1" });

      // Every former Child Goal remains an independent Goal with its original ID.
      const independentGoal = connection.db.prepare("SELECT id, title FROM goals WHERE id = 'goal-child'").get() as Record<string, unknown>;
      expect(independentGoal).toEqual({ id: "goal-child", title: "Nutrition Plan" });
      expect(connection.db.prepare("SELECT id FROM projects WHERE id = 'goal-child'").get()).toBeUndefined();

      // Child Goals owning measurements also remain independent, preserving measurement FKs.
      const measuredGoal = connection.db.prepare("SELECT id, title FROM goals WHERE id = 'goal-child-measured'").get() as Record<string, unknown>;
      expect(measuredGoal).toEqual({ id: "goal-child-measured", title: "Weight Metric" });

      // The Action keeps its identity and direct Goal parent.
      const action = connection.db.prepare("SELECT id, workspace_id, project_id, goal_id, title FROM actions WHERE id = 'act-child'").get() as Record<string, unknown>;
      expect(action).toEqual({ id: "act-child", workspace_id: "ws-1", project_id: null, goal_id: "goal-child", title: "Buy veggies" });

      // Milestone preserved on root goal
      const milestone = connection.db.prepare("SELECT id, workspace_id, goal_id, project_id FROM milestones WHERE id = 'ms-1'").get() as Record<string, unknown>;
      expect(milestone).toEqual({ id: "ms-1", workspace_id: "ws-1", goal_id: "goal-root", project_id: null });

      // Legacy project preserved
      const legacyProj = connection.db.prepare("SELECT id, name, goal_id FROM projects WHERE id = 'proj-legacy'").get() as Record<string, unknown>;
      expect(legacyProj).toEqual({ id: "proj-legacy", name: "Legacy Container", goal_id: null });
    } finally {
      connection.close();
    }
  });

  it("enforces parent ownership and exclusive parent rules in SQLite", () => {
    const connection = createSqliteDatabase();
    const db = connection.db;
    const now = "2026-01-01T00:00:00.000Z";
    db.prepare("INSERT INTO workspaces VALUES (?, ?, ?, ?, ?)").run("ws-a", "user-a", "A", now, now);
    db.prepare("INSERT INTO workspaces VALUES (?, ?, ?, ?, ?)").run("ws-b", "user-b", "B", now, now);
    db.prepare("INSERT INTO goals (id, workspace_id, title, created_at, updated_at) VALUES (?, ?, ?, ?, ?)").run("goal-a", "ws-a", "Goal A", now, now);
    db.prepare("INSERT INTO goals (id, workspace_id, title, created_at, updated_at) VALUES (?, ?, ?, ?, ?)").run("goal-b", "ws-b", "Goal B", now, now);
    db.prepare("INSERT INTO projects (id, workspace_id, goal_id, name, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)").run("project-a", "ws-a", "goal-a", "Project A", now, now);

    expect(() => db.prepare("INSERT INTO projects (id, workspace_id, goal_id, name, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)").run("project-bad", "ws-a", "goal-b", "Invalid project", now, now)).toThrow(/PROJECT_GOAL_WORKSPACE_MISMATCH/);
    expect(() => db.prepare("INSERT INTO actions (id, workspace_id, project_id, goal_id, title, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)").run("action-bad", "ws-a", "project-a", "goal-a", "Invalid action", now, now)).toThrow(/ACTION_PARENT_INVALID/);
    expect(() => db.prepare("INSERT INTO milestones (id, workspace_id, goal_id, title, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)").run("milestone-bad", "ws-a", "goal-b", "Invalid milestone", now, now)).toThrow(/MILESTONE_PARENT_INVALID/);

    db.prepare("INSERT INTO actions (id, workspace_id, title, created_at, updated_at) VALUES (?, ?, ?, ?, ?)").run("action-standalone", "ws-a", "Standalone", now, now);
    db.prepare("INSERT INTO milestones (id, workspace_id, project_id, title, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)").run("milestone-project", "ws-a", "project-a", "Checkpoint", now, now);
    expect(db.prepare("PRAGMA foreign_key_check").all()).toEqual([]);
    connection.close();
  });
});
