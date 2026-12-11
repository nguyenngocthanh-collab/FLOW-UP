import { useEffect, useState } from 'react';
import { Button } from '../../components/ui/Button';
import { useI18n } from '../../lib/i18n';
import type {
  AgentChatResponse,
  AgentCitation,
  AgentPlanBlueprint,
  AgentPreviewItem,
  AgentTradeOffChoice,
  ApproveProposalPlanFilter,
} from '../../types/domain';

export interface ProposalApprovalSelection {
  selectedOperationIndices?: number[];
  planFilter?: ApproveProposalPlanFilter;
}

interface AgentPlanCardProps {
  planBlueprint?: AgentPlanBlueprint;
  preview?: AgentPreviewItem[];
  warnings?: string[];
  assumptions?: string[];
  citations?: AgentCitation[];
  choices?: AgentTradeOffChoice[];
  confirmation?: AgentChatResponse['confirmation'] & {
    resolved?: boolean;
    resolvedState?: 'approved' | 'rejected';
  };
  proposalId?: string;
  busy: boolean;
  onApproveOption: (
    optionId: string | undefined,
    operations: unknown[],
    label: string,
    selection?: ProposalApprovalSelection,
  ) => void;
  onRejectProposal?: (options?: { reason?: string; replan?: boolean }) => void;
}

function toggleIndex(set: Set<number>, idx: number): Set<number> {
  const next = new Set(set);
  if (next.has(idx)) next.delete(idx);
  else next.add(idx);
  return next;
}

