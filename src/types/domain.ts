export interface UserContext {
  userId: string;
  email: string | null;
  isAuthenticated: true;
}

export interface Workspace {
  id: string;
  userId: string;
  name: string;
  createdAt: string;
  updatedAt: string;
}

export type GoalStatus = 'ACTIVE' | 'ON_HOLD' | 'COMPLETED' | 'CANCELLED' | 'ARCHIVED';
export type GoalPriorityTier = 'TIER_1' | 'TIER_2' | 'MAINTENANCE' | 'ON_HOLD' | 'SOMEDAY';

export interface Goal {
  id: string;
  workspaceId: string;
  title: string;
  description: string | null;
  category: string | null;
  successCriteria: string | null;
  targetDate: string | null;
  status: GoalStatus;
  priorityTier: GoalPriorityTier;
  timeAllocationWeight: number | null;
  createdAt: string;
  updatedAt: string;
  archivedAt: string | null;
}

export type ProjectStatus = 'ACTIVE' | 'ON_HOLD' | 'COMPLETED' | 'CANCELLED' | 'ARCHIVED';

export interface Project {
  id: string;
  workspaceId: string;
  goalId: string | null;
  name: string;
  description: string | null;
  status: ProjectStatus;
  startDate: string | null;
  deadline: string | null;
  createdAt: string;
  updatedAt: string;
  archivedAt: string | null;
}

export interface Milestone {
  id: string;
  workspaceId: string;
  goalId: string | null;
  projectId: string | null;
  title: string;
  description: string | null;
  completionCriteria: string | null;
  targetDate: string | null;
  status: 'PENDING' | 'COMPLETED';
  createdAt: string;
  updatedAt: string;
  completedAt: string | null;
}

export type ActionStatus = 'TODO' | 'IN_PROGRESS' | 'COMPLETED' | 'CANCELLED';
export type ActionPriority = 'LOW' | 'MEDIUM' | 'HIGH' | 'URGENT';

export interface Action {
  id: string;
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
  createdAt: string;
  updatedAt: string;
  completedAt: string | null;
  archivedAt: string | null;
}

export interface Execution {
  actionId: string;
  actualStartedAt: string | null;
  actualCompletedAt: string | null;
  actualDurationMinutes: number | null;
  executionNote: string | null;
}

export interface Measurement {
  id: string;
  goalId: string;
  label: string;
  description: string | null;
  valueType: 'NUMBER' | 'TEXT' | 'BOOLEAN';
  unit: string | null;
  targetValue: number | string | boolean | null;
  createdAt: string;
  updatedAt: string;
  archivedAt: string | null;
}

export interface MeasurementRecord {
  id: string;
  measurementId: string;
  value: number | string | boolean;
  recordedAt: string;
  createdAt: string;
  note: string | null;
}

export interface DailyPlan {
  id: string;
  userId: string;
  date: string;
  createdAt: string;
  updatedAt: string;
}

export interface Schedule {
  id: string;
  actionId: string;
  dailyPlanId: string | null;
  startAt: string;
  endAt: string;
  createdAt: string;
  updatedAt: string;
}

export interface ProgressSummary {
  goalId: string;
  goalProgress: {
    goalId: string;
    progressValue: number | null;
    calculationStatus: string;
    contributingSources: string[];
    calculationContext: Record<string, unknown>;
  };
  measurementProgress: Array<{
    measurementId: string;
    currentValue: unknown;
    targetValue: unknown;
    progressValue: number | null;
    calculationStatus: string;
  }>;
  actionCompletion: {
    totalActions: number | null;
    completedActions: number | null;
    incompleteActions?: number | null;
    completionValue: number | null;
    calculationStatus: string;
    calculationContext?: Record<string, unknown>;
  } | null;
  milestoneCompletion?: {
    totalMilestones: number;
    completedMilestones: number;
    completionValue: number | null;
  } | null;
  projectSummary?: {
    totalProjects: number;
    completedProjects: number;
    activeProjects: number;
  } | null;
  childGoalProgress: unknown[];
  calculationStatus: string;
}

export interface AIClarification {
  outcome: string;
  successCriteria: string[];
  knownFacts: string[];
  assumptions: string[];
  missingInformation: string[];
  questions: {
    id: string;
    prompt: string;
    why: string;
    answerType: string;
    required: boolean;
    options: string[];
  }[];
  provenance: 'NEEDS_CONFIRMATION';
}

export interface AIFeasibility {
  assessment: 'FEASIBLE' | 'CONCERN' | 'INSUFFICIENT_INFORMATION';
  summary: string;
  concerns: string[];
  alternatives: string[];
  assumptions: string[];
  missingInformation: string[];
  provenance: 'AI_PROPOSED';
}

