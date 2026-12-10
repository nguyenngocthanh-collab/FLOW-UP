import { randomUUID } from "node:crypto";
import type { DatabaseConnection } from "../database/sqlite.ts";
import type {
  Action,
  ActionExecutionData,
  ActionPriority,
  ActionStatus,
  ListActionsFilter,
  RecordExecutionInput,
  UpdateActionInput
} from "../../modules/action/action.types.ts";
import type { ActionRepository } from "../../modules/action/action.repository.ts";

interface ActionRow {
  id: string;
  workspace_id: string;
  project_id: string | null;
  goal_id: string | null;
  title: string;
  description: string | null;
  status: ActionStatus;
  priority: ActionPriority;
  due_date: string | null;
  scheduled_date: string | null;
  estimated_duration_minutes: number | null;
  recurrence_rule: string | null;
  created_at: string;
  updated_at: string;
  completed_at: string | null;
  archived_at: string | null;
}

interface ActionExecutionRow {
  action_id: string;
  actual_started_at: string | null;
  actual_completed_at: string | null;
  actual_duration_minutes: number | null;
  execution_note: string | null;
  updated_at: string;
}

function mapAction(row: ActionRow): Action {
  return {
    id: row.id,
    workspaceId: row.workspace_id,
    projectId: row.project_id,
    goalId: row.goal_id,
    title: row.title,
    description: row.description,
    status: row.status,
    priority: row.priority ?? "MEDIUM",
    dueDate: row.due_date ?? null,
    scheduledDate: row.scheduled_date ?? null,
    estimatedDurationMinutes: row.estimated_duration_minutes ?? null,
    recurrenceRule: row.recurrence_rule ?? null,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    completedAt: row.completed_at,
    archivedAt: row.archived_at
  };
}

function mapExecution(row: ActionExecutionRow): ActionExecutionData {
  return {
    actionId: row.action_id,
    actualStartedAt: row.actual_started_at,
    actualCompletedAt: row.actual_completed_at,
    actualDurationMinutes: row.actual_duration_minutes,
    executionNote: row.execution_note
  };
}

const COLUMNS = `id, workspace_id, project_id, goal_id, title, description, status, priority,
  due_date, scheduled_date, estimated_duration_minutes, recurrence_rule,
  created_at, updated_at, completed_at, archived_at`;

export class SqliteActionRepository implements ActionRepository {
  private readonly connection: DatabaseConnection;

  constructor(connection: DatabaseConnection) {
    this.connection = connection;
  }

  async create(input: {
    workspaceId: string;
    projectId: string | null;
    goalId: string | null;
    title: string;
    description: string | null;
    status: ActionStatus;
    priority: ActionPriority;
    dueDate: string | null;
    scheduledDate: string | null;
    estimatedDurationMinutes: number | null;
    recurrenceRule: string | null;
  }): Promise<Action> {
    const id = randomUUID();
    const now = new Date().toISOString();
    const description = input.description?.trim() ? input.description.trim() : null;
    const dueDate = input.dueDate?.trim() ? input.dueDate.trim() : null;
    const scheduledDate = input.scheduledDate?.trim() ? input.scheduledDate.trim() : null;
    const recurrenceRule = input.recurrenceRule?.trim() ? input.recurrenceRule.trim() : null;
    const completedAt = input.status === "COMPLETED" ? now : null;

    const stmt = this.connection.db.prepare(
      `INSERT INTO actions (
        id, workspace_id, project_id, goal_id, title, description, status, priority,
        due_date, scheduled_date, estimated_duration_minutes, recurrence_rule,
        created_at, updated_at, completed_at, archived_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL)`
    );

    stmt.run(
      id,
      input.workspaceId,
      input.projectId ?? null,
      input.goalId ?? null,
      input.title.trim(),
      description,
      input.status,
      input.priority,
      dueDate,
      scheduledDate,
      input.estimatedDurationMinutes ?? null,
      recurrenceRule,
      now,
      now,
      completedAt
    );

    return {
      id,
      workspaceId: input.workspaceId,
      projectId: input.projectId ?? null,
      goalId: input.goalId ?? null,
      title: input.title.trim(),
      description,
      status: input.status,
      priority: input.priority,
      dueDate,
      scheduledDate,
      estimatedDurationMinutes: input.estimatedDurationMinutes ?? null,
      recurrenceRule,
      createdAt: now,
      updatedAt: now,
      completedAt,
      archivedAt: null
    };
  }

