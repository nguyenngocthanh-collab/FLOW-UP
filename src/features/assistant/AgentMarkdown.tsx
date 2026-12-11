import type { ReactNode } from 'react';

interface AgentMarkdownProps {
  text: string;
}

function renderInline(text: string, keyPrefix: string): ReactNode[] {
  const nodes: ReactNode[] = [];
  // Matches: `code` | [label](https://...) | **bold** | __bold__ | *italic*
  const pattern =
    /(`[^`\n]+`)|(\[([^\]\n]+)\]\((https?:\/\/[^\s)]+)\))|(\*\*([^*\n]+)\*\*)|(__([^_\n]+)__)|(\*([^*\n]+)\*)/g;

  let lastIndex = 0;
  let match: RegExpExecArray | null;
  let idx = 0;

  while ((match = pattern.exec(text)) !== null) {
    if (match.index > lastIndex) {
      nodes.push(text.slice(lastIndex, match.index));
    }

    const key = `${keyPrefix}-i-${idx++}`;
    if (match[1]) {
      nodes.push(
        <code key={key} className="ai-md__code">
          {match[1].slice(1, -1)}
        </code>,
      );
    } else if (match[2]) {
      nodes.push(
        <a
          key={key}
          href={match[4]}
          target="_blank"
          rel="noreferrer"
          className="ai-md__link"
        >
          {match[3]}
        </a>,
      );
    } else if (match[5]) {
      nodes.push(<strong key={key}>{renderInline(match[6], key)}</strong>);
    } else if (match[7]) {
      nodes.push(<strong key={key}>{renderInline(match[8], key)}</strong>);
    } else if (match[9]) {
      nodes.push(<em key={key}>{renderInline(match[10], key)}</em>);
    }

    lastIndex = pattern.lastIndex;
  }

  if (lastIndex < text.length) {
    nodes.push(text.slice(lastIndex));
  }

  return nodes;
}

interface ListItemNode {
  indent: number;
  ordered: boolean;
  text: string;
  children: ListItemNode[];
}

function renderListItems(items: ListItemNode[], keyPrefix: string): ReactNode {
  if (!items.length) return null;
  const Tag = items[0].ordered ? 'ol' : 'ul';
  return (
    <Tag className={Tag === 'ol' ? 'ai-md__ol' : 'ai-md__ul'}>
      {items.map((item, idx) => {
        const key = `${keyPrefix}-${idx}`;
        return (
          <li key={key}>
            <span>{renderInline(item.text, key)}</span>
            {item.children.length > 0 && renderListItems(item.children, `${key}-c`)}
          </li>
        );
      })}
    </Tag>
  );
}

function parseListBlock(lines: string[], startIndex: number): { node: ReactNode; nextIndex: number } {
  const roots: ListItemNode[] = [];
  const stack: ListItemNode[] = [];
  let i = startIndex;

  while (i < lines.length) {
    const raw = lines[i];
    const match = raw.match(/^(\s*)(?:([-*•])|(\d+)\.)\s+(.*)$/);
    if (!match) break;

    const indent = match[1].replace(/\t/g, '  ').length;
    const ordered = Boolean(match[3]);
    const item: ListItemNode = { indent, ordered, text: match[4].trim(), children: [] };

    while (stack.length > 0 && stack[stack.length - 1].indent >= indent) {
      stack.pop();
    }

    if (stack.length === 0) {
      roots.push(item);
    } else {
      stack[stack.length - 1].children.push(item);
    }
    stack.push(item);
    i++;
  }

  return {
    node: <div key={`list-${startIndex}`} className="ai-md__list-wrap">{renderListItems(roots, `l-${startIndex}`)}</div>,
    nextIndex: i,
  };
}

export function AgentMarkdown({ text }: AgentMarkdownProps) {
  const lines = text.replace(/\r\n/g, '\n').split('\n');
  const blocks: ReactNode[] = [];
  let i = 0;

  while (i < lines.length) {
    const line = lines[i];
    const trimmed = line.trim();

    if (!trimmed) {
      i++;
      continue;
    }

    // Fenced code block
    if (trimmed.startsWith('```')) {
      const codeLines: string[] = [];
      const startIdx = i;
      i++;
      while (i < lines.length && !lines[i].trim().startsWith('```')) {
        codeLines.push(lines[i]);
        i++;
      }
      if (i < lines.length) i++;
      blocks.push(
        <pre key={`pre-${startIdx}`} className="ai-md__pre">
          <code>{codeLines.join('\n')}</code>
        </pre>,
      );
      continue;
    }

    // Horizontal rule
    if (/^(-{3,}|\*{3,}|_{3,})$/.test(trimmed)) {
      blocks.push(<hr key={`hr-${i}`} className="ai-md__hr" />);
      i++;
      continue;
    }

    // Headings (# .. ####)
    const headingMatch = trimmed.match(/^(#{1,4})\s+(.+)$/);
    if (headingMatch) {
      const level = headingMatch[1].length;
      const content = renderInline(headingMatch[2].trim(), `h-${i}`);
      if (level === 1) blocks.push(<h2 key={`h-${i}`} className="ai-md__h1">{content}</h2>);
      else if (level === 2) blocks.push(<h3 key={`h-${i}`} className="ai-md__h2">{content}</h3>);
      else blocks.push(<h4 key={`h-${i}`} className="ai-md__h3">{content}</h4>);
      i++;
      continue;
    }

    // Unordered or ordered list (with nesting)
    if (/^\s*(?:[-*•]|\d+\.)\s+/.test(line)) {
      const { node, nextIndex } = parseListBlock(lines, i);
      blocks.push(node);
      i = nextIndex;
      continue;
    }

    // Paragraph (collect consecutive non-special lines)
    const paraLines: string[] = [];
    const startIdx = i;
    while (i < lines.length) {
      const cur = lines[i];
      const curTrim = cur.trim();
      if (
        !curTrim ||
        curTrim.startsWith('```') ||
        /^(-{3,}|\*{3,}|_{3,})$/.test(curTrim) ||
        /^#{1,4}\s+/.test(curTrim) ||
        /^\s*(?:[-*•]|\d+\.)\s+/.test(cur)
      ) {
        break;
      }
      paraLines.push(curTrim);
      i++;
    }

    blocks.push(
      <p key={`p-${startIdx}`} className="ai-md__p">
        {paraLines.map((pl, idx) => (
          <span key={`pl-${startIdx}-${idx}`}>
            {idx > 0 && <br />}
            {renderInline(pl, `p-${startIdx}-${idx}`)}
          </span>
        ))}
      </p>,
    );
  }

  return <div className="ai-md">{blocks}</div>;
}
