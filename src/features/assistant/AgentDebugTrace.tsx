import { useState } from 'react';
import type { AgentDebugTrace as AgentDebugTraceData } from '../../types/domain';

function fmtMs(ms: number | null): string {
  if (ms === null) return '—';
  return ms >= 1000 ? `${(ms / 1000).toFixed(2)}s` : `${ms}ms`;
}

/** Compact collapsible dev-only trace pill (backend only sends it in dev / AI_DEBUG). */
export function AgentDebugTrace({ trace }: { trace: AgentDebugTraceData }) {
  const [open, setOpen] = useState(false);
  return (
    <div className="ai-debug" data-testid="agent-debug-trace">
      <button
        type="button"
        className="ai-debug__pill"
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
      >
        <span className="ai-debug__route">{trace.route}</span>
        <span>TTFT {fmtMs(trace.ttftMs)}</span>
        <span>{fmtMs(trace.totalLatencyMs)}</span>
      </button>
      {open && (
        <dl className="ai-debug__body">
          <dt>model</dt>
          <dd>{trace.model}</dd>
          <dt>thinkingBudget</dt>
          <dd>{trace.thinkingBudget}</dd>
          <dt>TTFT / total</dt>
          <dd>
            {fmtMs(trace.ttftMs)} / {fmtMs(trace.totalLatencyMs)}
          </dd>
          <dt>tokens in/out/cached</dt>
          <dd>
            {trace.inputTokens} / {trace.outputTokens} / {trace.cachedTokens}
          </dd>
          <dt>steps</dt>
          <dd>
            {trace.stepCount}
            {trace.escalated ? ' (escalated)' : ''}
          </dd>
          <dt>tools</dt>
          <dd>
            {trace.toolsCalled.length === 0
              ? '—'
              : trace.toolsCalled
                  .map(
                    (t) =>
                      `${t.name} ${fmtMs(t.durationMs)}${t.cached ? ' ⚡' : ''}${t.ok ? '' : ' ✗'}`,
                  )
                  .join(', ')}
          </dd>
          <dt>requestId</dt>
          <dd>{trace.requestId}</dd>
        </dl>
      )}
    </div>
  );
}