export interface AIProposalItem {
  id: string;
  type: 'GOAL' | 'PROJECT' | 'MILESTONE' | 'ACTION' | 'MEASUREMENT';
  title: string;
  description: string;
  targetDate: string | null;
  parentItemId: string | null;
  rationale: string;
  valueType?: 'NUMBER' | 'TEXT' | 'BOOLEAN' | null;
  unit?: string | null;
  targetValue?: number | string | boolean | null;
}

export interface AIProposal {
  id: string;
  status: string;
  proposalData: {
    summary: string;
    items: AIProposalItem[];
    provenance: 'AI_PROPOSED';
    applicationResults?: {
      operation: string;
      success: boolean;
      entityId?: string;
      errorCode?: string;
    }[];
  };
}

export interface DailyLoadMetrics {
  date: string;
  scheduledMinutes: number;
  dueUnscheduledMinutes: number;
  totalLoadMinutes: number;
  capacityMinutes: number;
  loadRatio: number;
  longestStreakMinutes: number;
  riskLevel: 'HEALTHY' | 'TIGHT' | 'OVERLOADED';
}

export interface ProposedScheduleSlot {
  id: string;
  actionId: string;
  actionTitle: string;
  priority: string;
  date: string;
  startAt: string;
  endAt: string;
  durationMinutes: number;
  reason: string;
}

export interface RescheduleSuggestion {
  id: string;
  kind: 'MOVE_SCHEDULE' | 'SHIFT_DUE_DATE';
  actionId: string;
  actionTitle: string;
  scheduleId?: string;
  fromDate: string;
  toDate: string;
  proposedStartAt?: string;
  proposedEndAt?: string;
  reason: string;
}

export interface SmartScheduleAnalysis {
  generatedAt: string;
  settings: {
    dailyCapacityMinutes: number;
    workStartHour: number;
    workEndHour: number;
    maxContinuousMinutes: number;
    bufferMinutes: number;
  };
  dailyLoads: DailyLoadMetrics[];
  burnoutScore: number;
  burnoutLevel: 'LOW' | 'MODERATE' | 'HIGH';
  overdueCount: number;
  unscheduledCount: number;
  warnings: string[];
  advice: string[];
  proposedSchedules: ProposedScheduleSlot[];
  rescheduleSuggestions: RescheduleSuggestion[];
}

export interface AgentQuestion {
  id: string;
  question: string;
  options: string[];
  recommendedOption?: string;
  allowCustom: boolean;
  why?: string;
}

export interface AgentReceiptItem {
  label: string;
  detail?: string;
  success?: boolean;
  error?: string;
}

export interface AgentUndoRecord {
  createdGoalIds: string[];
  createdProjectIds: string[];
  createdMilestoneIds: string[];
  createdActionIds: string[];
  createdMeasurementIds: string[];
  createdScheduleIds: string[];
  movedSchedules: Array<{ scheduleId: string; startAt: string; endAt: string }>;
  shiftedActions: Array<{ actionId: string; dueDate: string | null; scheduledDate: string | null }>;
}

export type MutatedScope =
  | 'goals'
  | 'projects'
  | 'milestones'
  | 'actions'
  | 'schedules'
  | 'measurements';

export interface AgentMentionRef {
  entityType: 'goal' | 'project' | 'milestone' | 'action';
  entityId: string;
  title?: string;
}

export interface AgentMentionable {
  entityType: 'goal' | 'project' | 'milestone' | 'action';
  entityId: string;
  title: string;
  subtitle?: string;
}

export interface AgentQuickReply {
  id: string;
  label: string;
  value: string;
  isDefault?: boolean;
}

export interface ApproveProposalPlanFilter {
  includeProject?: boolean;
  milestoneIndices?: number[];
  actionIndices?: number[];
  measurementIndices?: number[];
}

export interface ApproveProposalRequest {
  optionId?: string;
  selectedOperationIndices?: number[];
  planFilter?: ApproveProposalPlanFilter;
  lang?: 'vi' | 'en';
  timezone?: string;
}

export interface AgentPreviewItem {
  actionLabel: string;
  targetTitle: string;
  impact?: string;
  opIndex?: number;
  subItemType?: 'goal' | 'project' | 'milestone' | 'action' | 'measurement';
  subIndex?: number;
}

export interface AgentTradeOffChoice {
  optionId: string;
  label: string;
  rationale: string;
  impactSummary: string;
  isRecommended?: boolean;
  operations: unknown[];
}

export interface AgentPlanBlueprint {
  title: string;
  rationale?: string;
  expectedOutcome?: string;
  estimatedResources?: string[];
  estimatedCosts?: string[];
  risks?: Array<{ risk: string; mitigation: string }>;
  assumptions?: string[];
  project?: { name: string; description?: string; deadline?: string | null };
  milestones?: Array<{ title: string; targetDate?: string | null; completionCriteria?: string }>;
  measurements?: Array<{ label: string; valueType: string; unit?: string | null; targetValue?: unknown }>;
  actions?: Array<{ title: string; priority?: string; dueDate?: string | null; estimatedDurationMinutes?: number }>;
}

