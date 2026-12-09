import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { App } from '../src/app/App';
import { PlanningCalendar } from '../src/features/planning/PlanningCalendar';

afterEach(() => {
  cleanup();
  sessionStorage.clear();
  vi.restoreAllMocks();
});

async function openWorkspaceFromManager() {
  await screen.findByRole('heading', { name: 'Your workspaces', level: 1 });
  fireEvent.click(await screen.findByRole('button', { name: 'Open workspace' }));
  await screen.findByRole('heading', { name: 'Your space to grow' });
}

describe('FLOW-UP application', () => {
  it('manages multiple workspaces, opens one in its own scope, and deletes another', async () => {
    sessionStorage.setItem('flow-up.access-token', 'session-token');
    let workspaces = [
      { id: 'ws-old', userId: 'user-1', name: 'Old space', createdAt: '2026-01-01', updatedAt: '2026-01-01' },
    ];
    vi.stubGlobal('confirm', vi.fn(() => true));
    vi.stubGlobal('fetch', vi.fn().mockImplementation(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const method = init?.method ?? 'GET';
      let data: unknown = [];
      if (url.endsWith('/api/auth/session')) data = { user: { userId: 'user-1', email: 'person@example.com', isAuthenticated: true } };
      else if (url.endsWith('/api/workspaces') && method === 'GET') data = workspaces;
      else if (url.endsWith('/api/workspaces') && method === 'POST') {
        const body = JSON.parse(String(init?.body));
        const created = { id: 'ws-new', userId: 'user-1', name: body.name, createdAt: '2026-02-01', updatedAt: '2026-02-01' };
        workspaces = [...workspaces, created];
        data = created;
      } else if (url.endsWith('/api/workspaces/ws-old') && method === 'DELETE') {
        workspaces = workspaces.filter((item) => item.id !== 'ws-old');
        data = { deleted: true };
      } else if (url.endsWith('/api/workspaces/overview')) {
        data = { workspace: { ...workspaces.find((item) => item.id === (init?.headers as Record<string, string>)?.['X-Workspace-Id'])! }, projects: [], goalSummary: null };
      }
      return { ok: true, status: 200, json: async () => ({ success: true, data }) };
    }));

    render(<App />);
    await screen.findByText('Old space');
    fireEvent.click(screen.getByRole('button', { name: '+ Create workspace' }));
    expect(await screen.findByRole('dialog', { name: 'Create a workspace' })).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('Workspace name'), { target: { value: 'Research' } });
    fireEvent.click(screen.getByRole('button', { name: 'Create workspace' }));
    await screen.findByText('Research');
    fireEvent.click(screen.getAllByRole('button', { name: 'Open workspace' })[1]);
    await screen.findByRole('heading', { name: 'Your space to grow' });
    expect(fetch).toHaveBeenCalledWith('/api/workspaces/overview', expect.objectContaining({ headers: expect.objectContaining({ 'X-Workspace-Id': 'ws-new' }) }));

    fireEvent.click(screen.getByRole('button', { name: 'Manage workspaces' }));
    await screen.findByRole('heading', { name: 'Your workspaces', level: 1 });
    fireEvent.click(screen.getAllByRole('button', { name: 'Delete' })[0]);
    await waitFor(() => expect(fetch).toHaveBeenCalledWith('/api/workspaces/ws-old', expect.objectContaining({ method: 'DELETE' })));
    expect(screen.queryByText('Old space')).not.toBeInTheDocument();
  });

  it('renders the sign-in screen for a new session', () => {
    render(<App />);
    expect(
      screen.getByRole('heading', { name: 'Welcome back' }),
    ).toBeInTheDocument();
    expect(screen.getByLabelText('Email address')).toBeInTheDocument();
    expect(screen.getByLabelText('Password')).toBeInTheDocument();
  });

  it('switches to registration without leaving the page', () => {
    render(<App />);
    fireEvent.click(
      screen.getByRole('button', { name: 'Create an account' }),
    );
    expect(
      screen.getByRole('heading', { name: 'Create your account' }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole('button', { name: 'Create account' }),
    ).toBeInTheDocument();
  });

  it('shows the workspace shell after restoring an authenticated session', async () => {
    sessionStorage.setItem('flow-up.access-token', 'session-token');
    vi.stubGlobal(
      'fetch',
      vi.fn().mockImplementation(async (input: RequestInfo | URL) => {
        const url = String(input);
        const data = url.endsWith('/api/auth/session')
          ? {
              user: {
                userId: 'user-1',
                email: 'person@example.com',
                isAuthenticated: true,
              },
            }
          : url.endsWith('/api/workspaces')
            ? [{ id: 'ws-1', userId: 'user-1', name: 'Personal Workspace', createdAt: '', updatedAt: '' }]
            : url.endsWith('/api/workspaces/overview')
            ? {
                workspace: {
                  id: 'ws-1',
                  userId: 'user-1',
                  name: 'Personal Workspace',
                  createdAt: '',
                  updatedAt: '',
                },
                projects: [],
                goalSummary: null,
              }
            : url.endsWith('/api/goals/hierarchy')
              ? []
              : [];
        return {
          ok: true,
          status: 200,
          json: async () => ({ success: true, data }),
        };
      }),
    );
    render(<App />);
    await openWorkspaceFromManager();
    expect(screen.getByText('Personal Workspace')).toBeInTheDocument();
    expect(fetch).toHaveBeenCalledWith(
      '/api/auth/session',
      expect.objectContaining({
        headers: expect.objectContaining({
          Authorization: 'Bearer session-token',
        }),
      }),
    );
  });

  it('loads the home completed-action count from saved actions', async () => {
    sessionStorage.setItem('flow-up.access-token', 'session-token');
    const goal = {
      id: 'goal-1', workspaceId: 'ws-1',
      title: 'Learn Spanish', description: null, category: null, successCriteria: null,
      targetDate: null, status: 'ACTIVE', priorityTier: 'TIER_1', timeAllocationWeight: null,
      createdAt: '', updatedAt: '', archivedAt: null,
    };
    vi.stubGlobal('fetch', vi.fn().mockImplementation(async (input: RequestInfo | URL) => {
      const url = String(input);
      const data = url.endsWith('/api/auth/session')
        ? { user: { userId: 'user-1', email: 'person@example.com', isAuthenticated: true } }
        : url.endsWith('/api/workspaces') ? [{ id: 'ws-1', userId: 'user-1', name: 'Personal Workspace', createdAt: '', updatedAt: '' }]
          : url.endsWith('/api/workspaces/overview')
          ? { workspace: { id: 'ws-1', userId: 'user-1', name: 'Personal Workspace', createdAt: '', updatedAt: '' }, projects: [], goalSummary: null }
          : url.endsWith('/api/goals') ? [goal]
              : url.endsWith('/api/actions') ? [
                  { id: 'action-1', status: 'COMPLETED' },
                  { id: 'action-2', status: 'TODO' },
                ]
                : [];
      return { ok: true, status: 200, json: async () => ({ success: true, data }) };
    }));

    render(<App />);
    await openWorkspaceFromManager();
    const label = (await screen.findAllByText('COMPLETED ACTIONS'))[0];
    expect(label.parentElement).toHaveTextContent('1');
    expect(fetch).toHaveBeenCalledWith(
      '/api/actions', expect.objectContaining({ method: 'GET' }),
    );
  });

  it('creates a measurement and records a value inside its Goal', async () => {
    sessionStorage.setItem('flow-up.access-token', 'session-token');
    const goal = {
      id: 'goal-measure', workspaceId: 'ws-1',
      title: 'Build a running habit', description: null, category: null, successCriteria: null,
      targetDate: null, status: 'ACTIVE', priorityTier: 'TIER_1', timeAllocationWeight: null,
      createdAt: '', updatedAt: '', archivedAt: null,
    };
    let measurement: Record<string, unknown> | null = null;
    const records: Record<string, unknown>[] = [];
    vi.stubGlobal('fetch', vi.fn().mockImplementation(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const method = init?.method ?? 'GET';
      let data: unknown = [];
      if (url.endsWith('/api/auth/session')) data = { user: { userId: 'user-1', email: 'person@example.com', isAuthenticated: true } };
      else if (url.endsWith('/api/workspaces')) data = [{ id: 'ws-1', userId: 'user-1', name: 'Personal Workspace', createdAt: '', updatedAt: '' }];
      else if (url.endsWith('/api/workspaces/overview')) data = { workspace: { id: 'ws-1', userId: 'user-1', name: 'Personal Workspace', createdAt: '', updatedAt: '' }, projects: [], goalSummary: null };
      else if (url.endsWith('/api/goals')) data = [goal];
      else if (url.endsWith('/api/actions')) data = [];
      else if (url.endsWith('/api/progress/goals/goal-measure')) data = { goalId: goal.id, calculationStatus: 'RULE_NOT_CONFIGURED', goalProgress: { goalId: goal.id, progressValue: null, calculationStatus: 'RULE_NOT_CONFIGURED' }, actionCompletion: null, measurementProgress: [], childGoalProgress: [] };
      else if (url.endsWith('/api/goals/goal-measure/measurements')) data = measurement ? [measurement] : [];
      else if (url.endsWith('/history')) data = [...records];
      else if (url === '/api/measurements' && method === 'POST') {
        const body = JSON.parse(String(init?.body));
        measurement = { id: 'measurement-1', goalId: goal.id, label: body.label, description: null, valueType: body.valueType, unit: body.unit, targetValue: body.targetValue, createdAt: '', updatedAt: '', archivedAt: null };
        data = measurement;
      } else if (url.endsWith('/records') && method === 'POST') {
        const body = JSON.parse(String(init?.body));
        const record = { id: 'record-1', measurementId: 'measurement-1', value: body.value, recordedAt: '2026-11-18T10:00:00.000Z', createdAt: '', note: null };
        records.unshift(record);
        data = record;
      }
      return { ok: true, status: 200, json: async () => ({ success: true, data }) };
    }));

    render(<App />);
    await openWorkspaceFromManager();
    fireEvent.click(within(screen.getByRole('navigation', { name: 'Main navigation' })).getByRole('button', { name: /Goals/ }));
    fireEvent.click(await screen.findByText('Build a running habit'));
    fireEvent.click(await screen.findByRole('button', { name: '+ Add measurement' }));
    fireEvent.change(screen.getByLabelText('What will you measure?'), { target: { value: 'Runs per week' } });
    fireEvent.change(screen.getByLabelText('Unit (optional)'), { target: { value: 'runs' } });
    fireEvent.change(screen.getByLabelText('Target (optional)'), { target: { value: '3' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save measurement' }));
    await screen.findByText('Runs per week');
    fireEvent.change(screen.getByLabelText('Record value'), { target: { value: '2' } });
    fireEvent.click(screen.getByRole('button', { name: 'Record' }));
    await waitFor(() => expect(fetch).toHaveBeenCalledWith('/api/measurements/measurement-1/records', expect.objectContaining({ method: 'POST' })));
    expect(await screen.findByText(/2 runs · Target 3 runs/)).toBeInTheDocument();
  });

  it('opens an evidence-based Goal review with separate outcome and action progress', async () => {
    sessionStorage.setItem('flow-up.access-token', 'session-token');
    const goal = {
      id: 'goal-review', workspaceId: 'ws-1', projectId: null, parentGoalId: null,
      title: 'Run a 5K', description: null, targetDate: null, status: 'ACTIVE',
      createdAt: '', updatedAt: '', archivedAt: null,
    };
    vi.stubGlobal('fetch', vi.fn().mockImplementation(async (input: RequestInfo | URL) => {
      const url = String(input);
      const data = url.endsWith('/api/auth/session')
        ? { user: { userId: 'user-1', email: 'person@example.com', isAuthenticated: true } }
        : url.endsWith('/api/workspaces') ? [{ id: 'ws-1', userId: 'user-1', name: 'Personal Workspace', createdAt: '', updatedAt: '' }]
          : url.endsWith('/api/workspaces/overview')
          ? { workspace: { id: 'ws-1', userId: 'user-1', name: 'Personal Workspace', createdAt: '', updatedAt: '' }, projects: [], goalSummary: null }
          : url.endsWith('/api/goals/hierarchy') ? [{ goal, children: [] }]
            : url.endsWith('/api/goals') ? [goal]
              : url.endsWith('/api/progress/goals/goal-review') ? { goalId: goal.id, goalProgress: { goalId: goal.id, progressValue: null, calculationStatus: 'RULE_NOT_CONFIGURED' }, actionCompletion: { totalActions: 2, completedActions: 1, incompleteActions: 1, completionValue: 50, calculationStatus: 'CALCULATED' }, measurementProgress: [], childGoalProgress: [] }
              : url.endsWith('/api/actions') ? [
                  { id: 'action-review', goalId: goal.id, projectId: null, title: 'Complete first run', status: 'COMPLETED', archivedAt: null },
                  { id: 'action-review-open', goalId: goal.id, projectId: null, title: 'Plan next run', status: 'TODO', archivedAt: null },
                ]
                : url.endsWith('/api/goals/goal-review/actions') ? [{ id: 'action-review', goalId: goal.id, title: 'Complete first run', status: 'COMPLETED', archivedAt: null }]
                  : url.endsWith('/api/goals/goal-review/measurements') ? [{ id: 'measurement-review', goalId: goal.id, label: 'Distance', valueType: 'NUMBER', unit: 'km', targetValue: 5, archivedAt: null }]
                    : url.endsWith('/api/actions/action-review/execution') ? { actionId: 'action-review', actualCompletedAt: '2026-11-17T09:00:00Z', executionNote: 'Ran in the park' }
                      : url.endsWith('/api/measurements/measurement-review/history') ? [{ id: 'record-review', measurementId: 'measurement-review', value: 2.5, recordedAt: '2026-11-17T09:00:00Z', note: null }]
                        : [];
      return { ok: true, status: 200, json: async () => ({ success: true, data }) };
    }));

    render(<App />);
    await openWorkspaceFromManager();
    fireEvent.click(within(screen.getByRole('navigation', { name: 'Main navigation' })).getByRole('button', { name: /Review/ }));
    expect(await screen.findByRole('heading', { name: 'Run a 5K' })).toBeInTheDocument();
    expect(screen.getByText('Not configured')).toBeInTheDocument();
    expect(screen.getByText('1 / 2')).toBeInTheDocument();
    expect(await screen.findByText('Ran in the park')).toBeInTheDocument();
    expect(await screen.findByText('2.5 km')).toBeInTheDocument();
  });

  it('keeps the month grid fixed and chooses an expansion direction from available space', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true, status: 200, json: async () => ({ success: true, data: [] }) })));
    let viewportWidth = 700; let viewportHeight = 500;
    const positions: Record<string, [number, number]> = {
      '2027-02-01': [0, 0], '2027-02-07': [6, 0], '2027-02-22': [0, 3],
      '2027-02-28': [6, 3], '2027-02-17': [3, 2],
    };
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
      if (this.classList.contains('calendar-month__viewport')) return { left: 100, top: 200, right: 100 + viewportWidth, bottom: 200 + viewportHeight, width: viewportWidth, height: viewportHeight, x: 100, y: 200, toJSON: () => ({}) } as DOMRect;
      const [column, row] = positions[this.dataset.date ?? ''] ?? [3, 2];
      const cellWidth = Math.min(100, viewportWidth / 7); const cellHeight = Math.min(120, viewportHeight / 4);
      const left = 100 + column * cellWidth; const top = 200 + row * cellHeight;
      return { left, top, right: left + cellWidth, bottom: top + cellHeight, width: cellWidth, height: cellHeight, x: left, y: top, toJSON: () => ({}) } as DOMRect;
    });
    const { container } = render(<PlanningCalendar actions={[]} goals={[]} projects={[]} actionsLoaded actionsLoadError={false} initialDate="2027-02-17" onRefreshActions={vi.fn()} onOpenGoal={vi.fn()} onLogExecution={vi.fn()} />);
    await waitFor(() => expect(screen.queryByText('Loading schedules…')).not.toBeInTheDocument());
    fireEvent.click(screen.getByRole('button', { name: 'Month' }));
    await waitFor(() => expect(container.querySelectorAll('.calendar-date[data-date]')).toHaveLength(28));
    const dates = [...container.querySelectorAll<HTMLElement>('.calendar-date[data-date]')];
    const snapshot = () => dates.map((cell) => {
      const { left, top, width, height } = cell.getBoundingClientRect();
      return { date: cell.dataset.date, left, top, width, height, gridColumn: cell.style.gridColumn, gridRow: cell.style.gridRow };
    });
    const before = snapshot();
    const directions = [
      ['2027-02-01', 'right-down'], ['2027-02-07', 'left-down'],
      ['2027-02-22', 'right-up'], ['2027-02-28', 'left-up'], ['2027-02-17', 'right-up'],
    ] as const;
    for (const [date, direction] of directions) {
      fireEvent.click(container.querySelector(`[data-date="${date}"] .calendar-date__number`)!);
      await waitFor(() => expect(container.querySelector('.calendar-date__floating')).toHaveAttribute('data-phase', 'open'));
      const card = container.querySelector('.calendar-date__floating');
      expect(card).toHaveClass(`calendar-date__floating--${direction}`);
      expect(card).toHaveAttribute('role', 'region');
      const source = container.querySelector<HTMLElement>(`[data-date="${date}"]`)!;
      const cell = source.getBoundingClientRect(); const viewport = container.querySelector('.calendar-month__viewport')!.getBoundingClientRect();
      const left = Number.parseFloat((card as HTMLElement).style.left); const top = Number.parseFloat((card as HTMLElement).style.top);
      const width = Number.parseFloat((card as HTMLElement).style.width); const height = Number.parseFloat((card as HTMLElement).style.height);
      const anchors: Record<string, [number, number]> = {
        'right-down': [left, top], 'left-down': [left + width, top],
        'right-up': [left, top + height], 'left-up': [left + width, top + height],
      };
      const expectedAnchors: Record<string, [number, number]> = {
        'right-down': [cell.left - viewport.left, cell.top - viewport.top],
        'left-down': [cell.right - viewport.left, cell.top - viewport.top],
        'right-up': [cell.left - viewport.left, cell.bottom - viewport.top],
        'left-up': [cell.right - viewport.left, cell.bottom - viewport.top],
      };
      expect(anchors[direction][0]).toBeCloseTo(expectedAnchors[direction][0]);
      expect(anchors[direction][1]).toBeCloseTo(expectedAnchors[direction][1]);
      expect(snapshot()).toEqual(before);
    }
    expect(container.querySelectorAll('.calendar-date[data-date]')).toHaveLength(28);
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(container.querySelector('.calendar-date__floating')).toHaveAttribute('data-phase', 'closing');
    await waitFor(() => expect(container.querySelector('.calendar-date__floating')).toBeNull());
    fireEvent.click(container.querySelector('[data-date="2027-02-17"] .calendar-date__number')!);
    await waitFor(() => expect(container.querySelector('.calendar-date__floating')).toHaveAttribute('data-phase', 'open'));
    viewportWidth = 320; viewportHeight = 260;
    fireEvent(window, new Event('resize'));
    await waitFor(() => {
      const card = container.querySelector<HTMLElement>('.calendar-date__floating');
      expect(Number.parseFloat(card?.style.width ?? '0')).toBeLessThan(320);
      expect(Number.parseFloat(card?.style.height ?? '0')).toBeLessThan(260);
      expect(Number.parseFloat(card?.style.left ?? '0') + Number.parseFloat(card?.style.width ?? '0')).toBeLessThanOrEqual(320);
      expect(Number.parseFloat(card?.style.top ?? '0') + Number.parseFloat(card?.style.height ?? '0')).toBeLessThanOrEqual(260);
    });
    vi.stubGlobal('matchMedia', () => ({ matches: true } as MediaQueryList));
    fireEvent.click(container.querySelector('[data-date="2027-02-17"] .calendar-date__number')!);
    await waitFor(() => expect(container.querySelector('.calendar-date__floating')).toBeNull());
    fireEvent.click(container.querySelector('[data-date="2027-02-17"] .calendar-date__number')!);
    expect(container.querySelector('.calendar-date__floating')).toHaveAttribute('data-phase', 'open');
  });

  it('loads scheduled work, moves a session, and schedules an open Action from the calendar', async () => {
    const goals = [{ id: 'goal-calendar', title: 'Build a running habit' }] as never[];
    const actions = [
      { id: 'action-scheduled', goalId: 'goal-calendar', milestoneId: null, title: 'Morning run', description: null, status: 'IN_PROGRESS', archivedAt: null },
      { id: 'action-open', goalId: 'goal-calendar', milestoneId: null, title: 'Prepare running shoes', description: null, status: 'TODO', archivedAt: null },
    ] as never[];
    let records = [{ id: 'schedule-1', actionId: 'action-scheduled', dailyPlanId: 'plan-1', startAt: '2026-11-18T09:00:00.000Z', endAt: '2026-11-18T10:00:00.000Z' }];
    vi.stubGlobal('fetch', vi.fn().mockImplementation(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const method = init?.method ?? 'GET';
      let data: unknown = records;
      if (url.startsWith('/api/planning/schedules?')) data = records;
      else if (url === '/api/planning/schedules/schedule-1' && method === 'PATCH') {
        const body = JSON.parse(String(init?.body));
        records = records.map((item) => item.id === 'schedule-1' ? { ...item, ...body } : item);
        data = records[0];
      } else if (url === '/api/planning/schedules' && method === 'POST') {
        const body = JSON.parse(String(init?.body));
        const created = { id: 'schedule-2', ...body };
        records = [...records, created]; data = created;
      }
      return { ok: true, status: 200, json: async () => ({ success: true, data }) };
    }));
    render(<PlanningCalendar actions={actions} goals={goals} projects={[]} actionsLoaded actionsLoadError={false} initialDate="2026-11-18" onRefreshActions={vi.fn()} onOpenGoal={vi.fn()} onLogExecution={vi.fn()} />);

    await waitFor(() => expect(screen.queryByText('Loading schedules…')).not.toBeInTheDocument());
    expect(await screen.findByText('Morning run')).toBeInTheDocument();
    expect(screen.getByText('Prepare running shoes')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Month' }));
    expect(await screen.findByRole('heading', { name: 'tháng 11 năm 2026' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Expand Thứ Tư, 18 tháng 11' }));
    expect(screen.getByRole('button', { name: 'Collapse Thứ Tư, 18 tháng 11' })).toHaveAttribute('aria-expanded', 'true');
    expect(screen.getAllByText('Morning run')).toHaveLength(2);
    expect(document.querySelector('.calendar-date__floating')).toHaveAttribute('data-phase', 'open');
    fireEvent.click(screen.getByRole('button', { name: 'Collapse Thứ Tư, 18 tháng 11' }));
    expect(screen.getByRole('button', { name: 'Expand Thứ Tư, 18 tháng 11' })).toHaveAttribute('aria-expanded', 'false');
    fireEvent.click(screen.getByRole('button', { name: 'Expand Thứ Tư, 18 tháng 11' }));
    fireEvent.click(screen.getByRole('button', { name: 'Expand Thứ Năm, 19 tháng 11' }));
    expect(screen.getByRole('button', { name: 'Collapse Thứ Năm, 19 tháng 11' })).toHaveAttribute('aria-expanded', 'true');
    fireEvent.click(screen.getByRole('button', { name: 'Collapse Thứ Năm, 19 tháng 11' }));
    expect(screen.getByRole('button', { name: 'Expand Thứ Năm, 19 tháng 11' })).toHaveAttribute('aria-expanded', 'false');
    fireEvent.click(screen.getByRole('button', { name: 'Expand Thứ Tư, 18 tháng 11' }));
    fireEvent.click(screen.getByRole('button', { name: 'Day' }));
    expect(await screen.findByRole('heading', { name: 'Thứ Tư, 18 tháng 11, 2026' })).toBeInTheDocument();
    fireEvent.click(await screen.findByRole('button', { name: 'Edit time' }));
    fireEvent.change(screen.getByLabelText('Date'), { target: { value: '2026-11-19' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save time' }));
    await screen.findByText('Thứ Năm, 19 tháng 11, 2026');
    expect(fetch).toHaveBeenCalledWith('/api/planning/schedules/schedule-1', expect.objectContaining({ method: 'PATCH', body: expect.stringContaining('"dailyPlanId":null') }));

    fireEvent.click(screen.getByRole('button', { name: 'Schedule' }));
    fireEvent.click(screen.getByRole('button', { name: 'Add schedule' }));
    await screen.findByText('2 scheduled');
    expect(fetch).toHaveBeenCalledWith('/api/planning/schedules', expect.objectContaining({ method: 'POST', body: expect.stringContaining('"actionId":"action-open"') }));
  });

  it('runs the structured goal discovery path and displays proposal items separately', async () => {
    sessionStorage.setItem('flow-up.access-token', 'session-token');
    const proposal = {
      id: 'proposal-1', status: 'PENDING_REVIEW',
      proposalData: { summary: 'A manageable first plan', provenance: 'AI_PROPOSED', items: [
        { id: 'goal-1', type: 'GOAL', title: 'Learn Spanish', description: '', targetDate: null, parentItemId: null, rationale: 'Outcome' },
      ] },
    };
    vi.stubGlobal('fetch', vi.fn().mockImplementation(async (input: RequestInfo | URL) => {
      const url = String(input);
      const data = url.endsWith('/api/auth/session')
        ? { user: { userId: 'user-1', email: 'person@example.com', isAuthenticated: true } }
        : url.endsWith('/api/workspaces') ? [{ id: 'ws-1', userId: 'user-1', name: 'Personal Workspace', createdAt: '', updatedAt: '' }]
          : url.endsWith('/api/workspaces/overview')
          ? { workspace: { id: 'ws-1', userId: 'user-1', name: 'Personal Workspace', createdAt: '', updatedAt: '' }, projects: [], goalSummary: null }
          : url.endsWith('/api/goals/hierarchy') ? []
            : url.endsWith('/api/ai/goal-understanding')
              ? { outcome: 'Learn conversational Spanish', successCriteria: [], knownFacts: ['You want to learn Spanish'], assumptions: [], missingInformation: ['Available time'], questions: [], provenance: 'NEEDS_CONFIRMATION' }
              : url.endsWith('/api/ai/feasibility')
                ? { assessment: 'INSUFFICIENT_INFORMATION', summary: 'Time available is unknown.', concerns: [], alternatives: [], assumptions: [], missingInformation: ['Available time'], provenance: 'AI_PROPOSED' }
                : url.endsWith('/api/ai/goal-proposals') ? proposal : [];
      return { ok: true, status: 200, json: async () => ({ success: true, data }) };
    }));
    render(<App />);
    // The app now opens on the Workspace Manager; enter the workspace before
    // using workspace-scoped navigation such as Goal discovery.
    fireEvent.click(await screen.findByRole('button', { name: 'Open workspace' }));
    fireEvent.click(await screen.findByRole('button', { name: /Goal discovery/ }));
    fireEvent.change(screen.getByLabelText('Your goal and any useful context'), { target: { value: 'I want to learn Spanish.' } });
    fireEvent.click(screen.getByRole('button', { name: 'Understand my goal' }));
    expect(await screen.findByRole('heading', { name: 'Learn conversational Spanish' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Review feasibility' }));
    expect(await screen.findByText('Time available is unknown.')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Build a goal structure proposal' }));
    expect(await screen.findByRole('heading', { name: 'Review the suggested structure' })).toBeInTheDocument();
    expect(screen.getByText('AI PROPOSAL · NOT SAVED')).toBeInTheDocument();
    expect(screen.getByDisplayValue('Learn Spanish')).toBeInTheDocument();
  });
});
