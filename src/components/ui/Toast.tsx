import type { Notice } from '../../hooks/useNotice';

export function Toast({
  notice,
  onDismiss,
}: {
  notice: Notice;
  onDismiss?: () => void;
}) {
  if (!notice) return null;

  return (
    <div className={`toast toast--${notice.kind}`} role="status">
      {notice.text}
      {onDismiss && (
        <button aria-label="Dismiss notification" onClick={onDismiss}>
          ×
        </button>
      )}
    </div>
  );
}
