import { Button } from '../../components/ui/Button';
import { useI18n } from '../../lib/i18n';
import type {
  AgentChatResponse,
  AgentCitation,
  AgentPlanBlueprint,
  AgentPreviewItem,
  AgentTradeOffChoice,
} from '../../types/domain';

interface AgentPlanCardProps {
  planBlueprint?: AgentPlanBlueprint;
  preview?: AgentPreviewItem[];
  warnings?: string[];
  assumptions?: string[];
  citations?: AgentCitation[];
  choices?: AgentTradeOffChoice[];
  confirmation?: AgentChatResponse['confirmation'] & { resolved?: boolean };
  proposalId?: string;
  busy: boolean;
  onApproveOption: (optionId: string | undefined, operations: unknown[], label: string) => void;
  onRejectProposal?: () => void;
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
  const { t } = useI18n();
  const showActions = Boolean(confirmation && !confirmation.resolved);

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
          {planBlueprint.milestones && planBlueprint.milestones.length > 0 && (
            <div className="ai-blueprint__section">
              <strong>{t('Cột mốc', 'Milestones')}</strong>
              <ul>
                {planBlueprint.milestones.map((m, i) => (
                  <li key={i}>
                    {m.title}
                    {m.targetDate ? <small> ({m.targetDate})</small> : null}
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
                    {k.label}
                    {k.targetValue != null ? `: ${String(k.targetValue)}${k.unit ? ` ${k.unit}` : ''}` : ''}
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
                    {a.title}
                    {a.estimatedDurationMinutes ? <small> (~{a.estimatedDurationMinutes}p)</small> : null}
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
          <strong>{t('Xem trước thay đổi', 'Proposed changes')}</strong>
          <ul>
            {preview.map((item, i) => (
              <li key={i}>
                <span>
                  <em>{item.actionLabel}:</em> {item.targetTitle}
                </span>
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
                  disabled={busy}
                  onClick={() => onApproveOption(ch.optionId, ch.operations, ch.label)}
                >
                  {t('Chọn & Áp dụng', 'Select & Apply')}
                </Button>
              </div>
            ))}
          </div>
          {proposalId && onRejectProposal && (
            <button type="button" className="ai-icon-btn" disabled={busy} onClick={onRejectProposal}>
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
              disabled={busy}
              onClick={() =>
                onApproveOption('opt-primary', confirmation.primaryOperations, confirmation.primaryLabel)
              }
            >
              {confirmation.primaryLabel}
            </Button>
            {confirmation.lighterOperations && confirmation.lighterLabel && (
              <Button
                type="button"
                variant="secondary"
                disabled={busy}
                onClick={() =>
                  onApproveOption('opt-lighter', confirmation.lighterOperations!, confirmation.lighterLabel!)
                }
              >
                {confirmation.lighterLabel}
              </Button>
            )}
            {proposalId && onRejectProposal && (
              <button type="button" className="ai-icon-btn" disabled={busy} onClick={onRejectProposal}>
                {t('Từ chối', 'Reject')}
              </button>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
