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
import { api } from '../../lib/api';
import { messageOf, todayISO } from '../../lib/format';
import { useI18n } from '../../lib/i18n';
import type {
  AgentChatResponse,
  AgentQuestion,
  AgentReceiptItem,
  AgentUndoRecord,
} from '../../types/domain';
import './assistant-panel.css';

interface AssistantPanelProps {
  isOpen: boolean;
  onClose: () => void;
  seedPrompt?: string;
  onClearSeedPrompt?: () => void;
  onDataMutated: () => Promise<void>;
}

interface ChatEntry {
  id: string;
  role: 'user' | 'assistant';
  text: string;
  receipt?: {
    summary: string;
    items: AgentReceiptItem[];
    undo: AgentUndoRecord;
    undone?: boolean;
  };
  confirmation?: AgentChatResponse['confirmation'] & { resolved?: boolean };
}

interface ActiveStepper {
  originalPrompt: string;
  intent: 'SCHEDULE_ADJUST' | 'GOAL_PLAN';
  questions: AgentQuestion[];
  index: number;
  answers: Record<string, string>;
  customDrafts: Record<string, string>;
}

export default function AssistantPanel({
  isOpen,
  onClose,
  seedPrompt = '',
  onClearSeedPrompt,
  onDataMutated,
}: AssistantPanelProps) {
  const { lang, t } = useI18n();
  const [messages, setMessages] = useState<ChatEntry[]>([]);
  const [input, setInput] = useState('');
  const [busy, setBusy] = useState(false);
  const [stepper, setStepper] = useState<ActiveStepper | null>(null);
  const endRef = useRef<HTMLDivElement>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    if (isOpen) {
      if (typeof endRef.current?.scrollIntoView === 'function') {
        endRef.current.scrollIntoView({ behavior: 'smooth' });
      }
      textareaRef.current?.focus();
    }
  }, [isOpen, messages, stepper, busy]);

  useEffect(() => {
    if (isOpen && seedPrompt.trim()) {
      const prompt = seedPrompt.trim();
      onClearSeedPrompt?.();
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
          'Cuối tuần này tôi có lịch bận đột xuất',
          'Tôi muốn có 100 triệu cuối năm sau',
          'Dời các việc quá hạn sang ngày thoáng',
          'Kiểm tra tải lịch tuần này',
        ]
      : [
          'I have an urgent event this weekend',
          'I want to save $5,000 by next year',
          'Reschedule overdue tasks',
          'Check my weekly workload',
        ];

  async function handleAgentResponse(res: AgentChatResponse) {
    setMessages((prev) => [
      ...prev,
      {
        id: `a-${Date.now()}-${Math.random()}`,
        role: 'assistant',
        text: res.reply,
        ...(res.receipt ? { receipt: res.receipt } : {}),
        ...(res.confirmation ? { confirmation: res.confirmation } : {}),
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

    if (res.status === 'EXECUTED') {
      await onDataMutated();
    }
  }

  async function sendPrompt(text: string) {
    const clean = text.trim();
    if (!clean || busy) return;
    setInput('');
    setStepper(null);
    setMessages((prev) => [...prev, { id: `u-${Date.now()}`, role: 'user', text: clean }]);
    setBusy(true);
    try {
      const res = await api.agentChat({
        message: clean,
        lang,
        today: todayISO(),
      });
      await handleAgentResponse(res);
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
    setStepper(null);
    if (summaryLines) {
      setMessages((prev) => [...prev, { id: `u-${Date.now()}`, role: 'user', text: summaryLines }]);
    }
    setBusy(true);
    try {
      const res = await api.agentChat({
        message: current.originalPrompt,
        originalPrompt: current.originalPrompt,
        intentHint: current.intent,
        answers: current.answers,
        lang,
        today: todayISO(),
      });
      await handleAgentResponse(res);
    } catch (error) {
      setMessages((prev) => [
        ...prev,
        { id: `e-${Date.now()}`, role: 'assistant', text: messageOf(error, lang) },
      ]);
    } finally {
      setBusy(false);
    }
  }

  async function confirmOperations(msgId: string, operations: unknown[], label: string) {
    if (busy) return;
    setBusy(true);
    setMessages((prev) =>
      prev.map((m) =>
        m.id === msgId && m.confirmation ? { ...m, confirmation: { ...m.confirmation, resolved: true } } : m,
      ),
    );
    try {
      const receipt = await api.agentExecute({ operations, lang });
      setMessages((prev) => [
        ...prev,
        {
          id: `exec-${Date.now()}`,
          role: 'assistant',
          text: t(`Đã thực hiện: ${label}.`, `Completed: ${label}.`),
          receipt,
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

  async function handleUndo(msgId: string, undo: AgentUndoRecord) {
    if (busy) return;
    setBusy(true);
    try {
      await api.agentUndo(undo);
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
        className={`ai-drawer ${isOpen ? 'ai-drawer--open' : ''}`}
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
            {messages.length > 0 && (
              <button
                type="button"
                className="ai-icon-btn"
                onClick={() => {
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
          {messages.length === 0 && !stepper ? (
            <div className="ai-welcome">
              <h3>{t('Hôm nay bạn cần sắp xếp gì?', 'What should we plan or adjust?')}</h3>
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
                  <div className="ai-bubble">{m.text}</div>

                  {m.receipt && (
                    <div className="ai-receipt">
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
                            onClick={() => void handleUndo(m.id, m.receipt!.undo)}
                          >
                            <IconUndo size={12} />
                            {t('Hoàn tác', 'Undo')}
                          </button>
                        )}
                      </div>
                      {!m.receipt.undone && m.receipt.items.length > 0 && (
                        <ul className="ai-receipt__list">
                          {m.receipt.items.map((item, i) => (
                            <li key={i}>
                              <span>{item.label}</span>
                              {item.detail && <small>{item.detail}</small>}
                            </li>
                          ))}
                        </ul>
                      )}
                    </div>
                  )}

                  {m.confirmation && !m.confirmation.resolved && (
                    <div
                      className={`ai-confirm ${m.confirmation.riskLevel === 'HIGH' ? 'ai-confirm--high' : ''}`}
                    >
                      <div className="ai-confirm__actions">
                        <Button
                          type="button"
                          disabled={busy}
                          onClick={() =>
                            void confirmOperations(
                              m.id,
                              m.confirmation!.primaryOperations,
                              m.confirmation!.primaryLabel,
                            )
                          }
                        >
                          {m.confirmation.primaryLabel}
                        </Button>
                        {m.confirmation.lighterOperations && m.confirmation.lighterLabel && (
                          <Button
                            type="button"
                            variant="secondary"
                            disabled={busy}
                            onClick={() =>
                              void confirmOperations(
                                m.id,
                                m.confirmation!.lighterOperations!,
                                m.confirmation!.lighterLabel!,
                              )
                            }
                          >
                            {m.confirmation.lighterLabel}
                          </Button>
                        )}
                      </div>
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
                <div className="ai-thinking">
                  <span className="spinner" />
                  <span>{t('Đang xử lý…', 'Thinking…')}</span>
                </div>
              )}
            </>
          )}
          <div ref={endRef} />
        </div>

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
              placeholder={t('Nhập mục tiêu hoặc lịch cần chỉnh…', 'Type a goal or schedule change…')}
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
      </aside>
    </>
  );
}
