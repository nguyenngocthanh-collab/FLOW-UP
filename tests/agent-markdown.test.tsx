import { cleanup, render } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { AgentMarkdown } from '../src/features/assistant/AgentMarkdown';

afterEach(() => {
  cleanup();
});

const SAMPLE_RESPONSE = `**Tổng quan tải tuần này (11/12 – 17/12/2026): An toàn, mức tải thấp (Burnout score: 5/100).**

Bạn đang có nhiều dư địa trống so với năng lực làm việc tiêu chuẩn (360 phút/ngày). Tuy nhiên, có **1 việc khẩn cấp bị quá hạn** và **3 việc chưa được xếp lịch cụ thể**.

---

### 1. Phân bổ tải chi tiết theo ngày

* **Hôm nay (Thứ 6, 11/12):** Đã xếp lịch **120 phút** (33% công suất).
  * \`09:00 - 10:00\`: *Hoàn thiện slide trình bày bài toán & điểm khác biệt AI* [URGENT]
  * \`15:00 - 15:30\`: *Họp nhanh với Mentor góp ý bản Demo* [HIGH]
* **Thứ 7 (12/12):** Đã xếp lịch **45 phút** (13% công suất).

---

### 2. Điểm cần xử lý ngay

1. **Việc quá hạn (Cần giải quyết trước):**
   * *Gửi email xác nhận lịch đăng ký gian hàng trưng bày* (Ước tính: 20p, URGENT, hạn cũ: 10/12).
2. **Việc có hạn chót nhưng chưa chốt giờ trên lịch:**
   * *Tập duyệt Q&A 10 câu hỏi phản biện từ Hội đồng* (50p, HIGH, hạn 13/12).`;

describe('AgentMarkdown', () => {
  it('renders headings, bold, italic, inline code, dividers, and nested lists without raw markdown tokens', () => {
    const { container } = render(<AgentMarkdown text={SAMPLE_RESPONSE} />);

    // Headings (### -> h4)
    const headings = Array.from(container.querySelectorAll('h4')).map((el) => el.textContent);
    expect(headings).toEqual([
      '1. Phân bổ tải chi tiết theo ngày',
      '2. Điểm cần xử lý ngay',
    ]);

    // Horizontal rules (--- -> hr)
    expect(container.querySelectorAll('hr').length).toBe(2);

    // Bold (**...** -> strong)
    const strongTexts = Array.from(container.querySelectorAll('strong')).map((el) => el.textContent);
    expect(strongTexts).toContain(
      'Tổng quan tải tuần này (11/12 – 17/12/2026): An toàn, mức tải thấp (Burnout score: 5/100).',
    );
    expect(strongTexts).toContain('1 việc khẩn cấp bị quá hạn');
    expect(strongTexts).toContain('120 phút');

    // Inline code (`...` -> code)
    const codeTexts = Array.from(container.querySelectorAll('code')).map((el) => el.textContent);
    expect(codeTexts).toEqual(['09:00 - 10:00', '15:00 - 15:30']);

    // Italic (*...* -> em)
    const emTexts = Array.from(container.querySelectorAll('em')).map((el) => el.textContent);
    expect(emTexts).toContain('Hoàn thiện slide trình bày bài toán & điểm khác biệt AI');
    expect(emTexts).toContain('Gửi email xác nhận lịch đăng ký gian hàng trưng bày');

    // Nested lists: ul inside ul and ul inside ol
    expect(container.querySelectorAll('ul ul').length).toBeGreaterThanOrEqual(1);
    expect(container.querySelectorAll('ol ul').length).toBeGreaterThanOrEqual(1);

    // No raw markdown markers left in visible text
    const text = container.textContent ?? '';
    expect(text).not.toContain('###');
    expect(text).not.toContain('**');
    expect(text).not.toContain('---');
    expect(text).not.toContain('`09:00');
  });

  it('renders safe external links and fenced code blocks', () => {
    const md = `Xem [tài liệu](https://example.com/docs) và:\n\`\`\`\nconst x = 1;\n\`\`\``;
    const { container } = render(<AgentMarkdown text={md} />);

    const link = container.querySelector('a');
    expect(link?.getAttribute('href')).toBe('https://example.com/docs');
    expect(link?.getAttribute('rel')).toBe('noreferrer');
    expect(container.querySelector('pre code')?.textContent).toBe('const x = 1;');
  });
});
