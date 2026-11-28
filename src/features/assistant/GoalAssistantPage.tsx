import { useEffect, useRef, useState } from 'react';
import { Button } from '../../components/ui/Button';
import { TextArea } from '../../components/ui/Field';
import { api } from '../../lib/api';
import { messageOf } from '../../lib/format';
import type {
  AIClarification,
  AIFeasibility,
  AIProposal,
  AIProposalItem,
} from '../../types/domain';
import './goal-assistant.css';

interface GoalAssistantPageProps {
  onApplied: () => Promise<void>;
  onManual: () => void;
}

export function GoalAssistantPage({
  onApplied,
  onManual,
}: GoalAssistantPageProps) {
  const [input, setInput] = useState(
    () => sessionStorage.getItem('flow-up.goal-discovery.input') ?? '',
  );
  const [understanding, setUnderstanding] = useState<AIClarification | null>(
    null,
  );
  const [feasibility, setFeasibility] = useState<AIFeasibility | null>(null);
  const [proposal, setProposal] = useState<AIProposal | null>(null);
  const [answers, setAnswers] = useState<Record<string, string>>(() => {
    try {
      return JSON.parse(
        sessionStorage.getItem('flow-up.goal-discovery.answers') ?? '{}',
      ) as Record<string, string>;
    } catch {
      return {};
    }
  });
  const [selected, setSelected] = useState<string[]>([]);
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const [result, setResult] = useState('');
  const requestInFlight = useRef(false);

  useEffect(() => {
    if (input) sessionStorage.setItem('flow-up.goal-discovery.input', input);
    else sessionStorage.removeItem('flow-up.goal-discovery.input');
  }, [input]);

  useEffect(() => {
    sessionStorage.setItem(
      'flow-up.goal-discovery.answers',
      JSON.stringify(answers),
    );
  }, [answers]);

  function workflowInput(): string {
    const replies =
      understanding?.questions
        .filter((question) => answers[question.id]?.trim())
        .map((question) => `${question.prompt}: ${answers[question.id]}`) ??
      [];
    return replies.length
      ? `${input}\n\nClarification answers:\n${replies.join('\n')}`
      : input;
  }

  useEffect(() => {
    const proposalId = sessionStorage.getItem('flow-up.current-ai-proposal');
    if (!proposalId) return;
    let active = true;
    api
      .getAIProposal(proposalId)
      .then((saved) => {
        if (
          !active ||
          ![
            'PENDING_REVIEW',
            'EDITED',
            'PARTIALLY_APPROVED',
            'FAILED',
          ].includes(saved.status)
        ) {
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
    return () => {
      active = false;
    };
  }, []);

  async function run<T>(
    label: string,
    action: () => Promise<T>,
    done: (value: T) => void,
  ) {
    if (requestInFlight.current) return;
    if (!input.trim()) {
      setError('Describe the outcome you want to work toward.');
      return;
    }
    requestInFlight.current = true;
    setError('');
    setResult('');
    setBusy(label);
    try {
      done(await action());
    } catch (reason) {
      setError(messageOf(reason));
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
      const succeeded = response.operations
        .filter((operation) => operation.success)
        .map((operation) => operation.operation);
      const failed = response.operations
        .filter((operation) => !operation.success)
        .map((operation) => operation.operation);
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
          `${succeeded.length} item(s) were saved. ${failed.length} item(s) need attention. Successfully saved items are locked against duplicate application.`,
        );
      }
    } catch (reason) {
      setError(messageOf(reason));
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
      setResult('Proposal rejected. Nothing was added to your goals.');
    } catch (reason) {
      setError(messageOf(reason));
    } finally {
      requestInFlight.current = false;
      setBusy('');
    }
  }

  return (
    <div className="assistant-layout">
      <section className="panel assistant-panel">
        <div className="panel__heading">
          <div>
            <span className="eyebrow">AI-GUIDED, USER-CONTROLLED</span>
            <h2>What would you like to achieve?</h2>
          </div>
        </div>
        <div className="muted">
          <p>
            When you request AI help, your text is sent to Google Gemini.
            Free-tier content may be used to improve Google products.
          </p>
          <details>
            <summary>Privacy details</summary>
            <p>
              Share only information you are comfortable sending to Google.
              Avoid sensitive personal information.
            </p>
          </details>
        </div>
        <TextArea
          label="Your goal and any useful context"
          value={input}
          maxLength={4000}
          placeholder="For example: I want to improve my health and have more energy, but I am not sure where to start."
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
                  setUnderstanding(value);
                },
              )
            }
          >
            {busy === 'understand' ? 'Understanding…' : 'Understand my goal'}
          </Button>
          <Button variant="secondary" onClick={onManual}>
            Create a goal manually
          </Button>
        </div>
        {error && (
          <p className="inline-error" role="alert">
            {error} You can continue manually.
          </p>
        )}
        {result && (
          <p className="inline-success" role="status">
            {result}
          </p>
        )}
      </section>

      {understanding && (
        <section className="panel assistant-panel">
          <span className="eyebrow">
            AI INTERPRETATION · NEEDS YOUR CONFIRMATION
          </span>
          <h2>{understanding.outcome}</h2>
          {understanding.knownFacts.length > 0 && (
            <div>
              <h3>Details I found in your description</h3>
              <ul>
                {understanding.knownFacts.map((fact, i) => (
                  <li key={i}>{fact}</li>
                ))}
              </ul>
            </div>
          )}
          {understanding.successCriteria.length > 0 && (
            <div>
              <h3>Possible signs of success</h3>
              <ul>
                {understanding.successCriteria.map((fact, i) => (
                  <li key={i}>{fact}</li>
                ))}
              </ul>
            </div>
          )}
          {understanding.assumptions.length > 0 && (
            <div>
              <h3>Assumptions to check</h3>
              <ul>
                {understanding.assumptions.map((fact, i) => (
                  <li key={i}>{fact}</li>
                ))}
              </ul>
            </div>
          )}
          {understanding.questions.length > 0 && (
            <div>
              <h3>Questions that may change the plan</h3>
              <div>
                {understanding.questions.map((question) => (
                  <label className="field" key={question.id}>
                    <span>
                      {question.prompt}
                      {question.required ? ' · required' : ' · optional'}
                    </span>
                    {question.answerType === 'CHOICE' ? (
                      <select
                        aria-label={question.prompt}
                        value={answers[question.id] ?? ''}
                        onChange={(event) =>
                          setAnswers({
                            ...answers,
                            [question.id]: event.target.value,
                          })
                        }
                      >
                        <option value="">Skip for now</option>
                        {question.options.map((option) => (
                          <option key={option} value={option}>
                            {option}
                          </option>
                        ))}
                      </select>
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
                        value={answers[question.id] ?? ''}
                        onChange={(event) =>
                          setAnswers({
                            ...answers,
                            [question.id]: event.target.value,
                          })
                        }
                      />
                    )}
                    <small>{question.why}</small>
                  </label>
                ))}
              </div>
            </div>
          )}
          {understanding.missingInformation.length > 0 && (
            <p className="muted">
              Still unknown: {understanding.missingInformation.join(' · ')}
            </p>
          )}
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
            {busy === 'feasibility' ? 'Checking…' : 'Review feasibility'}
          </Button>
        </section>
      )}

      {feasibility && (
        <section className="panel assistant-panel">
          <span className="eyebrow">FEASIBILITY · AI PROPOSAL</span>
          <h2>{feasibility.assessment.replaceAll('_', ' ').toLowerCase()}</h2>
          <p>{feasibility.summary}</p>
          {feasibility.concerns.length > 0 && (
            <div>
              <h3>Things to consider</h3>
              <ul>
                {feasibility.concerns.map((item, i) => (
                  <li key={i}>{item}</li>
                ))}
              </ul>
            </div>
          )}
          {feasibility.alternatives.length > 0 && (
            <div>
              <h3>Possible alternatives</h3>
              <ul>
                {feasibility.alternatives.map((item, i) => (
                  <li key={i}>{item}</li>
                ))}
              </ul>
            </div>
          )}
          {feasibility.assumptions.length > 0 && (
            <p className="muted">
              Assumptions: {feasibility.assumptions.join(' · ')}
            </p>
          )}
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
              ? 'Preparing proposal…'
              : 'Build a goal structure proposal'}
          </Button>
        </section>
      )}

      {proposal && (
        <section className="panel assistant-panel">
          <span className="eyebrow">AI PROPOSAL · NOT SAVED</span>
          <h2>Review the suggested structure</h2>
          <p>{proposal.proposalData.summary}</p>
          <p className="muted">
            Edit titles, choose items, or reject the proposal. Selected items
            are added only after you approve.
          </p>
          <div className="assistant-proposal-list">
            {proposal.proposalData.items.map((item) => {
              const applied = proposal.proposalData.applicationResults?.some(
                (entry) => entry.operation === item.id && entry.success,
              );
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
                      {item.type}
                      {item.type === 'MEASUREMENT'
                        ? ` · ${item.valueType ?? 'type needed'}${item.targetValue !== undefined && item.targetValue !== null ? ` · target ${item.targetValue}${item.unit ? ` ${item.unit}` : ''}` : ''}`
                        : ''}
                      {item.targetDate ? ` · ${item.targetDate}` : ''}
                      {applied ? ' · SAVED' : ''}
                    </span>
                    <input
                      aria-label={`Edit ${item.type.toLowerCase()} title`}
                      value={item.title}
                      disabled={!!busy || applied}
                      onChange={(event) =>
                        updateProposalItem(item.id, {
                          title: event.target.value,
                        })
                      }
                    />
                    <small>
                      {item.parentItemId
                        ? `Under: ${proposal.proposalData.items.find((parent) => parent.id === item.parentItemId)?.title ?? 'parent item'} · `
                        : 'Root outcome · '}
                      {item.description || item.rationale}
                    </small>
                  </span>
                </label>
              );
            })}
          </div>
          <div className="heading-actions">
            <Button
              disabled={!!busy || !selected.length}
              onClick={() => void apply()}
            >
              {busy === 'apply'
                ? 'Applying…'
                : proposal.status === 'PARTIALLY_APPROVED'
                  ? 'Apply selected remaining items'
                  : 'Approve selected items'}
            </Button>
            <Button
              variant="secondary"
              disabled={!!busy}
              onClick={() => void reject()}
            >
              {busy === 'reject' ? 'Rejecting…' : 'Reject proposal'}
            </Button>
          </div>
        </section>
      )}
    </div>
  );
}
