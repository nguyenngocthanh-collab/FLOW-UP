import { randomUUID } from "node:crypto";
import type { DatabaseConnection } from "../database/sqlite.ts";
import type {
  CreateProjectInput,
  ListProjectsFilter,
  Project,
  ProjectStatus,
  UpdateProjectInput,
  Workspace
} from "../../modules/workspace/workspace.types.ts";
import type { WorkspaceRepository } from "../../modules/workspace/workspace.repository.ts";

interface WorkspaceRow {
  id: string;
  user_id: string;
  name: string;
  created_at: string;
  updated_at: string;
}

interface ProjectRow {
  id: string;
  workspace_id: string;
  goal_id: string | null;
  name: string;
  description: string | null;
  status: ProjectStatus;
  start_date: string | null;
  deadline: string | null;
  created_at: string;
  updated_at: string;
  archived_at: string | null;
}

function mapWorkspace(row: WorkspaceRow): Workspace {
  return {
    id: row.id,
    userId: row.user_id,
    name: row.name,
    createdAt: row.created_at,
    updatedAt: row.updated_at
  };
}

function mapProject(row: ProjectRow): Project {
  return {
    id: row.id,
    workspaceId: row.workspace_id,
    goalId: row.goal_id ?? null,
    name: row.name,
    description: row.description,
    status: row.status ?? "ACTIVE",
    startDate: row.start_date ?? null,
    deadline: row.deadline ?? null,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    archivedAt: row.archived_at ?? null
  };
}

export class SqliteWorkspaceRepository implements WorkspaceRepository {
  private readonly connection: DatabaseConnection;

  constructor(connection: DatabaseConnection) {
    this.connection = connection;
  }

  async getOrCreatePersonalWorkspace(userId: string): Promise<Workspace> {
    return this.connection.runInTransaction(() => {
      const selectStmt = this.connection.db.prepare(
        "SELECT id, user_id, name, created_at, updated_at FROM workspaces WHERE user_id = ?"
      );
      const existing = selectStmt.get(userId) as WorkspaceRow | undefined;
      if (existing) {
        return mapWorkspace(existing);
      }

      const id = randomUUID();
      const now = new Date().toISOString();
      const insertStmt = this.connection.db.prepare(
        "INSERT INTO workspaces (id, user_id, name, created_at, updated_at) VALUES (?, ?, ?, ?, ?)"
      );

      try {
        insertStmt.run(id, userId, "Personal Workspace", now, now);
        return {
          id,
          userId,
          name: "Personal Workspace",
          createdAt: now,
          updatedAt: now
        };
      } catch (err: unknown) {
        const retry = selectStmt.get(userId) as WorkspaceRow | undefined;
        if (retry) {
          return mapWorkspace(retry);
        }
        throw err;
      }
    });
  }

  async findWorkspaceByUserId(userId: string): Promise<Workspace | null> {
    const stmt = this.connection.db.prepare(
      "SELECT id, user_id, name, created_at, updated_at FROM workspaces WHERE user_id = ? ORDER BY created_at ASC, id ASC LIMIT 1"
    );
    const row = stmt.get(userId) as WorkspaceRow | undefined;
    return row ? mapWorkspace(row) : null;
  }

  async listWorkspacesByUserId(userId: string): Promise<Workspace[]> {
    const stmt = this.connection.db.prepare(
      "SELECT id, user_id, name, created_at, updated_at FROM workspaces WHERE user_id = ? ORDER BY created_at ASC, id ASC"
    );
    return (stmt.all(userId) as unknown as WorkspaceRow[]).map(mapWorkspace);
  }

  async createWorkspace(userId: string, name: string): Promise<Workspace> {
    const id = randomUUID();
    const now = new Date().toISOString();
    this.connection.db
      .prepare(
        "INSERT INTO workspaces (id, user_id, name, created_at, updated_at) VALUES (?, ?, ?, ?, ?)"
      )
      .run(id, userId, name.trim(), now, now);
    return { id, userId, name: name.trim(), createdAt: now, updatedAt: now };
  }

  async deleteWorkspace(workspaceId: string, userId: string): Promise<boolean> {
    const result = this.connection.db
      .prepare("DELETE FROM workspaces WHERE id = ? AND user_id = ?")
      .run(workspaceId, userId);
    return Number(result.changes) > 0;
  }

  async findWorkspaceById(workspaceId: string): Promise<Workspace | null> {
    const stmt = this.connection.db.prepare(
      "SELECT id, user_id, name, created_at, updated_at FROM workspaces WHERE id = ?"
    );
    const row = stmt.get(workspaceId) as WorkspaceRow | undefined;
    return row ? mapWorkspace(row) : null;
  }

