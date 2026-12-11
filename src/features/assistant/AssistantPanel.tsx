import { useEffect, useRef, useState, type FormEvent } from 'react';
import { Button } from '../../components/ui/Button';
import {
  IconCheck,
  IconChevronLeft,
  IconChevronRight,
  IconClose,
  IconSend,
  IconSparkles,
  IconUndo,
} from '../../components/ui/Icons';
import { api, type AgentChatBody } from '../../lib/api';
import { messageOf, todayISO } from '../../lib/format';
import { useI18n } from '../../lib/i18n';
import type {
  AgentChatResponse,
  AgentDebugTrace,
  AgentCitation,
  AgentMemoryUpdate,
  AgentPlanBlueprint,
  AgentPreviewItem,
  AgentQuestion,
  AgentReceiptItem,
  AgentTradeOffChoice,
  AgentUndoRecord,
} from '../../types/domain';
import { AgentDebugTrace as AgentDebugTracePill } from './AgentDebugTrace';
import { AgentMarkdown } from './AgentMarkdown';
import { AgentMemoryView } from './AgentMemoryView';
import { AgentPlanCard } from './AgentPlanCard';
import './assistant-panel.css';

interface AssistantPanelProps {
  isOpen: boolean;
  onClose: () => void;
  seedPrompt?: string;
  onClearSeedPrompt?: () => void;
  onDataMutated: () => Promise<void>;
  screenContext?: {
    page?: string;
    selectedGoalId?: string | null;
    selectedProjectId?: string | null;
    planningDate?: string | null;
  };
}

interface ChatEntry {
  id: string;
  role: 'user' | 'assistant';
  text: string;
  receiptId?: string;
  partialFailure?: boolean;
  receipt?: {
    summary: string;
    items: AgentReceiptItem[];
    undo: AgentUndoRecord;
    undone?: boolean;
  };
  proposalId?: string;
  preview?: AgentPreviewItem[];
  choices?: AgentTradeOffChoice[];
  planBlueprint?: AgentPlanBlueprint;
  warnings?: string[];
  assumptions?: string[];
  citations?: AgentCitation[];
  memoryUpdates?: AgentMemoryUpdate[];
  confirmation?: AgentChatResponse['confirmation'] & { resolved?: boolean };
  debugTrace?: AgentDebugTrace;
}

interface ActiveStepper {
  originalPrompt: string;
  intent: 'SCHEDULE_ADJUST' | 'GOAL_PLAN';
  questions: AgentQuestion[];
  index: number;
  answers: Record<string, string>;
  customDrafts: Record<string, string>;
}

function browserTimezone(): string {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || 'Asia/Ho_Chi_Minh';
  } catch {
    return 'Asia/Ho_Chi_Minh';
  }
}

