/**
 * FLOW-UP — SQLite Database Schema & Migrations
 *
 * Enforces:
 * - Foreign keys enabled
 * - Multiple owner-scoped workspaces per user
 * - Independent top-level Goals with priority tiers and optional time allocation weights
 * - Projects with optional primary Goal (Goal 0..1 -> Projects 0..N)
 * - Milestones belonging to exactly one Goal OR one Project
 * - Actions belonging to a Project, directly to a Goal, or standalone
 */

export const SCHEMA_SQL = `
-- Workspaces are user-owned containers; a user may have multiple.
CREATE TABLE IF NOT EXISTS workspaces (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  name TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

-- Goals: desired outcomes or future states (top-level, no recursive parent_goal_id)
CREATE TABLE IF NOT EXISTS goals (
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

-- Projects: bounded deliverables, optionally associated with one primary Goal
CREATE TABLE IF NOT EXISTS projects (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  goal_id TEXT REFERENCES goals(id) ON DELETE SET NULL,
  name TEXT NOT NULL,
  description TEXT,
  status TEXT NOT NULL DEFAULT 'ACTIVE',
  start_date TEXT,
  deadline TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  archived_at TEXT
);

-- Milestones: verifiable checkpoints belonging to exactly one Goal OR one Project
CREATE TABLE IF NOT EXISTS milestones (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  goal_id TEXT REFERENCES goals(id) ON DELETE CASCADE,
  project_id TEXT REFERENCES projects(id) ON DELETE CASCADE,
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

-- Actions: executable work belonging to a Project, directly to a Goal, or standalone
CREATE TABLE IF NOT EXISTS actions (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  project_id TEXT REFERENCES projects(id) ON DELETE SET NULL,
  goal_id TEXT REFERENCES goals(id) ON DELETE SET NULL,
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

-- Action executions table
CREATE TABLE IF NOT EXISTS action_executions (
  action_id TEXT PRIMARY KEY REFERENCES actions(id) ON DELETE CASCADE,
  actual_started_at TEXT,
  actual_completed_at TEXT,
  actual_duration_minutes INTEGER,
  execution_note TEXT,
  updated_at TEXT NOT NULL
);

-- Daily Plans table
CREATE TABLE IF NOT EXISTS daily_plans (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  date TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE(user_id, date)
);

-- Schedules table
CREATE TABLE IF NOT EXISTS schedules (
  id TEXT PRIMARY KEY,
  action_id TEXT NOT NULL REFERENCES actions(id) ON DELETE CASCADE,
  daily_plan_id TEXT REFERENCES daily_plans(id) ON DELETE SET NULL,
  start_at TEXT NOT NULL,
  end_at TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

-- B06 Measurement definitions and immutable value history.
CREATE TABLE IF NOT EXISTS measurements (
  id TEXT PRIMARY KEY,
  goal_id TEXT NOT NULL REFERENCES goals(id) ON DELETE CASCADE,
  label TEXT NOT NULL,
  description TEXT,
  value_type TEXT NOT NULL,
  unit TEXT,
  target_value TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  archived_at TEXT
);

CREATE TABLE IF NOT EXISTS measurement_records (
  id TEXT PRIMARY KEY,
  measurement_id TEXT NOT NULL REFERENCES measurements(id) ON DELETE CASCADE,
  value_json TEXT NOT NULL,
  recorded_at TEXT NOT NULL,
  created_at TEXT NOT NULL,
  note TEXT
);

-- B10 AI workflow records
CREATE TABLE IF NOT EXISTS ai_proposals (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  operation_type TEXT NOT NULL,
  proposal_type TEXT NOT NULL,
  status TEXT NOT NULL,
  proposal_data TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS ai_usage (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id TEXT NOT NULL,
  created_at TEXT NOT NULL
);

-- Schema migration history
CREATE TABLE IF NOT EXISTS schema_migrations (
  version TEXT PRIMARY KEY,
  applied_at TEXT NOT NULL
);

-- Universal Adaptive Agent: Persistent Sessions & Messages
CREATE TABLE IF NOT EXISTS agent_sessions (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  workspace_id TEXT NOT NULL,
  title TEXT,
  working_memory_json TEXT NOT NULL DEFAULT '{}',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS agent_messages (
  id TEXT PRIMARY KEY,
  session_id TEXT NOT NULL REFERENCES agent_sessions(id) ON DELETE CASCADE,
  role TEXT NOT NULL,
  content_text TEXT NOT NULL,
  payload_json TEXT,
  created_at TEXT NOT NULL
);

-- Server-Owned Proposals & Idempotent Execution Receipts
CREATE TABLE IF NOT EXISTS agent_proposals (
  id TEXT PRIMARY KEY,
  session_id TEXT,
  user_id TEXT NOT NULL,
  workspace_id TEXT NOT NULL,
  kind TEXT NOT NULL,
  status TEXT NOT NULL,
  risk_level TEXT NOT NULL,
  title TEXT,
  summary TEXT,
  impact_json TEXT,
  options_json TEXT NOT NULL,
  selected_option_id TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  expires_at TEXT
);

CREATE TABLE IF NOT EXISTS agent_execution_receipts (
  id TEXT PRIMARY KEY,
  session_id TEXT,
  proposal_id TEXT,
  user_id TEXT NOT NULL,
  workspace_id TEXT NOT NULL,
  summary TEXT NOT NULL,
  items_json TEXT NOT NULL,
  undo_payload_json TEXT NOT NULL,
  reverted_at TEXT,
  created_at TEXT NOT NULL
);

-- Thinking & Decision Memory Layer (Independent of Planning)
CREATE TABLE IF NOT EXISTS agent_thinking_records (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  workspace_id TEXT NOT NULL,
  kind TEXT NOT NULL,
  title TEXT NOT NULL,
  summary TEXT NOT NULL,
  body_json TEXT NOT NULL DEFAULT '{}',
  provenance TEXT NOT NULL,
  status TEXT NOT NULL,
  impact_level TEXT NOT NULL,
  revisit_conditions_json TEXT NOT NULL DEFAULT '[]',
  revisit_after_date TEXT,
  superseded_by_id TEXT,
  source_session_id TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS agent_record_links (
  id TEXT PRIMARY KEY,
  record_id TEXT NOT NULL REFERENCES agent_thinking_records(id) ON DELETE CASCADE,
  target_type TEXT NOT NULL,
  target_id TEXT NOT NULL,
  relation TEXT NOT NULL,
  created_at TEXT NOT NULL
);

-- Adaptive Capacity Profiles & Execution Signals
CREATE TABLE IF NOT EXISTS user_capacity_profiles (
  user_id TEXT NOT NULL,
  workspace_id TEXT NOT NULL,
  daily_capacity_minutes INTEGER NOT NULL,
  work_start_hour INTEGER NOT NULL,
  work_end_hour INTEGER NOT NULL,
  max_continuous_minutes INTEGER NOT NULL,
  buffer_minutes INTEGER NOT NULL,
  busy_windows_json TEXT NOT NULL DEFAULT '[]',
  calibration_meta_json TEXT NOT NULL DEFAULT '{}',
  updated_at TEXT NOT NULL,
  PRIMARY KEY (user_id, workspace_id)
);

CREATE TABLE IF NOT EXISTS execution_signals (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  workspace_id TEXT NOT NULL,
  action_id TEXT,
  goal_id TEXT,
  signal_type TEXT NOT NULL,
  metadata_json TEXT NOT NULL DEFAULT '{}',
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS agent_telemetry (
  id TEXT PRIMARY KEY,
  request_id TEXT NOT NULL,
  session_id TEXT,
  user_id TEXT NOT NULL,
  workspace_id TEXT NOT NULL,
  receipt_id TEXT,
  route TEXT NOT NULL,
  model TEXT NOT NULL,
  thinking_budget INTEGER NOT NULL DEFAULT 0,
  ttft_ms INTEGER,
  total_latency_ms INTEGER NOT NULL,
  input_tokens INTEGER NOT NULL DEFAULT 0,
  output_tokens INTEGER NOT NULL DEFAULT 0,
  cached_tokens INTEGER NOT NULL DEFAULT 0,
  step_count INTEGER NOT NULL DEFAULT 0,
  tool_calls_json TEXT NOT NULL DEFAULT '[]',
  tool_valid INTEGER NOT NULL DEFAULT 1,
  escalated INTEGER NOT NULL DEFAULT 0,
  undo_triggered INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL,
  created_at TEXT NOT NULL
);
`;