  async findById(actionId: string): Promise<Action | null> {
    const stmt = this.connection.db.prepare(
      `SELECT ${COLUMNS} FROM actions WHERE id = ?`
    );
    const row = stmt.get(actionId) as ActionRow | undefined;
    return row ? mapAction(row) : null;
  }

  async listByWorkspace(
    workspaceId: string,
    filter?: ListActionsFilter
  ): Promise<Action[]> {
    let sql = `SELECT ${COLUMNS} FROM actions WHERE workspace_id = ?`;
    const params: (string | null)[] = [workspaceId];

    if (filter) {
      if (filter.projectId !== undefined) {
        if (filter.projectId === null) {
          sql += " AND project_id IS NULL";
        } else {
          sql += " AND project_id = ?";
          params.push(filter.projectId);
        }
      }
      if (filter.goalId !== undefined) {
        if (filter.goalId === null) {
          sql += " AND goal_id IS NULL";
        } else {
          sql += " AND goal_id = ?";
          params.push(filter.goalId);
        }
      }
      if (filter.standalone) {
        sql += " AND project_id IS NULL AND goal_id IS NULL";
      }
      if (filter.status !== undefined) {
        sql += " AND status = ?";
        params.push(filter.status);
      }
      if (!filter.includeArchived) {
        sql += " AND archived_at IS NULL";
      }
    } else {
      sql += " AND archived_at IS NULL";
    }

    sql += " ORDER BY created_at ASC";
    const rows = this.connection.db.prepare(sql).all(...params) as unknown as ActionRow[];
    return rows.map(mapAction);
  }

  async listByGoal(goalId: string): Promise<Action[]> {
    const stmt = this.connection.db.prepare(
      `SELECT ${COLUMNS} FROM actions WHERE goal_id = ? ORDER BY created_at ASC`
    );
    const rows = stmt.all(goalId) as unknown as ActionRow[];
    return rows.map(mapAction);
  }

  async listByProject(projectId: string): Promise<Action[]> {
    const stmt = this.connection.db.prepare(
      `SELECT ${COLUMNS} FROM actions WHERE project_id = ? ORDER BY created_at ASC`
    );
    const rows = stmt.all(projectId) as unknown as ActionRow[];
    return rows.map(mapAction);
  }

  async update(actionId: string, input: UpdateActionInput): Promise<Action> {
    const existing = await this.findById(actionId);
    if (!existing) {
      throw new Error(`Action not found: ${actionId}`);
    }

    const now = new Date().toISOString();
    const title = input.title !== undefined ? input.title.trim() : existing.title;
    const description =
      input.description !== undefined
        ? input.description === null || input.description.trim() === ""
          ? null
          : input.description.trim()
        : existing.description;
    const projectId = input.projectId !== undefined ? input.projectId : existing.projectId;
    const goalId = input.goalId !== undefined ? input.goalId : existing.goalId;
    const priority = input.priority ?? existing.priority;
    const dueDate =
      input.dueDate !== undefined
        ? input.dueDate === null || input.dueDate.trim() === ""
          ? null
          : input.dueDate.trim()
        : existing.dueDate;
    const scheduledDate =
      input.scheduledDate !== undefined
        ? input.scheduledDate === null || input.scheduledDate.trim() === ""
          ? null
          : input.scheduledDate.trim()
        : existing.scheduledDate;
    const estimatedDurationMinutes =
      input.estimatedDurationMinutes !== undefined
        ? input.estimatedDurationMinutes
        : existing.estimatedDurationMinutes;
    const recurrenceRule =
      input.recurrenceRule !== undefined
        ? input.recurrenceRule === null || input.recurrenceRule.trim() === ""
          ? null
          : input.recurrenceRule.trim()
        : existing.recurrenceRule;
    const archivedAt =
      input.archivedAt !== undefined ? input.archivedAt : existing.archivedAt;

    const stmt = this.connection.db.prepare(
      `UPDATE actions
       SET project_id = ?, goal_id = ?, title = ?, description = ?, priority = ?,
           due_date = ?, scheduled_date = ?, estimated_duration_minutes = ?,
           recurrence_rule = ?, archived_at = ?, updated_at = ?
       WHERE id = ?`
    );
    stmt.run(
      projectId,
      goalId,
      title,
      description,
      priority,
      dueDate,
      scheduledDate,
      estimatedDurationMinutes,
      recurrenceRule,
      archivedAt,
      now,
      actionId
    );

    return {
      ...existing,
      projectId,
      goalId,
      title,
      description,
      priority,
      dueDate,
      scheduledDate,
      estimatedDurationMinutes,
      recurrenceRule,
      archivedAt,
      updatedAt: now
    };
  }

