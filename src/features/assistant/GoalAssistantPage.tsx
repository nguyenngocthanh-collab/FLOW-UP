import { useCallback, useEffect, useRef, useState } from 'react';
import { Button } from '../../components/ui/Button';
import { TextArea } from '../../components/ui/Field';
import { api } from '../../lib/api';
import { formatMinutes, messageOf, todayISO } from '../../lib/format';
import { translateStatus, useI18n } from '../../lib/i18n';
import type {
  AIClarification,
  AIFeasibility,
  AIProposal,
  AIProposalItem,
  SmartScheduleAnalysis,
} from '../../types/domain';
import './goal-assistant.css';

interface GoalAssistantPageProps {
  initialTab?: 'discovery' | 'schedule';
  initialPrompt?: string;
  onApplied: () => Promise<void>;
  onScheduleApplied: () => Promise<void>;
  onManual: () => void;
}

function formatTimeSlot(startAt: string, endAt: string): string {
  const fmt = (iso: string) => {
    const d = new Date(iso);
    return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
  };
  return `${fmt(startAt)}–${fmt(endAt)}`;
}

export function GoalAssistantPage({
  initialTab = 'discovery',
  initialPrompt = '',
  onApplied,
  onScheduleApplied,
  onManual,
}: GoalAssistantPageProps) {
  const { lang, locale, t } = useI18n();
  const [activeTab, setActiveTab] = useState<'discovery' | 'schedule'>(initialTab);
  const [input, setInput] = useState(
    () => initialPrompt || (sessionStorage.getItem('flow-up.goal-discovery.input') ?? ''),
  );
  const [understanding, setUnderstanding] = useState<AIClarification | null>(null);
  const [feasibility, setFeasibility] = useState<AIFeasibility | null>(null);
  const [proposal, setProposal] = useState<AIProposal | null>(null);
  const [answers, setAnswers] = useState<Record<string, string>>(() => {
    try {
      return JSON.parse(sessionStorage.getItem('flow-up.goal-discovery.answers') ?? '{}') as Record<string, string>;
    } catch {
      return {};
    }
  });
  const [selected, setSelected] = useState<string[]>([]);
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const [result, setResult] = useState('');
  const requestInFlight = useRef(false);

  // Smart schedule & Burnout Guard state
  const [dailyHours, setDailyHours] = useState(6);
  const [workStartHour, setWorkStartHour] = useState(8);
  const [workEndHour, setWorkEndHour] = useState(21);
  const [bufferMinutes, setBufferMinutes] = useState(15);
  const [analysis, setAnalysis] = useState<SmartScheduleAnalysis | null>(null);
  const [analysisBusy, setAnalysisBusy] = useState(false);
  const [analysisError, setAnalysisError] = useState('');
  const [analysisResult, setAnalysisResult] = useState('');
  const [selectedSlotIds, setSelectedSlotIds] = useState<string[]>([]);
  const [selectedReschedIds, setSelectedReschedIds] = useState<string[]>([]);

  useEffect(() => {
    setActiveTab(initialTab);
  }, [initialTab]);

  useEffect(() => {
    if (initialPrompt) {
      setInput(initialPrompt);
      setActiveTab('discovery');
    }
  }, [initialPrompt]);

  useEffect(() => {
    if (input) sessionStorage.setItem('flow-up.goal-discovery.input', input);
    else sessionStorage.removeItem('flow-up.goal-discovery.input');
  }, [input]);

  useEffect(() => {
    sessionStorage.setItem('flow-up.goal-discovery.answers', JSON.stringify(answers));
  }, [answers]);

  function workflowInput(): string {
    const replies =
      understanding?.questions
        .filter((question) => answers[question.id]?.trim())
        .map((question) => `${question.prompt}: ${answers[question.id]}`) ?? [];
    return replies.length
      ? `${input}\n\n${lang === 'vi' ? 'Thông tin bổ sung:' : 'Clarification answers:'}\n${replies.join('\n')}`
      : input;
  }

  useEffect(() => {
    const proposalId = sessionStorage.getItem('flow-up.current-ai-proposal');
    if (!proposalId) return;
    let active = true;
    api
      .getAIProposal(proposalId)
      .then((saved) => {
        if (!active || !['PENDING_REVIEW', 'EDITED', 'PARTIALLY_APPROVED', 'FAILED'].includes(saved.status)) {
          return;
        }
        setProposal(saved);
        setSelected(
          saved.proposalData.items
            .filter(
              (item) =>
                !saved.proposalData.applicationResults?.some(
                  (entry) => entry.operation === item.id && entry.success,
                ),
            )
            .map((item) => item.id),
        );
      })
      .catch(() => sessionStorage.removeItem('flow-up.current-ai-proposal'));
    return () => { active = false; };
  }, []);

  const runSmartAnalysis = useCallback(async () => {
    setAnalysisBusy(true);
    setAnalysisError('');
    setAnalysisResult('');
    try {
      const data = await api.analyzeSmartSchedule({
        dailyCapacityMinutes: dailyHours * 60,
        workStartHour,
        workEndHour,
        bufferMinutes,
        lang,
        today: todayISO(),
      });
      setAnalysis(data);
      setSelectedSlotIds(data.proposedSchedules.map((s) => s.id));
      setSelectedReschedIds(data.rescheduleSuggestions.map((r) => r.id));
    } catch (reason) {
      setAnalysisError(messageOf(reason, lang));
    } finally {
      setAnalysisBusy(false);
    }
  }, [dailyHours, workStartHour, workEndHour, bufferMinutes, lang]);

  useEffect(() => {
    if (activeTab === 'schedule' && !analysis && !analysisBusy) {
      void runSmartAnalysis();
    }
  }, [activeTab, analysis, analysisBusy, runSmartAnalysis]);

  async function applySmartPlan() {
    if (!analysis) return;
    const chosenSchedules = analysis.proposedSchedules.filter((s) => selectedSlotIds.includes(s.id));
    const chosenReschedules = analysis.rescheduleSuggestions.filter((r) => selectedReschedIds.includes(r.id));
    if (!chosenSchedules.length && !chosenReschedules.length) return;
    setAnalysisBusy(true);
    setAnalysisError('');
    try {
      const resp = await api.applySmartSchedule({
        schedules: chosenSchedules,
        reschedules: chosenReschedules,
      });
      setAnalysisResult(
        t(
          `Đã áp dụng thành công ${resp.appliedCount} đề xuất vào Lịch trình của bạn!`,
          `Applied ${resp.appliedCount} schedule change(s) to your calendar!`,
        ),
      );
      await onScheduleApplied();
      await runSmartAnalysis();
    } catch (reason) {
      setAnalysisError(messageOf(reason, lang));
    } finally {
      setAnalysisBusy(false);
    }
  }

  async function run<T>(label: string, action: () => Promise<T>, done: (value: T) => void) {
    if (requestInFlight.current) return;
    if (!input.trim()) {
      setError(t('Hãy nhập mục tiêu hoặc công việc bạn đang nghĩ tới.', 'Describe the outcome you want to work toward.'));
      return;
    }
    requestInFlight.current = true;
    setError('');
    setResult('');
    setBusy(label);
    try {
      done(await action());
    } catch (reason) {
      setError(messageOf(reason, lang));
    } finally {
      requestInFlight.current = false;
      setBusy('');
    }
  }

  function updateProposalItem(itemId: string, change: Partial<AIProposalItem>) {
    if (!proposal) return;
    setProposal({
      ...proposal,
      proposalData: {
        ...proposal.proposalData,
        items: proposal.proposalData.items.map((item) =>
          item.id === itemId ? { ...item, ...change } : item,
        ),
      },
    });
  }

  async function apply() {
    if (requestInFlight.current || !proposal || !selected.length) return;
    requestInFlight.current = true;
    setBusy('apply');
    setError('');
    setResult('');
    try {
      const response = await api.applyAIProposal(proposal.id, {
        selectedItemIds: selected,
        editedData: proposal.proposalData,
      });
      const latest = await api.getAIProposal(proposal.id);
      setProposal(latest);
      const succeeded = response.operations.filter((operation) => operation.success);
      const failed = response.operations.filter((operation) => !operation.success);
      if (response.status === 'APPLIED') {
        sessionStorage.removeItem('flow-up.current-ai-proposal');
        sessionStorage.removeItem('flow-up.goal-discovery.input');
        sessionStorage.removeItem('flow-up.goal-discovery.answers');
        setInput('');
        setAnswers({});
        await onApplied();
      } else {
        setSelected(
          latest.proposalData.items
            .filter(
              (item) =>
                !latest.proposalData.applicationResults?.some(
                  (entry) => entry.operation === item.id && entry.success,
                ),
            )
            .map((item) => item.id),
        );
        setResult(
          t(
            `Đã lưu ${succeeded.length} mục. ${failed.length} mục cần kiểm tra lại (các mục đã lưu đã được khóa chống trùng lặp).`,
            `${succeeded.length} item(s) saved. ${failed.length} item(s) need attention.`,
          ),
        );
      }
    } catch (reason) {
      setError(messageOf(reason, lang));
    } finally {
      requestInFlight.current = false;
      setBusy('');
    }
  }

  async function reject() {
    if (requestInFlight.current || !proposal) return;
    requestInFlight.current = true;
    setBusy('reject');
    setError('');
    try {
      await api.rejectAIProposal(proposal.id);
      setProposal(null);
      sessionStorage.removeItem('flow-up.current-ai-proposal');
      setResult(t('Đã bỏ qua đề xuất. Không có dữ liệu nào bị thay đổi.', 'Proposal rejected. Nothing was added.'));
    } catch (reason) {
      setError(messageOf(reason, lang));
    } finally {
      requestInFlight.current = false;
      setBusy('');
    }
  }

  const examples = lang === 'vi'
    ? [
        'Ra mắt sản phẩm FLOW-UP cho hội đồng khởi nghiệp trước 15/12',
        'Xây dựng thể hình và giảm 4kg trong 2 tháng mà không bị kiệt sức',
        'Đạt IELTS 7.5 trong 4 tháng, mỗi ngày học khoảng 2 giờ',
        'Họp nhóm chốt slide thuyết trình chiều mai lúc 15h',
      ]
    : [
        'Launch our startup MVP before Dec 15 demo day',
        'Lose 4kg and build a 4x/week gym habit in 2 months',
        'Reach IELTS 7.5 in 4 months studying 2 hours/day',
        'Team pitch rehearsal meeting tomorrow afternoon',
      ];

  const itemTypeLabel = (type: AIProposalItem['type']) => {
    const map: Record<AIProposalItem['type'], [string, string]> = {
      GOAL: ['MỤC TIÊU', 'GOAL'],
      PROJECT: ['DỰ ÁN', 'PROJECT'],
      MILESTONE: ['CỘT MỐC', 'MILESTONE'],
      ACTION: ['HÀNH ĐỘNG', 'ACTION'],
      MEASUREMENT: ['CHỈ SỐ KPI', 'MEASUREMENT'],
    };
    return lang === 'vi' ? map[type][0] : map[type][1];
  };

  return (
    <div className="assistant-layout">
      <div className="assistant-tabs" role="tablist">
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === 'discovery'}
          className={`assistant-tab ${activeTab === 'discovery' ? 'assistant-tab--active' : ''}`}
          onClick={() => setActiveTab('discovery')}
        >
          ✦ {t('Khám phá Mục tiêu & Bảng hỏi thích ứng', 'Goal Intake & Adaptive Questions')}
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === 'schedule'}
          className={`assistant-tab ${activeTab === 'schedule' ? 'assistant-tab--active' : ''}`}
          onClick={() => setActiveTab('schedule')}
        >
          ⚡ {t('Lập lịch thông minh & Chống quá tải', 'Smart Schedule & Burnout Guard')}
        </button>
      </div>

      {activeTab === 'discovery' && (
        <>
          <section className="panel assistant-card">
            <div className="panel__heading">
              <div>
                <span className="eyebrow">{t('AI CÓ CẤU TRÚC · NGƯỜI DÙNG KIỂM SOÁT', 'AI-GUIDED, USER-CONTROLLED')}</span>
                <h2>{t('Bạn đang muốn đạt điều gì hoặc cần giải quyết việc gì?', 'What would you like to achieve?')}</h2>
              </div>
            </div>
            <p className="muted" style={{ margin: 0, fontSize: 12 }}>
              {t(
                'Không phải chatbot lan man: AI tự nhận diện lĩnh vực (việc ngắn, sức khỏe, khởi nghiệp, học tập) để tạo bảng hỏi tick chọn gọn nhẹ và cấu trúc kế hoạch vừa sức.',
                'Not a freeform chat: AI detects your domain (quick task, fitness, startup, study) to ask targeted multiple-choice questions and propose an editable plan.',
              )}
            </p>

            <div className="assistant-examples">
              <span className="muted" style={{ fontSize: 11 }}>{t('Gợi ý nhanh:', 'Try an example:')}</span>
              {examples.map((ex) => (
                <button
                  key={ex}
                  type="button"
                  className="assistant-example-chip"
                  onClick={() => setInput(ex)}
                >
                  {ex}
                </button>
              ))}
            </div>

            <TextArea
              label={t('Mô tả ý định, bối cảnh hoặc hạn chót của bạn', 'Your goal and any useful context')}
              value={input}
              maxLength={4000}
              placeholder={t(
                'VD: Tôi muốn cải thiện sức khỏe và chạy được 5km trong 2 tháng nhưng chưa biết bắt đầu thế nào...',
                'For example: I want to improve my health and have more energy, but I am not sure where to start.',
              )}
              onChange={(event) => setInput(event.target.value)}
            />

            <div className="heading-actions">
              <Button
                disabled={!!busy || !input.trim()}
                onClick={() =>
                  void run(
                    'understand',
                    () => api.understandGoal(input),
                    (value) => {
                      setAnswers({});
                      setFeasibility(null);
                      setUnderstanding(value);
                    },
                  )
                }
              >
                {busy === 'understand'
                  ? t('Đang phân tích & tạo bảng hỏi…', 'Analyzing…')
                  : t('1. Phân tích & Tạo bảng hỏi', '1. Understand my goal')}
              </Button>
              <Button
                variant="secondary"
                disabled={!!busy || !input.trim()}
                onClick={() =>
                  void run(
                    'proposal',
                    async () => {
                      const next = await api.proposeGoalStructure(workflowInput());
                      sessionStorage.setItem('flow-up.current-ai-proposal', next.id);
                      setSelected(next.proposalData.items.map((item) => item.id));
                      return next;
                    },
                    setProposal,
                  )
                }
              >
                {busy === 'proposal'
                  ? t('Đang dựng cấu trúc…', 'Building proposal…')
                  : t('Tạo nhanh cấu trúc kế hoạch', 'Quick-build structure')}
              </Button>
              <Button variant="quiet" onClick={onManual}>
                {t('Tự tạo thủ công', 'Create manually')}
              </Button>
            </div>

            {error && (
              <p className="inline-error" role="alert">
                {error}
              </p>
            )}
            {result && (
              <p className="inline-success" role="status">
                {result}
              </p>
            )}
          </section>

          {understanding && (
            <section className="panel assistant-card">
              <span className="eyebrow">
                {t('BƯỚC 1 · XÁC NHẬN & TRẢ LỜI NHANH', 'STEP 1 · INTERPRETATION & ADAPTIVE QUESTIONS')}
              </span>
              <h2>{understanding.outcome}</h2>

              <div className="assistant-facts-grid">
                {understanding.knownFacts.length > 0 && (
                  <div className="assistant-fact-box">
                    <h3>{t('Thông tin đã nắm được', 'Known details')}</h3>
                    <ul>
                      {understanding.knownFacts.map((fact, i) => <li key={i}>{fact}</li>)}
                    </ul>
                  </div>
                )}
                {understanding.successCriteria.length > 0 && (
                  <div className="assistant-fact-box">
                    <h3>{t('Dấu hiệu thành công gợi ý', 'Suggested success signs')}</h3>
                    <ul>
                      {understanding.successCriteria.map((fact, i) => <li key={i}>{fact}</li>)}
                    </ul>
                  </div>
                )}
                {understanding.assumptions.length > 0 && (
                  <div className="assistant-fact-box">
                    <h3>{t('Giả định cần kiểm tra', 'Assumptions to check')}</h3>
                    <ul>
                      {understanding.assumptions.map((fact, i) => <li key={i}>{fact}</li>)}
                    </ul>
                  </div>
                )}
              </div>

              {understanding.questions.length > 0 && (
                <div className="assistant-questions">
                  <h3 style={{ margin: 0, fontSize: 14 }}>
                    {t('Bảng hỏi nhanh (chọn tick hoặc điền ngắn để tối ưu lịch & chống quá tải)', 'Quick questions to tailor your plan & prevent overload')}
                  </h3>
                  {understanding.questions.map((question) => (
                    <div className="assistant-question" key={question.id}>
                      <div className="assistant-question__head">
                        <strong>{question.prompt}</strong>
                        <span className={`assistant-question__req ${question.required ? 'assistant-question__req--yes' : ''}`}>
                          {question.required ? t('Nên chọn', 'Required') : t('Tùy chọn', 'Optional')}
                        </span>
                      </div>
                      {question.answerType === 'CHOICE' && question.options.length > 0 ? (
                        <div className="assistant-choice-grid" role="group" aria-label={question.prompt}>
                          {question.options.map((option) => {
                            const isSelected = answers[question.id] === option;
                            return (
                              <button
                                key={option}
                                type="button"
                                className={`assistant-choice-pill ${isSelected ? 'assistant-choice-pill--selected' : ''}`}
                                onClick={() =>
                                  setAnswers({
                                    ...answers,
                                    [question.id]: isSelected ? '' : option,
                                  })
                                }
                              >
                                {isSelected ? '✓ ' : ''}
                                {option}
                              </button>
                            );
                          })}
                        </div>
                      ) : (
                        <input
                          aria-label={question.prompt}
                          type={
                            question.answerType === 'DATE'
                              ? 'date'
                              : question.answerType === 'NUMBER'
                                ? 'number'
                                : 'text'
                          }
                          placeholder={t('Nhập câu trả lời ngắn…', 'Short answer…')}
                          value={answers[question.id] ?? ''}
                          onChange={(event) =>
                            setAnswers({
                              ...answers,
                              [question.id]: event.target.value,
                            })
                          }
                          style={{
                            border: '1px solid var(--line-strong)',
                            borderRadius: 8,
                            padding: '9px 11px',
                            background: 'var(--surface)',
                            color: 'var(--ink)',
                          }}
                        />
                      )}
                      <small>{question.why}</small>
                    </div>
                  ))}
                </div>
              )}

              <div className="heading-actions">
                <Button
                  disabled={
                    !!busy ||
                    understanding.questions.some(
                      (question) => question.required && !answers[question.id]?.trim(),
                    )
                  }
                  onClick={() =>
                    void run(
                      'feasibility',
                      () => api.assessGoalFeasibility(workflowInput()),
                      setFeasibility,
                    )
                  }
                >
                  {busy === 'feasibility'
                    ? t('Đang kiểm tra tính khả thi…', 'Checking feasibility…')
                    : t('2. Đánh giá tính khả thi & Rủi ro quá tải', '2. Review feasibility')}
                </Button>
                <Button
                  variant="secondary"
                  disabled={!!busy}
                  onClick={() =>
                    void run(
                      'proposal',
                      async () => {
                        const next = await api.proposeGoalStructure(workflowInput());
                        sessionStorage.setItem('flow-up.current-ai-proposal', next.id);
                        setSelected(next.proposalData.items.map((item) => item.id));
                        return next;
                      },
                      setProposal,
                    )
                  }
                >
                  {busy === 'proposal'
                    ? t('Đang dựng kế hoạch…', 'Preparing proposal…')
                    : t('Đi thẳng sang Đề xuất cấu trúc', 'Build proposal now')}
                </Button>
              </div>
            </section>
          )}

          {feasibility && (
            <section className="panel assistant-card">
              <span className="eyebrow">{t('BƯỚC 2 · ĐÁNH GIÁ KHẢ THI', 'STEP 2 · FEASIBILITY ASSESSMENT')}</span>
              <h2>{translateStatus(feasibility.assessment, lang)}</h2>
              <p style={{ margin: 0 }}>{feasibility.summary}</p>
              <div className="assistant-facts-grid">
                {feasibility.concerns.length > 0 && (
                  <div className="assistant-fact-box">
                    <h3>{t('Điểm cần lưu ý / Rủi ro', 'Things to consider')}</h3>
                    <ul>
                      {feasibility.concerns.map((item, i) => <li key={i}>{item}</li>)}
                    </ul>
                  </div>
                )}
                {feasibility.alternatives.length > 0 && (
                  <div className="assistant-fact-box">
                    <h3>{t('Phương án tối ưu gợi ý', 'Suggested alternatives')}</h3>
                    <ul>
                      {feasibility.alternatives.map((item, i) => <li key={i}>{item}</li>)}
                    </ul>
                  </div>
                )}
              </div>
              <div>
                <Button
                  disabled={!!busy}
                  onClick={() =>
                    void run(
                      'proposal',
                      async () => {
                        const next = await api.proposeGoalStructure(workflowInput());
                        sessionStorage.setItem('flow-up.current-ai-proposal', next.id);
                        setSelected(next.proposalData.items.map((item) => item.id));
                        return next;
                      },
                      setProposal,
                    )
                  }
                >
                  {busy === 'proposal'
                    ? t('Đang tạo cấu trúc…', 'Preparing proposal…')
                    : t('3. Tạo đề xuất Mục tiêu · Dự án · Hành động', '3. Build goal structure proposal')}
                </Button>
              </div>
            </section>
          )}

          {proposal && (
            <section className="panel assistant-card">
              <span className="eyebrow">
                {t('BƯỚC 3 · ĐỀ XUẤT AI (CHƯA LƯU)', 'AI PROPOSAL · NOT SAVED')}
              </span>
              <h2>{t('Duyệt & tinh chỉnh cấu trúc kế hoạch', 'Review the suggested structure')}</h2>
              <p style={{ margin: 0 }}>{proposal.proposalData.summary}</p>
              <p className="muted" style={{ margin: 0, fontSize: 12 }}>
                {t(
                  'Tick chọn các mục muốn giữ, sửa trực tiếp tiêu đề nếu cần. Chỉ những mục bạn duyệt mới được thêm vào Không gian hiện tại.',
                  'Edit titles, choose items, or reject. Only approved items are saved into your active workspace.',
                )}
              </p>

              <div className="assistant-proposal-list">
                {proposal.proposalData.items.map((item) => {
                  const applied = proposal.proposalData.applicationResults?.some(
                    (entry) => entry.operation === item.id && entry.success,
                  );
                  const parentTitle = item.parentItemId
                    ? proposal.proposalData.items.find((p) => p.id === item.parentItemId)?.title
                    : null;

                  return (
                    <label className="assistant-proposal-item" key={item.id}>
                      <input
                        type="checkbox"
                        checked={selected.includes(item.id)}
                        disabled={!!busy || applied}
                        onChange={(event) =>
                          setSelected(
                            event.target.checked
                              ? [...selected, item.id]
                              : selected.filter((id) => id !== item.id),
                          )
                        }
                      />
                      <span className="assistant-proposal-item__body">
                        <span className="eyebrow">
                          {itemTypeLabel(item.type)}
                          {item.type === 'MEASUREMENT' && item.targetValue !== undefined && item.targetValue !== null
                            ? ` · ${t('Mục tiêu', 'Target')} ${item.targetValue}${item.unit ? ` ${item.unit}` : ''}`
                            : ''}
                          {item.targetDate ? ` · ${item.targetDate}` : ''}
                          {applied ? ` · ${t('ĐÃ LƯU', 'SAVED')}` : ''}
                        </span>
                        <input
                          aria-label={`${t('Sửa tiêu đề', 'Edit title')} ${item.type}`}
                          value={item.title}
                          disabled={!!busy || applied}
                          onChange={(event) =>
                            updateProposalItem(item.id, { title: event.target.value })
                          }
                        />
                        <small>
                          {parentTitle
                            ? `${t('Thuộc', 'Under')}: ${parentTitle} · `
                            : `${t('Mục tiêu gốc', 'Root outcome')} · `}
                          {item.description || item.rationale}
                        </small>
                      </span>
                    </label>
                  );
                })}
              </div>

              <div className="heading-actions">
                <Button disabled={!!busy || !selected.length} onClick={() => void apply()}>
                  {busy === 'apply'
                    ? t('Đang áp dụng vào không gian…', 'Applying…')
                    : t(`Duyệt & Lưu ${selected.length} mục đã chọn`, `Approve ${selected.length} selected item(s)`)}
                </Button>
                <Button variant="secondary" disabled={!!busy} onClick={() => void reject()}>
                  {busy === 'reject' ? t('Đang hủy…', 'Rejecting…') : t('Bỏ qua đề xuất', 'Reject proposal')}
                </Button>
              </div>
            </section>
          )}
        </>
      )}

      {activeTab === 'schedule' && (
        <>
          <section className="panel assistant-card">
            <div className="panel__heading">
              <div>
                <span className="eyebrow">{t('ĐỘNG CƠ TOÁN HỌC · CHỐNG KIỆT SỨC', 'MATHEMATICAL CAPACITY & BURNOUT GUARD')}</span>
                <h2>{t('Thiết lập quỹ năng lượng & Phân tích lịch 7 ngày', 'Capacity parameters & 7-day load analysis')}</h2>
              </div>
              <Button type="button" disabled={analysisBusy} onClick={() => void runSmartAnalysis()}>
                {analysisBusy ? t('Đang tính toán…', 'Analyzing…') : t('Tính lại lịch tối ưu', 'Recalculate schedule')}
              </Button>
            </div>

            <div className="capacity-controls">
              <label className="field">
                <span>{t('Quỹ giờ tập trung / ngày', 'Productive capacity / day')}</span>
                <select value={dailyHours} onChange={(e) => setDailyHours(Number(e.target.value))}>
                  <option value={3}>3 {t('giờ (Nhẹ nhàng)', 'hours (Light)')}</option>
                  <option value={4}>4 {t('giờ (Song song học/làm)', 'hours (Balanced)')}</option>
                  <option value={6}>6 {t('giờ (Tiêu chuẩn bền vững)', 'hours (Standard)')}</option>
                  <option value={8}>8 {t('giờ (Nước rút cao điểm)', 'hours (Sprint)')}</option>
                </select>
              </label>
              <label className="field">
                <span>{t('Giờ bắt đầu làm việc', 'Workday starts')}</span>
                <select value={workStartHour} onChange={(e) => setWorkStartHour(Number(e.target.value))}>
                  {[6, 7, 8, 9, 10].map((h) => (
                    <option key={h} value={h}>{`${String(h).padStart(2, '0')}:00`}</option>
                  ))}
                </select>
              </label>
              <label className="field">
                <span>{t('Giờ kết thúc ngày', 'Workday ends')}</span>
                <select value={workEndHour} onChange={(e) => setWorkEndHour(Number(e.target.value))}>
                  {[18, 19, 20, 21, 22].map((h) => (
                    <option key={h} value={h}>{`${String(h).padStart(2, '0')}:00`}</option>
                  ))}
                </select>
              </label>
              <label className="field">
                <span>{t('Đệm nghỉ giữa các phiên', 'Break buffer between blocks')}</span>
                <select value={bufferMinutes} onChange={(e) => setBufferMinutes(Number(e.target.value))}>
                  <option value={10}>10 {t('phút', 'min')}</option>
                  <option value={15}>15 {t('phút (Khuyến nghị)', 'min (Recommended)')}</option>
                  <option value={20}>20 {t('phút', 'min')}</option>
                  <option value={30}>30 {t('phút', 'min')}</option>
                </select>
              </label>
            </div>

            {analysisError && <p className="inline-error">{analysisError}</p>}
            {analysisResult && <p className="inline-success">{analysisResult}</p>}
          </section>

          {analysis && (
            <>
              <section className="panel burnout-grid">
                <div className="burnout-meter">
                  <span className="eyebrow">{t('CHỈ SỐ RỦI RO KIỆT SỨC', 'BURNOUT RISK SCORE')}</span>
                  <div className={`burnout-score burnout-score--${analysis.burnoutLevel.toLowerCase()}`}>
                    <strong>{analysis.burnoutScore}</strong>
                    <span>/ 100</span>
                  </div>
                  <strong style={{ fontSize: 13 }}>
                    {analysis.burnoutLevel === 'LOW'
                      ? t('An toàn · Nhịp độ bền vững', 'Low risk · Sustainable pace')
                      : analysis.burnoutLevel === 'MODERATE'
                        ? t('Căng thẳng vừa · Cần giữ khoảng nghỉ', 'Moderate · Watch buffers')
                        : t('Nguy cơ quá tải cao · Nên dời bớt việc!', 'High overload risk · Rebalance now!')}
                  </strong>
                  <small className="muted">
                    {t(
                      `Quá hạn: ${analysis.overdueCount} việc · Chưa xếp lịch: ${analysis.unscheduledCount} việc`,
                      `Overdue: ${analysis.overdueCount} · Unscheduled: ${analysis.unscheduledCount}`,
                    )}
                  </small>
                  {analysis.warnings.map((w, i) => (
                    <p key={i} className="inline-error" style={{ fontSize: 11 }}>{w}</p>
                  ))}
                  {analysis.advice.map((a, i) => (
                    <p key={i} className="inline-success" style={{ fontSize: 11 }}>{a}</p>
                  ))}
                </div>

                <div>
                  <div className="panel__heading" style={{ marginBottom: 8 }}>
                    <div>
                      <h2>{t('Biểu đồ tải trọng 7 ngày tới', '7-day workload forecast')}</h2>
                      <p>{t('Tính từ tổng lịch đã chốt + việc đến hạn so với quỹ giờ khả dụng', 'Scheduled + due minutes relative to daily capacity')}</p>
                    </div>
                  </div>
                  <div className="load-bars">
                    {analysis.dailyLoads.map((day) => {
                      const pct = Math.round(day.loadRatio * 100);
                      const barH = Math.min(100, Math.max(6, pct));
                      const label = new Date(`${day.date}T12:00:00`).toLocaleDateString(locale, {
                        weekday: 'short',
                        day: 'numeric',
                      });
                      return (
                        <div className="load-bar-col" key={day.date} title={`${day.date}: ${formatMinutes(day.totalLoadMinutes, lang)} / ${formatMinutes(day.capacityMinutes, lang)}`}>
                          <strong>{pct}%</strong>
                          <div className="load-bar-track">
                            <div
                              className={`load-bar-fill load-bar-fill--${day.riskLevel.toLowerCase()}`}
                              style={{ height: `${barH}%` }}
                            />
                          </div>
                          <small>{label}</small>
                        </div>
                      );
                    })}
                  </div>
                </div>
              </section>

              <section className="panel assistant-card">
                <div className="panel__heading">
                  <div>
                    <span className="eyebrow">{t('ĐỀ XUẤT TỰ ĐỘNG · TICK ĐỂ DUYỆT', 'PROPOSED ACTIONS · CHECK TO APPROVE')}</span>
                    <h2>{t('Xếp lịch thông minh & Dời việc quá tải', 'Auto-schedule slots & smart rescheduling')}</h2>
                  </div>
                  <Button
                    type="button"
                    disabled={analysisBusy || (!selectedSlotIds.length && !selectedReschedIds.length)}
                    onClick={() => void applySmartPlan()}
                  >
                    {t(
                      `Áp dụng ${selectedSlotIds.length + selectedReschedIds.length} đề xuất đã chọn`,
                      `Apply ${selectedSlotIds.length + selectedReschedIds.length} approved change(s)`,
                    )}
                  </Button>
                </div>

                {analysis.proposedSchedules.length > 0 && (
                  <div className="assistant-proposal-list">
                    <strong style={{ fontSize: 12, color: 'var(--ink-secondary)' }}>
                      {t(`Xếp khung giờ mới cho việc chưa có lịch (${analysis.proposedSchedules.length})`, `Pack unscheduled actions (${analysis.proposedSchedules.length})`)}
                    </strong>
                    {analysis.proposedSchedules.map((slot) => (
                      <label className="smart-slot-item" key={slot.id}>
                        <input
                          type="checkbox"
                          checked={selectedSlotIds.includes(slot.id)}
                          onChange={(e) =>
                            setSelectedSlotIds((prev) =>
                              e.target.checked ? [...prev, slot.id] : prev.filter((id) => id !== slot.id),
                            )
                          }
                        />
                        <div className="smart-slot-item__body">
                          <span className="smart-slot-item__time">
                            {slot.date} · {formatTimeSlot(slot.startAt, slot.endAt)} ({slot.durationMinutes}{t('p', 'm')})
                          </span>
                          <strong>{slot.actionTitle}</strong>
                          <small>{slot.reason}</small>
                        </div>
                      </label>
                    ))}
                  </div>
                )}

                {analysis.rescheduleSuggestions.length > 0 && (
                  <div className="assistant-proposal-list">
                    <strong style={{ fontSize: 12, color: 'var(--accent-warm)' }}>
                      {t(`Chỉnh / dời lịch cho việc quá hạn hoặc ngày quá tải (${analysis.rescheduleSuggestions.length})`, `Smart reschedule suggestions (${analysis.rescheduleSuggestions.length})`)}
                    </strong>
                    {analysis.rescheduleSuggestions.map((item) => (
                      <label className="smart-slot-item" key={item.id}>
                        <input
                          type="checkbox"
                          checked={selectedReschedIds.includes(item.id)}
                          onChange={(e) =>
                            setSelectedReschedIds((prev) =>
                              e.target.checked ? [...prev, item.id] : prev.filter((id) => id !== item.id),
                            )
                          }
                        />
                        <div className="smart-slot-item__body">
                          <span className="smart-slot-item__time">
                            {item.fromDate} → {item.toDate}
                            {item.proposedStartAt && item.proposedEndAt
                              ? ` · ${formatTimeSlot(item.proposedStartAt, item.proposedEndAt)}`
                              : ''}
                          </span>
                          <strong>{item.actionTitle}</strong>
                          <small>{item.reason}</small>
                        </div>
                      </label>
                    ))}
                  </div>
                )}

                {analysis.proposedSchedules.length === 0 && analysis.rescheduleSuggestions.length === 0 && (
                  <p className="inline-success">
                    {t(
                      'Tuyệt vời! Tất cả công việc đang mở đều đã được xếp lịch gọn gàng và không có ngày nào quá tải.',
                      'All open actions are neatly scheduled and your 7-day workload is balanced.',
                    )}
                  </p>
                )}
              </section>
            </>
          )}
        </>
      )}
    </div>
  );
}
