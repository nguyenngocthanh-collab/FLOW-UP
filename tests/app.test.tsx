import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { App } from '../src/app/App';
import { PlanningCalendar } from '../src/features/planning/PlanningCalendar';
import { I18nProvider } from '../src/lib/i18n';
import { ThemeProvider } from '../src/lib/theme';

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
  await screen.findByRole('heading', { name: 'Hôm nay làm gì?', level: 1 });
}

describe('FLOW-UP application (VI default + EN toggle)', () => {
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
    fireEvent.click(screen.getByRole('button', { name: '＋ Tạo không gian trống' }));
    expect(await screen.findByRole('dialog', { name: 'Tạo Không gian làm việc mới' })).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('Tên không gian'), { target: { value: 'Nghiên cứu' } });
    fireEvent.click(screen.getByRole('button', { name: 'Tạo không gian' }));
    await screen.findByText('Nghiên cứu');
    fireEvent.click(screen.getAllByRole('button', { name: 'Mở không gian' })[1]);
    await screen.findByRole('heading', { name: 'Hôm nay làm gì?' });
    expect(fetch).toHaveBeenCalledWith('/api/workspaces/overview', expect.objectContaining({ headers: expect.objectContaining({ 'X-Workspace-Id': 'ws-new' }) }));

    fireEvent.click(screen.getByRole('button', { name: 'Quản lý không gian' }));
    await screen.findByRole('heading', { name: 'Không gian của bạn', level: 1 });
    fireEvent.click(screen.getAllByRole('button', { name: 'Xóa' })[0]);
    await waitFor(() => expect(fetch).toHaveBeenCalledWith('/api/workspaces/ws-old', expect.objectContaining({ method: 'DELETE' })));
    expect(screen.queryByText('Không gian cũ')).not.toBeInTheDocument();
  });

  it('renders Vietnamese sign-in screen by default, supports EN toggle and registration switch', () => {
    renderWithProviders(<App />);
    expect(screen.getByRole('heading', { name: 'Chào mừng trở lại' })).toBeInTheDocument();
    expect(screen.getByLabelText('Địa chỉ email')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Dùng thử nhanh/ })).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Tạo tài khoản ngay' }));
    expect(screen.getByRole('heading', { name: 'Tạo tài khoản mới' })).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /VI · Tiếng Việt/ }));
    expect(screen.getByRole('heading', { name: 'Create your account' })).toBeInTheDocument();
  });

  it('shows Today Focus stats, supports quick-add action, and opens Widgets Hub', async () => {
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
    const label = (await screen.findAllByText('ĐÃ HOÀN THÀNH'))[0];
    expect(label.parentElement).toHaveTextContent('1');

    // Quick-add a standalone task right from Today Focus
    fireEvent.change(screen.getByLabelText('Thêm nhanh công việc hôm nay'), { target: { value: 'Họp mentor 16h' } });
    fireEvent.click(screen.getByRole('button', { name: '＋ Thêm việc ngay' }));
    expect(await screen.findByText('Họp mentor 16h')).toBeInTheDocument();

    // Open Widgets Hub and verify extensible widgets render
    fireEvent.click(within(screen.getByRole('navigation', { name: 'Điều hướng chính' })).getByRole('button', { name: /Widget & Công cụ/ }));
    expect(await screen.findByRole('heading', { name: 'Widget & Công cụ', level: 1 })).toBeInTheDocument();
    expect(screen.getByText('Đồng hồ Pomodoro')).toBeInTheDocument();
    expect(screen.getByText('Ma trận ưu tiên Eisenhower')).toBeInTheDocument();
  });

  it('creates a measurement and records a value inside its Goal', async () => {
    sessionStorage.setItem('flow-up.access-token', 'session-token');
    const goal = {
      id: 'goal-measure', workspaceId: 'ws-1',
      title: 'Xây thói quen chạy bộ', description: null, category: null, successCriteria: null,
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
      else if (url.endsWith('/api/workspaces')) data = [{ id: 'ws-1', userId: 'user-1', name: 'Cá nhân', createdAt: '', updatedAt: '' }];
      else if (url.endsWith('/api/workspaces/overview')) data = { workspace: { id: 'ws-1', userId: 'user-1', name: 'Cá nhân', createdAt: '', updatedAt: '' }, projects: [], goalSummary: null };
      else if (url.endsWith('/api/goals')) data = [goal];
      else if (url.endsWith('/api/actions')) data = [];
      else if (url.endsWith('/api/progress/goals/goal-measure')) data = { goalId: goal.id, calculationStatus: 'CALCULATED', goalProgress: { goalId: goal.id, progressValue: 67, calculationStatus: 'CALCULATED', contributingSources: ['MEASUREMENTS'], calculationContext: { formula: 'KPI average' } }, actionCompletion: null, measurementProgress: [], childGoalProgress: [] };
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

    renderWithProviders(<App />);
    await openWorkspaceFromManager();
    fireEvent.click(within(screen.getByRole('navigation', { name: 'Điều hướng chính' })).getByRole('button', { name: /Mục tiêu & Dự án/ }));
    fireEvent.click(await screen.findByText('Xây thói quen chạy bộ'));
    fireEvent.click(await screen.findByRole('button', { name: '+ Thêm chỉ số' }));
    fireEvent.change(screen.getByLabelText('Bạn muốn đo lường chỉ số nào?'), { target: { value: 'Số buổi chạy/tuần' } });
    fireEvent.change(screen.getByLabelText('Đơn vị (tùy chọn)'), { target: { value: 'buổi' } });
    fireEvent.change(screen.getByLabelText('Mục tiêu cần đạt (tùy chọn)'), { target: { value: '3' } });
    fireEvent.click(screen.getByRole('button', { name: 'Lưu chỉ số' }));
    await screen.findByText('Số buổi chạy/tuần');
    fireEvent.change(screen.getByLabelText('Ghi nhận giá trị'), { target: { value: '2' } });
    fireEvent.click(screen.getByRole('button', { name: 'Ghi nhận' }));
    await waitFor(() => expect(fetch).toHaveBeenCalledWith('/api/measurements/measurement-1/records', expect.objectContaining({ method: 'POST' })));
    expect(await screen.findByText(/2 buổi · Mục tiêu 3 buổi/)).toBeInTheDocument();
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
    expect(await screen.findByRole('heading', { name: 'Chạy 5K bền sức' })).toBeInTheDocument();
    expect(screen.getByText('50%')).toBeInTheDocument();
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

  it('runs the structured AI discovery workflow with adaptive questions and proposal review', async () => {
    sessionStorage.setItem('flow-up.access-token', 'session-token');
    const proposal = {
      id: 'proposal-1', status: 'PENDING_REVIEW',
      proposalData: { summary: 'Kế hoạch khởi động vừa sức', provenance: 'AI_PROPOSED', items: [
        { id: 'goal-1', type: 'GOAL', title: 'Đạt IELTS 7.5', description: '', targetDate: null, parentItemId: null, rationale: 'Mục tiêu chính' },
      ] },
    };
    vi.stubGlobal('fetch', vi.fn().mockImplementation(async (input: RequestInfo | URL) => {
      const url = String(input);
      const data = url.endsWith('/api/auth/session')
        ? { user: { userId: 'user-1', email: 'person@example.com', isAuthenticated: true } }
        : url.endsWith('/api/workspaces') ? [{ id: 'ws-1', userId: 'user-1', name: 'Học tập', createdAt: '', updatedAt: '' }]
          : url.endsWith('/api/workspaces/overview')
          ? { workspace: { id: 'ws-1', userId: 'user-1', name: 'Học tập', createdAt: '', updatedAt: '' }, projects: [], goalSummary: null }
          : url.endsWith('/api/ai/goal-understanding')
            ? { outcome: 'Đạt IELTS 7.5 trong 4 tháng', successCriteria: [], knownFacts: ['Học 2 giờ/ngày'], assumptions: [], missingInformation: [], questions: [{ id: 'q1', prompt: 'Mỗi ngày học bao lâu?', why: 'Chống quá tải', answerType: 'CHOICE', required: true, options: ['1.5 giờ/ngày', '2 giờ/ngày'] }], provenance: 'NEEDS_CONFIRMATION' }
            : url.endsWith('/api/ai/feasibility')
              ? { assessment: 'FEASIBLE', summary: 'Lộ trình khả thi và an toàn.', concerns: [], alternatives: [], assumptions: [], missingInformation: [], provenance: 'AI_PROPOSED' }
              : url.endsWith('/api/ai/goal-proposals') ? proposal : [];
      return { ok: true, status: 200, json: async () => ({ success: true, data }) };
    }));

    renderWithProviders(<App />);
    await openWorkspaceFromManager();
    fireEvent.click(within(screen.getByRole('navigation', { name: 'Điều hướng chính' })).getByRole('button', { name: /Trợ lý AI/ }));
    fireEvent.change(screen.getByLabelText('Mô tả ý định, bối cảnh hoặc hạn chót của bạn'), { target: { value: 'Đạt IELTS 7.5 trong 4 tháng' } });
    fireEvent.click(screen.getByRole('button', { name: '1. Phân tích & Tạo bảng hỏi' }));
    expect(await screen.findByRole('heading', { name: 'Đạt IELTS 7.5 trong 4 tháng' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: '2 giờ/ngày' }));
    fireEvent.click(screen.getByRole('button', { name: '2. Đánh giá tính khả thi & Rủi ro quá tải' }));
    expect(await screen.findByText('Lộ trình khả thi và an toàn.')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: '3. Tạo đề xuất Mục tiêu · Dự án · Hành động' }));
    expect(await screen.findByRole('heading', { name: 'Duyệt & tinh chỉnh cấu trúc kế hoạch' })).toBeInTheDocument();
    expect(screen.getByDisplayValue('Đạt IELTS 7.5')).toBeInTheDocument();
  });
});
