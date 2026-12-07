import { DatabaseSync } from "node:sqlite";
import fs from "node:fs";
import path from "node:path";
import { DOMAIN_GUARDS_SQL, INDEXES_SQL, SCHEMA_SQL } from "./schema.ts";

export interface DatabaseConnection {
  readonly db: DatabaseSync;
  runInTransaction<T>(fn: () => T): T;
  close(): void;
}

export interface SqliteOptions {
  dbPath?: string;
}

/**
 * Initializes SQLite database connection with foreign keys enabled
 * and executes initial schema and safe domain migrations.
 */
export function createSqliteDatabase(options: SqliteOptions = {}): DatabaseConnection {
  const dbPath = options.dbPath ?? ":memory:";

  if (dbPath !== ":memory:") {
    const dir = path.dirname(path.resolve(dbPath));
    if (!fs.existsSync(dir)) {
      fs.mkdirSync(dir, { recursive: true });
    }
  }

  const db = new DatabaseSync(dbPath);
  db.exec("PRAGMA foreign_keys = ON;");

  if (dbPath !== ":memory:") {
    try {
      db.exec("PRAGMA journal_mode = WAL;");
    } catch {
      // WAL may not be supported on all environments, ignore if fails
    }
  }

  // Create missing tables first, then migrate any legacy tables, then create indexes.
  db.exec(SCHEMA_SQL);
  migrateMultipleWorkspaces(db);
  const schemaMismatch = missingDomainColumns(db);
  if (Object.keys(schemaMismatch).length > 0) {
    console.warn("[sqlite.migration] incomplete domain schema detected", JSON.stringify({
      missingColumns: schemaMismatch
    }));
  }
  try {
    migrateLegacyDomainStructure(db);
  } catch (error) {
    const err = error instanceof Error ? error : new Error(String(error));
    console.error("[sqlite.migration] domain migration failed", JSON.stringify({
      errorClass: err.name,
      errorMessage: err.message,
      stack: err.stack,
      missingColumns: schemaMismatch
    }));
    throw error;
  }
  db.exec(INDEXES_SQL);
  db.exec(DOMAIN_GUARDS_SQL);

  return {
    get db() {
      return db;
    },
    runInTransaction<T>(fn: () => T): T {
      db.exec("BEGIN IMMEDIATE TRANSACTION;");
      try {
        const result = fn();
        db.exec("COMMIT;");
        return result;
      } catch (error) {
        try {
          db.exec("ROLLBACK;");
        } catch {
          // ignore rollback failure if transaction already ended
        }
        throw error;
      }
    },
    close() {
      db.close();
    }
  };
}

function tableColumns(db: DatabaseSync, table: string): Set<string> {
  const rows = db.prepare(`PRAGMA table_info('${table}')`).all() as Array<{ name: string }>;
  return new Set(rows.map((r) => r.name));
}

function tableExists(db: DatabaseSync, table: string): boolean {
  const row = db
    .prepare("SELECT name FROM sqlite_master WHERE type='table' AND name = ?")
    .get(table) as { name: string } | undefined;
  return Boolean(row);
}

/** Remove the legacy UNIQUE(user_id) constraint without changing existing workspace IDs or data. */
function migrateMultipleWorkspaces(db: DatabaseSync): void {
  const indexes = db.prepare("PRAGMA index_list('workspaces')").all() as Array<{ name: string; unique: number; origin: string }>;
  const hasLegacyUserUniqueness = indexes.some((index) => {
    if (index.unique !== 1 || index.origin !== "u") return false;
    const columns = db.prepare(`PRAGMA index_info('${index.name.replaceAll("'", "''")}')`).all() as Array<{ name: string }>;
    return columns.length === 1 && columns[0]?.name === "user_id";
  });
  if (!hasLegacyUserUniqueness) return;

  db.exec("PRAGMA foreign_keys = OFF;");
  try {
    db.exec(`
      BEGIN IMMEDIATE;
      CREATE TABLE workspaces_migration (
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL,
        name TEXT NOT NULL,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
      INSERT INTO workspaces_migration (id, user_id, name, created_at, updated_at)
        SELECT id, user_id, name, created_at, updated_at FROM workspaces;
      DROP TABLE workspaces;
      ALTER TABLE workspaces_migration RENAME TO workspaces;
      CREATE INDEX idx_workspaces_user_id ON workspaces(user_id, created_at);
      COMMIT;
    `);
  } catch (error) {
    try { db.exec("ROLLBACK;"); } catch { /* transaction may already have rolled back */ }
    throw error;
  } finally {
    db.exec("PRAGMA foreign_keys = ON;");
  }
}