export default function AssistantPanel({
  isOpen,
  onClose,
  seedPrompt = '',
  onClearSeedPrompt,
  onDataMutated,
  screenContext,
}: AssistantPanelProps) {
  const { lang, t } = useI18n();
  const [tab, setTab] = useState<'chat' | 'memory'>('chat');
  const [expanded, setExpanded] = useState(false);
  const [sessionId, setSessionId] = useState<string | undefined>(undefined);
  const [sessionLoaded, setSessionLoaded] = useState(false);
  const [messages, setMessages] = useState<ChatEntry[]>([]);
  const [input, setInput] = useState('');
  const [busy, setBusy] = useState(false);
  const [stepper, setStepper] = useState<ActiveStepper | null>(null);
  const [live, setLive] = useState<{ status: string; text: string } | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const liveTextRef = useRef('');
  const endRef = useRef<HTMLDivElement>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    if (isOpen) {
      if (typeof endRef.current?.scrollIntoView === 'function') {
        endRef.current.scrollIntoView({ behavior: 'smooth' });
      }
      if (tab === 'chat') {
        textareaRef.current?.focus();
      }
    }
  }, [isOpen, messages, stepper, busy, tab, live]);

  useEffect(() => () => abortRef.current?.abort(), []);

  // Restore latest persisted session on first open if idle
  useEffect(() => {
    if (!isOpen || sessionLoaded || messages.length > 0 || seedPrompt.trim()) return;
    setSessionLoaded(true);
    let active = true;
    (async () => {
      try {
        const sessions = await api.agentSessions();
        if (!active || !Array.isArray(sessions) || sessions.length === 0) return;
        const latest = await api.agentSession(sessions[0].id);
        if (!active || !latest?.messages?.length) return;
        setSessionId(latest.session.id);
        setMessages(
          latest.messages
            .filter((m) => m.role === 'user' || m.role === 'assistant')
            .map((m) => {
              const p = m.payload;
              return {
                id: m.id,
                role: m.role === 'user' ? 'user' : 'assistant',
                text: m.contentText,
                ...(p?.receiptId ? { receiptId: p.receiptId } : {}),
                ...(p?.partialFailure ? { partialFailure: p.partialFailure } : {}),
                ...(p?.receipt ? { receipt: p.receipt } : {}),
                ...(p?.proposalId ? { proposalId: p.proposalId } : {}),
                ...(p?.preview ? { preview: p.preview } : {}),
                ...(p?.choices ? { choices: p.choices } : {}),
                ...(p?.planBlueprint ? { planBlueprint: p.planBlueprint } : {}),
                ...(p?.warnings ? { warnings: p.warnings } : {}),
                ...(p?.assumptions ? { assumptions: p.assumptions } : {}),
                ...(p?.citations ? { citations: p.citations } : {}),
                ...(p?.memoryUpdates ? { memoryUpdates: p.memoryUpdates } : {}),
                ...(p?.confirmation ? { confirmation: p.confirmation } : {}),
              };
            }),
        );
      } catch {
        // Ignore when running against minimal mocks or fresh storage
      }
    })();
    return () => {
      active = false;
    };
  }, [isOpen, sessionLoaded, messages.length, seedPrompt]);

  useEffect(() => {
    if (isOpen && seedPrompt.trim()) {
      const prompt = seedPrompt.trim();
      onClearSeedPrompt?.();
      setTab('chat');
      void sendPrompt(prompt);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isOpen, seedPrompt]);

  useEffect(() => {
    if (!isOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [isOpen, onClose]);

  const suggestions =
    lang === 'vi'
      ? [
          'Kiểm tra tải lịch tuần này',
          'Sắp xếp lại các việc quá hạn',
          'Lập kế hoạch cho mục tiêu mới',
          'Xử lý sự kiện đột xuất trên lịch',
        ]
      : [
          'Check my weekly workload',
          'Reschedule overdue tasks safely',
          'Plan a new goal with milestones',
          'Handle an unexpected event on my calendar',
        ];

  function buildHistoryPayload(entries: ChatEntry[]): Array<{ role: 'user' | 'assistant'; text: string }> {
    return entries.slice(-20).map((m) => ({ role: m.role, text: m.text }));
  }

  async function handleAgentResponse(res: AgentChatResponse) {
    if (res.sessionId) setSessionId(res.sessionId);

    if (res.planBlueprint || (res.choices && res.choices.length > 1)) {
      setExpanded(true);
    }

    setMessages((prev) => [
      ...prev,
      {
        id: `a-${Date.now()}-${Math.random()}`,
        role: 'assistant',
        text: res.reply,
        ...(res.receiptId ? { receiptId: res.receiptId } : {}),
        ...(res.partialFailure ? { partialFailure: res.partialFailure } : {}),
        ...(res.receipt ? { receipt: res.receipt } : {}),
        ...(res.proposalId ? { proposalId: res.proposalId } : {}),
        ...(res.preview ? { preview: res.preview } : {}),
        ...(res.choices ? { choices: res.choices } : {}),
        ...(res.planBlueprint ? { planBlueprint: res.planBlueprint } : {}),
        ...(res.warnings ? { warnings: res.warnings } : {}),
        ...(res.assumptions ? { assumptions: res.assumptions } : {}),
        ...(res.citations ? { citations: res.citations } : {}),
        ...(res.memoryUpdates ? { memoryUpdates: res.memoryUpdates } : {}),
        ...(res.confirmation ? { confirmation: res.confirmation } : {}),
        ...(res.debugTrace ? { debugTrace: res.debugTrace } : {}),
      },
    ]);

    if (res.status === 'ASK_QUESTIONS' && res.questions?.length && res.questionContext) {
      setStepper({
        originalPrompt: res.questionContext.originalPrompt,
        intent: res.questionContext.intent,
        questions: res.questions,
        index: 0,
        answers: {},
        customDrafts: {},
      });
    } else {
      setStepper(null);
    }

    if (res.status === 'EXECUTED' || (res.partialFailure && res.receipt)) {
      await onDataMutated();
    }
  }

  /** Streams one agent turn over SSE; returns null when the user pressed Stop. */
  async function streamAgentTurn(body: AgentChatBody): Promise<AgentChatResponse | null> {
    const controller = new AbortController();
    abortRef.current = controller;
    liveTextRef.current = '';
    setLive({ status: t('Đang suy nghĩ…', 'Thinking…'), text: '' });
    let finalRes: AgentChatResponse | null = null;
    let streamError: { code: string; message: string } | null = null;
    try {
      await api.agentChatStream(
        body,
        {
          onStatus: (s) => {
            // A tool step starts: any text streamed so far was a preamble.
            liveTextRef.current = '';
            setLive({ status: s.label, text: '' });
          },
          onDelta: (chunk) => {
            liveTextRef.current += chunk;
            const text = liveTextRef.current;
            setLive((prev) => ({ status: prev?.status ?? '', text }));
          },
          onFinal: (r) => {
            finalRes = r;
          },
          onError: (e) => {
            streamError = e;
          },
        },
        controller.signal,
      );
    } catch (error) {
      if (controller.signal.aborted) {
        const partial = liveTextRef.current.trim();
        setMessages((prev) => [
          ...prev,
          {
            id: `a-stop-${Date.now()}`,
            role: 'assistant',
            text: partial
              ? `${partial}\n\n_${t('(đã dừng)', '(stopped)')}_`
              : t('Đã dừng.', 'Stopped.'),
          },
        ]);
        return null;
      }
      throw error;
    } finally {
      abortRef.current = null;
      liveTextRef.current = '';
      setLive(null);
    }
    if (streamError) throw new Error((streamError as { message: string }).message);
    if (!finalRes) throw new Error(t('Kết nối bị ngắt giữa chừng.', 'The connection closed unexpectedly.'));
    return finalRes;
  }

  function stopStreaming() {
    abortRef.current?.abort();
  }

  async function sendPrompt(text: string) {
    const clean = text.trim();
    if (!clean || busy) return;
    setTab('chat');
    setInput('');
    setStepper(null);
    const historySnapshot = buildHistoryPayload(messages);
    setMessages((prev) => [...prev, { id: `u-${Date.now()}`, role: 'user', text: clean }]);
    setBusy(true);
    try {
      const res = await streamAgentTurn({
        message: clean,
        sessionId,
        history: historySnapshot,
        screenContext,
        timezone: browserTimezone(),
        lang,
        today: todayISO(),
      });
      if (res) await handleAgentResponse(res);
    } catch (error) {
      setMessages((prev) => [
        ...prev,
        { id: `e-${Date.now()}`, role: 'assistant', text: messageOf(error, lang) },
      ]);
    } finally {
      setBusy(false);
    }
  }

  async function submitStepper(current: ActiveStepper) {
    if (busy) return;
    const summaryLines = current.questions
      .map((q) => current.answers[q.id])
      .filter(Boolean)
      .join(' · ');
    const historySnapshot = buildHistoryPayload(messages);
    setStepper(null);
    if (summaryLines) {
      setMessages((prev) => [...prev, { id: `u-${Date.now()}`, role: 'user', text: summaryLines }]);
    }
    setBusy(true);
    try {
      const res = await streamAgentTurn({
        message: current.originalPrompt,
        sessionId,
        history: historySnapshot,
        originalPrompt: current.originalPrompt,
        intentHint: current.intent,
        answers: current.answers,
        screenContext,
        timezone: browserTimezone(),
        lang,
        today: todayISO(),
      });
      if (res) await handleAgentResponse(res);
    } catch (error) {
      setMessages((prev) => [
        ...prev,
        { id: `e-${Date.now()}`, role: 'assistant', text: messageOf(error, lang) },
      ]);
    } finally {
      setBusy(false);
    }
  }

  async function approveProposalOrOps(
    msgId: string,
    proposalId: string | undefined,
    optionId: string | undefined,
    operations: unknown[],
    label: string,
  ) {
    if (busy) return;
    setBusy(true);
    setMessages((prev) =>
      prev.map((m) =>
        m.id === msgId && m.confirmation ? { ...m, confirmation: { ...m.confirmation, resolved: true } } : m,
      ),
    );
    try {
      const receipt = proposalId
        ? await api.approveAgentProposal(proposalId, {
            optionId,
            operations,
            lang,
            timezone: browserTimezone(),
          })
        : await api.agentExecute({
            operations,
            sessionId,
            timezone: browserTimezone(),
            lang,
          });
      setMessages((prev) => [
        ...prev,
        {
          id: `exec-${Date.now()}`,
          role: 'assistant',
          text: t(`Đã thực hiện: ${label}.`, `Completed: ${label}.`),
          receiptId: receipt.receiptId,
          partialFailure: receipt.partialFailure,
          receipt: {
            summary: receipt.summary,
            items: receipt.items,
            undo: receipt.undo,
          },
        },
      ]);
      await onDataMutated();
    } catch (error) {
      setMessages((prev) => [
        ...prev,
        { id: `e-${Date.now()}`, role: 'assistant', text: messageOf(error, lang) },
      ]);
    } finally {
      setBusy(false);
    }
  }

  async function rejectProposal(msgId: string, proposalId: string) {
    if (busy) return;
    setBusy(true);
    try {
      await api.rejectAgentProposal(proposalId);
      setMessages((prev) =>
        prev.map((m) =>
          m.id === msgId && m.confirmation ? { ...m, confirmation: { ...m.confirmation, resolved: true } } : m,
        ),
      );
    } finally {
      setBusy(false);
    }
  }

  async function handleUndo(msgId: string, undo: AgentUndoRecord, receiptId?: string) {
    if (busy) return;
    setBusy(true);
    try {
      if (receiptId) {
        await api.undoAgentReceipt(receiptId);
      } else {
        await api.agentUndo(undo);
      }
      setMessages((prev) =>
        prev.map((m) =>
          m.id === msgId && m.receipt ? { ...m, receipt: { ...m.receipt, undone: true } } : m,
        ),
      );
      await onDataMutated();
    } finally {
      setBusy(false);
    }
  }

  function handleFormSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    void sendPrompt(input);
  }

  const currentQuestion = stepper ? stepper.questions[stepper.index] : null;
  const currentAnswer = stepper && currentQuestion ? stepper.answers[currentQuestion.id] ?? '' : '';
  const isLastStep = stepper ? stepper.index === stepper.questions.length - 1 : false;

  return (
    <>
      <button
        type="button"
        className={`ai-backdrop ${isOpen ? 'ai-backdrop--open' : ''}`}
        onClick={onClose}
        aria-label={t('Đóng trợ lý AI', 'Close AI Assistant')}
        tabIndex={isOpen ? 0 : -1}
      />

      <aside
        className={`ai-drawer ${isOpen ? 'ai-drawer--open' : ''} ${expanded ? 'ai-drawer--expanded' : ''}`}
        aria-label={t('Trợ lý AI FLOW-UP', 'FLOW-UP AI Assistant')}
        aria-hidden={!isOpen}
      >
        <header className="ai-drawer__head">
          <div className="ai-drawer__brand">
            <span className="ai-drawer__brand-icon">
              <IconSparkles size={15} />
            </span>
            <span>{t('Trợ lý AI', 'AI Assistant')}</span>
          </div>
          <div className="ai-drawer__head-actions">
            <div className="ai-tabs" role="tablist" aria-label={t('Chế độ trợ lý', 'Assistant views')}>
              <button
                type="button"
                role="tab"
                aria-selected={tab === 'chat'}
                className={`ai-icon-btn ${tab === 'chat' ? 'ai-icon-btn--active' : ''}`}
                onClick={() => setTab('chat')}
              >
                {t('Chat', 'Chat')}
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={tab === 'memory'}
                className={`ai-icon-btn ${tab === 'memory' ? 'ai-icon-btn--active' : ''}`}
                onClick={() => setTab('memory')}
              >
                {t('Bối cảnh', 'Memory')}
              </button>
            </div>
            <button
              type="button"
              className="ai-icon-btn"
              onClick={() => setExpanded((v) => !v)}
              aria-label={expanded ? t('Thu gọn', 'Compact') : t('Mở rộng', 'Expand')}
            >
              {expanded ? t('Thu gọn', 'Compact') : t('Mở rộng', 'Expand')}
            </button>
            {tab === 'chat' && messages.length > 0 && (
              <button
                type="button"
                className="ai-icon-btn"
                onClick={() => {
                  setSessionId(undefined);
                  setMessages([]);
                  setStepper(null);
                }}
              >
                {t('Mới', 'New')}
              </button>
            )}
            <button
              type="button"
              className="ai-icon-btn"
              onClick={onClose}
              aria-label={t('Đóng', 'Close')}
            >
              <IconClose size={16} />
            </button>
          </div>
        </header>

        <div className="ai-drawer__body">
          {tab === 'memory' ? (
            <AgentMemoryView />
          ) : messages.length === 0 && !stepper ? (
            <div className="ai-welcome">
              <h3>{t('Hôm nay bạn muốn suy nghĩ hay sắp xếp gì?', 'What should we reason through or plan today?')}</h3>
              <div className="ai-suggestions">
                {suggestions.map((s) => (
                  <button
                    key={s}
                    type="button"
                    className="ai-chip"
                    onClick={() => void sendPrompt(s)}
                  >
                    {s}
                  </button>
                ))}
              </div>
            </div>
          ) : (
            <>
              {messages.map((m) => (
                <div key={m.id} className={`ai-msg ai-msg--${m.role}`}>
                  <div className="ai-bubble">
                    {m.role === 'assistant' ? <AgentMarkdown text={m.text} /> : m.text}
                  </div>

                  {m.role === 'assistant' &&
                    (m.planBlueprint ||
                      m.preview?.length ||
                      m.warnings?.length ||
                      m.assumptions?.length ||
                      m.citations?.length ||
                      m.choices?.length ||
                      m.confirmation) && (
                      <AgentPlanCard
                        planBlueprint={m.planBlueprint}
                        preview={m.preview}
                        warnings={m.warnings}
                        assumptions={m.assumptions}
                        citations={m.citations}
                        choices={m.choices}
                        confirmation={m.confirmation}
                        proposalId={m.proposalId}
                        busy={busy}
                        onApproveOption={(optionId, operations, label) =>
                          void approveProposalOrOps(m.id, m.proposalId, optionId, operations, label)
                        }
                        onRejectProposal={
                          m.proposalId ? () => void rejectProposal(m.id, m.proposalId!) : undefined
                        }
                      />
                    )}

                  {m.role === 'assistant' && m.debugTrace && (
                    <AgentDebugTracePill trace={m.debugTrace} />
                  )}

                  {m.memoryUpdates && m.memoryUpdates.length > 0 && (
                    <div className="ai-memory-badges">
                      {m.memoryUpdates.map((mu, idx) => (
                        <div key={idx} className="ai-memory-badge">
                          <span>
                            {mu.status === 'CONFIRMED'
                              ? t('Đã lưu:', 'Saved:')
                              : t('Ghi nhận mềm:', 'Noted:')}
                          </span>{' '}
                          <strong>{mu.title}</strong>
                        </div>
                      ))}
                    </div>
                  )}

                  {m.receipt && (
                    <div className={`ai-receipt ${m.partialFailure ? 'ai-receipt--partial' : ''}`}>
                      <div className="ai-receipt__head">
                        <strong>
                          {m.receipt.undone
                            ? t('Đã hoàn tác thay đổi', 'Changes reverted')
                            : m.receipt.summary}
                        </strong>
                        {!m.receipt.undone && (
                          <button
                            type="button"
                            className="ai-receipt__undo"
                            disabled={busy}
                            onClick={() => void handleUndo(m.id, m.receipt!.undo, m.receiptId)}
                          >
                            <IconUndo size={12} />
                            {t('Hoàn tác', 'Undo')}
                          </button>
                        )}
                      </div>
                      {!m.receipt.undone && m.receipt.items.length > 0 && (
                        <ul className="ai-receipt__list">
                          {m.receipt.items.map((item, i) => (
                            <li key={i} className={item.success === false ? 'is-failed' : ''}>
                              <span>{item.label}</span>
                              {item.detail && <small>{item.detail}</small>}
                            </li>
                          ))}
                        </ul>
                      )}
                    </div>
                  )}
                </div>
              ))}

              {stepper && currentQuestion && (
                <div className="ai-stepper" role="region" aria-label={t('Câu hỏi làm rõ', 'Clarification question')}>
                  <div className="ai-stepper__top">
                    <div className="ai-stepper__dots">
                      {stepper.questions.map((q, idx) => (
                        <span
                          key={q.id}
                          className={`ai-stepper__dot ${
                            idx === stepper.index
                              ? 'ai-stepper__dot--active'
                              : stepper.answers[q.id]
                                ? 'ai-stepper__dot--done'
                                : ''
                          }`}
                        />
                      ))}
                    </div>
                    <div className="ai-stepper__nav">
                      <button
                        type="button"
                        className="ai-icon-btn"
                        disabled={stepper.index === 0}
                        aria-label={t('Câu trước', 'Previous question')}
                        onClick={() =>
                          setStepper((prev) => (prev ? { ...prev, index: Math.max(0, prev.index - 1) } : null))
                        }
                      >
                        <IconChevronLeft size={14} />
                      </button>
                      <span>
                        {stepper.index + 1} / {stepper.questions.length}
                      </span>
                      <button
                        type="button"
                        className="ai-icon-btn"
                        disabled={isLastStep}
                        aria-label={t('Câu sau', 'Next question')}
                        onClick={() =>
                          setStepper((prev) =>
                            prev ? { ...prev, index: Math.min(prev.questions.length - 1, prev.index + 1) } : null,
                          )
                        }
                      >
                        <IconChevronRight size={14} />
                      </button>
                    </div>
                  </div>

                  <p className="ai-stepper__q">{currentQuestion.question}</p>
                  {currentQuestion.why && <p className="ai-stepper__why">{currentQuestion.why}</p>}

                  <div className="ai-stepper__options">
                    {currentQuestion.options.map((opt) => {
                      const selected = currentAnswer === opt;
                      const isRec = currentQuestion.recommendedOption === opt;
                      return (
                        <button
                          key={opt}
                          type="button"
                          className={`ai-stepper__opt ${selected ? 'ai-stepper__opt--selected' : ''}`}
                          onClick={() => {
                            const updatedAnswers = { ...stepper.answers, [currentQuestion.id]: opt };
                            const nextState: ActiveStepper = { ...stepper, answers: updatedAnswers };
                            if (isLastStep) {
                              setStepper(nextState);
                            } else {
                              setStepper({ ...nextState, index: stepper.index + 1 });
                            }
                          }}
                        >
                          <span>{opt}</span>
                          {selected ? (
                            <IconCheck size={14} />
                          ) : isRec ? (
                            <span className="ai-stepper__rec">{t('Gợi ý', 'Suggested')}</span>
                          ) : null}
                        </button>
                      );
                    })}
                  </div>

                  {currentQuestion.allowCustom && (
                    <input
                      type="text"
                      className="ai-stepper__custom"
                      placeholder={t('Khác — tự mô tả ngắn…', 'Other — type your own…')}
                      value={stepper.customDrafts[currentQuestion.id] ?? ''}
                      onChange={(e) => {
                        const val = e.target.value;
                        setStepper((prev) =>
                          prev
                            ? {
                                ...prev,
                                customDrafts: { ...prev.customDrafts, [currentQuestion.id]: val },
                                answers: { ...prev.answers, [currentQuestion.id]: val.trim() },
                              }
                            : null,
                        );
                      }}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' && currentAnswer.trim()) {
                          e.preventDefault();
                          if (isLastStep) void submitStepper(stepper);
                          else setStepper((prev) => (prev ? { ...prev, index: prev.index + 1 } : null));
                        }
                      }}
                    />
                  )}

                  <div className="ai-stepper__foot">
                    <button
                      type="button"
                      className="ai-icon-btn"
                      onClick={() => setStepper(null)}
                    >
                      {t('Hủy', 'Cancel')}
                    </button>
                    {isLastStep ? (
                      <Button
                        type="button"
                        disabled={busy || !Object.values(stepper.answers).some((v) => v.trim())}
                        onClick={() => void submitStepper(stepper)}
                      >
                        {t('Tiếp tục', 'Continue')}
                      </Button>
                    ) : (
                      <Button
                        type="button"
                        variant="secondary"
                        onClick={() =>
                          setStepper((prev) =>
                            prev ? { ...prev, index: Math.min(prev.questions.length - 1, prev.index + 1) } : null,
                          )
                        }
                      >
                        {t('Tiếp', 'Next')}
                      </Button>
                    )}
                  </div>
                </div>
              )}

              {busy && (
                <div className="ai-msg ai-msg--assistant ai-msg--live" aria-live="polite">
                  {live?.text ? (
                    <div className="ai-bubble">
                      <AgentMarkdown text={live.text} />
                    </div>
                  ) : null}
                  <div className="ai-thinking">
                    <span className="spinner" />
                    <span>{live?.status || t('Đang phân tích & xử lý…', 'Thinking…')}</span>
                    {live && (
                      <button type="button" className="ai-stop-btn" onClick={stopStreaming}>
                        {t('Dừng', 'Stop')}
                      </button>
                    )}
                  </div>
                </div>
              )}
            </>
          )}
          <div ref={endRef} />
        </div>

        {tab === 'chat' && (
          <form className="ai-composer" onSubmit={handleFormSubmit}>
            {messages.length > 0 && !stepper && (
              <div className="ai-composer__quick">
                {suggestions.slice(0, 3).map((s) => (
                  <button
                    key={s}
                    type="button"
                    className="ai-chip"
                    disabled={busy}
                    onClick={() => void sendPrompt(s)}
                  >
                    {s}
                  </button>
                ))}
              </div>
            )}
            <div className="ai-composer__box">
              <textarea
                ref={textareaRef}
                rows={1}
                value={input}
                onChange={(e) => setInput(e.target.value)}
                placeholder={t('Nhập tình huống, mục tiêu hoặc lịch cần chỉnh…', 'Share a situation, goal, or schedule change…')}
                aria-label={t('Nhắn Trợ lý AI', 'Message AI Assistant')}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && !e.shiftKey) {
                    e.preventDefault();
                    e.currentTarget.form?.requestSubmit();
                  }
                }}
              />
              <button
                type="submit"
                className="ai-send-btn"
                disabled={busy || !input.trim()}
                aria-label={t('Gửi', 'Send')}
              >
                <IconSend size={15} />
              </button>
            </div>
          </form>
        )}
      </aside>
    </>
  );
}
