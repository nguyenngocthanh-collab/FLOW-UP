import { useState, type FormEvent } from 'react';
import { Button } from '../../components/ui/Button';
import { useI18n } from '../../lib/i18n';
import './assistant-panel.css';

interface AssistantPanelProps {
  isOpen: boolean;
  onClose: () => void;
  overdueCount: number;
  unscheduledCount: number;
  onLaunchDiscovery: (prompt: string) => void;
  onLaunchSmartSchedule: () => void;
}

export default function AssistantPanel({
  isOpen,
  onClose,
  overdueCount,
  unscheduledCount,
  onLaunchDiscovery,
  onLaunchSmartSchedule,
}: AssistantPanelProps) {
  const { t } = useI18n();
  const [draft, setDraft] = useState('');

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const cleaned = draft.trim();
    if (!cleaned) return;
    setDraft('');
    onClose();
    onLaunchDiscovery(cleaned);
  }

  return (
    <>
      <button
        type="button"
        className={`assistant-backdrop ${isOpen ? 'assistant-backdrop--visible' : ''}`}
        onClick={onClose}
        aria-label={t('Đóng trợ lý nhanh', 'Close quick AI drawer')}
        tabIndex={isOpen ? 0 : -1}
      />

      <aside
        className={`assistant-panel ${isOpen ? 'assistant-panel--open' : ''}`}
        aria-label={t('Hành động AI nhanh FLOW-UP', 'FLOW-UP Quick AI Actions')}
        aria-hidden={!isOpen}
      >
        <header className="assistant-panel__header">
          <div className="assistant-panel__identity">
            <div className="assistant-panel__avatar">✦</div>
            <div>
              <h2>{t('Trợ lý AI nhanh', 'Quick AI Planner')}</h2>
              <span>{t('Lập kế hoạch có cấu trúc · Không chat tốn token', 'Structured planning · Zero chat fluff')}</span>
            </div>
          </div>

          <button
            className="assistant-panel__close"
            onClick={onClose}
            aria-label={t('Đóng bảng', 'Close panel')}
            type="button"
          >
            ×
          </button>
        </header>

        <div className="assistant-panel__conversation" style={{ display: 'grid', gap: 14, alignContent: 'start' }}>
          <div className="panel" style={{ padding: 14 }}>
            <span className="eyebrow">{t('TÌNH TRẠNG LỊCH HIỆN TẠI', 'LIVE SCHEDULE STATUS')}</span>
            <p style={{ margin: '8px 0 12px', fontSize: 12, color: 'var(--ink-secondary)', lineHeight: 1.5 }}>
              {overdueCount > 0 || unscheduledCount > 0
                ? t(
                    `Bạn đang có ${overdueCount} việc quá hạn và ${unscheduledCount} việc chưa có khung giờ. Để động cơ toán học sắp lịch và cân bằng tải giúp bạn.`,
                    `You have ${overdueCount} overdue and ${unscheduledCount} unscheduled action(s). Run the mathematical scheduler to rebalance.`,
                  )
                : t(
                    'Lịch trình hiện khá gọn gàng! Bạn vẫn có thể kiểm tra biểu đồ tải trọng 7 ngày để phòng tránh kiệt sức.',
                    'Your schedule looks clean! Check the 7-day load forecast anytime to stay burnout-free.',
                  )}
            </p>
            <Button
              type="button"
              variant="secondary"
              onClick={() => {
                onClose();
                onLaunchSmartSchedule();
              }}
            >
              ⚡ {t('Mở Lập lịch & Chống quá tải', 'Open Smart Schedule & Burnout Guard')}
            </Button>
          </div>

          <div className="panel" style={{ padding: 14 }}>
            <span className="eyebrow">{t('BIẾN Ý TƯỞNG THÀNH KẾ HOẠCH', 'TURN IDEA INTO PLAN')}</span>
            <p style={{ margin: '8px 0 10px', fontSize: 12, color: 'var(--muted)', lineHeight: 1.5 }}>
              {t(
                'Nhập nhanh điều bạn đang mông lung (mục tiêu lớn, thói quen sức khỏe, hoặc công việc đột xuất) để AI mở bảng hỏi thích ứng.',
                'Enter any fuzzy goal, habit, or task to launch adaptive questions and an editable plan.',
              )}
            </p>
            <form onSubmit={handleSubmit} className="form-stack" style={{ gap: 10 }}>
              <textarea
                rows={3}
                value={draft}
                onChange={(e) => setDraft(e.target.value)}
                placeholder={t(
                  'VD: Chuẩn bị thuyết trình khởi nghiệp 15/12 hoặc chạy bộ 4 buổi/tuần...',
                  'e.g. Launch startup demo before Dec 15 or run 4x/week...',
                )}
                style={{
                  width: '100%',
                  border: '1px solid var(--line-strong)',
                  borderRadius: 9,
                  padding: '10px 11px',
                  background: 'var(--surface-subtle)',
                  color: 'var(--ink)',
                  fontSize: 12,
                }}
              />
              <Button type="submit" disabled={!draft.trim()}>
                ✦ {t('Phân tích & Tạo bảng hỏi', 'Analyze & build questions')}
              </Button>
            </form>
          </div>
        </div>
      </aside>
    </>
  );
}
