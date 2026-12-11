import type { AgentMentionable } from '../../types/domain';

export interface MentionTriggerMatch {
  startIndex: number;
  endIndex: number;
  query: string;
}

export function foldVietnamese(text: string): string {
  return text
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'D')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
}

export function detectMentionTrigger(text: string, caretPos: number): MentionTriggerMatch | null {
  const safeCaret = Math.max(0, Math.min(caretPos, text.length));
  const before = text.slice(0, safeCaret);
  const atIdx = before.lastIndexOf('@');
  if (atIdx < 0) return null;
  if (atIdx > 0 && !/\s/.test(before[atIdx - 1])) return null;
  const query = before.slice(atIdx + 1);
  if (query.length > 40 || /[\n\r[\]]/.test(query)) return null;
  return {
    startIndex: atIdx,
    endIndex: safeCaret,
    query,
  };
}

export function filterMentionables(
  items: AgentMentionable[],
  query: string,
  limit = 8,
): AgentMentionable[] {
  const foldedQuery = foldVietnamese(query);
  if (!foldedQuery) {
    return items.slice(0, limit);
  }
  const tokens = foldedQuery.split(' ').filter(Boolean);
  const scored: Array<{ item: AgentMentionable; rank: number }> = [];

  for (const item of items) {
    const foldedTitle = foldVietnamese(item.title);
    const foldedSub = item.subtitle ? foldVietnamese(item.subtitle) : '';
    const combined = foldedSub ? `${foldedTitle} ${foldedSub}` : foldedTitle;

    if (foldedTitle.startsWith(foldedQuery)) {
      scored.push({ item, rank: 3 });
    } else if (foldedTitle.includes(foldedQuery)) {
      scored.push({ item, rank: 2 });
    } else if (tokens.every((tok) => combined.includes(tok))) {
      scored.push({ item, rank: 1 });
    }
  }

  scored.sort((a, b) => b.rank - a.rank || a.item.title.localeCompare(b.item.title));
  return scored.slice(0, limit).map((s) => s.item);
}

interface MentionPopoverProps {
  items: AgentMentionable[];
  activeIndex: number;
  onSelect: (item: AgentMentionable) => void;
  onHover: (index: number) => void;
  lang: 'vi' | 'en';
}

function entityTypeLabel(type: AgentMentionable['entityType'], lang: 'vi' | 'en'): string {
  if (lang === 'en') {
    if (type === 'goal') return 'Goal';
    if (type === 'project') return 'Project';
    if (type === 'milestone') return 'Milestone';
    return 'Action';
  }
  if (type === 'goal') return 'Mục tiêu';
  if (type === 'project') return 'Dự án';
  if (type === 'milestone') return 'Cột mốc';
  return 'Công việc';
}

export function MentionPopover({
  items,
  activeIndex,
  onSelect,
  onHover,
  lang,
}: MentionPopoverProps) {
  return (
    <div
      className="ai-mention-popover"
      role="listbox"
      aria-label={lang === 'vi' ? 'Gợi ý thực thể' : 'Entity suggestions'}
    >
      {items.length === 0 ? (
        <div className="ai-mention-empty">
          {lang === 'vi' ? 'Không tìm thấy mục phù hợp' : 'No matching items'}
        </div>
      ) : (
        items.map((item, idx) => (
          <button
            key={`${item.entityType}:${item.entityId}`}
            type="button"
            role="option"
            aria-selected={idx === activeIndex}
            className={`ai-mention-item ${idx === activeIndex ? 'ai-mention-item--active' : ''}`}
            onMouseDown={(e) => {
              e.preventDefault();
              onSelect(item);
            }}
            onMouseEnter={() => onHover(idx)}
          >
            <span className={`ai-mention-badge ai-mention-badge--${item.entityType}`}>
              {entityTypeLabel(item.entityType, lang)}
            </span>
            <span className="ai-mention-item__main">
              <strong>{item.title}</strong>
              {item.subtitle ? <small>{item.subtitle}</small> : null}
            </span>
          </button>
        ))
      )}
    </div>
  );
}
