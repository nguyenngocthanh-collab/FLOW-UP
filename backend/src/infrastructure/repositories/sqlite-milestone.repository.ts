import { randomUUID } from "node:crypto";
import type { DatabaseConnection } from "../database/sqlite.ts";
import type {
  Milestone,
  MilestoneStatus,
  UpdateMilestoneInput
} from "../../modules/milestone/milestone.types.ts";
import type { MilestoneRepository } from "../../modules/milestone/milestone.repository.ts";

interface MilestoneRow {
  id: string;
  workspace_id: string;
  goal_id: string | null;
  project_id: string | null;
  title: string;
  description: string | null;
  completion_criteria: string | null;
  target_date: string | null;
  status: MilestoneStatus;
  created_at: string;
  updated_at: string;
  completed_at: string | null;
}

function mapMilestone(row: MilestoneRow): Milestone {
  return {
    id: row.id,
    workspaceId: row.workspace_id,
    goalId: row.goal_id,
    projectId: row.project_id,
    title: row.title,
    description: row.description,
    completionCriteria: row.completion_criteria ?? null,
    targetDate: row.target_date,
    status: row.status,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    completedAt: row.completed_at
  };
}

const COLUMNS = `id, workspace_id, goal_id, project_id, title, description, completion_criteria, target_date, status, created_at, updated_at, completed_at`;

export class SqliteMilestoneRepository implements MilestoneRepository {
  private readonly connection: DatabaseConnection;

  constructor(connection: DatabaseConnection) {
    this.connection = connection;
  }

  async createMilestone(input: {
    workspaceId: string;
    goalId: string | null;
    projectId: string | null;
    title: string;
    description: string | null;
    completionCriteria: string | null;
    targetDate: string | null;
  }): Promise<Milestone> {
    const id = randomUUID();
    const now = new Date().toISOString();
    const status: MilestoneStatus = "PENDING";
    const description = input.description?.trim() ? input.description.trim() : null;
    const completionCriteria = input.completionCriteria?.trim()
      ? input.completionCriteria.trim()
      : null;
    const targetDate = input.targetDate?.trim() ? input.targetDate.trim() : null;

    const stmt = this.connection.db.prepare(
      `INSERT INTO milestones (
        id, workspace_id, goal_id, project_id, title, description,
        completion_criteria, target_date, status, created_at, updated_at, completed_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL)`
    );

    stmt.run(
      id,
      input.workspaceId,
      input.goalId,
      input.projectId,
      input.title.trim(),
      description,
      completionCriteria,
      targetDate,
      status,
      now,
      now
    );

    return {
      id,
      workspaceId: input.workspaceId,
      goalId: input.goalId,
      projectId: input.projectId,
      title: input.title.trim(),
      description,
      completionCriteria,
      targetDate,
      status,
      createdAt: now,
      updatedAt: now,
      completedAt: null
    };
  }

  async findMilestoneById(milestoneId: string): Promise<Milestone | null> {
    const stmt = this.connection.db.prepare(
      `SELECT ${COLUMNS} FROM milestones WHERE id = ?`
    );
    const row = stmt.get(milestoneId) as MilestoneRow | undefined;
    return row ? mapMilestone(row) : null;
  }

  async listMilestonesByWorkspace(workspaceId: string): Promise<Milestone[]> {
    const stmt = this.connection.db.prepare(
      `SELECT ${COLUMNS} FROM milestones WHERE workspace_id = ? ORDER BY created_at ASC`
    );
    const rows = stmt.all(workspaceId) as unknown as MilestoneRow[];
    return rows.map(mapMilestone);
  }

  async listMilestonesByGoal(goalId: string): Promise<Milestone[]> {
    const stmt = this.connection.db.prepare(
      `SELECT ${COLUMNS} FROM milestones WHERE goal_id = ? ORDER BY created_at ASC`
    );
    const rows = stmt.all(goalId) as unknown as MilestoneRow[];
    return rows.map(mapMilestone);
  }

  async listMilestonesByProject(projectId: string): Promise<Milestone[]> {
    const stmt = this.connection.db.prepare(
      `SELECT ${COLUMNS} FROM milestones WHERE project_id = ? ORDER BY created_at ASC`
    );
    const rows = stmt.all(projectId) as unknown as MilestoneRow[];
    return rows.map(mapMilestone);
  }

  async updateMilestone(
    milestoneId: string,
    input: UpdateMilestoneInput
  ): Promise<Milestone> {
    const existing = await this.findMilestoneById(milestoneId);
    if (!existing) {
      throw new Error(`Milestone not found: ${milestoneId}`);
    }

    const now = new Date().toISOString();
    const title = input.title !== undefined ? input.title.trim() : existing.title;
    const description =
      input.description !== undefined
        ? input.description === null || input.description.trim() === ""
          ? null
          : input.description.trim()
        : existing.description;
    const completionCriteria =
      input.completionCriteria !== undefined
        ? input.completionCriteria === null || input.completionCriteria.trim() === ""
          ? null
          : input.completionCriteria.trim()
        : existing.completionCriteria;
    const targetDate =
      input.targetDate !== undefined
        ? input.targetDate === null || input.targetDate.trim() === ""
          ? null
          : input.targetDate.trim()
        : existing.targetDate;
    const goalId = input.goalId !== undefined ? input.goalId : existing.goalId;
    const projectId = input.projectId !== undefined ? input.projectId : existing.projectId;

    const stmt = this.connection.db.prepare(
      `UPDATE milestones
       SET title = ?, description = ?, completion_criteria = ?, target_date = ?,
           goal_id = ?, project_id = ?, updated_at = ?
       WHERE id = ?`
    );
    stmt.run(
      title,
      description,
      completionCriteria,
      targetDate,
      goalId,
      projectId,
      now,
      milestoneId
    );

    return {
      id: existing.id,
      workspaceId: existing.workspaceId,
      goalId,
      projectId,
      title,
      description,
      completionCriteria,
      targetDate,
      status: existing.status,
      createdAt: existing.createdAt,
      updatedAt: now,
      completedAt: existing.completedAt
    };
  }

  async completeMilestone(
    milestoneId: string,
    completedAt: string
  ): Promise<Milestone> {
    const existing = await this.findMilestoneById(milestoneId);
    if (!existing) {
      throw new Error(`Milestone not found: ${milestoneId}`);
    }

    const stmt = this.connection.db.prepare(
      `UPDATE milestones SET status = 'COMPLETED', completed_at = ?, updated_at = ?
       WHERE id = ?`
    );
    stmt.run(completedAt, completedAt, milestoneId);

    return {
      ...existing,
      status: "COMPLETED",
      updatedAt: completedAt,
      completedAt
    };
  }

  async reopenMilestone(milestoneId: string): Promise<Milestone> {
    const existing = await this.findMilestoneById(milestoneId);
    if (!existing) {
      throw new Error(`Milestone not found: ${milestoneId}`);
    }

    const now = new Date().toISOString();
    const stmt = this.connection.db.prepare(
      `UPDATE milestones SET status = 'PENDING', completed_at = NULL, updated_at = ?
       WHERE id = ?`
    );
    stmt.run(now, milestoneId);

    return {
      ...existing,
      status: "PENDING",
      updatedAt: now,
      completedAt: null
    };
  }

  async deleteMilestone(milestoneId: string): Promise<boolean> {
    const result = this.connection.db
      .prepare("DELETE FROM milestones WHERE id = ?")
      .run(milestoneId);
    return Number(result.changes) > 0;
  }
}
