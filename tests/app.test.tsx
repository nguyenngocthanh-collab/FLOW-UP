import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { App } from '../src/app/App';
import { PlanningCalendar } from '../src/features/planning/PlanningCalendar';
import { I18nProvider } from '../src/lib/i18n';
import { ThemeProvider } from '../src/lib/theme';

function sseFinalResponse(response: unknown): Response {
  const frames =
    'event: status\ndata: {"step":"thinking","label":"Đang suy nghĩ..."}\n\n' +
    `event: final\ndata: ${JSON.stringify({ response })}\n\n`;
  return new Response(frames, { status: 200, headers: { 'Content-Type': 'text/event-stream' } });
}

function renderWithProviders(ui: ReactNode) {
  return render(
    <ThemeProvider>
      <I18nProvider>{ui}</I18nProvider>
    </ThemeProvider>,
  );
}

afterEach(() => {
  cleanup();
  sessionStorage.clear();
  try {
    localStorage?.clear?.();
  } catch {
    /* ignore */
  }
  vi.restoreAllMocks();
});

async function openWorkspaceFromManager() {
  await screen.findByRole('heading', { name: 'Không gian của bạn', level: 1 });
  fireEvent.click(await screen.findByRole('button', { name: 'Mở không gian' }));
  await screen.findByRole('heading', { name: 'Hôm nay', level: 1 });
}

