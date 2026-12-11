import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { App } from '../src/app/App';
import AssistantPanel from '../src/features/assistant/AssistantPanel';
import { I18nProvider } from '../src/lib/i18n';
import { ThemeProvider } from '../src/lib/theme';
import type { AgentMentionable } from '../src/types/domain';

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

const sampleMentionables: AgentMentionable[] = [
  { entityType: 'goal', entityId: 'goal-1', title: 'Học tiếng Anh giao tiếp', subtitle: '2027-03-01' },
  { entityType: 'project', entityId: 'proj-1', title: 'Website Portfolio 2027', subtitle: '2026-12-25' },
  { entityType: 'milestone', entityId: 'ms-1', title: 'Đạt 30 buổi nói', subtitle: '2027-01-15' },
  { entityType: 'action', entityId: 'act-1', title: 'Giải đề ETS Part 5', subtitle: '2026-12-12' },
];

describe('Phase 4 Structured Chat UX', () => {
  it('supports @mention accent-insensitive popover, keyboard navigation, Escape isolation, and sends mentions payload', async () => {
    let capturedChatBody: Record<string, unknown> | null = null;
    const onClose = vi.fn();

    vi.stubGlobal('fetch', vi.fn().mockImplementation(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.endsWith('/api/ai/agent/sessions')) {
        return { ok: true, status: 200, json: async () => ({ success: true, data: [] }) };
      }
      if (url.endsWith('/api/ai/agent/chat/stream')) {
        capturedChatBody = JSON.parse(String(init?.body)) as Record<string, unknown>;
        return sseFinalResponse({
          status: 'INFO',
          intent: 'UNIVERSAL',
          sessionId: 'sess-mention',
          reply: 'Đã kiểm tra mục tiêu Học tiếng Anh giao tiếp.',
        });
      }
      return { ok: true, status: 200, json: async () => ({ success: true, data: [] }) };
    }));

    renderWithProviders(
      <AssistantPanel
        isOpen
        onClose={onClose}
        onDataMutated={vi.fn(async () => {})}
        mentionables={sampleMentionables}
      />,
    );

    const textarea = screen.getByLabelText('Nhắn Trợ lý AI') as HTMLTextAreaElement;
    // Type @ without Vietnamese accents -> matches "Học tiếng Anh giao tiếp"
    fireEvent.change(textarea, { target: { value: 'Xem tiến độ @tieng anh', selectionStart: 22 } });

    const listbox = await screen.findByRole('listbox', { name: 'Gợi ý thực thể' });
    expect(within(listbox).getByText('Học tiếng Anh giao tiếp')).toBeInTheDocument();
    expect(within(listbox).getByText('Mục tiêu')).toBeInTheDocument();

    // Escape closes popover without closing drawer
    fireEvent.keyDown(textarea, { key: 'Escape' });
    await waitFor(() => expect(screen.queryByRole('listbox')).not.toBeInTheDocument());
    expect(onClose).not.toHaveBeenCalled();

    // Re-open with @ and navigate with ArrowDown/ArrowUp + Enter
    fireEvent.change(textarea, { target: { value: '@', selectionStart: 1 } });
    const list2 = await screen.findByRole('listbox', { name: 'Gợi ý thực thể' });
    expect(within(list2).getAllByRole('option')).toHaveLength(4);
    fireEvent.keyDown(textarea, { key: 'ArrowDown' });
    fireEvent.keyDown(textarea, { key: 'Enter' });

    await waitFor(() => expect(textarea.value).toContain('@[Website Portfolio 2027] '));
    fireEvent.change(textarea, {
      target: { value: `${textarea.value}đổi deadline sang 2026-12-30`, selectionStart: textarea.value.length + 28 },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Gửi' }));

    await screen.findByText('Đã kiểm tra mục tiêu Học tiếng Anh giao tiếp.');
    expect(capturedChatBody).not.toBeNull();
    expect(capturedChatBody!.mentions).toEqual([
      { entityType: 'project', entityId: 'proj-1', title: 'Website Portfolio 2027' },
    ]);
  });

  it('supports Partial Approval checkboxes for planBlueprint and preview without sending raw operations', async () => {
    const approveBodies: Array<Record<string, unknown>> = [];

    vi.stubGlobal('fetch', vi.fn().mockImplementation(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.endsWith('/api/ai/agent/sessions')) {
        return { ok: true, status: 200, json: async () => ({ success: true, data: [] }) };
      }
      if (url.endsWith('/api/ai/agent/chat/stream')) {
        const body = JSON.parse(String(init?.body)) as { message: string };
        if (body.message.includes('kế hoạch')) {
          return sseFinalResponse({
            status: 'NEEDS_CONFIRMATION',
            intent: 'GOAL_PLAN',
            sessionId: 'sess-part',
            proposalId: 'prop-plan',
            reply: 'Dưới đây là lộ trình đề xuất:',
            planBlueprint: {
              title: 'Chinh phục TOEIC',
              project: { name: 'Dự án TOEIC Q1', deadline: '2027-03-01' },
              milestones: [
                { title: 'Xong Part 5', targetDate: '2027-01-15' },
                { title: 'Thi thử 750+', targetDate: '2027-02-15' },
              ],
              measurements: [{ label: 'Điểm thi thử', valueType: 'NUMBER', unit: 'điểm', targetValue: 800 }],
              actions: [
                { title: 'Làm 50 câu Part 5', estimatedDurationMinutes: 45 },
                { title: 'Nghe Part 3-4', estimatedDurationMinutes: 30 },
              ],
            },
            confirmation: {
              riskLevel: 'MODERATE',
              reason: 'Xác nhận trước khi tạo kế hoạch.',
              primaryLabel: 'Duyệt & Tạo kế hoạch',
              primaryOperations: [{ kind: 'CREATE_GOAL_TREE' }],
            },
          });
        }
        return sseFinalResponse({
          status: 'NEEDS_CONFIRMATION',
          intent: 'SCHEDULE_ADJUST',
          sessionId: 'sess-part',
          proposalId: 'prop-ops',
          reply: 'Xem trước 2 thay đổi:',
          preview: [
            { actionLabel: 'Dời lịch', targetTitle: 'Họp sáng', opIndex: 0 },
            { actionLabel: 'Đổi hạn', targetTitle: 'Review PR', opIndex: 1 },
          ],
          confirmation: {
            riskLevel: 'MODERATE',
            reason: 'Cần xác nhận.',
            primaryLabel: 'Áp dụng thay đổi',
            primaryOperations: [{ kind: 'MOVE_SCHEDULE' }, { kind: 'SHIFT_DUE_DATE' }],
          },
        });
      }
      if (url.includes('/approve')) {
        approveBodies.push(JSON.parse(String(init?.body)) as Record<string, unknown>);
        return {
          ok: true,
          status: 200,
          json: async () => ({
            success: true,
            data: {
              proposalId: 'prop',
              receiptId: 'rcpt-part',
              summary: 'Đã áp dụng phần đã chọn',
              items: [{ label: 'Mục tiêu: Chinh phục TOEIC', success: true }],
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
              mutatedScopes: ['goals'],
            },
          }),
        };
      }
      return { ok: true, status: 200, json: async () => ({ success: true, data: [] }) };
    }));

    renderWithProviders(
      <AssistantPanel isOpen onClose={vi.fn()} onDataMutated={vi.fn(async () => {})} />,
    );

    const textarea = screen.getByLabelText('Nhắn Trợ lý AI');
    fireEvent.change(textarea, { target: { value: 'Lập kế hoạch TOEIC' } });
    fireEvent.click(screen.getByRole('button', { name: 'Gửi' }));

    await screen.findByText('Chinh phục TOEIC');
    expect(screen.getByText('Chọn 6/6')).toBeInTheDocument();

    // Uncheck Project and 2nd action
    fireEvent.click(screen.getByLabelText(/Dự án TOEIC Q1/));
    fireEvent.click(screen.getByLabelText(/Nghe Part 3-4/));
    expect(screen.getByText('Chọn 4/6')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Duyệt & Tạo kế hoạch' }));
    await screen.findByText('Đã áp dụng phần đã chọn');

    expect(approveBodies[0]).toEqual({
      optionId: 'opt-primary',
      planFilter: {
        includeProject: false,
        milestoneIndices: [0, 1],
        actionIndices: [0],
        measurementIndices: [0],
      },
      lang: 'vi',
      timezone: expect.any(String),
    });
    expect(approveBodies[0]).not.toHaveProperty('operations');

    // Now test non-blueprint preview checkboxes
    fireEvent.change(textarea, { target: { value: 'Dời 2 việc' } });
    fireEvent.click(screen.getByRole('button', { name: 'Gửi' }));

    await screen.findByText('Chọn 2/2');
    fireEvent.click(screen.getByLabelText(/Họp sáng/));
    expect(screen.getByText('Chọn 1/2')).toBeInTheDocument();

    // Uncheck remaining -> approve button disabled
    fireEvent.click(screen.getByLabelText(/Review PR/));
    expect(screen.getByText('Chọn 0/2')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Áp dụng thay đổi' })).toBeDisabled();

    // Re-check second item -> approve sends selectedOperationIndices: [1]
    fireEvent.click(screen.getByLabelText(/Review PR/));
    fireEvent.click(screen.getByRole('button', { name: 'Áp dụng thay đổi' }));

    await waitFor(() => expect(approveBodies).toHaveLength(2));
    expect(approveBodies[1]).toEqual({
      optionId: 'opt-primary',
      selectedOperationIndices: [1],
      lang: 'vi',
      timezone: expect.any(String),
    });
    expect(approveBodies[1]).not.toHaveProperty('operations');
  });

  it('supports Reject-with-Reason -> Auto Re-plan and inline Quick-Replies', async () => {
    const rejectPayloads: Array<Record<string, unknown>> = [];
    const streamMessages: string[] = [];

    vi.stubGlobal('fetch', vi.fn().mockImplementation(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.endsWith('/api/ai/agent/sessions')) {
        return { ok: true, status: 200, json: async () => ({ success: true, data: [] }) };
      }
      if (url.endsWith('/api/ai/agent/chat/stream')) {
        const body = JSON.parse(String(init?.body)) as { message: string };
        streamMessages.push(body.message);
        if (streamMessages.length === 1) {
          return sseFinalResponse({
            status: 'NEEDS_CONFIRMATION',
            intent: 'SCHEDULE_ADJUST',
            sessionId: 'sess-rej',
            proposalId: 'prop-rej',
            reply: 'Đề xuất xếp lịch ngày mai:',
            preview: [{ actionLabel: 'Xếp lịch', targetTitle: 'Code API', opIndex: 0 }],
            confirmation: {
              riskLevel: 'MODERATE',
              reason: 'Xác nhận lịch mới.',
              primaryLabel: 'Áp dụng thay đổi',
              primaryOperations: [],
            },
          });
        }
        if (streamMessages.length === 2) {
          return sseFinalResponse({
            status: 'INFO',
            intent: 'UNIVERSAL',
            sessionId: 'sess-rej',
            reply: 'Mình hiểu rồi, đã giãn lịch nhẹ hơn cho bạn.',
            quickReplies: [
              { id: 'qr-1', label: 'Dời bớt sang mai', value: 'Dời bớt 2 việc sang ngày mai', isDefault: true },
              { id: 'qr-2', label: 'Giữ nguyên hôm nay', value: 'Giữ nguyên lịch hôm nay' },
            ],
          });
        }
        return sseFinalResponse({
          status: 'INFO',
          intent: 'UNIVERSAL',
          sessionId: 'sess-rej',
          reply: 'Đã chuyển 2 việc sang ngày mai.',
        });
      }
      if (url.endsWith('/api/ai/agent/proposals/prop-rej/reject')) {
        rejectPayloads.push(JSON.parse(String(init?.body)) as Record<string, unknown>);
        return { ok: true, status: 200, json: async () => ({ success: true, data: { rejected: true } }) };
      }
      return { ok: true, status: 200, json: async () => ({ success: true, data: [] }) };
    }));

    renderWithProviders(
      <AssistantPanel isOpen onClose={vi.fn()} onDataMutated={vi.fn(async () => {})} />,
    );

    const textarea = screen.getByLabelText('Nhắn Trợ lý AI');
    fireEvent.change(textarea, { target: { value: 'Xếp lịch ngày mai' } });
    fireEvent.click(screen.getByRole('button', { name: 'Gửi' }));

    await screen.findByText('Đề xuất xếp lịch ngày mai:');
    fireEvent.click(screen.getByRole('button', { name: 'Từ chối' }));

    // Quick chip + reason + auto-replan
    fireEvent.click(await screen.findByRole('button', { name: 'Quá dày' }));
    fireEvent.click(screen.getByRole('button', { name: 'Gửi lý do để AI xếp lại' }));

    await screen.findByText('Mình hiểu rồi, đã giãn lịch nhẹ hơn cho bạn.');
    expect(rejectPayloads).toEqual([{ reason: 'Quá dày' }]);
    expect(streamMessages[1]).toContain('Quá dày');

    // Quick-Reply buttons render with default highlighted, 1-click sends value
    const defaultBtn = screen.getByRole('button', { name: 'Dời bớt sang mai' });
    expect(defaultBtn).toHaveClass('ai-quick-reply--default');
    fireEvent.click(defaultBtn);

    await screen.findByText('Đã chuyển 2 việc sang ngày mai.');
    expect(streamMessages[2]).toBe('Dời bớt 2 việc sang ngày mai');
  });

  it('optimistically updates Approve/Undo and rolls back cleanly on API failure', async () => {
    let failApprove = true;
    let failUndo = true;

    vi.stubGlobal('fetch', vi.fn().mockImplementation(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.endsWith('/api/ai/agent/sessions')) {
        return { ok: true, status: 200, json: async () => ({ success: true, data: [] }) };
      }
      if (url.endsWith('/api/ai/agent/chat/stream')) {
        return sseFinalResponse({
          status: 'NEEDS_CONFIRMATION',
          intent: 'SCHEDULE_ADJUST',
          sessionId: 'sess-opt',
          proposalId: 'prop-opt',
          reply: 'Xác nhận đổi lịch:',
          preview: [{ actionLabel: 'Dời lịch', targetTitle: 'Review', opIndex: 0 }],
          confirmation: {
            riskLevel: 'MODERATE',
            reason: 'Xác nhận.',
            primaryLabel: 'Áp dụng',
            primaryOperations: [],
          },
        });
      }
      if (url.endsWith('/api/ai/agent/proposals/prop-opt/approve')) {
        if (failApprove) {
          return {
            ok: false,
            status: 500,
            json: async () => ({ success: false, error: { code: 'ERR', message: 'Approve failed' } }),
          };
        }
        return {
          ok: true,
          status: 200,
          json: async () => ({
            success: true,
            data: {
              proposalId: 'prop-opt',
              receiptId: 'rcpt-opt',
              summary: 'Đã áp dụng 1 thay đổi',
              items: [{ label: 'Dời lịch: Review', success: true }],
              undo: {
                createdGoalIds: [],
                createdProjectIds: [],
                createdMilestoneIds: [],
                createdActionIds: [],
                createdMeasurementIds: [],
                createdScheduleIds: [],
                movedSchedules: [],
                shiftedActions: [],
              },
              mutatedScopes: ['schedules'],
            },
          }),
        };
      }
      if (url.endsWith('/api/ai/agent/receipts/rcpt-opt/undo')) {
        if (failUndo) {
          return {
            ok: false,
            status: 500,
            json: async () => ({ success: false, error: { code: 'ERR', message: 'Undo failed' } }),
          };
        }
        return { ok: true, status: 200, json: async () => ({ success: true, data: { reverted: 1, mutatedScopes: ['schedules'] } }) };
      }
      return { ok: true, status: 200, json: async () => ({ success: true, data: [] }) };
    }));

    renderWithProviders(
      <AssistantPanel isOpen onClose={vi.fn()} onDataMutated={vi.fn(async () => {})} />,
    );

    const textarea = screen.getByLabelText('Nhắn Trợ lý AI');
    fireEvent.change(textarea, { target: { value: 'Dời lịch' } });
    fireEvent.click(screen.getByRole('button', { name: 'Gửi' }));

    const approveBtn = await screen.findByRole('button', { name: 'Áp dụng' });
    fireEvent.click(approveBtn);

    // Failed approve rolls back so "Áp dụng" button is actionable again
    await screen.findByText('Approve failed');
    expect(screen.getByRole('button', { name: 'Áp dụng' })).toBeInTheDocument();

    // Retry approve succeeds
    failApprove = false;
    fireEvent.click(screen.getByRole('button', { name: 'Áp dụng' }));
    await screen.findByText('Đã áp dụng 1 thay đổi');

    // Failed undo rolls back "Hoàn tác" button
    fireEvent.click(screen.getByRole('button', { name: /Hoàn tác/ }));
    await screen.findByText('Undo failed');
    expect(screen.getByRole('button', { name: /Hoàn tác/ })).toBeInTheDocument();

    // Retry undo succeeds
    failUndo = false;
    fireEvent.click(screen.getByRole('button', { name: /Hoàn tác/ }));
    expect(await screen.findByText('Đã hoàn tác thay đổi')).toBeInTheDocument();
  });

  it('refreshes only mutatedScopes instead of calling full loadBase when AI mutates actions only', async () => {
    sessionStorage.setItem('flow-up.access-token', 'session-token');
    const fetchedUrlsAfterChat: string[] = [];
    let chatDone = false;

    vi.stubGlobal('fetch', vi.fn().mockImplementation(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (chatDone) fetchedUrlsAfterChat.push(url);
      let data: unknown = [];
      if (url.endsWith('/api/auth/session')) data = { user: { userId: 'u1', email: 'a@b.vn', isAuthenticated: true } };
      else if (url.endsWith('/api/workspaces')) data = [{ id: 'ws-1', userId: 'u1', name: 'Work', createdAt: '', updatedAt: '' }];
      else if (url.endsWith('/api/workspaces/overview')) data = { workspace: { id: 'ws-1', userId: 'u1', name: 'Work', createdAt: '', updatedAt: '' }, projects: [], goalSummary: null };
      else if (url.endsWith('/api/ai/agent/chat/stream')) {
        chatDone = true;
        return sseFinalResponse({
          status: 'EXECUTED',
          intent: 'UNIVERSAL',
          sessionId: 'sess-target',
          receiptId: 'rcpt-target',
          mutatedScopes: ['actions'],
          reply: 'Đã hoàn thành việc.',
          receipt: {
            summary: 'Đã áp dụng 1 thay đổi',
            items: [{ label: 'Hoàn thành: Viết test', success: true }],
            undo: {
              createdGoalIds: [],
              createdProjectIds: [],
              createdMilestoneIds: [],
              createdActionIds: [],
              createdMeasurementIds: [],
              createdScheduleIds: [],
              movedSchedules: [],
              shiftedActions: [],
            },
          },
        });
      }
      return { ok: true, status: 200, json: async () => ({ success: true, data }) };
    }));

    renderWithProviders(<App />);
    await screen.findByRole('heading', { name: 'Không gian của bạn', level: 1 });
    fireEvent.click(await screen.findByRole('button', { name: 'Mở không gian' }));
    await screen.findByRole('heading', { name: 'Hôm nay', level: 1 });

    fireEvent.click(screen.getAllByRole('button', { name: /Trợ lý AI/ })[0]);
    const drawer = screen.getByRole('complementary', { name: 'Trợ lý AI FLOW-UP' });
    fireEvent.change(within(drawer).getByLabelText('Nhắn Trợ lý AI'), { target: { value: 'Hoàn thành việc' } });
    fireEvent.click(within(drawer).getByRole('button', { name: 'Gửi' }));

    await within(drawer).findByText('Đã hoàn thành việc.');
    await waitFor(() => expect(fetchedUrlsAfterChat.some((u) => u.endsWith('/api/actions'))).toBe(true));

    expect(fetchedUrlsAfterChat.some((u) => u.endsWith('/api/workspaces/overview'))).toBe(false);
    expect(fetchedUrlsAfterChat.some((u) => u.endsWith('/api/goals'))).toBe(false);
    expect(fetchedUrlsAfterChat.some((u) => u.endsWith('/api/milestones'))).toBe(false);
  });
});