export function AgentPlanCard({
  planBlueprint,
  preview,
  warnings,
  assumptions,
  citations,
  choices,
  confirmation,
  proposalId,
  busy,
  onApproveOption,
  onRejectProposal,
}: AgentPlanCardProps) {
  const { lang, t } = useI18n();
  const showActions = Boolean(confirmation && !confirmation.resolved);

  const [selectedPreviewIndices, setSelectedPreviewIndices] = useState<Set<number>>(
    () => new Set((preview ?? []).map((_, idx) => idx)),
  );
  const [includeProject, setIncludeProject] = useState<boolean>(() => Boolean(planBlueprint?.project));
  const [selectedMilestones, setSelectedMilestones] = useState<Set<number>>(
    () => new Set((planBlueprint?.milestones ?? []).map((_, idx) => idx)),
  );
  const [selectedMeasurements, setSelectedMeasurements] = useState<Set<number>>(
    () => new Set((planBlueprint?.measurements ?? []).map((_, idx) => idx)),
  );
  const [selectedActions, setSelectedActions] = useState<Set<number>>(
    () => new Set((planBlueprint?.actions ?? []).map((_, idx) => idx)),
  );
  const [rejectOpen, setRejectOpen] = useState(false);
  const [rejectReason, setRejectReason] = useState('');

  useEffect(() => {
    setSelectedPreviewIndices(new Set((preview ?? []).map((_, idx) => idx)));
  }, [preview]);

  useEffect(() => {
    setIncludeProject(Boolean(planBlueprint?.project));
    setSelectedMilestones(new Set((planBlueprint?.milestones ?? []).map((_, idx) => idx)));
    setSelectedMeasurements(new Set((planBlueprint?.measurements ?? []).map((_, idx) => idx)));
    setSelectedActions(new Set((planBlueprint?.actions ?? []).map((_, idx) => idx)));
  }, [planBlueprint]);

  useEffect(() => {
    if (!showActions) {
      setRejectOpen(false);
    }
  }, [showActions]);

  const totalBlueprintItems = planBlueprint
    ? (planBlueprint.project ? 1 : 0) +
      (planBlueprint.milestones?.length ?? 0) +
      (planBlueprint.measurements?.length ?? 0) +
      (planBlueprint.actions?.length ?? 0)
    : 0;
  const selectedBlueprintItems = planBlueprint
    ? (planBlueprint.project && includeProject ? 1 : 0) +
      selectedMilestones.size +
      selectedMeasurements.size +
      selectedActions.size
    : 0;

  const previewCount = preview?.length ?? 0;
  const hasEmptyPreviewSelection = !planBlueprint && previewCount > 0 && selectedPreviewIndices.size === 0;

  const buildSelection = (): ProposalApprovalSelection | undefined => {
    if (planBlueprint) {
      const hasProjectUnchecked = Boolean(planBlueprint.project) && !includeProject;
      const hasMilestoneUnchecked =
        (planBlueprint.milestones?.length ?? 0) > selectedMilestones.size;
      const hasMeasurementUnchecked =
        (planBlueprint.measurements?.length ?? 0) > selectedMeasurements.size;
      const hasActionUnchecked =
        (planBlueprint.actions?.length ?? 0) > selectedActions.size;
      if (!hasProjectUnchecked && !hasMilestoneUnchecked && !hasMeasurementUnchecked && !hasActionUnchecked) {
        return undefined;
      }
      return {
        planFilter: {
          ...(planBlueprint.project ? { includeProject } : {}),
          ...(planBlueprint.milestones?.length
            ? { milestoneIndices: Array.from(selectedMilestones).sort((a, b) => a - b) }
            : {}),
          ...(planBlueprint.actions?.length
            ? { actionIndices: Array.from(selectedActions).sort((a, b) => a - b) }
            : {}),
          ...(planBlueprint.measurements?.length
            ? { measurementIndices: Array.from(selectedMeasurements).sort((a, b) => a - b) }
            : {}),
        },
      };
    }

    if (preview && preview.length > 0 && selectedPreviewIndices.size < preview.length) {
      const indices = Array.from(
        new Set(
          preview
            .map((item, idx) => ({ idx, opIndex: item.opIndex ?? idx }))
            .filter((entry) => selectedPreviewIndices.has(entry.idx))
            .map((entry) => entry.opIndex),
        ),
      ).sort((a, b) => a - b);
      return { selectedOperationIndices: indices };
    }
    return undefined;
  };

  const quickRejectChips =
    lang === 'vi'
      ? ['Quá dày', 'Đổi ngày khác', 'Rút gọn bớt']
      : ['Too packed', 'Different date', 'Make it shorter'];

  return (
    <div className="ai-card-stack">
      {warnings && warnings.length > 0 && (
        <div className="ai-callout ai-callout--warn" role="status">
          <strong>{t('Cảnh báo & lưu ý', 'Warnings')}</strong>
          <ul>
            {warnings.map((w, i) => (
              <li key={i}>{w}</li>
            ))}
          </ul>
        </div>
      )}

      {planBlueprint && (
        <div className="ai-blueprint">
          <div className="ai-blueprint__head">
            <strong>{planBlueprint.title}</strong>
            {showActions && totalBlueprintItems > 0 && (
              <span className="ai-select-count">
                {t(`Chọn ${selectedBlueprintItems}/${totalBlueprintItems}`, `Selected ${selectedBlueprintItems}/${totalBlueprintItems}`)}
              </span>
            )}
          </div>
          {planBlueprint.rationale && (
            <p className="ai-blueprint__row">
              <span>{t('Lý do:', 'Why:')}</span> {planBlueprint.rationale}
            </p>
          )}
          {planBlueprint.expectedOutcome && (
            <p className="ai-blueprint__row">
              <span>{t('Kết quả kỳ vọng:', 'Expected outcome:')}</span> {planBlueprint.expectedOutcome}
            </p>
          )}
          {planBlueprint.estimatedResources && planBlueprint.estimatedResources.length > 0 && (
            <p className="ai-blueprint__row">
              <span>{t('Nguồn lực:', 'Resources:')}</span> {planBlueprint.estimatedResources.join(' · ')}
            </p>
          )}
          {planBlueprint.estimatedCosts && planBlueprint.estimatedCosts.length > 0 && (
            <p className="ai-blueprint__row">
              <span>{t('Chi phí:', 'Costs:')}</span> {planBlueprint.estimatedCosts.join(' · ')}
            </p>
          )}
          {planBlueprint.project && (
            <div className="ai-blueprint__section">
              <strong>{t('Dự án', 'Project')}</strong>
              {showActions ? (
                <label className="ai-check-item">
                  <input
                    type="checkbox"
                    checked={includeProject}
                    disabled={busy}
                    onChange={() => setIncludeProject((v) => !v)}
                  />
                  <span>
                    {planBlueprint.project.name}
                    {planBlueprint.project.deadline ? <small> ({planBlueprint.project.deadline})</small> : null}
                  </span>
                </label>
              ) : (
                <p className="ai-blueprint__row">{planBlueprint.project.name}</p>
              )}
            </div>
          )}
          {planBlueprint.milestones && planBlueprint.milestones.length > 0 && (
            <div className="ai-blueprint__section">
              <strong>{t('Cột mốc', 'Milestones')}</strong>
              <ul>
                {planBlueprint.milestones.map((m, i) => (
                  <li key={i}>
                    {showActions ? (
                      <label className="ai-check-item">
                        <input
                          type="checkbox"
                          checked={selectedMilestones.has(i)}
                          disabled={busy}
                          onChange={() => setSelectedMilestones((prev) => toggleIndex(prev, i))}
                        />
                        <span>
                          {m.title}
                          {m.targetDate ? <small> ({m.targetDate})</small> : null}
                        </span>
                      </label>
                    ) : (
                      <>
                        {m.title}
                        {m.targetDate ? <small> ({m.targetDate})</small> : null}
                      </>
                    )}
                  </li>
                ))}
              </ul>
            </div>
          )}
          {planBlueprint.measurements && planBlueprint.measurements.length > 0 && (
            <div className="ai-blueprint__section">
              <strong>{t('Chỉ số đo lường', 'Measurements')}</strong>
              <ul>
                {planBlueprint.measurements.map((k, i) => (
                  <li key={i}>
                    {showActions ? (
                      <label className="ai-check-item">
                        <input
                          type="checkbox"
                          checked={selectedMeasurements.has(i)}
                          disabled={busy}
                          onChange={() => setSelectedMeasurements((prev) => toggleIndex(prev, i))}
                        />
                        <span>
                          {k.label}
                          {k.targetValue != null ? `: ${String(k.targetValue)}${k.unit ? ` ${k.unit}` : ''}` : ''}
                        </span>
                      </label>
                    ) : (
                      <>
                        {k.label}
                        {k.targetValue != null ? `: ${String(k.targetValue)}${k.unit ? ` ${k.unit}` : ''}` : ''}
                      </>
                    )}
                  </li>
                ))}
              </ul>
            </div>
          )}
          {planBlueprint.actions && planBlueprint.actions.length > 0 && (
            <div className="ai-blueprint__section">
              <strong>{t('Hành động khởi đầu', 'Starter actions')}</strong>
              <ul>
                {planBlueprint.actions.map((a, i) => (
                  <li key={i}>
                    {showActions ? (
                      <label className="ai-check-item">
                        <input
                          type="checkbox"
                          checked={selectedActions.has(i)}
                          disabled={busy}
                          onChange={() => setSelectedActions((prev) => toggleIndex(prev, i))}
                        />
                        <span>
                          {a.title}
                          {a.estimatedDurationMinutes ? <small> (~{a.estimatedDurationMinutes}p)</small> : null}
                        </span>
                      </label>
                    ) : (
                      <>
                        {a.title}
                        {a.estimatedDurationMinutes ? <small> (~{a.estimatedDurationMinutes}p)</small> : null}
                      </>
                    )}
                  </li>
                ))}
              </ul>
            </div>
          )}
          {planBlueprint.risks && planBlueprint.risks.length > 0 && (
            <div className="ai-blueprint__section">
              <strong>{t('Rủi ro & giảm thiểu', 'Risks & mitigation')}</strong>
              <ul>
                {planBlueprint.risks.map((r, i) => (
                  <li key={i}>
                    {r.risk} → {r.mitigation}
                  </li>
                ))}
              </ul>
            </div>
          )}
        </div>
      )}

      {preview && preview.length > 0 && !planBlueprint && (
        <div className="ai-preview">
          <div className="ai-preview__head">
            <strong>{t('Xem trước thay đổi', 'Proposed changes')}</strong>
            {showActions && (
              <span className="ai-select-count">
                {t(`Chọn ${selectedPreviewIndices.size}/${preview.length}`, `Selected ${selectedPreviewIndices.size}/${preview.length}`)}
              </span>
            )}
          </div>
          <ul>
            {preview.map((item, i) => (
              <li key={i}>
                {showActions ? (
                  <label className="ai-check-item">
                    <input
                      type="checkbox"
                      checked={selectedPreviewIndices.has(i)}
                      disabled={busy}
                      onChange={() => setSelectedPreviewIndices((prev) => toggleIndex(prev, i))}
                    />
                    <span>
                      <em>{item.actionLabel}:</em> {item.targetTitle}
                    </span>
                  </label>
                ) : (
                  <span>
                    <em>{item.actionLabel}:</em> {item.targetTitle}
                  </span>
                )}
                {item.impact && <small>{item.impact}</small>}
              </li>
            ))}
          </ul>
        </div>
      )}

      {assumptions && assumptions.length > 0 && (
        <div className="ai-callout ai-callout--note">
          <strong>{t('Giả định đang dùng', 'Assumptions')}</strong>
          <ul>
            {assumptions.map((a, i) => (
              <li key={i}>{a}</li>
            ))}
          </ul>
        </div>
      )}

      {citations && citations.length > 0 && (
        <div className="ai-citations">
          <span>{t('Nguồn tham khảo:', 'Sources:')}</span>
          {citations.map((c, i) => (
            <a key={i} href={c.url} target="_blank" rel="noreferrer">
              {c.title}
            </a>
          ))}
        </div>
      )}

      {confirmation?.resolved && (
        <div className="ai-confirm-status">
          {confirmation.resolvedState === 'rejected'
            ? t('Đã từ chối đề xuất', 'Proposal dismissed')
            : t('Đã duyệt đề xuất', 'Proposal approved')}
        </div>
      )}

      {showActions && choices && choices.length > 0 && (
        <div className={`ai-confirm ${confirmation?.riskLevel === 'HIGH' ? 'ai-confirm--high' : ''}`}>
          <div className="ai-choices">
            {choices.map((ch) => (
              <div
                key={ch.optionId}
                className={`ai-choice ${ch.isRecommended ? 'ai-choice--rec' : ''}`}
              >
                <div className="ai-choice__head">
                  <strong>{ch.label}</strong>
                  {ch.isRecommended && (
                    <span className="ai-stepper__rec">{t('Khuyên dùng', 'Recommended')}</span>
                  )}
                </div>
                <p className="ai-choice__meta">{ch.impactSummary || ch.rationale}</p>
                <Button
                  type="button"
                  variant={ch.isRecommended ? 'primary' : 'secondary'}
                  disabled={busy || hasEmptyPreviewSelection}
                  onClick={() => onApproveOption(ch.optionId, ch.operations, ch.label, buildSelection())}
                >
                  {t('Chọn & Áp dụng', 'Select & Apply')}
                </Button>
              </div>
            ))}
          </div>
          {proposalId && onRejectProposal && !rejectOpen && (
            <button
              type="button"
              className="ai-icon-btn"
              disabled={busy}
              onClick={() => setRejectOpen(true)}
            >
              {t('Bỏ qua đề xuất', 'Dismiss')}
            </button>
          )}
        </div>
      )}

      {showActions && (!choices || choices.length === 0) && confirmation && (
        <div className={`ai-confirm ${confirmation.riskLevel === 'HIGH' ? 'ai-confirm--high' : ''}`}>
          {confirmation.reason && <p className="ai-confirm__reason">{confirmation.reason}</p>}
          <div className="ai-confirm__actions">
            <Button
              type="button"
              disabled={busy || hasEmptyPreviewSelection}
              onClick={() =>
                onApproveOption('opt-primary', confirmation.primaryOperations, confirmation.primaryLabel, buildSelection())
              }
            >
              {confirmation.primaryLabel}
            </Button>
            {confirmation.lighterOperations && confirmation.lighterLabel && (
              <Button
                type="button"
                variant="secondary"
                disabled={busy || hasEmptyPreviewSelection}
                onClick={() =>
                  onApproveOption(
                    'opt-lighter',
                    confirmation.lighterOperations!,
                    confirmation.lighterLabel!,
                    buildSelection(),
                  )
                }
              >
                {confirmation.lighterLabel}
              </Button>
            )}
            {proposalId && onRejectProposal && !rejectOpen && (
              <button
                type="button"
                className="ai-icon-btn"
                disabled={busy}
                onClick={() => setRejectOpen(true)}
              >
                {t('Từ chối', 'Reject')}
              </button>
            )}
          </div>
        </div>
      )}

      {showActions && proposalId && onRejectProposal && rejectOpen && (
        <div className="ai-reject-box" role="region" aria-label={t('Lý do từ chối', 'Rejection reason')}>
          <div className="ai-reject-chips">
            {quickRejectChips.map((chip) => (
              <button
                key={chip}
                type="button"
                className={`ai-reject-chip ${rejectReason === chip ? 'ai-reject-chip--active' : ''}`}
                disabled={busy}
                onClick={() => setRejectReason(chip)}
              >
                {chip}
              </button>
            ))}
          </div>
          <input
            type="text"
            className="ai-reject-input"
            value={rejectReason}
            disabled={busy}
            onChange={(e) => setRejectReason(e.target.value)}
            placeholder={t('Nhập lý do để AI xếp lại…', 'Enter reason for AI to replan…')}
            aria-label={t('Nhập lý do từ chối', 'Enter rejection reason')}
          />
          <div className="ai-reject-actions">
            <Button
              type="button"
              disabled={busy || !rejectReason.trim()}
              onClick={() => {
                const reason = rejectReason.trim();
                setRejectOpen(false);
                setRejectReason('');
                onRejectProposal({ reason, replan: true });
              }}
            >
              {t('Gửi lý do để AI xếp lại', 'Send reason & replan')}
            </Button>
            <Button
              type="button"
              variant="secondary"
              disabled={busy}
              onClick={() => {
                const reason = rejectReason.trim() || undefined;
                setRejectOpen(false);
                setRejectReason('');
                onRejectProposal({ reason, replan: false });
              }}
            >
              {t('Chỉ bỏ qua', 'Dismiss only')}
            </Button>
            <button
              type="button"
              className="ai-icon-btn"
              disabled={busy}
              onClick={() => setRejectOpen(false)}
            >
              {t('Quay lại', 'Back')}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
