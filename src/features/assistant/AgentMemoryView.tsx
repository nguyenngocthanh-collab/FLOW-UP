import { useEffect, useState, type FormEvent } from 'react';
import { api } from '../../lib/api';
import { useI18n } from '../../lib/i18n';
import type {
  BusyWindowDTO,
  CapacityProfileDTO,
  ThinkingRecordDTO,
} from '../../types/domain';

const DAY_LABELS_VI = ['CN', 'T2', 'T3', 'T4', 'T5', 'T6', 'T7'] as const;
const DAY_LABELS_EN = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'] as const;

function parseTimeToMinutes(value: string): number | null {
  const m = /^(\d{2}):(\d{2})$/.exec(value.trim());
  if (!m) return null;
  const h = Number(m[1]);
  const min = Number(m[2]);
  if (h < 0 || h > 23 || min < 0 || min > 59) return null;
  return h * 60 + min;
}

function formatMinuteOfDay(min: number): string {
  const h = Math.floor(min / 60);
  const m = min % 60;
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
}

export function AgentMemoryView() {
  const { lang, t } = useI18n();
  const [records, setRecords] = useState<ThinkingRecordDTO[]>([]);
  const [capacity, setCapacity] = useState<CapacityProfileDTO | null>(null);
  const [loading, setLoading] = useState(true);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  // Add durable memory state
  const [showAddForm, setShowAddForm] = useState(false);
  const [newKind, setNewKind] = useState<ThinkingRecordDTO['kind']>('USER_CONTEXT');
  const [newTitle, setNewTitle] = useState('');
  const [newSummary, setNewSummary] = useState('');
  const [newRevisitDate, setNewRevisitDate] = useState('');
  const [newRevisitConds, setNewRevisitConds] = useState('');

  // Inline edit memory state
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editTitle, setEditTitle] = useState('');
  const [editSummary, setEditSummary] = useState('');
  const [editRevisitDate, setEditRevisitDate] = useState('');
  const [editRevisitConds, setEditRevisitConds] = useState('');

  // Capacity & busy windows editor state
  const [editingCap, setEditingCap] = useState(false);
  const [capBaseMinutes, setCapBaseMinutes] = useState('360');
  const [capStartHour, setCapStartHour] = useState('8');
  const [capEndHour, setCapEndHour] = useState('21');
  const [capBusyWindows, setCapBusyWindows] = useState<BusyWindowDTO[]>([]);
  const [newBusyLabel, setNewBusyLabel] = useState('');
  const [newBusyStart, setNewBusyStart] = useState('12:00');
  const [newBusyEnd, setNewBusyEnd] = useState('13:30');
  const [newBusyDays, setNewBusyDays] = useState<number[]>([1, 2, 3, 4, 5]);

  function syncCapacityDraft(cap: CapacityProfileDTO) {
    setCapBaseMinutes(String(cap.baselineMinutes || cap.dailyCapacityMinutes || 360));
    setCapStartHour(String(cap.workStartHour));
    setCapEndHour(String(cap.workEndHour));
    setCapBusyWindows(cap.busyWindows ?? []);
  }

  async function refresh() {
    setLoading(true);
    try {
      const [mem, cap] = await Promise.all([api.listMemory(), api.getCapacity(lang)]);
      setRecords(mem);
      setCapacity(cap);
      syncCapacityDraft(cap);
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
    setErrorMsg(null);
    try {
      const updated = await api.confirmMemory(id);
      setRecords((prev) => prev.map((r) => (r.id === id ? updated : r)));
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : t('Không thể xác nhận ghi nhớ.', 'Failed to confirm memory.'));
    } finally {
      setBusyId(null);
    }
  }

  async function handleDelete(id: string) {
    setBusyId(id);
    setErrorMsg(null);
    try {
      await api.deleteMemory(id);
      setRecords((prev) => prev.filter((r) => r.id !== id));
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : t('Không thể xóa ghi nhớ.', 'Failed to delete memory.'));
    } finally {
      setBusyId(null);
    }
  }

  async function handleCreateMemory(e: FormEvent) {
    e.preventDefault();
    const title = newTitle.trim();
    const summary = newSummary.trim();
    if (!title || !summary) return;
    setBusyId('add-memory');
    setErrorMsg(null);
    try {
      const revisitConditions = newRevisitConds
        .split(';')
        .map((s) => s.trim())
        .filter(Boolean);
      const created = await api.saveMemory({
        kind: newKind,
        title,
        summary,
        impactLevel: newKind === 'DECISION' ? 'COMMITTED' : 'SOFT',
        revisitConditions: revisitConditions.length > 0 ? revisitConditions : undefined,
        revisitAfterDate: newRevisitDate.trim() || null,
      });
      setRecords((prev) => [created, ...prev]);
      setNewTitle('');
      setNewSummary('');
      setNewRevisitDate('');
      setNewRevisitConds('');
      setShowAddForm(false);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : t('Không thể lưu ghi nhớ.', 'Failed to save memory.'));
    } finally {
      setBusyId(null);
    }
  }

  function startEditRecord(rec: ThinkingRecordDTO) {
    setEditingId(rec.id);
    setEditTitle(rec.title);
    setEditSummary(rec.summary);
    setEditRevisitDate(rec.revisitAfterDate ?? '');
    setEditRevisitConds(rec.revisitConditions.join('; '));
    setErrorMsg(null);
  }

  async function handleSaveEdit(id: string) {
    const title = editTitle.trim();
    const summary = editSummary.trim();
    if (!title || !summary) return;
    setBusyId(id);
    setErrorMsg(null);
    try {
      const revisitConditions = editRevisitConds
        .split(';')
        .map((s) => s.trim())
        .filter(Boolean);
      const updated = await api.updateMemory(id, {
        title,
        summary,
        revisitConditions,
        revisitAfterDate: editRevisitDate.trim() || null,
      });
      setRecords((prev) => prev.map((r) => (r.id === id ? updated : r)));
      setEditingId(null);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : t('Không thể cập nhật ghi nhớ.', 'Failed to update memory.'));
    } finally {
      setBusyId(null);
    }
  }

  async function sendFeedback(sentiment: 'OVERLOADED' | 'BALANCED' | 'UNDERLOADED') {
    setBusyId('cap');
    setErrorMsg(null);
    try {
      const updated = await api.submitCapacityFeedback({ sentiment, lang });
      setCapacity(updated);
      syncCapacityDraft(updated);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : t('Không thể gửi phản hồi.', 'Failed to send feedback.'));
    } finally {
      setBusyId(null);
    }
  }

  function handleAddBusyWindow() {
    const startMin = parseTimeToMinutes(newBusyStart);
    const endMin = parseTimeToMinutes(newBusyEnd);
    if (startMin === null || endMin === null || endMin <= startMin || newBusyDays.length === 0) {
      setErrorMsg(t('Khung giờ bận cần ít nhất 1 ngày và giờ kết thúc sau giờ bắt đầu.', 'Busy window needs at least 1 day and end after start.'));
      return;
    }
    setErrorMsg(null);
    setCapBusyWindows((prev) => [
      ...prev,
      {
        daysOfWeek: [...newBusyDays].sort((a, b) => a - b),
        startMinute: startMin,
        endMinute: endMin,
        label: newBusyLabel.trim() || t('Giờ bận cố định', 'Busy block'),
      },
    ]);
    setNewBusyLabel('');
  }

  function toggleBusyDay(day: number) {
    setNewBusyDays((prev) =>
      prev.includes(day) ? prev.filter((d) => d !== day) : [...prev, day].sort((a, b) => a - b),
    );
  }

  async function handleSaveCapacity(e: FormEvent) {
    e.preventDefault();
    const baseDailyCapacityMinutes = Number(capBaseMinutes);
    const workStartHour = Number(capStartHour);
    const workEndHour = Number(capEndHour);
    if (
      !Number.isFinite(baseDailyCapacityMinutes) ||
      !Number.isFinite(workStartHour) ||
      !Number.isFinite(workEndHour) ||
      workEndHour <= workStartHour
    ) {
      setErrorMsg(t('Giờ kết thúc phải lớn hơn giờ bắt đầu.', 'Work end hour must be after start hour.'));
      return;
    }
    setBusyId('cap-edit');
    setErrorMsg(null);
    try {
      const updated = await api.updateCapacity({
        baseDailyCapacityMinutes,
        workStartHour,
        workEndHour,
        busyWindows: capBusyWindows,
        lang,
      });
      setCapacity(updated);
      syncCapacityDraft(updated);
      setEditingCap(false);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : t('Không thể lưu sức chứa.', 'Failed to save capacity.'));
    } finally {
      setBusyId(null);
    }
  }

  const kindLabel = (kind: ThinkingRecordDTO['kind']) => {
    if (kind === 'USER_CONTEXT') return t('Bối cảnh', 'Context');
    if (kind === 'ANALYSIS') return t('Phân tích', 'Analysis');
    return t('Quyết định', 'Decision');
  };

  const dayLabels = lang === 'en' ? DAY_LABELS_EN : DAY_LABELS_VI;
  const durFactor = capacity?.durationCalibrationFactor ?? 1;
  const durSamples = capacity?.durationSampleCount ?? 0;

  return (
    <div className="ai-memory-view">
      {errorMsg && (
        <div className="ai-memory-error" role="alert">
          {errorMsg}
        </div>
      )}

      {capacity && (
        <div className="ai-capacity-card">
          <div className="ai-capacity-card__head">
            <strong>{t('Ngưỡng tải tự thích nghi', 'Self-Calibrated Capacity')}</strong>
            <span className={`ai-badge ai-badge--${capacity.fatigueSignal.toLowerCase()}`}>
              {Math.round((capacity.dailyCapacityMinutes / 60) * 10) / 10}h / {t('ngày', 'day')}
            </span>
          </div>

          <div className="ai-capacity-card__meta">
            <span>
              {t('Cơ sở:', 'Base:')} {capacity.baselineMinutes}m · {capacity.workStartHour}:00–{capacity.workEndHour}:00
            </span>
            <span>
              {t('Hệ số thời lượng:', 'Duration factor:')}{' '}
              <strong>{durFactor}x</strong>{' '}
              {durSamples >= 3
                ? `(${durSamples} ${t('mẫu 30 ngày', '30d samples')})`
                : t('(chưa đủ 3 mẫu)', '(<3 samples)')}
            </span>
          </div>

          {(capacity.busyWindows?.length ?? 0) > 0 && !editingCap && (
            <div className="ai-busy-list">
              <small>{t('Khung giờ bận:', 'Busy windows:')}</small>
              {capacity.busyWindows!.map((bw, idx) => (
                <span key={idx} className="ai-busy-pill">
                  {bw.daysOfWeek.map((d) => dayLabels[d] ?? d).join(',')} {formatMinuteOfDay(bw.startMinute)}–{formatMinuteOfDay(bw.endMinute)}
                  {bw.label ? ` (${bw.label})` : ''}
                </span>
              ))}
            </div>
          )}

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
              <button
                type="button"
                className="ai-icon-btn"
                onClick={() => {
                  if (!editingCap && capacity) syncCapacityDraft(capacity);
                  setEditingCap((v) => !v);
                }}
              >
                {editingCap ? t('Đóng chỉnh sửa', 'Close editor') : t('Chỉnh sức chứa & giờ bận', 'Edit capacity & busy hours')}
              </button>
            </div>
          </div>

          {editingCap && (
            <form className="ai-memory-form" onSubmit={(e) => void handleSaveCapacity(e)}>
              <div className="ai-memory-form__row">
                <label>
                  <span>{t('Sức chứa cơ sở (phút/ngày)', 'Base capacity (min/day)')}</span>
                  <input
                    type="number"
                    min={60}
                    max={720}
                    step={15}
                    value={capBaseMinutes}
                    onChange={(e) => setCapBaseMinutes(e.target.value)}
                  />
                </label>
                <label>
                  <span>{t('Bắt đầu (giờ)', 'Start hour')}</span>
                  <input
                    type="number"
                    min={5}
                    max={14}
                    value={capStartHour}
                    onChange={(e) => setCapStartHour(e.target.value)}
                  />
                </label>
                <label>
                  <span>{t('Kết thúc (giờ)', 'End hour')}</span>
                  <input
                    type="number"
                    min={14}
                    max={23}
                    value={capEndHour}
                    onChange={(e) => setCapEndHour(e.target.value)}
                  />
                </label>
              </div>

              <div className="ai-busy-editor">
                <span className="ai-busy-editor__title">{t('Khung giờ bận cố định', 'Fixed busy windows')}</span>
                {capBusyWindows.map((bw, idx) => (
                  <div key={idx} className="ai-busy-editor__item">
                    <span>
                      {bw.daysOfWeek.map((d) => dayLabels[d] ?? d).join(',')} {formatMinuteOfDay(bw.startMinute)}–{formatMinuteOfDay(bw.endMinute)}
                      {bw.label ? ` · ${bw.label}` : ''}
                    </span>
                    <button
                      type="button"
                      className="ai-icon-btn"
                      onClick={() => setCapBusyWindows((prev) => prev.filter((_, i) => i !== idx))}
                    >
                      {t('Gỡ', 'Remove')}
                    </button>
                  </div>
                ))}

                <div className="ai-busy-editor__days">
                  {dayLabels.map((lbl, d) => (
                    <label key={d} className="ai-day-check">
                      <input
                        type="checkbox"
                        checked={newBusyDays.includes(d)}
                        onChange={() => toggleBusyDay(d)}
                      />
                      <span>{lbl}</span>
                    </label>
                  ))}
                </div>
                <div className="ai-memory-form__row">
                  <input
                    type="time"
                    aria-label={t('Giờ bắt đầu bận', 'Busy start time')}
                    value={newBusyStart}
                    onChange={(e) => setNewBusyStart(e.target.value)}
                  />
                  <input
                    type="time"
                    aria-label={t('Giờ kết thúc bận', 'Busy end time')}
                    value={newBusyEnd}
                    onChange={(e) => setNewBusyEnd(e.target.value)}
                  />
                  <input
                    type="text"
                    placeholder={t('Nhãn (vd: Họp cố định)', 'Label (e.g. Standup)')}
                    value={newBusyLabel}
                    onChange={(e) => setNewBusyLabel(e.target.value)}
                  />
                  <button type="button" className="ai-icon-btn" onClick={handleAddBusyWindow}>
                    {t('+ Thêm khung bận', '+ Add busy block')}
                  </button>
                </div>
              </div>

              <div className="ai-memory-form__actions">
                <button type="submit" className="ai-chip is-primary" disabled={busyId === 'cap-edit'}>
                  {t('Lưu sức chứa', 'Save capacity')}
                </button>
              </div>
            </form>
          )}
        </div>
      )}

      <div className="ai-memory-list">
        <div className="ai-memory-list__head">
          <h4>{t('Bối cảnh, Phân tích & Quyết định đã lưu', 'Saved Context, Analyses & Decisions')}</h4>
          <button
            type="button"
            className="ai-icon-btn"
            onClick={() => setShowAddForm((v) => !v)}
          >
            {showAddForm ? t('Đóng', 'Close') : t('+ Thêm ghi nhớ', '+ Add memory')}
          </button>
        </div>

        {showAddForm && (
          <form className="ai-memory-form" onSubmit={(e) => void handleCreateMemory(e)}>
            <div className="ai-memory-form__row">
              <label>
                <span>{t('Loại', 'Kind')}</span>
                <select
                  value={newKind}
                  onChange={(e) => setNewKind(e.target.value as ThinkingRecordDTO['kind'])}
                >
                  <option value="USER_CONTEXT">{t('Bối cảnh', 'Context')}</option>
                  <option value="ANALYSIS">{t('Phân tích', 'Analysis')}</option>
                  <option value="DECISION">{t('Quyết định', 'Decision')}</option>
                </select>
              </label>
              <label>
                <span>{t('Xem lại sau ngày', 'Revisit after')}</span>
                <input
                  type="date"
                  value={newRevisitDate}
                  onChange={(e) => setNewRevisitDate(e.target.value)}
                />
              </label>
            </div>
            <input
              type="text"
              required
              placeholder={t('Tiêu đề ràng buộc / quyết định…', 'Title of constraint or decision…')}
              value={newTitle}
              onChange={(e) => setNewTitle(e.target.value)}
            />
            <textarea
              required
              rows={2}
              placeholder={t('Mô tả chi tiết để AI luôn ghi nhớ…', 'Details the assistant should remember…')}
              value={newSummary}
              onChange={(e) => setNewSummary(e.target.value)}
            />
            <input
              type="text"
              placeholder={t('Điều kiện xem lại (phân tách bằng dấu ;)', 'Revisit conditions (separated by ;)')}
              value={newRevisitConds}
              onChange={(e) => setNewRevisitConds(e.target.value)}
            />
            <div className="ai-memory-form__actions">
              <button type="submit" className="ai-chip is-primary" disabled={busyId === 'add-memory'}>
                {t('Lưu ghi nhớ', 'Save memory')}
              </button>
            </div>
          </form>
        )}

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
          records.map((rec) => {
            const isEditing = editingId === rec.id;
            return (
              <div key={rec.id} className="ai-memory-item">
                <div className="ai-memory-item__top">
                  <span className="ai-memory-tag">{kindLabel(rec.kind)}</span>
                  <span className={`ai-memory-status ${rec.status === 'CONFIRMED' ? 'is-confirmed' : ''}`}>
                    {rec.status === 'CONFIRMED'
                      ? t('Đã xác nhận', 'Confirmed')
                      : t('Đề xuất ghi nhớ', 'Suggested')}
                  </span>
                </div>

                {isEditing ? (
                  <div className="ai-memory-form">
                    <input
                      type="text"
                      aria-label={t('Sửa tiêu đề ghi nhớ', 'Edit memory title')}
                      value={editTitle}
                      onChange={(e) => setEditTitle(e.target.value)}
                    />
                    <textarea
                      rows={2}
                      aria-label={t('Sửa nội dung ghi nhớ', 'Edit memory summary')}
                      value={editSummary}
                      onChange={(e) => setEditSummary(e.target.value)}
                    />
                    <div className="ai-memory-form__row">
                      <input
                        type="date"
                        aria-label={t('Sửa ngày xem lại', 'Edit revisit date')}
                        value={editRevisitDate}
                        onChange={(e) => setEditRevisitDate(e.target.value)}
                      />
                      <input
                        type="text"
                        aria-label={t('Sửa điều kiện xem lại', 'Edit revisit conditions')}
                        placeholder={t('Điều kiện xem lại (;)', 'Revisit conditions (;)')}
                        value={editRevisitConds}
                        onChange={(e) => setEditRevisitConds(e.target.value)}
                      />
                    </div>
                    <div className="ai-memory-item__actions">
                      <button
                        type="button"
                        className="ai-icon-btn"
                        disabled={busyId === rec.id}
                        onClick={() => void handleSaveEdit(rec.id)}
                      >
                        {t('Lưu', 'Save')}
                      </button>
                      <button
                        type="button"
                        className="ai-icon-btn"
                        disabled={busyId === rec.id}
                        onClick={() => setEditingId(null)}
                      >
                        {t('Hủy', 'Cancel')}
                      </button>
                    </div>
                  </div>
                ) : (
                  <>
                    <strong>{rec.title}</strong>
                    <p>{rec.summary}</p>
                    {(rec.revisitConditions.length > 0 || rec.revisitAfterDate) && (
                      <small className="ai-memory-revisit">
                        {rec.revisitAfterDate ? `${t('Xem lại sau:', 'Revisit after:')} ${rec.revisitAfterDate}` : ''}
                        {rec.revisitAfterDate && rec.revisitConditions.length > 0 ? ' · ' : ''}
                        {rec.revisitConditions.length > 0
                          ? `${t('Xem lại nếu:', 'Revisit if:')} ${rec.revisitConditions.join('; ')}`
                          : ''}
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
                        onClick={() => startEditRecord(rec)}
                      >
                        {t('Sửa', 'Edit')}
                      </button>
                      <button
                        type="button"
                        className="ai-icon-btn"
                        disabled={busyId === rec.id}
                        onClick={() => void handleDelete(rec.id)}
                      >
                        {t('Xóa', 'Delete')}
                      </button>
                    </div>
                  </>
                )}
              </div>
            );
          })
        )}
      </div>
    </div>
  );
}
