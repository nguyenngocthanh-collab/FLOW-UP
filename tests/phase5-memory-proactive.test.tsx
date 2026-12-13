import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AgentMemoryView } from '../src/features/assistant/AgentMemoryView';
import { ProactiveBanner } from '../src/features/assistant/ProactiveBanner';
import { I18nProvider } from '../src/lib/i18n';
import { todayISO } from '../src/lib/format';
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

describe('Phase 5 — Editable Memory, Capacity Editor & Proactive Banner', () => {
  it('displays duration calibration and supports adding/editing memory and updating capacity + busy windows', async () => {
    let records = [
      {
        id: 'mem-1',
        kind: 'USER_CONTEXT' as const,
        title: 'Lịch tập gym',
        summary: 'Tập lúc 17:30-18:30',
        provenance: 'USER_CONFIRMED' as const,
        status: 'CONFIRMED' as const,
        impactLevel: 'SOFT' as const,
        revisitConditions: [],
        revisitAfterDate: null,
        updatedAt: '2026-12-11T00:00:00.000Z',
      },
    ];
    let capacity = {
      dailyCapacityMinutes: 360,
      baselineMinutes: 360,
      workStartHour: 8,
      workEndHour: 21,
      maxContinuousMinutes: 90,
      bufferMinutes: 15,
      busyWindows: [] as Array<{ daysOfWeek: number[]; startMinute: number; endMinute: number; label: string }>,
      fatigueSignal: 'NONE' as const,
      durationCalibrationFactor: 1.35,
      durationSampleCount: 5,
      calibrationReasons: ['Hệ số thời lượng 30 ngày (5 mẫu): 1.35x'],
    };

    let patchCapacityBody: Record<string, unknown> | undefined;
    let patchMemoryBody: Record<string, unknown> | undefined;

    vi.stubGlobal('fetch', vi.fn().mockImplementation(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const method = init?.method ?? 'GET';
      if (url.endsWith('/api/ai/memory') && method === 'GET') {
        return { ok: true, status: 200, json: async () => ({ success: true, data: records }) };
      }
      if (url.endsWith('/api/ai/memory') && method === 'POST') {
        const body = JSON.parse(String(init?.body)) as { kind: 'USER_CONTEXT'; title: string; summary: string };
        const created = {
          id: 'mem-2',
          kind: body.kind,
          title: body.title,
          summary: body.summary,
          provenance: 'USER_CONFIRMED' as const,
          status: 'CONFIRMED' as const,
          impactLevel: 'SOFT' as const,
          revisitConditions: [],
          revisitAfterDate: null,
          updatedAt: '2026-12-11T01:00:00.000Z',
        };
        records = [created, ...records];
        return { ok: true, status: 201, json: async () => ({ success: true, data: created }) };
      }
      if (url.endsWith('/api/ai/memory/mem-1') && method === 'PATCH') {
        patchMemoryBody = JSON.parse(String(init?.body)) as Record<string, unknown>;
        const target = records.find((r) => r.id === 'mem-1') ?? records[0];
        const updated = { ...target, ...patchMemoryBody };
        records = records.map((r) => (r.id === 'mem-1' ? updated : r));
        return { ok: true, status: 200, json: async () => ({ success: true, data: updated }) };
      }
      if (url.includes('/api/ai/capacity') && method === 'GET') {
        return { ok: true, status: 200, json: async () => ({ success: true, data: capacity }) };
      }
      if (url.endsWith('/api/ai/capacity') && method === 'PATCH') {
        patchCapacityBody = JSON.parse(String(init?.body)) as Record<string, unknown>;
        capacity = {
          ...capacity,
          baselineMinutes: Number(patchCapacityBody.baseDailyCapacityMinutes ?? 360),
          dailyCapacityMinutes: Number(patchCapacityBody.baseDailyCapacityMinutes ?? 360),
          workStartHour: Number(patchCapacityBody.workStartHour ?? 8),
          workEndHour: Number(patchCapacityBody.workEndHour ?? 21),
          busyWindows: (patchCapacityBody.busyWindows as typeof capacity.busyWindows) ?? [],
        };
        return { ok: true, status: 200, json: async () => ({ success: true, data: capacity }) };
      }
      return { ok: true, status: 200, json: async () => ({ success: true, data: {} }) };
    }));

    renderWithProviders(<AgentMemoryView />);

    expect(await screen.findByText('1.35x')).toBeInTheDocument();
    expect(screen.getByText(/5 mẫu 30 ngày/)).toBeInTheDocument();

    // Add memory
    fireEvent.click(screen.getByRole('button', { name: '+ Thêm ghi nhớ' }));
    fireEvent.change(screen.getByPlaceholderText('Tiêu đề ràng buộc / quyết định…'), {
      target: { value: 'Không họp sáng thứ 2' },
    });
    fireEvent.change(screen.getByPlaceholderText('Mô tả chi tiết để AI luôn ghi nhớ…'), {
      target: { value: 'Dành sáng thứ 2 cho deep work' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Lưu ghi nhớ' }));
    expect(await screen.findByText('Không họp sáng thứ 2')).toBeInTheDocument();

    // Edit existing memory
    const editButtons = screen.getAllByRole('button', { name: 'Sửa' });
    fireEvent.click(editButtons[editButtons.length - 1]);
    fireEvent.change(screen.getByLabelText('Sửa tiêu đề ghi nhớ'), {
      target: { value: 'Lịch tập gym T2-T4-T6' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Lưu' }));
    await waitFor(() => expect(patchMemoryBody?.title).toBe('Lịch tập gym T2-T4-T6'));
    expect(await screen.findByText('Lịch tập gym T2-T4-T6')).toBeInTheDocument();

    // Edit capacity + add busy window
    fireEvent.click(screen.getByRole('button', { name: 'Chỉnh sức chứa & giờ bận' }));
    fireEvent.change(screen.getByPlaceholderText('Nhãn (vd: Họp cố định)'), {
      target: { value: 'Nghỉ trưa' },
    });
    fireEvent.click(screen.getByRole('button', { name: '+ Thêm khung bận' }));
    fireEvent.click(screen.getByRole('button', { name: 'Lưu sức chứa' }));

    await waitFor(() => expect(patchCapacityBody).toBeDefined());
    expect(((patchCapacityBody as Record<string, unknown> | undefined)?.busyWindows as Array<{ label: string }>)?.[0]?.label).toBe('Nghỉ trưa');
  });

  it('renders ProactiveBanner, opens AI with seed prompt, and persists dismiss-for-today', async () => {
    const onOpenAI = vi.fn();
    let fetchCount = 0;

    vi.stubGlobal('fetch', vi.fn().mockImplementation(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes('/api/ai/proactive/briefing')) {
        fetchCount++;
        return {
          ok: true,
          status: 200,
          json: async () => ({
            success: true,
            data: {
              hasBriefing: true,
              stateFingerprint: 'fp-123',
              cached: false,
              generatedAt: '2026-12-11T08:00:00.000Z',
              triggers: ['MORNING_BRIEFING', 'OVERDUE_ALERT'],
              tone: 'warning',
              title: 'Có 3 việc quá hạn cần xử lý',
              message: 'Hôm nay bạn nên dồn lịch lại cho gọn.',
              highlights: ['3 việc quá hạn đang chờ xử lý.'],
              actions: [
                {
                  id: 'reschedule-overdue',
                  label: 'Dời việc quá hạn',
                  prompt: 'Dời các việc quá hạn sang khung giờ trống tuần này',
                },
              ],
            },
          }),
        };
      }
      return { ok: true, status: 200, json: async () => ({ success: true, data: {} }) };
    }));

    const { unmount } = renderWithProviders(<ProactiveBanner onOpenAI={onOpenAI} />);
    expect(await screen.findByText('Có 3 việc quá hạn cần xử lý')).toBeInTheDocument();
    expect(fetchCount).toBe(1);

    fireEvent.click(screen.getByRole('button', { name: 'Dời việc quá hạn' }));
    expect(onOpenAI).toHaveBeenCalledWith('Dời các việc quá hạn sang khung giờ trống tuần này');

    fireEvent.click(screen.getByRole('button', { name: 'Ẩn hôm nay' }));
    expect(screen.queryByText('Có 3 việc quá hạn cần xử lý')).not.toBeInTheDocument();
    const dismissKey = `flow-up.proactive-dismiss.default.${todayISO()}`;
    const storedVal =
      (typeof localStorage !== 'undefined' && typeof localStorage.getItem === 'function'
        ? localStorage.getItem(dismissKey)
        : null) ?? sessionStorage.getItem(dismissKey);
    expect(storedVal).toBe('1');

    // Re-mounting after dismiss today must not fetch or render banner
    unmount();
    renderWithProviders(<ProactiveBanner onOpenAI={onOpenAI} />);
    expect(fetchCount).toBe(1);
    expect(screen.queryByText('Có 3 việc quá hạn cần xử lý')).not.toBeInTheDocument();
  });
});