  async updateStatus(
    actionId: string,
    status: ActionStatus,
    completedAt: string | null
  ): Promise<Action> {
    const existing = await this.findById(actionId);
    if (!existing) {
      throw new Error(`Action not found: ${actionId}`);
    }

    const now = new Date().toISOString();
    const stmt = this.connection.db.prepare(
      "UPDATE actions SET status = ?, completed_at = ?, updated_at = ? WHERE id = ?"
    );
    stmt.run(status, completedAt, now, actionId);

    return {
      ...existing,
      status,
      completedAt,
      updatedAt: now
    };
  }

  async delete(actionId: string): Promise<boolean> {
    const result = this.connection.db
      .prepare("DELETE FROM actions WHERE id = ?")
      .run(actionId);
    return Number(result.changes) > 0;
  }

  async saveExecution(
    actionId: string,
    input: RecordExecutionInput
  ): Promise<ActionExecutionData> {
    const now = new Date().toISOString();
    const actualStartedAt = input.actualStartedAt ?? null;
    const actualCompletedAt = input.actualCompletedAt ?? null;
    const actualDurationMinutes = input.actualDurationMinutes ?? null;
    const executionNote = input.executionNote?.trim() ? input.executionNote.trim() : null;

    const stmt = this.connection.db.prepare(
      `INSERT INTO action_executions (
        action_id, actual_started_at, actual_completed_at, actual_duration_minutes, execution_note, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?)
      ON CONFLICT(action_id) DO UPDATE SET
        actual_started_at = excluded.actual_started_at,
        actual_completed_at = excluded.actual_completed_at,
        actual_duration_minutes = excluded.actual_duration_minutes,
        execution_note = excluded.execution_note,
        updated_at = excluded.updated_at`
    );

    stmt.run(
      actionId,
      actualStartedAt,
      actualCompletedAt,
      actualDurationMinutes,
      executionNote,
      now
    );

    return {
      actionId,
      actualStartedAt,
      actualCompletedAt,
      actualDurationMinutes,
      executionNote
    };
  }

  async getExecution(actionId: string): Promise<ActionExecutionData | null> {
    const stmt = this.connection.db.prepare(
      `SELECT action_id, actual_started_at, actual_completed_at, actual_duration_minutes, execution_note, updated_at
       FROM action_executions WHERE action_id = ?`
    );
    const row = stmt.get(actionId) as ActionExecutionRow | undefined;
    return row ? mapExecution(row) : null;
  }

  async listRecentExecutions(
    workspaceId: string,
    sinceIso: string
  ): Promise<Array<ActionExecutionData & { estimatedDurationMinutes: number | null; dueDate: string | null }>> {
    const stmt = this.connection.db.prepare(
      `SELECT e.action_id, e.actual_started_at, e.actual_completed_at, e.actual_duration_minutes,
              e.execution_note, e.updated_at, a.estimated_duration_minutes, a.due_date
       FROM action_executions e
       INNER JOIN actions a ON a.id = e.action_id
       WHERE a.workspace_id = ? AND e.updated_at >= ?
       ORDER BY e.updated_at DESC`
    );
    const rows = stmt.all(workspaceId, sinceIso) as unknown as Array<
      ActionExecutionRow & { estimated_duration_minutes: number | null; due_date: string | null }
    >;
    return rows.map((row) => ({
      ...mapExecution(row),
      estimatedDurationMinutes: row.estimated_duration_minutes ?? null,
      dueDate: row.due_date ?? null
    }));
  }
}
