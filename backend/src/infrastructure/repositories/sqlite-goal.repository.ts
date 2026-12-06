import { randomUUID } from "node:crypto";
import type { DatabaseConnection } from "../database/sqlite.ts";
import type {
  CreateGoalInput,
  Goal,
  GoalPriorityTier,
  GoalStatus,
  ListGoalsFilter,
  UpdateGoalInput
} from "../../modules/goal/goal.types.ts";
import type { GoalRepository } from "../../modules/goal/goal.repository.ts";

interface GoalRow {
  id: string;
  workspace_id: string;
  title: string;
  description: string | null;
  category: string | null;
  success_criteria: string | null;
  target_date: string | null;
  status: GoalStatus;
  priority_tier: GoalPriorityTier;
  time_allocation_weight: number | null;
  created_at: string;
  updated_at: string;
  archived_at: string | null;
}

function mapGoal(row: GoalRow): Goal {
  return {
    id: row.id,
    workspaceId: row.workspace_id,
    title: row.title,
    description: row.description,
    category: row.category,
    successCriteria: row.success_criteria,
    targetDate: row.target_date,
    status: row.status,
    priorityTier: row.priority_tier ?? "TIER_1",
    timeAllocationWeight: row.time_allocation_weight ?? null,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    archivedAt: row.archived_at
  };
}

export class SqliteGoalRepository implements GoalRepository {
  private readonly connection: DatabaseConnection;

  constructor(connection: DatabaseConnection) {
    this.connection = connection;
  }

  async createGoal(workspaceId: string, input: CreateGoalInput): Promise<Goal> {
    const id = randomUUID();
    const now = new Date().toISOString();
    const description = input.description?.trim() ? input.description.trim() : null;
    const category = input.category?.trim() ? input.category.trim() : null;
    const successCriteria = input.successCriteria?.trim() ? input.successCriteria.trim() : null;
    const targetDate = input.targetDate?.trim() ? input.targetDate.trim() : null;
    const status: GoalStatus = input.status ?? "ACTIVE";
    const priorityTier: GoalPriorityTier = input.priorityTier ?? "TIER_1";
    const timeAllocationWeight = input.timeAllocationWeight ?? null;

    const stmt = this.connection.db.prepare(
      `INSERT INTO goals (
        id, workspace_id, title, description, category, success_criteria,
        target_date, status, priority_tier, time_allocation_weight,
        created_at, updated_at, archived_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL)`
    );

    stmt.run(
      id,
      workspaceId,
      input.title.trim(),
      description,
      category,
      successCriteria,
      targetDate,
      status,
      priorityTier,
      timeAllocationWeight,
      now,
      now
    );

    return {
      id,
      workspaceId,
      title: input.title.trim(),
      description,
      category,
      successCriteria,
      targetDate,
      status,
      priorityTier,
      timeAllocationWeight,
      createdAt: now,
      updatedAt: now,
      archivedAt: null
    };
  }

  async findGoalById(goalId: string): Promise<Goal | null> {
    const stmt = this.connection.db.prepare(
      `SELECT id, workspace_id, title, description, category, success_criteria,
              target_date, status, priority_tier, time_allocation_weight,
              created_at, updated_at, archived_at
       FROM goals WHERE id = ?`
    );
    const row = stmt.get(goalId) as GoalRow | undefined;
    return row ? mapGoal(row) : null;
  }

  async listGoalsByWorkspaceId(
    workspaceId: string,
    filter?: ListGoalsFilter
  ): Promise<Goal[]> {
    let sql = `SELECT id, workspace_id, title, description, category, success_criteria,
                      target_date, status, priority_tier, time_allocation_weight,
                      created_at, updated_at, archived_at
               FROM goals WHERE workspace_id = ?`;
    const params: (string | null)[] = [workspaceId];

    if (filter) {
      if (filter.status !== undefined) {
        sql += " AND status = ?";
        params.push(filter.status);
      }
      if (filter.priorityTier !== undefined) {
        sql += " AND priority_tier = ?";
        params.push(filter.priorityTier);
      }
      if (filter.category !== undefined) {
        sql += " AND category = ?";
        params.push(filter.category);
      }
      if (!filter.includeArchived) {
        sql += " AND archived_at IS NULL AND status <> 'ARCHIVED'";
      }
    } else {
      sql += " AND archived_at IS NULL AND status <> 'ARCHIVED'";
    }

    sql += " ORDER BY created_at ASC";

    const stmt = this.connection.db.prepare(sql);
    const rows = stmt.all(...params) as unknown as GoalRow[];
    return rows.map(mapGoal);
  }

  async updateGoal(goalId: string, input: UpdateGoalInput): Promise<Goal> {
    const existing = await this.findGoalById(goalId);
    if (!existing) {
      throw new Error(`Goal not found: ${goalId}`);
    }

    const now = new Date().toISOString();
    const title = input.title !== undefined ? input.title.trim() : existing.title;
    const description =
      input.description !== undefined
        ? input.description === null || input.description.trim() === ""
          ? null
          : input.description.trim()
        : existing.description;
    const category =
      input.category !== undefined
        ? input.category === null || input.category.trim() === ""
          ? null
          : input.category.trim()
        : existing.category;
    const successCriteria =
      input.successCriteria !== undefined
        ? input.successCriteria === null || input.successCriteria.trim() === ""
          ? null
          : input.successCriteria.trim()
        : existing.successCriteria;
    const targetDate =
      input.targetDate !== undefined
        ? input.targetDate === null || input.targetDate.trim() === ""
          ? null
          : input.targetDate.trim()
        : existing.targetDate;
    const status = input.status ?? existing.status;
    const priorityTier = input.priorityTier ?? existing.priorityTier;
    const timeAllocationWeight =
      input.timeAllocationWeight !== undefined
        ? input.timeAllocationWeight
        : existing.timeAllocationWeight;
    const archivedAt =
      input.archivedAt !== undefined ? input.archivedAt : existing.archivedAt;

    const stmt = this.connection.db.prepare(
      `UPDATE goals
       SET title = ?, description = ?, category = ?, success_criteria = ?,
           target_date = ?, status = ?, priority_tier = ?,
           time_allocation_weight = ?, archived_at = ?, updated_at = ?
       WHERE id = ?`
    );
    stmt.run(
      title,
      description,
      category,
      successCriteria,
      targetDate,
      status,
      priorityTier,
      timeAllocationWeight,
      archivedAt,
      now,
      goalId
    );

    return {
      id: existing.id,
      workspaceId: existing.workspaceId,
      title,
      description,
      category,
      successCriteria,
      targetDate,
      status,
      priorityTier,
      timeAllocationWeight,
      createdAt: existing.createdAt,
      updatedAt: now,
      archivedAt
    };
  }

  async deleteGoal(goalId: string): Promise<boolean> {
    const result = this.connection.db.prepare("DELETE FROM goals WHERE id = ?").run(goalId);
    return Number(result.changes) > 0;
  }

  async countGoalsInWorkspace(workspaceId: string): Promise<number> {
    const stmt = this.connection.db.prepare(
      "SELECT COUNT(*) as count FROM goals WHERE workspace_id = ? AND archived_at IS NULL AND status <> 'ARCHIVED'"
    );
    const row = stmt.get(workspaceId) as { count: number } | undefined;
    return row ? Number(row.count) : 0;
  }
}