describe('FLOW-UP application (Ultra-clean VI default + Scoped AI Drawer)', () => {
  it('manages multiple workspaces, opens one in its own scope, and deletes another', async () => {
    sessionStorage.setItem('flow-up.access-token', 'session-token');
    let workspaces = [
      { id: 'ws-old', userId: 'user-1', name: 'Không gian cũ', createdAt: '2026-01-01', updatedAt: '2026-01-01' },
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

    renderWithProviders(<App />);
    await screen.findByText('Không gian cũ');
    fireEvent.click(screen.getByRole('button', { name: /Tạo mới/ }));
    expect(await screen.findByRole('dialog', { name: 'Tạo Không gian làm việc mới' })).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('Tên không gian'), { target: { value: 'Nghiên cứu' } });
    fireEvent.click(screen.getByRole('button', { name: 'Tạo không gian' }));
    await screen.findByText('Nghiên cứu');
    fireEvent.click(screen.getAllByRole('button', { name: 'Mở không gian' })[1]);
    await screen.findByRole('heading', { name: 'Hôm nay', level: 1 });
    expect(fetch).toHaveBeenCalledWith('/api/workspaces/overview', expect.objectContaining({ headers: expect.objectContaining({ 'X-Workspace-Id': 'ws-new' }) }));

    fireEvent.click(screen.getByRole('button', { name: 'Quản lý không gian' }));
    await screen.findByRole('heading', { name: 'Không gian của bạn', level: 1 });
    fireEvent.click(screen.getAllByRole('button', { name: 'Xóa' })[0]);
    await waitFor(() => expect(fetch).toHaveBeenCalledWith('/api/workspaces/ws-old', expect.objectContaining({ method: 'DELETE' })));
    expect(screen.queryByText('Không gian cũ')).not.toBeInTheDocument();
  });

  it('renders clean Vietnamese sign-in screen by default, supports EN toggle and registration switch', () => {
    renderWithProviders(<App />);
    expect(screen.getByRole('heading', { name: 'Đăng nhập' })).toBeInTheDocument();
    expect(screen.getByLabelText('Email')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Dùng thử nhanh/ })).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Đăng ký' }));
    expect(screen.getByRole('heading', { name: 'Tạo tài khoản' })).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'VI' }));
    expect(screen.getByRole('heading', { name: 'Create account' })).toBeInTheDocument();
  });

  it('shows 5-item sidebar, Today Focus quick-add, and Widgets Hub with SVG icons', async () => {
    sessionStorage.setItem('flow-up.access-token', 'session-token');
    const goal = {
      id: 'goal-1', workspaceId: 'ws-1',
      title: 'Ra mắt sản phẩm FLOW-UP', description: null, category: null, successCriteria: null,
      targetDate: null, status: 'ACTIVE', priorityTier: 'TIER_1', timeAllocationWeight: 60,
      createdAt: '', updatedAt: '', archivedAt: null,
    };
    const actionsList = [
      { id: 'action-1', goalId: 'goal-1', projectId: null, title: 'Hoàn thành bản nháp', status: 'COMPLETED', priority: 'HIGH', dueDate: null, scheduledDate: null, estimatedDurationMinutes: 30, recurrenceRule: null, createdAt: '', updatedAt: '', completedAt: null, archivedAt: null },
      { id: 'action-2', goalId: 'goal-1', projectId: null, title: 'Kiểm thử toàn luồng', status: 'TODO', priority: 'URGENT', dueDate: null, scheduledDate: null, estimatedDurationMinutes: 45, recurrenceRule: null, createdAt: '', updatedAt: '', completedAt: null, archivedAt: null },
    ];
    vi.stubGlobal('fetch', vi.fn().mockImplementation(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const method = init?.method ?? 'GET';
      let data: unknown = [];
      if (url.endsWith('/api/auth/session')) data = { user: { userId: 'user-1', email: 'founder@flowup.vn', isAuthenticated: true } };
      else if (url.endsWith('/api/workspaces')) data = [{ id: 'ws-1', userId: 'user-1', name: 'Khởi nghiệp', createdAt: '', updatedAt: '' }];
      else if (url.endsWith('/api/workspaces/overview')) data = { workspace: { id: 'ws-1', userId: 'user-1', name: 'Khởi nghiệp', createdAt: '', updatedAt: '' }, projects: [], goalSummary: null };
      else if (url.endsWith('/api/goals')) data = [goal];
      else if (url.endsWith('/api/actions') && method === 'GET') data = actionsList;
      else if (url.endsWith('/api/actions') && method === 'POST') {
        const body = JSON.parse(String(init?.body));
        data = { id: 'action-quick', goalId: null, projectId: null, title: body.title, description: null, status: 'TODO', priority: body.priority ?? 'MEDIUM', dueDate: body.dueDate ?? null, scheduledDate: body.scheduledDate ?? null, estimatedDurationMinutes: body.estimatedDurationMinutes ?? 30, recurrenceRule: null, createdAt: '', updatedAt: '', completedAt: null, archivedAt: null };
      }
      return { ok: true, status: 200, json: async () => ({ success: true, data }) };
    }));

    renderWithProviders(<App />);
    await openWorkspaceFromManager();

    // Verify sidebar has exactly 5 clean nav items (no AI tab in sidebar)
    const nav = screen.getByRole('navigation', { name: 'Điều hướng chính' });
    expect(within(nav).getAllByRole('button')).toHaveLength(5);

    const label = (await screen.findAllByText('Hoàn thành'))[0];
    expect(label.parentElement).toHaveTextContent('1');

    // Quick-add a standalone task right from Today Focus
    fireEvent.change(screen.getByLabelText('Thêm nhanh công việc hôm nay'), { target: { value: 'Họp mentor 16h' } });
    fireEvent.click(screen.getByRole('button', { name: 'Thêm' }));
    expect(await screen.findByText('Họp mentor 16h')).toBeInTheDocument();

    // Open Widgets Hub
    fireEvent.click(within(nav).getByRole('button', { name: /Widget/ }));
    expect(await screen.findByRole('heading', { name: 'Widget', level: 1 })).toBeInTheDocument();
    expect(screen.getByText('Đồng hồ Pomodoro')).toBeInTheDocument();
    expect(screen.getByText('Ma trận Eisenhower')).toBeInTheDocument();
  });

  it('opens the Topbar ChatGPT-style AI Drawer, navigates single-window stepper, executes and supports Undo', async () => {
    sessionStorage.setItem('flow-up.access-token', 'session-token');
    let chatTurn = 0;
    vi.stubGlobal('fetch', vi.fn().mockImplementation(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const method = init?.method ?? 'GET';
      let data: unknown = [];
      if (url.endsWith('/api/auth/session')) data = { user: { userId: 'user-1', email: 'person@example.com', isAuthenticated: true } };
      else if (url.endsWith('/api/workspaces')) data = [{ id: 'ws-1', userId: 'user-1', name: 'Cá nhân', createdAt: '', updatedAt: '' }];
      else if (url.endsWith('/api/workspaces/overview')) data = { workspace: { id: 'ws-1', userId: 'user-1', name: 'Cá nhân', createdAt: '', updatedAt: '' }, projects: [], goalSummary: null };
      else if (url.endsWith('/api/ai/agent/chat/stream') && method === 'POST') {
        chatTurn += 1;
        if (chatTurn === 1) {
          data = {
            status: 'ASK_QUESTIONS',
            intent: 'GOAL_PLAN',
            reply: 'Trong không gian hiện tại chưa có dự án tạo thu nhập. Cho tôi biết thêm 2 điểm:',
            questionContext: { originalPrompt: 'Tôi muốn có 100 triệu cuối năm sau', intent: 'GOAL_PLAN' },
            questions: [
              {
                id: 'q1',
                question: 'Hiện tại bạn đang có nguồn thu nhập nào chưa?',
                options: ['Chưa có thu nhập', 'Đang đi làm lương ổn định'],
                recommendedOption: 'Chưa có thu nhập',
                allowCustom: true,
              },
              {
                id: 'q2',
                question: 'Mỗi ngày bạn dành được bao lâu?',
                options: ['1–2 giờ/ngày', '3–4 giờ/ngày'],
                recommendedOption: '1–2 giờ/ngày',
                allowCustom: true,
              },
            ],
          };
        } else {
          data = {
            status: 'EXECUTED',
            intent: 'GOAL_PLAN',
            reply: 'Đã tạo lộ trình khởi điểm từ thu nhập đầu tiên đến mốc 100 triệu.',
            receipt: {
              summary: 'Đã thêm 1 mục tiêu, 1 dự án và 3 việc đầu tiên',
              items: [{ label: 'Mục tiêu: Đạt 100 triệu cuối năm sau', detail: 'Kèm 2 cột mốc' }],
              undo: {
                createdGoalIds: ['g-100m'],
                createdProjectIds: [],
                createdMilestoneIds: [],
                createdActionIds: [],
                createdMeasurementIds: [],
                createdScheduleIds: [],
                movedSchedules: [],
                shiftedActions: [],
              },
            },
          };
        }
      } else if (url.endsWith('/api/ai/agent/undo') && method === 'POST') {
        data = { undone: true };
      }
      if (url.endsWith('/api/ai/agent/chat/stream')) return sseFinalResponse(data);
      return { ok: true, status: 200, json: async () => ({ success: true, data }) };
    }));

    renderWithProviders(<App />);
    await openWorkspaceFromManager();

    // Open AI drawer via Topbar button
    const topbarBtn = screen.getAllByRole('button', { name: /Trợ lý AI/ })[0];
    fireEvent.click(topbarBtn);

    const drawer = screen.getByRole('complementary', { name: 'Trợ lý AI FLOW-UP' });
    expect(drawer).toHaveClass('ai-drawer--open');

    // Click neutral suggested prompt inside drawer
    fireEvent.click(within(drawer).getByRole('button', { name: 'Lập kế hoạch cho mục tiêu mới' }));

    // Single-window stepper shows question 1/2
    expect(await within(drawer).findByText('Hiện tại bạn đang có nguồn thu nhập nào chưa?')).toBeInTheDocument();
    expect(within(drawer).getByText('1 / 2')).toBeInTheDocument();

    // Pick option on Q1 → auto-advances to Q2
    fireEvent.click(within(drawer).getByRole('button', { name: /Chưa có thu nhập/ }));
    expect(await within(drawer).findByText('Mỗi ngày bạn dành được bao lâu?')).toBeInTheDocument();
    expect(within(drawer).getByText('2 / 2')).toBeInTheDocument();

    // Navigate back with ← to verify previous answer review works, then forward
    fireEvent.click(within(drawer).getByRole('button', { name: 'Câu trước' }));
    expect(within(drawer).getByText('1 / 2')).toBeInTheDocument();
    fireEvent.click(within(drawer).getByRole('button', { name: 'Câu sau' }));
    expect(within(drawer).getByText('2 / 2')).toBeInTheDocument();

    // Pick Q2 and click Continue
    fireEvent.click(within(drawer).getByRole('button', { name: /1–2 giờ\/ngày/ }));
    fireEvent.click(within(drawer).getByRole('button', { name: 'Tiếp tục' }));

    // Verify receipt + Undo
    expect(await within(drawer).findByText('Đã thêm 1 mục tiêu, 1 dự án và 3 việc đầu tiên')).toBeInTheDocument();
    fireEvent.click(within(drawer).getByRole('button', { name: /Hoàn tác/ }));
    expect(await within(drawer).findByText('Đã hoàn tác thay đổi')).toBeInTheDocument();
  });

  it('opens an evidence-based Goal review showing calculated outcome and separate action progress', async () => {
    sessionStorage.setItem('flow-up.access-token', 'session-token');
    const goal = {
      id: 'goal-review', workspaceId: 'ws-1',
      title: 'Chạy 5K bền sức', description: null, category: null, successCriteria: null,
      targetDate: null, status: 'ACTIVE', priorityTier: 'TIER_1', timeAllocationWeight: null,
      createdAt: '', updatedAt: '', archivedAt: null,
    };
    vi.stubGlobal('fetch', vi.fn().mockImplementation(async (input: RequestInfo | URL) => {
      const url = String(input);
      const data = url.endsWith('/api/auth/session')
        ? { user: { userId: 'user-1', email: 'person@example.com', isAuthenticated: true } }
        : url.endsWith('/api/workspaces') ? [{ id: 'ws-1', userId: 'user-1', name: 'Cá nhân', createdAt: '', updatedAt: '' }]
          : url.endsWith('/api/workspaces/overview')
          ? { workspace: { id: 'ws-1', userId: 'user-1', name: 'Cá nhân', createdAt: '', updatedAt: '' }, projects: [], goalSummary: null }
          : url.endsWith('/api/goals') ? [goal]
            : url.endsWith('/api/progress/goals/goal-review') ? { goalId: goal.id, calculationStatus: 'CALCULATED', goalProgress: { goalId: goal.id, progressValue: 50, calculationStatus: 'CALCULATED', contributingSources: ['MEASUREMENTS'], calculationContext: { formula: 'KPI average' } }, actionCompletion: { totalActions: 2, completedActions: 1, incompleteActions: 1, completionValue: 50, calculationStatus: 'CALCULATED' }, measurementProgress: [], childGoalProgress: [] }
              : url.endsWith('/api/actions') ? [
                  { id: 'action-review', goalId: goal.id, projectId: null, title: 'Chạy buổi đầu tiên', status: 'COMPLETED', archivedAt: null },
                  { id: 'action-review-open', goalId: goal.id, projectId: null, title: 'Lên lịch chạy tiếp', status: 'TODO', archivedAt: null },
                ]
                : url.endsWith('/api/goals/goal-review/measurements') ? [{ id: 'measurement-review', goalId: goal.id, label: 'Quãng đường', valueType: 'NUMBER', unit: 'km', targetValue: 5, archivedAt: null }]
                  : url.endsWith('/api/actions/action-review/execution') ? { actionId: 'action-review', actualCompletedAt: '2026-11-17T09:00:00Z', executionNote: 'Chạy công viên buổi sáng' }
                    : url.endsWith('/api/measurements/measurement-review/history') ? [{ id: 'record-review', measurementId: 'measurement-review', value: 2.5, recordedAt: '2026-11-17T09:00:00Z', note: null }]
                      : [];
      return { ok: true, status: 200, json: async () => ({ success: true, data }) };
    }));

    renderWithProviders(<App />);
    await openWorkspaceFromManager();
    fireEvent.click(within(screen.getByRole('navigation', { name: 'Điều hướng chính' })).getByRole('button', { name: /Tổng kết/ }));
    expect(await screen.findByText('50%')).toBeInTheDocument();
    expect(screen.getByText('1 / 2')).toBeInTheDocument();
    expect(await screen.findByText('Chạy công viên buổi sáng')).toBeInTheDocument();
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
    const { container } = renderWithProviders(
      <PlanningCalendar actions={[]} goals={[]} projects={[]} actionsLoaded actionsLoadError={false} initialDate="2027-02-17" onRefreshActions={vi.fn()} onOpenGoal={vi.fn()} onLogExecution={vi.fn()} />,
    );
    await waitFor(() => expect(screen.queryByText('Đang tải lịch trình…')).not.toBeInTheDocument());
    fireEvent.click(screen.getByRole('button', { name: 'Tháng' }));
    await waitFor(() => expect(container.querySelectorAll('.calendar-date[data-date]')).toHaveLength(28));
    const directions = [
      ['2027-02-01', 'right-down'], ['2027-02-07', 'left-down'],
      ['2027-02-22', 'right-up'], ['2027-02-28', 'left-up'], ['2027-02-17', 'right-up'],
    ] as const;
    for (const [date, direction] of directions) {
      fireEvent.click(container.querySelector(`[data-date="${date}"] .calendar-date__number`)!);
      await waitFor(() => expect(container.querySelector('.calendar-date__floating')).toHaveAttribute('data-phase', 'open'));
      expect(container.querySelector('.calendar-date__floating')).toHaveClass(`calendar-date__floating--${direction}`);
    }
    fireEvent.keyDown(document, { key: 'Escape' });
    await waitFor(() => expect(container.querySelector('.calendar-date__floating')).toBeNull());
  });

  it('supports Universal Agent plan blueprint, trade-off proposal approval, receipt undo, and Memory/Capacity tab', async () => {
    sessionStorage.setItem('flow-up.access-token', 'session-token');
    let memoryConfirmed = false;
    let chatPayloadSeen: Record<string, unknown> | null = null;
    vi.stubGlobal('fetch', vi.fn().mockImplementation(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const method = init?.method ?? 'GET';
      let data: unknown = [];
      if (url.endsWith('/api/auth/session')) {
        data = { user: { userId: 'user-1', email: 'person@example.com', isAuthenticated: true } };
      } else if (url.endsWith('/api/workspaces')) {
        data = [{ id: 'ws-1', userId: 'user-1', name: 'Cá nhân', createdAt: '', updatedAt: '' }];
      } else if (url.endsWith('/api/workspaces/overview')) {
        data = { workspace: { id: 'ws-1', userId: 'user-1', name: 'Cá nhân', createdAt: '', updatedAt: '' }, projects: [], goalSummary: null };
      } else if (url.endsWith('/api/ai/agent/chat/stream') && method === 'POST') {
        chatPayloadSeen = JSON.parse(String(init?.body)) as Record<string, unknown>;
        data = {
          status: 'NEEDS_CONFIRMATION',
          intent: 'GOAL_PLAN',
          sessionId: 'sess-1',
          proposalId: 'prop-1',
          reply: 'Kế hoạch gốc hơi nặng so với tải tuần này. Hãy chọn phương án phù hợp:',
          warnings: ['Ngày 2026-12-12 vượt ngưỡng tải 115%.'],
          citations: [{ title: 'Cambridge Guide', url: 'https://cambridgeenglish.org' }],
          planBlueprint: {
            title: 'Lộ trình giao tiếp tiếng Anh',
            rationale: 'Phù hợp quỹ 30 phút/ngày.',
            expectedOutcome: 'Tự tin họp 15 phút bằng tiếng Anh.',
            milestones: [{ title: '30 buổi nói liên tiếp', targetDate: '2027-01-15' }],
            measurements: [{ label: 'Phút luyện/tuần', valueType: 'NUMBER', unit: 'phút', targetValue: 150 }],
            actions: [{ title: 'Shadowing 15 phút', estimatedDurationMinutes: 30 }],
          },
          choices: [
            {
              optionId: 'opt-spread',
              label: 'Phương án giảm tải (30p/ngày)',
              rationale: 'Giữ nhịp bền vững.',
              impactSummary: 'Tải ngày ở mức 72%.',
              isRecommended: true,
              operations: [],
            },
          ],
          confirmation: {
            riskLevel: 'MODERATE',
            reason: 'Cần xác nhận trước khi tạo kế hoạch.',
            primaryLabel: 'Áp dụng',
            primaryOperations: [],
          },
        };
      } else if (url.endsWith('/api/ai/agent/proposals/prop-1/approve') && method === 'POST') {
        data = {
          proposalId: 'prop-1',
          receiptId: 'rcpt-1',
          summary: 'Đã tạo 3 hạng mục theo phương án giảm tải',
          items: [{ label: 'Mục tiêu: Lộ trình giao tiếp tiếng Anh' }],
          undo: {
            createdGoalIds: ['g-1'],
            createdProjectIds: [],
            createdMilestoneIds: [],
            createdActionIds: [],
            createdMeasurementIds: [],
            createdScheduleIds: [],
            movedSchedules: [],
            shiftedActions: [],
          },
        };
      } else if (url.endsWith('/api/ai/agent/receipts/rcpt-1/undo') && method === 'POST') {
        data = { reverted: 3 };
      } else if (url.endsWith('/api/ai/memory') && method === 'GET') {
        data = [
          {
            id: 'mem-1',
            kind: 'DECISION',
            title: 'Chưa nâng cấp laptop quý này',
            summary: 'Ưu tiên giữ quỹ dự phòng.',
            provenance: 'AI_INFERRED',
            status: memoryConfirmed ? 'CONFIRMED' : 'DRAFT_INFERRED',
            impactLevel: 'COMMITTED',
            revisitConditions: ['Quỹ dự phòng đạt 60 triệu'],
            revisitAfterDate: '2027-02-01',
            updatedAt: '2026-12-10T00:00:00Z',
          },
        ];
      } else if (url.endsWith('/api/ai/memory/mem-1/confirm') && method === 'POST') {
        memoryConfirmed = true;
        data = {
          id: 'mem-1',
          kind: 'DECISION',
          title: 'Chưa nâng cấp laptop quý này',
          summary: 'Ưu tiên giữ quỹ dự phòng.',
          provenance: 'USER_CONFIRMED',
          status: 'CONFIRMED',
          impactLevel: 'COMMITTED',
          revisitConditions: ['Quỹ dự phòng đạt 60 triệu'],
          revisitAfterDate: '2027-02-01',
          updatedAt: '2026-12-10T00:00:00Z',
        };
      } else if (url.includes('/api/ai/capacity')) {
        data = {
          dailyCapacityMinutes: 300,
          baselineMinutes: 360,
          workStartHour: 8,
          workEndHour: 21,
          maxContinuousMinutes: 90,
          bufferMinutes: 15,
          fatigueSignal: 'MILD',
          calibrationReasons: ['Phát hiện 3 lần dời lịch gần đây.'],
        };
      }
      if (url.endsWith('/api/ai/agent/chat/stream')) return sseFinalResponse(data);
      return { ok: true, status: 200, json: async () => ({ success: true, data }) };
    }));

    renderWithProviders(<App />);
    await openWorkspaceFromManager();
    fireEvent.click(screen.getAllByRole('button', { name: /Trợ lý AI/ })[0]);
    const drawer = screen.getByRole('complementary', { name: 'Trợ lý AI FLOW-UP' });

    const input = within(drawer).getByLabelText('Nhắn Trợ lý AI');
    fireEvent.change(input, { target: { value: 'Giúp tôi lên kế hoạch giao tiếp tiếng Anh' } });
    fireEvent.click(within(drawer).getByRole('button', { name: 'Gửi' }));

    // Blueprint, warning, citation, and trade-off choice render cleanly + drawer auto-expands
    expect(await within(drawer).findByText('Lộ trình giao tiếp tiếng Anh')).toBeInTheDocument();
    expect(within(drawer).getByText('Ngày 2026-12-12 vượt ngưỡng tải 115%.')).toBeInTheDocument();
    expect(within(drawer).getByRole('link', { name: 'Cambridge Guide' })).toBeInTheDocument();
    expect(drawer).toHaveClass('ai-drawer--expanded');
    expect(chatPayloadSeen).toHaveProperty('timezone');
    expect(chatPayloadSeen).toHaveProperty('screenContext');

    // Approve trade-off option via server proposal endpoint, then Undo via receiptId
    fireEvent.click(within(drawer).getByRole('button', { name: 'Chọn & Áp dụng' }));
    expect(await within(drawer).findByText('Đã tạo 3 hạng mục theo phương án giảm tải')).toBeInTheDocument();
    fireEvent.click(within(drawer).getByRole('button', { name: /Hoàn tác/ }));
    expect(await within(drawer).findByText('Đã hoàn tác thay đổi')).toBeInTheDocument();

    // Switch to Bối cảnh & Quyết định tab and confirm a saved record
    fireEvent.click(within(drawer).getByRole('tab', { name: 'Bối cảnh' }));
    expect(await within(drawer).findByText('Chưa nâng cấp laptop quý này')).toBeInTheDocument();
    expect(within(drawer).getByText('5h / ngày')).toBeInTheDocument();
    fireEvent.click(within(drawer).getByRole('button', { name: 'Xác nhận' }));
    expect(await within(drawer).findByText('Đã xác nhận')).toBeInTheDocument();
  });
});
