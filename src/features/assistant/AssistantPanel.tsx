
import { useEffect, useRef, useState, type FormEvent } from 'react';
import './assistant-panel.css';

interface AssistantPanelProps {
  isOpen: boolean;
  onClose: () => void;
}

interface Message {
  id: number;
  role: 'assistant' | 'user';
  content: string;
}

export default function AssistantPanel({
  isOpen,
  onClose,
}: AssistantPanelProps) {
  const [input, setInput] = useState('');
  const [messages, setMessages] = useState<Message[]>([
    {
      id: 1,
      role: 'assistant',
      content:
        'Xin chào! Tôi là FLOW-UP AI. Bạn muốn lập kế hoạch hay phát triển mục tiêu nào hôm nay?',
    },
  ]);

  const messagesEndRef = useRef<HTMLDivElement>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    if (isOpen) {
      messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
    }
  }, [messages, isOpen]);

  useEffect(() => {
    const textarea = textareaRef.current;
    if (!textarea) return;

    textarea.style.height = 'auto';

    const maxHeight = 120;
    textarea.style.height = `${Math.min(textarea.scrollHeight, maxHeight)}px`;
    textarea.style.overflowY =
      textarea.scrollHeight > maxHeight ? 'auto' : 'hidden';
  }, [input]);

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();

    const content = input.trim();
    if (!content) return;

    setMessages((current) => [
      ...current,
      {
        id: Date.now(),
        role: 'user',
        content,
      },
    ]);

    setInput('');
  }

  return (
    <>
      <button
        className={`assistant-backdrop ${isOpen ? 'assistant-backdrop--visible' : ''}`}
        onClick={onClose}
        aria-label="Close AI assistant"
        tabIndex={isOpen ? 0 : -1}
      />

      <aside
        className={`assistant-panel ${isOpen ? 'assistant-panel--open' : ''}`}
        aria-label="FLOW-UP AI Assistant"
        aria-hidden={!isOpen}
      >
        <header className="assistant-panel__header">
          <div className="assistant-panel__identity">
            <div className="assistant-panel__avatar">✦</div>

            <div>
              <h2>FLOW-UP AI</h2>
              <span>Goal planning assistant</span>
            </div>
          </div>

          <button
            className="assistant-panel__close"
            onClick={onClose}
            aria-label="Close panel"
            type="button"
          >
            ×
          </button>
        </header>

        <div className="assistant-panel__conversation">
          <div className="assistant-panel__date">TODAY</div>

          {messages.map((message) => (
            <div
              key={message.id}
              className={`assistant-message assistant-message--${message.role}`}
            >
              {message.role === 'assistant' && (
                <div className="assistant-message__avatar">✦</div>
              )}

              <div className="assistant-message__content">
                {message.content}
              </div>
            </div>
          ))}

          <div ref={messagesEndRef} />
        </div>

        <form
          className="assistant-panel__composer"
          onSubmit={handleSubmit}
        >
          <div className="assistant-panel__input-box">
            <textarea
              ref={textareaRef}
              value={input}
              onChange={(event) => setInput(event.target.value)}
              placeholder="Nhập tin nhắn..."
              rows={1}
              aria-label="Message"
              onKeyDown={(event) => {
                if (event.key === 'Enter' && !event.shiftKey) {
                  event.preventDefault();
                  event.currentTarget.form?.requestSubmit();
                }
              }}
            />

            <button
              type="button"
              className="assistant-panel__mic"
              disabled
              title="Voice input coming soon"
              aria-label="Voice input coming soon"
            >
              <span>♩</span>
            </button>
          </div>

          <button
            type="submit"
            className="assistant-panel__send"
            disabled={!input.trim()}
            aria-label="Send message"
          >
            ↑
          </button>
        </form>
      </aside>
    </>
  );
}