  async createProject(workspaceId: string, input: CreateProjectInput): Promise<Project> {
    const id = randomUUID();
    const now = new Date().toISOString();
    const description = input.description?.trim() ? input.description.trim() : null;
    const goalId = input.goalId ?? null;
    const status: ProjectStatus = input.status ?? "ACTIVE";
    const startDate = input.startDate?.trim() ? input.startDate.trim() : null;
    const deadline = input.deadline?.trim() ? input.deadline.trim() : null;

    const stmt = this.connection.db.prepare(
      `INSERT INTO projects (
        id, workspace_id, goal_id, name, description, status, start_date, deadline, created_at, updated_at, archived_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL)`
    );
    stmt.run(id, workspaceId, goalId, input.name.trim(), description, status, startDate, deadline, now, now);

    return {
      id,
      workspaceId,
      goalId,
      name: input.name.trim(),
      description,
      status,
      startDate,
      deadline,
      createdAt: now,
      updatedAt: now,
      archivedAt: null
    };
  }

  async findProjectById(projectId: string): Promise<Project | null> {
    const stmt = this.connection.db.prepare(
      `SELECT id, workspace_id, goal_id, name, description, status, start_date, deadline, created_at, updated_at, archived_at
       FROM projects WHERE id = ?`
    );
    const row = stmt.get(projectId) as ProjectRow | undefined;
    return row ? mapProject(row) : null;
  }

  async listProjectsByWorkspaceId(
    workspaceId: string,
    filter?: ListProjectsFilter
  ): Promise<Project[]> {
    let sql = `SELECT id, workspace_id, goal_id, name, description, status, start_date, deadline, created_at, updated_at, archived_at
               FROM projects WHERE workspace_id = ?`;
    const params: (string | null)[] = [workspaceId];

    if (filter) {
      if (filter.goalId !== undefined) {
        if (filter.goalId === null) {
          sql += " AND goal_id IS NULL";
        } else {
          sql += " AND goal_id = ?";
          params.push(filter.goalId);
        }
      }
      if (filter.status !== undefined) {
        sql += " AND status = ?";
        params.push(filter.status);
      }
      if (!filter.includeArchived) {
        sql += " AND archived_at IS NULL AND status <> 'ARCHIVED'";
      }
    } else {
      sql += " AND archived_at IS NULL AND status <> 'ARCHIVED'";
    }

    sql += " ORDER BY created_at ASC";
    const stmt = this.connection.db.prepare(sql);
    const rows = stmt.all(...params) as unknown as ProjectRow[];
    return rows.map(mapProject);
  }

  async updateProject(projectId: string, input: UpdateProjectInput): Promise<Project> {
    const existing = await this.findProjectById(projectId);
    if (!existing) {
      throw new Error(`Project not found: ${projectId}`);
    }

    const now = new Date().toISOString();
    const name = input.name !== undefined ? input.name.trim() : existing.name;
    const description =
      input.description !== undefined
        ? input.description === null || input.description.trim() === ""
          ? null
          : input.description.trim()
        : existing.description;
    const goalId = input.goalId !== undefined ? input.goalId : existing.goalId;
    const status = input.status ?? existing.status;
    const startDate =
      input.startDate !== undefined
        ? input.startDate === null || input.startDate.trim() === ""
          ? null
          : input.startDate.trim()
        : existing.startDate;
    const deadline =
      input.deadline !== undefined
        ? input.deadline === null || input.deadline.trim() === ""
          ? null
          : input.deadline.trim()
        : existing.deadline;
    const archivedAt =
      input.archivedAt !== undefined ? input.archivedAt : existing.archivedAt;

    const stmt = this.connection.db.prepare(
      `UPDATE projects
       SET name = ?, description = ?, goal_id = ?, status = ?, start_date = ?, deadline = ?, archived_at = ?, updated_at = ?
       WHERE id = ?`
    );
    stmt.run(name, description, goalId, status, startDate, deadline, archivedAt, now, projectId);

    return {
      id: existing.id,
      workspaceId: existing.workspaceId,
      goalId,
      name,
      description,
      status,
      startDate,
      deadline,
      createdAt: existing.createdAt,
      updatedAt: now,
      archivedAt
    };
  }

  async deleteProject(projectId: string): Promise<boolean> {
    const result = this.connection.db
      .prepare("DELETE FROM projects WHERE id = ?")
      .run(projectId);
    return Number(result.changes) > 0;
  }
}
