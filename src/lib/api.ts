import type {
  Action,
  ActionPriority,
  ActionStatus,
  AgentChatResponse,
  AgentMentionRef,
  AgentReceiptItem,
  AgentRouteKind,
  AgentUndoRecord,
  AIClarification,
  AIFeasibility,
  AIProposal,
  ApproveProposalRequest,
  BusyWindowDTO,
  CapacityProfileDTO,
  DailyPlan,
  Execution,
  Goal,
  GoalPriorityTier,
  GoalStatus,
  Measurement,
  MeasurementRecord,
  Milestone,
  MutatedScope,
  ProactiveBriefingDTO,
  ProgressSummary,
  Project,
  ProjectStatus,
  RescheduleSuggestion,
  Schedule,
  SmartScheduleAnalysis,
  ProposedScheduleSlot,
  ThinkingRecordDTO,
  UserContext,
  Workspace,
} from '../types/domain';

export type {
  Action,
  ActionPriority,
  ActionStatus,
  AgentChatResponse,
  AgentMentionable,
  AgentMentionRef,
  AgentQuickReply,
  AgentReceiptItem,
  AgentRouteKind,
  AgentUndoRecord,
  AIClarification,
  AIFeasibility,
  AIProposal,
  AIProposalItem,
  ApproveProposalPlanFilter,
  ApproveProposalRequest,
  BusyWindowDTO,
  CapacityProfileDTO,
  DailyPlan,
  Execution,
  Goal,
  GoalPriorityTier,
  GoalStatus,
  Measurement,
  MeasurementRecord,
  Milestone,
  MutatedScope,
  ProactiveBriefingDTO,
  ProgressSummary,
  Project,
  ProjectStatus,
  RescheduleSuggestion,
  Schedule,
  SmartScheduleAnalysis,
  ProposedScheduleSlot,
  ThinkingRecordDTO,
  UserContext,
  Workspace,
} from '../types/domain';

const API_BASE_URL = (
  import.meta.env.DEV ? '' : (import.meta.env.VITE_API_BASE_URL ?? '')
)
  .replace(/\/api\/?$/, '')
  .replace(/\/$/, '');
const TOKEN_KEY = 'flow-up.access-token';
const WORKSPACE_KEY = 'flow-up.active-workspace';

export class ApiError extends Error {
  constructor(
    message: string,
    public readonly code: string,
    public readonly status: number,
  ) {
    super(message);
  }
}

export function getStoredToken(): string | null {
  return sessionStorage.getItem(TOKEN_KEY);
}
export function saveToken(token: string): void {
  sessionStorage.setItem(TOKEN_KEY, token);
}
export function clearToken(): void {
  sessionStorage.removeItem(TOKEN_KEY);
  sessionStorage.removeItem(WORKSPACE_KEY);
}
export function getStoredWorkspaceId(): string | null {
  return sessionStorage.getItem(WORKSPACE_KEY);
}
export function saveWorkspaceId(workspaceId: string | null): void {
  if (workspaceId) sessionStorage.setItem(WORKSPACE_KEY, workspaceId);
  else sessionStorage.removeItem(WORKSPACE_KEY);
}

async function request<T>(
  path: string,
  options: { method?: string; body?: unknown; auth?: boolean } = {},
): Promise<T> {
  const headers: Record<string, string> = { Accept: 'application/json' };
  if (options.body !== undefined) headers['Content-Type'] = 'application/json';
  const token = getStoredToken();
  if (options.auth !== false && token)
    headers.Authorization = `Bearer ${token}`;
  const workspaceId = getStoredWorkspaceId();
  if (options.auth !== false && workspaceId)
    headers['X-Workspace-Id'] = workspaceId;
  let response: Response;
  try {
    response = await fetch(`${API_BASE_URL}${path}`, {
      method: options.method ?? 'GET',
      headers,
      ...(options.body !== undefined
        ? { body: JSON.stringify(options.body) }
        : {}),
    });
  } catch {
    throw new ApiError(
      'Could not reach FLOW-UP. Check that the backend is running.',
      'NETWORK_ERROR',
      0,
    );
  }
  const result = (await response.json()) as {
    success: boolean;
    data?: T;
    error?: { code?: string; message?: string };
  };
  if (!response.ok || !result.success) {
    const code = result.error?.code ?? 'REQUEST_FAILED';
    if (response.status === 401 && options.auth !== false) clearToken();
    throw new ApiError(
      result.error?.message ?? `Request failed (${response.status}).`,
      code,
      response.status,
    );
  }
  return result.data as T;
}