interface LegacyGoalRow {
  id: string;
  workspace_id: string;
  project_id?: string | null;
  parent_goal_id?: string | null;
  title: string;
  description: string | null;
  target_date: string | null;
  status: string;
  created_at: string;
  updated_at: string;
  archived_at: string | null;
}

interface LegacyProjectRow {
  id: string;
  workspace_id: string;
  goal_id?: string | null;
  name: string;
  description: string | null;
  status?: string;
  start_date?: string | null;
  deadline?: string | null;
  created_at: string;
  updated_at: string;
  archived_at?: string | null;
}

interface LegacyMilestoneRow {
  id: string;
  workspace_id?: string;
  goal_id: string | null;
  project_id?: string | null;
  title: string;
  description: string | null;
  completion_criteria?: string | null;
  target_date: string | null;
  status: string;
  created_at: string;
  updated_at: string;
  completed_at: string | null;
}

interface LegacyActionRow {
  id: string;
  workspace_id?: string;
  project_id?: string | null;
  goal_id: string | null;
  milestone_id?: string | null;
  title: string;
  description: string | null;
  status: string;
  priority?: string;
  due_date?: string | null;
  scheduled_date?: string | null;
  estimated_duration_minutes?: number | null;
  recurrence_rule?: string | null;
  created_at: string;
  updated_at: string;
  completed_at: string | null;
  archived_at: string | null;
}

const REQUIRED_DOMAIN_COLUMNS: Record<string, readonly string[]> = {
  goals: [
    "id", "workspace_id", "title", "description", "category", "success_criteria",
    "target_date", "status", "priority_tier", "time_allocation_weight",
    "created_at", "updated_at", "archived_at"
  ],
  projects: [
    "id", "workspace_id", "goal_id", "name", "description", "status",
    "start_date", "deadline", "created_at", "updated_at", "archived_at"
  ],
  milestones: [
    "id", "workspace_id", "goal_id", "project_id", "title", "description",
    "completion_criteria", "target_date", "status", "created_at", "updated_at", "completed_at"
  ],
  actions: [
    "id", "workspace_id", "project_id", "goal_id", "title", "description",
    "status", "priority", "due_date", "scheduled_date", "estimated_duration_minutes",
    "recurrence_rule", "created_at", "updated_at", "completed_at", "archived_at"
  ]
};

function missingDomainColumns(db: DatabaseSync): Record<string, string[]> {
  return Object.fromEntries(
    Object.entries(REQUIRED_DOMAIN_COLUMNS)
      .map(([table, required]) => {
        const present = tableColumns(db, table);
        return [table, required.filter((column) => !present.has(column))] as const;
      })
      .filter(([, missing]) => missing.length > 0)
  );
}

/**
 * Safely migrates legacy schemas (where Goals lived under Projects and had recursive parent_goal_id,
 * Milestones only belonged to Goals, and Actions required goal_id without workspace_id or project_id)
 * into the corrected domain model while preserving all existing user IDs and records.
 */