export interface AgentCitation {
  title: string;
  url: string;
  snippet?: string;
}

export interface AgentMemoryUpdate {
  id?: string;
  kind: 'USER_CONTEXT' | 'ANALYSIS' | 'DECISION';
  title: string;
  summary: string;
  status: string;
  impactLevel: 'SOFT' | 'COMMITTED';
}

export interface ThinkingRecordDTO {
  id: string;
  kind: 'USER_CONTEXT' | 'ANALYSIS' | 'DECISION';
  title: string;
  summary: string;
  provenance: 'USER_CONFIRMED' | 'SYSTEM_DERIVED' | 'AI_INFERRED';
  status: 'DRAFT_INFERRED' | 'CONFIRMED' | 'REVISIT_DUE' | 'SUPERSEDED' | 'ARCHIVED';
  impactLevel: 'SOFT' | 'COMMITTED';
  revisitConditions: string[];
  revisitAfterDate: string | null;
  updatedAt: string;
}

export interface BusyWindowDTO {
  daysOfWeek: number[];
  startMinute: number;
  endMinute: number;
  label: string;
}

export interface CapacityProfileDTO {
  dailyCapacityMinutes: number;
  baselineMinutes: number;
  workStartHour: number;
  workEndHour: number;
  maxContinuousMinutes: number;
  bufferMinutes: number;
  busyWindows?: BusyWindowDTO[];
  fatigueSignal: 'NONE' | 'MILD' | 'HIGH';
  durationCalibrationFactor?: number;
  durationSampleCount?: number;
  calibrationReasons: string[];
}

export type ProactiveTriggerKind =
  | 'MORNING_BRIEFING'
  | 'EVENING_WRAPUP'
  | 'OVERLOAD_WARNING'
  | 'OVERDUE_ALERT'
  | 'REVISIT_DUE';

export interface ProactiveBriefingActionDTO {
  id: string;
  label: string;
  prompt: string;
}

export interface ProactiveBriefingDTO {
  hasBriefing: boolean;
  stateFingerprint: string;
  cached: boolean;
  generatedAt: string;
  triggers: ProactiveTriggerKind[];
  tone: 'info' | 'warning';
  title: string;
  message: string;
  highlights: string[];
  actions: ProactiveBriefingActionDTO[];
  revisitRecordIds?: string[];
}

export type AgentRouteKind =
  | 'CHITCHAT_INFO'
  | 'FAST_ACTION'
  | 'PLANNER'
  | 'EMOTIONAL_SUPPORT';

export interface AgentDebugTrace {
  requestId: string;
  route: AgentRouteKind;
  model: string;
  thinkingBudget: number;
  ttftMs: number | null;
  totalLatencyMs: number;
  inputTokens: number;
  outputTokens: number;
  cachedTokens: number;
  stepCount: number;
  escalated: boolean;
  toolsCalled: Array<{
    name: string;
    durationMs: number;
    cached: boolean;
    ok: boolean;
  }>;
}

export interface AgentChatResponse {
  debugTrace?: AgentDebugTrace;
  status: 'OUT_OF_SCOPE' | 'ASK_QUESTIONS' | 'EXECUTED' | 'NEEDS_CONFIRMATION' | 'INFO';
  reply: string;
  intent: 'SCHEDULE_ADJUST' | 'GOAL_PLAN' | 'WORKSPACE_SUMMARY' | 'OUT_OF_SCOPE' | 'UNIVERSAL';
  sessionId?: string;
  contextHint?: string;
  questions?: AgentQuestion[];
  questionContext?: {
    originalPrompt: string;
    intent: 'SCHEDULE_ADJUST' | 'GOAL_PLAN';
  };
  receipt?: {
    summary: string;
    items: AgentReceiptItem[];
    undo: AgentUndoRecord;
  };
  receiptId?: string;
  partialFailure?: boolean;
  proposalId?: string;
  preview?: AgentPreviewItem[];
  choices?: AgentTradeOffChoice[];
  planBlueprint?: AgentPlanBlueprint;
  warnings?: string[];
  assumptions?: string[];
  quickReplies?: AgentQuickReply[];
  extractedConstraints?: Record<string, unknown>;
  mutatedScopes?: MutatedScope[];
  citations?: AgentCitation[];
  memoryUpdates?: AgentMemoryUpdate[];
  capacitySummary?: {
    dailyCapacityMinutes: number;
    fatigueSignal: 'NONE' | 'MILD' | 'HIGH';
    reasons: string[];
  };
  confirmation?: {
    riskLevel: 'MODERATE' | 'HIGH';
    reason: string;
    primaryLabel: string;
    primaryOperations: unknown[];
    lighterLabel?: string;
    lighterOperations?: unknown[];
  };
}