export interface AgentStreamCallbacks {
  onMeta?: (data: {
    requestId: string;
    sessionId: string;
    route: AgentRouteKind;
    model: string;
  }) => void;
  onStatus?: (data: { step: string; label: string }) => void;
  onDelta?: (text: string) => void;
  onFinal?: (response: AgentChatResponse) => void;
  onError?: (error: { code: string; message: string }) => void;
}

export type AgentChatBody = {
  message: string;
  sessionId?: string;
  history?: Array<{ role: 'user' | 'assistant'; text: string }>;
  originalPrompt?: string;
  answers?: Record<string, string>;
  intentHint?: 'SCHEDULE_ADJUST' | 'GOAL_PLAN';
  screenContext?: {
    page?: string;
    selectedGoalId?: string | null;
    selectedProjectId?: string | null;
    planningDate?: string | null;
  };
  mentions?: AgentMentionRef[];
  timezone?: string;
  lang?: 'vi' | 'en';
  today?: string;
};

/** Parses one SSE frame (text between blank lines) into event + JSON data. */
export function parseSseFrame(
  frame: string,
): { event: string; data: unknown } | null {
  let event = 'message';
  const dataLines: string[] = [];
  for (const rawLine of frame.split('\n')) {
    const line = rawLine.replace(/\r$/, '');
    if (line.startsWith('event:')) event = line.slice(6).trim();
    else if (line.startsWith('data:')) dataLines.push(line.slice(5).trimStart());
  }
  if (dataLines.length === 0) return null;
  try {
    return { event, data: JSON.parse(dataLines.join('\n')) };
  } catch {
    return null;
  }
}

async function agentChatStream(
  body: AgentChatBody,
  callbacks: AgentStreamCallbacks,
  signal?: AbortSignal,
): Promise<void> {
  const headers: Record<string, string> = {
    Accept: 'text/event-stream',
    'Content-Type': 'application/json',
  };
  const token = getStoredToken();
  if (token) headers.Authorization = `Bearer ${token}`;
  const workspaceId = getStoredWorkspaceId();
  if (workspaceId) headers['X-Workspace-Id'] = workspaceId;

  let response: Response;
  try {
    response = await fetch(`${API_BASE_URL}/api/ai/agent/chat/stream`, {
      method: 'POST',
      headers,
      body: JSON.stringify(body),
      signal,
    });
  } catch (error) {
    if (signal?.aborted) throw error;
    throw new ApiError(
      'Could not reach FLOW-UP. Check that the backend is running.',
      'NETWORK_ERROR',
      0,
    );
  }
  if (!response.ok || !response.body) {
    let message = `Request failed (${response.status}).`;
    let code = 'REQUEST_FAILED';
    try {
      const json = (await response.json()) as {
        error?: { code?: string; message?: string };
      };
      message = json.error?.message ?? message;
      code = json.error?.code ?? code;
    } catch {
      /* non-JSON error body */
    }
    if (response.status === 401) clearToken();
    throw new ApiError(message, code, response.status);
  }

  const dispatch = (frame: string) => {
    const parsed = parseSseFrame(frame);
    if (!parsed) return;
    const data = parsed.data as Record<string, unknown>;
    switch (parsed.event) {
      case 'meta':
        callbacks.onMeta?.(
          data as unknown as Parameters<NonNullable<AgentStreamCallbacks['onMeta']>>[0],
        );
        break;
      case 'status':
        callbacks.onStatus?.(data as { step: string; label: string });
        break;
      case 'delta':
        if (typeof data.text === 'string') callbacks.onDelta?.(data.text);
        break;
      case 'final':
        callbacks.onFinal?.(data.response as AgentChatResponse);
        break;
      case 'error':
        callbacks.onError?.(data as { code: string; message: string });
        break;
    }
  };

  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true }).replace(/\r\n/g, '\n');
    let sep: number;
    while ((sep = buffer.indexOf('\n\n')) >= 0) {
      const frame = buffer.slice(0, sep);
      buffer = buffer.slice(sep + 2);
      dispatch(frame);
    }
  }
  if (buffer.trim()) dispatch(buffer);
}