export const INDEXES_SQL = `
CREATE INDEX IF NOT EXISTS idx_workspaces_user_id ON workspaces(user_id, created_at);
CREATE INDEX IF NOT EXISTS idx_goals_workspace_id ON goals(workspace_id);
CREATE INDEX IF NOT EXISTS idx_goals_priority_tier ON goals(workspace_id, priority_tier);
CREATE INDEX IF NOT EXISTS idx_projects_workspace_id ON projects(workspace_id);
CREATE INDEX IF NOT EXISTS idx_projects_goal_id ON projects(goal_id);
CREATE INDEX IF NOT EXISTS idx_milestones_workspace_id ON milestones(workspace_id);
CREATE INDEX IF NOT EXISTS idx_milestones_goal_id ON milestones(goal_id);
CREATE INDEX IF NOT EXISTS idx_milestones_project_id ON milestones(project_id);
CREATE INDEX IF NOT EXISTS idx_actions_workspace_id ON actions(workspace_id);
CREATE INDEX IF NOT EXISTS idx_actions_project_id ON actions(project_id);
CREATE INDEX IF NOT EXISTS idx_actions_goal_id ON actions(goal_id);
CREATE INDEX IF NOT EXISTS idx_actions_due_date ON actions(workspace_id, due_date);
CREATE INDEX IF NOT EXISTS idx_actions_scheduled_date ON actions(workspace_id, scheduled_date);
CREATE INDEX IF NOT EXISTS idx_daily_plans_user_date ON daily_plans(user_id, date);
CREATE INDEX IF NOT EXISTS idx_schedules_action_id ON schedules(action_id);
CREATE INDEX IF NOT EXISTS idx_schedules_daily_plan_id ON schedules(daily_plan_id);
CREATE INDEX IF NOT EXISTS idx_measurements_goal_id ON measurements(goal_id);
CREATE INDEX IF NOT EXISTS idx_measurement_records_measurement_recorded
  ON measurement_records(measurement_id, recorded_at, created_at);
CREATE INDEX IF NOT EXISTS idx_ai_proposals_user_created
  ON ai_proposals(user_id, created_at);
CREATE INDEX IF NOT EXISTS idx_ai_usage_user_created
  ON ai_usage(user_id, created_at);
CREATE INDEX IF NOT EXISTS idx_agent_sessions_user_ws
  ON agent_sessions(user_id, workspace_id, updated_at);
CREATE INDEX IF NOT EXISTS idx_agent_messages_session_created
  ON agent_messages(session_id, created_at);
CREATE INDEX IF NOT EXISTS idx_agent_proposals_user_ws
  ON agent_proposals(user_id, workspace_id, created_at);
CREATE INDEX IF NOT EXISTS idx_agent_receipts_user_ws
  ON agent_execution_receipts(user_id, workspace_id, created_at);
CREATE INDEX IF NOT EXISTS idx_agent_thinking_user_ws
  ON agent_thinking_records(user_id, workspace_id, kind, status, updated_at);
CREATE INDEX IF NOT EXISTS idx_agent_links_record
  ON agent_record_links(record_id);
CREATE INDEX IF NOT EXISTS idx_agent_links_target
  ON agent_record_links(target_type, target_id);
CREATE INDEX IF NOT EXISTS idx_execution_signals_user_ws_created
  ON execution_signals(user_id, workspace_id, created_at);
CREATE INDEX IF NOT EXISTS idx_agent_telemetry_ws_created
  ON agent_telemetry(workspace_id, created_at);
CREATE INDEX IF NOT EXISTS idx_agent_telemetry_receipt
  ON agent_telemetry(receipt_id);
`;