function migrateLegacyDomainStructure(db: DatabaseSync): void {
  const goalCols = tableColumns(db, "goals");
  const actionCols = tableColumns(db, "actions");

  const needsDomainMigration =
    goalCols.has("parent_goal_id") ||
    goalCols.has("project_id") ||
    actionCols.has("milestone_id") ||
    Object.keys(missingDomainColumns(db)).length > 0;

  if (!needsDomainMigration) return;

  const existingGoals = db.prepare("SELECT * FROM goals").all() as unknown as LegacyGoalRow[];
  const existingProjects = db.prepare("SELECT * FROM projects").all() as unknown as LegacyProjectRow[];
  const existingMilestones = db.prepare("SELECT * FROM milestones").all() as unknown as LegacyMilestoneRow[];
  const existingActions = db.prepare("SELECT * FROM actions").all() as unknown as LegacyActionRow[];
  const goalMap = new Map(existingGoals.map((g) => [g.id, g]));
  const projectMap = new Map(existingProjects.map((p) => [p.id, p]));
  // Legacy parent_goal_id is intentionally ignored: every former Child Goal is
  // retained as an independent Goal with its original ID and related records.

  db.exec("PRAGMA foreign_keys = OFF;");
  try {
    db.exec("BEGIN IMMEDIATE;");

    // 1. Rebuild goals table
    db.exec(`
      CREATE TABLE goals_v2 (
        id TEXT PRIMARY KEY,
        workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
        title TEXT NOT NULL,
        description TEXT,
        category TEXT,
        success_criteria TEXT,
        target_date TEXT,
        status TEXT NOT NULL DEFAULT 'ACTIVE',
        priority_tier TEXT NOT NULL DEFAULT 'TIER_1',
        time_allocation_weight INTEGER,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        archived_at TEXT
      );
    `);

    const insertGoal = db.prepare(`
      INSERT INTO goals_v2 (
        id, workspace_id, title, description, category, success_criteria,
        target_date, status, priority_tier, time_allocation_weight,
        created_at, updated_at, archived_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);

    for (const g of existingGoals) {
      insertGoal.run(
        g.id,
        g.workspace_id,
        g.title,
        g.description ?? null,
        null,
        null,
        g.target_date ?? null,
        g.status || "ACTIVE",
        g.archived_at ? "ON_HOLD" : "TIER_1",
        null,
        g.created_at,
        g.updated_at,
        g.archived_at ?? null
      );
    }

    // 2. Rebuild projects table (preserving existing projects + converted child goals)
    db.exec(`
      CREATE TABLE projects_v2 (
        id TEXT PRIMARY KEY,
        workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
        goal_id TEXT REFERENCES goals_v2(id) ON DELETE SET NULL,
        name TEXT NOT NULL,
        description TEXT,
        status TEXT NOT NULL DEFAULT 'ACTIVE',
        start_date TEXT,
        deadline TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        archived_at TEXT
      );
    `);

    const insertProject = db.prepare(`
      INSERT INTO projects_v2 (
        id, workspace_id, goal_id, name, description, status,
        start_date, deadline, created_at, updated_at, archived_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);

    for (const p of existingProjects) {
      const validGoalId = p.goal_id && goalMap.has(p.goal_id) ? p.goal_id : null;
      insertProject.run(
        p.id,
        p.workspace_id,
        validGoalId,
        p.name,
        p.description ?? null,
        p.status ?? "ACTIVE",
        p.start_date ?? null,
        p.deadline ?? null,
        p.created_at,
        p.updated_at,
        p.archived_at ?? null
      );
    }

    // 3. Rebuild milestones table
    db.exec(`
      CREATE TABLE milestones_v2 (
        id TEXT PRIMARY KEY,
        workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
        goal_id TEXT REFERENCES goals_v2(id) ON DELETE CASCADE,
        project_id TEXT REFERENCES projects_v2(id) ON DELETE CASCADE,
        title TEXT NOT NULL,
        description TEXT,
        completion_criteria TEXT,
        target_date TEXT,
        status TEXT NOT NULL DEFAULT 'PENDING',
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        completed_at TEXT,
        CHECK ((goal_id IS NOT NULL AND project_id IS NULL) OR (goal_id IS NULL AND project_id IS NOT NULL))
      );
    `);

    const insertMilestone = db.prepare(`
      INSERT INTO milestones_v2 (
        id, workspace_id, goal_id, project_id, title, description,
        completion_criteria, target_date, status, created_at, updated_at, completed_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);

    for (const m of existingMilestones) {
      let targetGoalId: string | null = m.goal_id ?? null;
      let targetProjectId: string | null = m.project_id ?? null;
      let workspaceId = m.workspace_id ?? "";

      if (targetGoalId && goalMap.has(targetGoalId)) {
        workspaceId = workspaceId || goalMap.get(targetGoalId)!.workspace_id;
        targetProjectId = null;
      } else if (targetProjectId && projectMap.has(targetProjectId)) {
        workspaceId = workspaceId || projectMap.get(targetProjectId)!.workspace_id;
        targetGoalId = null;
      }

      if (!workspaceId || (!targetGoalId && !targetProjectId)) continue;

      insertMilestone.run(
        m.id,
        workspaceId,
        targetGoalId,
        targetProjectId,
        m.title,
        m.description ?? null,
        m.completion_criteria ?? null,
        m.target_date ?? null,
        m.status || "PENDING",
        m.created_at,
        m.updated_at,
        m.completed_at ?? null
      );
    }

    // 4. Rebuild actions table
    db.exec(`
      CREATE TABLE actions_v2 (
        id TEXT PRIMARY KEY,
        workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
        project_id TEXT REFERENCES projects_v2(id) ON DELETE SET NULL,
        goal_id TEXT REFERENCES goals_v2(id) ON DELETE SET NULL,
        title TEXT NOT NULL,
        description TEXT,
        status TEXT NOT NULL DEFAULT 'TODO',
        priority TEXT NOT NULL DEFAULT 'MEDIUM',
        due_date TEXT,
        scheduled_date TEXT,
        estimated_duration_minutes INTEGER,
        recurrence_rule TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        completed_at TEXT,
        archived_at TEXT,
        CHECK (NOT (project_id IS NOT NULL AND goal_id IS NOT NULL))
      );
    `);

    const insertAction = db.prepare(`
      INSERT INTO actions_v2 (
        id, workspace_id, project_id, goal_id, title, description,
        status, priority, due_date, scheduled_date, estimated_duration_minutes,
        recurrence_rule, created_at, updated_at, completed_at, archived_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);

    for (const a of existingActions) {
      let targetProjectId: string | null = a.project_id ?? null;
      let targetGoalId: string | null = a.goal_id ?? null;
      let workspaceId = a.workspace_id ?? "";

      if (targetGoalId && goalMap.has(targetGoalId)) {
        workspaceId = workspaceId || goalMap.get(targetGoalId)!.workspace_id;
      } else if (targetProjectId && projectMap.has(targetProjectId)) {
        workspaceId = workspaceId || projectMap.get(targetProjectId)!.workspace_id;
      }

      if (targetProjectId && targetGoalId) {
        targetGoalId = null; // Enforce single primary parent (Project takes precedence)
      }
      if (!workspaceId) {
        const fallbackWs = db.prepare("SELECT id FROM workspaces LIMIT 1").get() as { id: string } | undefined;
        if (!fallbackWs) continue;
        workspaceId = fallbackWs.id;
      }

      insertAction.run(
        a.id,
        workspaceId,
        targetProjectId,
        targetGoalId,
        a.title,
        a.description ?? null,
        a.status || "TODO",
        a.priority ?? "MEDIUM",
        a.due_date ?? null,
        a.scheduled_date ?? null,
        a.estimated_duration_minutes ?? null,
        a.recurrence_rule ?? null,
        a.created_at,
        a.updated_at,
        a.completed_at ?? null,
        a.archived_at ?? null
      );
    }

    // Swap tables
    db.exec(`
      DROP TABLE actions;
      DROP TABLE milestones;
      DROP TABLE projects;
      DROP TABLE goals;
      ALTER TABLE goals_v2 RENAME TO goals;
      ALTER TABLE projects_v2 RENAME TO projects;
      ALTER TABLE milestones_v2 RENAME TO milestones;
      ALTER TABLE actions_v2 RENAME TO actions;
      INSERT OR IGNORE INTO schema_migrations (version, applied_at)
      VALUES ('2_domain_restructure', '${new Date().toISOString()}');
    `);

    db.exec("COMMIT;");
  } catch (error) {
    try { db.exec("ROLLBACK;"); } catch { /* ignore */ }
    throw error;
  } finally {
    db.exec("PRAGMA foreign_keys = ON;");
  }

  const fkIssues = db.prepare("PRAGMA foreign_key_check").all();
  if (fkIssues.length > 0) {
    throw new Error(`Foreign key check failed after domain migration: ${JSON.stringify(fkIssues)}`);
  }
}