const get = <T>(path: string) => request<T>(path);
const post = <T>(path: string, body?: unknown) =>
  request<T>(path, { method: 'POST', body: body ?? {} });
const patch = <T>(path: string, body: unknown) =>
  request<T>(path, { method: 'PATCH', body });
const del = <T>(path: string) => request<T>(path, { method: 'DELETE' });

export const api = {
  register: (email: string, password: string) =>
    request<{
      status: string;
      token: string | null;
      user?: UserContext;
      email?: string;
    }>('/api/auth/register', {
      method: 'POST',
      auth: false,
      body: { email, password },
    }),
  login: (email: string, password: string) =>
    request<{ user: UserContext; token: string }>('/api/auth/login', {
      method: 'POST',
      auth: false,
      body: { email, password },
    }),
  session: () => get<{ user: UserContext }>('/api/auth/session'),
  logout: () => post<{ message: string }>('/api/auth/logout'),
  initializeWorkspace: () => post<Workspace>('/api/workspaces/initialize'),
  workspaces: () => get<Workspace[]>('/api/workspaces'),
  createWorkspace: (name: string) =>
    post<Workspace>('/api/workspaces', { name }),
  createDemoWorkspace: (lang: 'vi' | 'en' = 'vi') =>
    post<Workspace>('/api/workspaces/demo-seed', { lang }),
  deleteWorkspace: (id: string) =>
    del<{ deleted: boolean }>(`/api/workspaces/${encodeURIComponent(id)}`),
  currentWorkspace: () => get<Workspace>('/api/workspaces/current'),
  workspaceOverview: () =>
    get<{
      workspace: Workspace;
      projects: Project[];
      goalSummary: { goalCount: number } | null;
    }>('/api/workspaces/overview'),

  // Projects
  projects: (goalId?: string | null) =>
    get<Project[]>(
      goalId === undefined
        ? '/api/projects'
        : `/api/projects?goalId=${encodeURIComponent(goalId === null ? 'null' : goalId)}`,
    ),
  createProject: (body: {
    name: string;
    description?: string | null;
    goalId?: string | null;
    status?: ProjectStatus;
    startDate?: string | null;
    deadline?: string | null;
  }) => post<Project>('/api/projects', body),
  project: (id: string) =>
    get<Project>(`/api/projects/${encodeURIComponent(id)}`),
  updateProject: (
    id: string,
    body: {
      name?: string;
      description?: string | null;
      goalId?: string | null;
      status?: ProjectStatus;
      startDate?: string | null;
      deadline?: string | null;
    },
  ) => patch<Project>(`/api/projects/${encodeURIComponent(id)}`, body),
  archiveProject: (id: string) =>
    post<Project>(`/api/projects/${encodeURIComponent(id)}/archive`),
  deleteProject: (id: string) =>
    del<{ deleted: boolean }>(`/api/projects/${encodeURIComponent(id)}`),

  // Goals
  goals: () => get<Goal[]>('/api/goals'),
  goal: (id: string) => get<Goal>(`/api/goals/${encodeURIComponent(id)}`),
  createGoal: (body: {
    title: string;
    description?: string | null;
    category?: string | null;
    successCriteria?: string | null;
    targetDate?: string | null;
    status?: GoalStatus;
    priorityTier?: GoalPriorityTier;
    timeAllocationWeight?: number | null;
  }) => post<Goal>('/api/goals', body),
  updateGoal: (
    id: string,
    body: {
      title?: string;
      description?: string | null;
      category?: string | null;
      successCriteria?: string | null;
      targetDate?: string | null;
      status?: GoalStatus;
      priorityTier?: GoalPriorityTier;
      timeAllocationWeight?: number | null;
    },
  ) => patch<Goal>(`/api/goals/${encodeURIComponent(id)}`, body),
  archiveGoal: (id: string) =>
    post<Goal>(`/api/goals/${encodeURIComponent(id)}/archive`),
  deleteGoal: (id: string) =>
    del<{ deleted: boolean }>(`/api/goals/${encodeURIComponent(id)}`),

  // Milestones
  allMilestones: () => get<Milestone[]>('/api/milestones'),
  milestones: (goalId: string) =>
    get<Milestone[]>(`/api/goals/${encodeURIComponent(goalId)}/milestones`),
  projectMilestones: (projectId: string) =>
    get<Milestone[]>(`/api/projects/${encodeURIComponent(projectId)}/milestones`),
  createMilestone: (body: {
    goalId?: string | null;
    projectId?: string | null;
    title: string;
    description?: string | null;
    completionCriteria?: string | null;
    targetDate?: string | null;
  }) => post<Milestone>('/api/milestones', body),
  completeMilestone: (id: string) =>
    post<Milestone>(`/api/milestones/${encodeURIComponent(id)}/complete`),
  reopenMilestone: (id: string) =>
    post<Milestone>(`/api/milestones/${encodeURIComponent(id)}/reopen`),
  updateMilestone: (
    id: string,
    body: {
      goalId?: string | null;
      projectId?: string | null;
      title?: string;
      description?: string | null;
      completionCriteria?: string | null;
      targetDate?: string | null;
    },
  ) => patch<Milestone>(`/api/milestones/${encodeURIComponent(id)}`, body),
  deleteMilestone: (id: string) =>
    del<{ deleted: boolean }>(`/api/milestones/${encodeURIComponent(id)}`),

  // Actions
  allActions: () => get<Action[]>('/api/actions'),
  actions: (goalId: string) =>
    get<Action[]>(`/api/goals/${encodeURIComponent(goalId)}/actions`),
  projectActions: (projectId: string) =>
    get<Action[]>(`/api/projects/${encodeURIComponent(projectId)}/actions`),
  createAction: (body: {
    projectId?: string | null;
    goalId?: string | null;
    title: string;
    description?: string | null;
    priority?: ActionPriority;
    dueDate?: string | null;
    scheduledDate?: string | null;
    estimatedDurationMinutes?: number | null;
    recurrenceRule?: string | null;
  }) => post<Action>('/api/actions', body),
  updateActionStatus: (id: string, status: ActionStatus) =>
    patch<Action>(`/api/actions/${encodeURIComponent(id)}/status`, { status }),
  updateAction: (
    id: string,
    body: {
      projectId?: string | null;
      goalId?: string | null;
      title?: string;
      description?: string | null;
      priority?: ActionPriority;
      dueDate?: string | null;
      scheduledDate?: string | null;
      estimatedDurationMinutes?: number | null;
      recurrenceRule?: string | null;
    },
  ) => patch<Action>(`/api/actions/${encodeURIComponent(id)}`, body),
  archiveAction: (id: string) =>
    post<Action>(`/api/actions/${encodeURIComponent(id)}/archive`),
  deleteAction: (id: string) =>
    del<{ deleted: boolean }>(`/api/actions/${encodeURIComponent(id)}`),
  recordExecution: (
    id: string,
    body: {
      actualStartedAt?: string | null;
      actualCompletedAt?: string | null;
      actualDurationMinutes?: number | null;
      executionNote?: string | null;
    },
  ) =>
    post<Execution>(`/api/actions/${encodeURIComponent(id)}/execution`, body),
  execution: (id: string) =>
    get<Execution | null>(`/api/actions/${encodeURIComponent(id)}/execution`),

  // Progress & Measurements
  progress: (goalId: string) =>
    get<ProgressSummary>(`/api/progress/goals/${encodeURIComponent(goalId)}`),
  measurements: (goalId: string) =>
    get<Measurement[]>(`/api/goals/${encodeURIComponent(goalId)}/measurements`),
  createMeasurement: (body: {
    goalId: string;
    label: string;
    valueType: Measurement['valueType'];
    unit?: string | null;
    targetValue?: number | string | boolean | null;
  }) => post<Measurement>('/api/measurements', body),
  updateMeasurement: (
    id: string,
    body: {
      label?: string;
      unit?: string | null;
      targetValue?: number | string | boolean | null;
    },
  ) => patch<Measurement>(`/api/measurements/${encodeURIComponent(id)}`, body),
  archiveMeasurement: (id: string) =>
    del<Measurement>(`/api/measurements/${encodeURIComponent(id)}`),
  measurementHistory: (id: string) =>
    get<MeasurementRecord[]>(
      `/api/measurements/${encodeURIComponent(id)}/history`,
    ),
  recordMeasurement: (
    id: string,
    body: { value: number | string | boolean; note?: string },
  ) =>
    post<MeasurementRecord>(
      `/api/measurements/${encodeURIComponent(id)}/records`,
      body,
    ),

  // AI
  understandGoal: (input: string) =>
    post<AIClarification>('/api/ai/goal-understanding', { input }),
  assessGoalFeasibility: (input: string) =>
    post<AIFeasibility>('/api/ai/feasibility', { input }),
  proposeGoalStructure: (input: string) =>
    post<AIProposal>('/api/ai/goal-proposals', { input }),
  getAIProposal: (id: string) =>
    get<AIProposal>(`/api/ai/proposals/${encodeURIComponent(id)}`),
  applyAIProposal: (
    id: string,
    selection: { selectedItemIds: string[]; editedData: unknown },
  ) =>
    post<{
      proposalId: string;
      status: string;
      operations: {
        operation: string;
        success: boolean;
        entityId?: string;
        errorCode?: string;
      }[];
    }>(`/api/ai/proposals/${encodeURIComponent(id)}/apply`, { selection }),
  rejectAIProposal: (id: string) =>
    post<AIProposal>(`/api/ai/proposals/${encodeURIComponent(id)}/reject`),
  analyzeSmartSchedule: (body: {
    dailyCapacityMinutes?: number;
    workStartHour?: number;
    workEndHour?: number;
    maxContinuousMinutes?: number;
    bufferMinutes?: number;
    lang?: 'vi' | 'en';
    today?: string;
  } = {}) => post<SmartScheduleAnalysis>('/api/ai/smart-schedule', body),
  applySmartSchedule: (body: {
    schedules?: ProposedScheduleSlot[];
    reschedules?: RescheduleSuggestion[];
  }) =>
    post<{ appliedCount: number; results: Array<{ id: string; success: boolean; error?: string }> }>(
      '/api/ai/smart-schedule/apply',
      body,
    ),
  agentChat: (body: AgentChatBody) =>
    post<AgentChatResponse>('/api/ai/agent/chat', body),
  agentChatStream,
  agentSessions: () =>
    get<Array<{ id: string; title: string | null; updatedAt: string }>>('/api/ai/agent/sessions'),
  agentSession: (id: string) =>
    get<{
      session: { id: string; title: string | null };
      messages: Array<{ id: string; role: 'user' | 'assistant'; contentText: string; payload: AgentChatResponse | null }>;
    }>(`/api/ai/agent/sessions/${encodeURIComponent(id)}`),
  approveAgentProposal: (
    proposalId: string,
    body: ApproveProposalRequest,
  ) =>
    post<{
      proposalId: string;
      receiptId?: string;
      summary: string;
      items: AgentReceiptItem[];
      undo: AgentUndoRecord;
      mutatedScopes?: MutatedScope[];
      partialFailure?: boolean;
    }>(`/api/ai/agent/proposals/${encodeURIComponent(proposalId)}/approve`, body),
  rejectAgentProposal: (proposalId: string, body?: { reason?: string }) =>
    post<{ rejected: boolean; reason?: string }>(
      `/api/ai/agent/proposals/${encodeURIComponent(proposalId)}/reject`,
      body ?? {},
    ),
  agentExecute: (body: { operations: unknown[]; sessionId?: string; timezone?: string; lang?: 'vi' | 'en' }) =>
    post<{
      receiptId?: string;
      summary: string;
      items: AgentReceiptItem[];
      undo: AgentUndoRecord;
      mutatedScopes?: MutatedScope[];
      partialFailure?: boolean;
    }>('/api/ai/agent/execute', body),
  agentUndo: (undoOrReceipt: AgentUndoRecord | { receiptId: string }) =>
    post<{ reverted: number; mutatedScopes?: MutatedScope[] }>(
      '/api/ai/agent/undo',
      'receiptId' in undoOrReceipt ? { receiptId: undoOrReceipt.receiptId } : { undo: undoOrReceipt },
    ),
  undoAgentReceipt: (receiptId: string) =>
    post<{ reverted: number; mutatedScopes?: MutatedScope[] }>(
      `/api/ai/agent/receipts/${encodeURIComponent(receiptId)}/undo`,
    ),
  listMemory: (kind?: ThinkingRecordDTO['kind']) =>
    get<ThinkingRecordDTO[]>(`/api/ai/memory${kind ? `?kind=${encodeURIComponent(kind)}` : ''}`),
  saveMemory: (body: {
    kind: ThinkingRecordDTO['kind'];
    title: string;
    summary: string;
    impactLevel?: 'SOFT' | 'COMMITTED';
    revisitConditions?: string[];
    revisitAfterDate?: string | null;
  }) => post<ThinkingRecordDTO>('/api/ai/memory', body),
  confirmMemory: (id: string) =>
    post<ThinkingRecordDTO>(`/api/ai/memory/${encodeURIComponent(id)}/confirm`),
  updateMemory: (
    id: string,
    patch: {
      title?: string;
      summary?: string;
      revisitConditions?: string[];
      revisitAfterDate?: string | null;
    },
  ) =>
    request<ThinkingRecordDTO>(`/api/ai/memory/${encodeURIComponent(id)}`, { method: 'PATCH', body: patch }),
  deleteMemory: (id: string) =>
    del<{ deleted: boolean }>(`/api/ai/memory/${encodeURIComponent(id)}`),
  getCapacity: (lang: 'vi' | 'en' = 'vi') =>
    get<CapacityProfileDTO>(`/api/ai/capacity?lang=${lang}`),
  updateCapacity: (body: {
    baseDailyCapacityMinutes?: number;
    workStartHour?: number;
    workEndHour?: number;
    maxContinuousMinutes?: number;
    bufferMinutes?: number;
    busyWindows?: BusyWindowDTO[];
    lang?: 'vi' | 'en';
  }) => patch<CapacityProfileDTO>('/api/ai/capacity', body),
  submitCapacityFeedback: (body: { sentiment: 'OVERLOADED' | 'BALANCED' | 'UNDERLOADED'; note?: string; lang?: 'vi' | 'en' }) =>
    post<CapacityProfileDTO>('/api/ai/capacity/feedback', body),
  getProactiveBriefing: (params?: {
    lang?: 'vi' | 'en';
    timezone?: string;
    today?: string;
    hour?: number;
  }) => {
    const qs = new URLSearchParams();
    if (params?.lang) qs.set('lang', params.lang);
    if (params?.timezone) qs.set('timezone', params.timezone);
    if (params?.today) qs.set('today', params.today);
    if (typeof params?.hour === 'number') qs.set('hour', String(params.hour));
    const query = qs.toString();
    return get<ProactiveBriefingDTO>(`/api/ai/proactive/briefing${query ? `?${query}` : ''}`);
  },

  // Planning
  createDailyPlan: (date: string) =>
    post<DailyPlan>('/api/planning/daily-plans', { date }),
  dailyPlan: (date: string) =>
    get<{ dailyPlan: DailyPlan; schedules: Schedule[] }>(
      `/api/planning/daily-plans/${encodeURIComponent(date)}`,
    ),
  schedules: (startDate: string, endDate: string) =>
    get<Schedule[]>(
      `/api/planning/schedules?startDate=${encodeURIComponent(startDate)}&endDate=${encodeURIComponent(endDate)}`,
    ),
  createSchedule: (body: {
    actionId: string;
    startAt: string;
    endAt: string;
    dailyPlanId?: string | null;
  }) => post<Schedule>('/api/planning/schedules', body),
  updateSchedule: (
    id: string,
    body: { startAt?: string; endAt?: string; dailyPlanId?: string | null },
  ) => patch<Schedule>(`/api/planning/schedules/${encodeURIComponent(id)}`, body),
  deleteSchedule: (id: string) =>
    del<{ deleted: boolean }>(
      `/api/planning/schedules/${encodeURIComponent(id)}`,
    ),
};
