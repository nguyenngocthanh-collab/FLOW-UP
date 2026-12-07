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

  it("repairs a partially migrated domain schema when Project columns are missing", () => {
    directory = fs.mkdtempSync(path.join(os.tmpdir(), "flow-up-partial-domain-"));
    const dbPath = path.join(directory, "partial-domain.db");
    const partial = new DatabaseSync(dbPath);
    // Every sentinel checked by the old migration predicate is present. Missing
    // repository columns are the only signal that should trigger this rebuild.
    partial.exec(`
      PRAGMA foreign_keys = ON;
      CREATE TABLE workspaces (id TEXT PRIMARY KEY, user_id TEXT NOT NULL, name TEXT NOT NULL, created_at TEXT NOT NULL, updated_at TEXT NOT NULL);
      CREATE TABLE goals (
        id TEXT PRIMARY KEY, workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
        title TEXT NOT NULL, description TEXT, category TEXT, success_criteria TEXT, target_date TEXT,
        status TEXT NOT NULL DEFAULT 'ACTIVE', priority_tier TEXT NOT NULL DEFAULT 'TIER_1', time_allocation_weight INTEGER,
        created_at TEXT NOT NULL, updated_at TEXT NOT NULL, archived_at TEXT
      );
      CREATE TABLE projects (
        id TEXT PRIMARY KEY, workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
        goal_id TEXT REFERENCES goals(id) ON DELETE SET NULL, name TEXT NOT NULL,
        description TEXT, created_at TEXT NOT NULL, updated_at TEXT NOT NULL
      );
      CREATE TABLE milestones (
        id TEXT PRIMARY KEY, workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
        goal_id TEXT REFERENCES goals(id) ON DELETE CASCADE,
        project_id TEXT REFERENCES projects(id) ON DELETE CASCADE, title TEXT NOT NULL,
        description TEXT, target_date TEXT, status TEXT NOT NULL DEFAULT 'PENDING',
        created_at TEXT NOT NULL, updated_at TEXT NOT NULL, completed_at TEXT
      );
      CREATE TABLE actions (
        id TEXT PRIMARY KEY, workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
        project_id TEXT REFERENCES projects(id) ON DELETE SET NULL,
        goal_id TEXT REFERENCES goals(id) ON DELETE SET NULL, title TEXT NOT NULL,
        description TEXT, status TEXT NOT NULL DEFAULT 'TODO', priority TEXT NOT NULL DEFAULT 'MEDIUM',
        due_date TEXT, scheduled_date TEXT, estimated_duration_minutes INTEGER,
        created_at TEXT NOT NULL, updated_at TEXT NOT NULL,
        completed_at TEXT, archived_at TEXT
      );
      CREATE TABLE schema_migrations (version TEXT PRIMARY KEY, applied_at TEXT NOT NULL);
      INSERT INTO workspaces VALUES ('ws-partial', 'user-partial', 'Partial', '2026-01-01', '2026-01-01');
      INSERT INTO goals VALUES ('goal-partial', 'ws-partial', 'Goal', NULL, NULL, NULL, NULL, 'ACTIVE', 'TIER_1', NULL, '2026-01-01', '2026-01-01', NULL);
      INSERT INTO projects VALUES ('project-partial', 'ws-partial', 'goal-partial', 'Kept project', 'kept description', '2026-01-01', '2026-01-02');
      INSERT INTO milestones (id, workspace_id, goal_id, project_id, title, description, target_date, status, created_at, updated_at, completed_at)
        VALUES ('milestone-partial', 'ws-partial', NULL, 'project-partial', 'Project checkpoint', NULL, NULL, 'PENDING', '2026-01-03', '2026-01-03', NULL);
      INSERT INTO actions (id, workspace_id, project_id, goal_id, title, description, status, priority, due_date, scheduled_date, estimated_duration_minutes, created_at, updated_at, completed_at, archived_at)
        VALUES ('action-partial', 'ws-partial', 'project-partial', NULL, 'Project action', NULL, 'TODO', 'HIGH', NULL, NULL, 30, '2026-01-04', '2026-01-04', NULL, NULL);
    `);
    partial.close();

    const connection = createSqliteDatabase({ dbPath });
    try {
      const db = connection.db;
      const expectedColumns: Record<string, string[]> = {
        projects: ["status", "start_date", "deadline", "archived_at"],
        milestones: ["completion_criteria"],
        actions: ["recurrence_rule"]
      };
      for (const [table, expected] of Object.entries(expectedColumns)) {
        const columns = new Set((db.prepare(`PRAGMA table_info('${table}')`).all() as Array<{ name: string }>).map((column) => column.name));
        for (const column of expected) expect(columns.has(column), `${table}.${column}`).toBe(true);
      }

      expect(db.prepare("SELECT id, workspace_id, goal_id, name, status, start_date, deadline, archived_at FROM projects WHERE id = 'project-partial'").get()).toEqual({
        id: "project-partial", workspace_id: "ws-partial", goal_id: "goal-partial", name: "Kept project",
        status: "ACTIVE", start_date: null, deadline: null, archived_at: null
      });
      expect(db.prepare("SELECT id, workspace_id, project_id FROM actions WHERE id = 'action-partial'").get()).toEqual({
        id: "action-partial", workspace_id: "ws-partial", project_id: "project-partial"
      });
      expect(db.prepare("SELECT id, workspace_id, project_id FROM milestones WHERE id = 'milestone-partial'").get()).toEqual({
        id: "milestone-partial", workspace_id: "ws-partial", project_id: "project-partial"
      });
      expect(db.prepare("SELECT id, title FROM goals WHERE id = 'goal-partial'").get()).toEqual({ id: "goal-partial", title: "Goal" });
      expect(db.prepare("SELECT version FROM schema_migrations WHERE version = '2_domain_restructure'").get()).toBeDefined();
      expect(db.prepare("SELECT name FROM sqlite_master WHERE type = 'index' AND name = 'idx_projects_goal_id'").get()).toBeDefined();
      const domainTriggers = db.prepare("SELECT name FROM sqlite_master WHERE type = 'trigger'").all() as Array<{ name: string }>;
      expect(domainTriggers.map((trigger) => trigger.name)).toEqual(expect.arrayContaining([
        "guard_project_goal_workspace_insert",
        "guard_project_goal_workspace_update",
        "guard_action_parent_insert",
        "guard_action_parent_update",
        "guard_milestone_parent_insert",
        "guard_milestone_parent_update"
      ]));
      expect(db.prepare("PRAGMA foreign_key_check").all()).toEqual([]);
      expect(db.prepare("PRAGMA integrity_check").get()).toEqual({ integrity_check: "ok" });

      // Reinitializing an already upgraded copy is idempotent and keeps each row.
      connection.close();
      const reopened = createSqliteDatabase({ dbPath });
      try {
        expect(reopened.db.prepare("SELECT count(*) AS count FROM projects WHERE id = 'project-partial'").get()).toEqual({ count: 1 });
        expect(reopened.db.prepare("PRAGMA foreign_key_check").all()).toEqual([]);
      } finally {
        reopened.close();
      }
    } catch (error) {
      try { connection.close(); } catch { /* already closed */ }
      throw error;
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
