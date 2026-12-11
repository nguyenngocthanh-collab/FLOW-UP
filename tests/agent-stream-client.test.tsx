import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { api, parseSseFrame } from '../src/lib/api';
import { AgentDebugTrace } from '../src/features/assistant/AgentDebugTrace';
import type { AgentChatResponse } from '../src/types/domain';

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('parseSseFrame', () => {
  it('parses event + JSON data and ignores malformed frames', () => {
    expect(parseSseFrame('event: delta\ndata: {"text":"xin chào"}')).toEqual({
      event: 'delta',
      data: { text: 'xin chào' },
    });
    expect(parseSseFrame('event: delta\ndata: not-json')).toBeNull();
    expect(parseSseFrame(': keep-alive')).toBeNull();
  });
});

describe('api.agentChatStream', () => {
  it('dispatches meta/status/delta/final across arbitrary chunk boundaries with auth headers', async () => {
    const final: AgentChatResponse = { status: 'INFO', intent: 'UNIVERSAL', reply: 'Xin chào bạn' };
    const frames =
      'event: meta\ndata: {"requestId":"r1","sessionId":"s1","route":"CHITCHAT_INFO","model":"m"}\n\n' +
      'event: status\ndata: {"step":"find_free_slots","label":"Đang kiểm tra lịch trống..."}\n\n' +
      'event: delta\ndata: {"text":"Xin chào "}\n\n' +
      'event: delta\ndata: {"text":"bạn"}\n\n' +
      `event: final\ndata: ${JSON.stringify({ response: final })}\n\n`;
    const bytes = new TextEncoder().encode(frames);
    const body = new ReadableStream<Uint8Array>({
      start(controller) {
        for (let i = 0; i < bytes.length; i += 17) controller.enqueue(bytes.slice(i, i + 17));
        controller.close();
      },
    });
    const fetchMock = vi.fn(async () => new Response(body, { status: 200 }));
    vi.stubGlobal('fetch', fetchMock);
    sessionStorage.setItem('flow-up.access-token', 'tok');
    sessionStorage.setItem('flow-up.active-workspace', 'ws1');

    const seen: string[] = [];
    let finalRes: AgentChatResponse | null = null;
    await api.agentChatStream(
      { message: 'hi' },
      {
        onMeta: (m) => seen.push(`meta:${m.route}`),
        onStatus: (s) => seen.push(`status:${s.label}`),
        onDelta: (t) => seen.push(`delta:${t}`),
        onFinal: (r) => {
          finalRes = r;
        },
      },
    );

    expect(seen).toEqual([
      'meta:CHITCHAT_INFO',
      'status:Đang kiểm tra lịch trống...',
      'delta:Xin chào ',
      'delta:bạn',
    ]);
    expect(finalRes).toEqual(final);
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toContain('/api/ai/agent/chat/stream');
    const headers = init.headers as Record<string, string>;
    expect(headers.Authorization).toBe('Bearer tok');
    expect(headers['X-Workspace-Id']).toBe('ws1');
    sessionStorage.clear();
  });
});

describe('AgentDebugTrace', () => {
  it('renders a collapsed pill that expands to show the trace fields', () => {
    render(
      <AgentDebugTrace
        trace={{
          requestId: 'abc12345',
          route: 'FAST_ACTION',
          model: 'gemini-x',
          thinkingBudget: 0,
          ttftMs: 820,
          totalLatencyMs: 2400,
          inputTokens: 1200,
          outputTokens: 40,
          cachedTokens: 900,
          stepCount: 2,
          escalated: false,
          toolsCalled: [{ name: 'get_schedule', durationMs: 12, cached: false, ok: true }],
        }}
      />,
    );
    expect(screen.getByText('FAST_ACTION')).toBeTruthy();
    expect(screen.queryByText('gemini-x')).toBeNull();
    fireEvent.click(screen.getByRole('button'));
    expect(screen.getByText('gemini-x')).toBeTruthy();
    expect(screen.getByText('1200 / 40 / 900')).toBeTruthy();
  });
});
