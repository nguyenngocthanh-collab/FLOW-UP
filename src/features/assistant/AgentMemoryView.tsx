import { useEffect, useState } from 'react';
import { api } from '../../lib/api';
import { useI18n } from '../../lib/i18n';
import type { CapacityProfileDTO, ThinkingRecordDTO } from '../../types/domain';

export function AgentMemoryView() {
  const { lang, t } = useI18n();
  const [records, setRecords] = useState<ThinkingRecordDTO[]>([]);
  const [capacity, setCapacity] = useState<CapacityProfileDTO | null>(null);
  const [loading, setLoading] = useState(true);
  const [busyId, setBusyId] = useState<string | null>(null);

  async function refresh() {
    setLoading(true);
    try {
      const [mem, cap] = await Promise.all([api.listMemory(), api.getCapacity(lang)]);
      setRecords(mem);
      setCapacity(cap);
    } catch {
      // ignore load errors in offline/mock view
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void refresh();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [lang]);

  async function handleConfirm(id: string) {
    setBusyId(id);
    try {
      const updated = await api.confirmMemory(id);
      setRecords((prev) => prev.map((r) => (r.id === id ? updated : r)));
    } finally {
      setBusyId(null);
    }
  }

  async function handleDelete(id: string) {
    setBusyId(id);
    try {
      await api.deleteMemory(id);
      setRecords((prev) => prev.filter((r) => r.id !== id));
    } finally {
      setBusyId(null);
    }
  }

  async function sendFeedback(sentiment: 'OVERLOADED' | 'BALANCED' | 'UNDERLOADED') {
    setBusyId('cap');
    try {
      const updated = await api.submitCapacityFeedback({ sentiment, lang });
      setCapacity(updated);
    } finally {
      setBusyId(null);
    }
  }

  const kindLabel = (kind: ThinkingRecordDTO['kind']) => {
    if (kind === 'USER_CONTEXT') return t('Bối cảnh', 'Context');
    if (kind === 'ANALYSIS') return t('Phân tích', 'Analysis');
    return t('Quyết định', 'Decision');
  };

  return (
    <div className="ai-memory-view">
      {capacity && (
        <div className="ai-capacity-card">
          <div className="ai-capacity-card__head">
            <strong>{t('Ngưỡng tải tự thích nghi', 'Self-Calibrated Capacity')}</strong>
            <span className={`ai-badge ai-badge--${capacity.fatigueSignal.toLowerCase()}`}>
              {Math.round((capacity.dailyCapacityMinutes / 60) * 10) / 10}h / {t('ngày', 'day')}
            </span>
          </div>
          <ul className="ai-capacity-card__reasons">
            {capacity.calibrationReasons.map((r, idx) => (
              <li key={idx}>{r}</li>
            ))}
          </ul>
          <div className="ai-capacity-card__feedback">
            <span>{t('Cảm nhận hiện tại:', 'How does your load feel?')}</span>
            <div className="ai-capacity-card__btns">
              <button
                type="button"
                className="ai-chip"
                disabled={busyId === 'cap'}
                onClick={() => void sendFeedback('OVERLOADED')}
              >
                {t('Đang quá tải', 'Overloaded')}
              </button>
              <button
                type="button"
                className="ai-chip"
                disabled={busyId === 'cap'}
                onClick={() => void sendFeedback('BALANCED')}
              >
                {t('Vừa sức', 'Balanced')}
              </button>
              <button
                type="button"
                className="ai-chip"
                disabled={busyId === 'cap'}
                onClick={() => void sendFeedback('UNDERLOADED')}
              >
                {t('Còn dư sức', 'Spare capacity')}
              </button>
            </div>
          </div>
        </div>
      )}

      <div className="ai-memory-list">
        <h4>{t('Bối cảnh, Phân tích & Quyết định đã lưu', 'Saved Context, Analyses & Decisions')}</h4>
        {loading ? (
          <p className="ai-memory-empty">{t('Đang tải…', 'Loading…')}</p>
        ) : records.length === 0 ? (
          <p className="ai-memory-empty">
            {t(
              'Chưa có bản ghi tư duy nào. Khi bạn phân tích vấn đề, chốt quyết định hoặc chia sẻ ràng buộc cá nhân, chúng sẽ được lưu có chọn lọc tại đây.',
              'No saved thinking records yet. Analyses, personal constraints, and key decisions will appear here.',
            )}
          </p>
        ) : (
          records.map((rec) => (
            <div key={rec.id} className="ai-memory-item">
              <div className="ai-memory-item__top">
                <span className="ai-memory-tag">{kindLabel(rec.kind)}</span>
                <span className={`ai-memory-status ${rec.status === 'CONFIRMED' ? 'is-confirmed' : ''}`}>
                  {rec.status === 'CONFIRMED'
                    ? t('Đã xác nhận', 'Confirmed')
                    : t('Đề xuất ghi nhớ', 'Suggested')}
                </span>
              </div>
              <strong>{rec.title}</strong>
              <p>{rec.summary}</p>
              {rec.revisitConditions.length > 0 && (
                <small className="ai-memory-revisit">
                  {t('Xem lại nếu:', 'Revisit if:')} {rec.revisitConditions.join('; ')}
                </small>
              )}
              <div className="ai-memory-item__actions">
                {rec.status !== 'CONFIRMED' && (
                  <button
                    type="button"
                    className="ai-icon-btn"
                    disabled={busyId === rec.id}
                    onClick={() => void handleConfirm(rec.id)}
                  >
                    {t('Xác nhận', 'Confirm')}
                  </button>
                )}
                <button
                  type="button"
                  className="ai-icon-btn"
                  disabled={busyId === rec.id}
                  onClick={() => void handleDelete(rec.id)}
                >
                  {t('Xóa', 'Delete')}
                </button>
              </div>
            </div>
          ))
        )}
      </div>
    </div>
  );
}