/** Additive guards keep parent links workspace-scoped even when rows bypass services. */
export const DOMAIN_GUARDS_SQL = `
CREATE TRIGGER IF NOT EXISTS guard_project_goal_workspace_insert
BEFORE INSERT ON projects
WHEN NEW.goal_id IS NOT NULL AND NOT EXISTS (
  SELECT 1 FROM goals WHERE id = NEW.goal_id AND workspace_id = NEW.workspace_id
)
BEGIN SELECT RAISE(ABORT, 'PROJECT_GOAL_WORKSPACE_MISMATCH'); END;
CREATE TRIGGER IF NOT EXISTS guard_project_goal_workspace_update
BEFORE UPDATE OF goal_id, workspace_id ON projects
WHEN NEW.goal_id IS NOT NULL AND NOT EXISTS (
  SELECT 1 FROM goals WHERE id = NEW.goal_id AND workspace_id = NEW.workspace_id
)
BEGIN SELECT RAISE(ABORT, 'PROJECT_GOAL_WORKSPACE_MISMATCH'); END;

CREATE TRIGGER IF NOT EXISTS guard_action_parent_insert
BEFORE INSERT ON actions
WHEN (NEW.project_id IS NOT NULL AND NEW.goal_id IS NOT NULL)
  OR (NEW.project_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM projects WHERE id = NEW.project_id AND workspace_id = NEW.workspace_id
  ))
  OR (NEW.goal_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM goals WHERE id = NEW.goal_id AND workspace_id = NEW.workspace_id
  ))
BEGIN SELECT RAISE(ABORT, 'ACTION_PARENT_INVALID'); END;
CREATE TRIGGER IF NOT EXISTS guard_action_parent_update
BEFORE UPDATE OF project_id, goal_id, workspace_id ON actions
WHEN (NEW.project_id IS NOT NULL AND NEW.goal_id IS NOT NULL)
  OR (NEW.project_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM projects WHERE id = NEW.project_id AND workspace_id = NEW.workspace_id
  ))
  OR (NEW.goal_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM goals WHERE id = NEW.goal_id AND workspace_id = NEW.workspace_id
  ))
BEGIN SELECT RAISE(ABORT, 'ACTION_PARENT_INVALID'); END;

CREATE TRIGGER IF NOT EXISTS guard_milestone_parent_insert
BEFORE INSERT ON milestones
WHEN ((NEW.goal_id IS NULL) = (NEW.project_id IS NULL))
  OR (NEW.goal_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM goals WHERE id = NEW.goal_id AND workspace_id = NEW.workspace_id
  ))
  OR (NEW.project_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM projects WHERE id = NEW.project_id AND workspace_id = NEW.workspace_id
  ))
BEGIN SELECT RAISE(ABORT, 'MILESTONE_PARENT_INVALID'); END;
CREATE TRIGGER IF NOT EXISTS guard_milestone_parent_update
BEFORE UPDATE OF goal_id, project_id, workspace_id ON milestones
WHEN ((NEW.goal_id IS NULL) = (NEW.project_id IS NULL))
  OR (NEW.goal_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM goals WHERE id = NEW.goal_id AND workspace_id = NEW.workspace_id
  ))
  OR (NEW.project_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM projects WHERE id = NEW.project_id AND workspace_id = NEW.workspace_id
  ))
BEGIN SELECT RAISE(ABORT, 'MILESTONE_PARENT_INVALID'); END;
`;
