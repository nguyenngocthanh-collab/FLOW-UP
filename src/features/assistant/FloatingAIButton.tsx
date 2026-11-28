import './floating-ai-button.css';

interface FloatingAIButtonProps {
  onClick: () => void;
}

export default function FloatingAIButton({
  onClick,
}: FloatingAIButtonProps) {
  return (
    <button
      className="floating-ai-button"
      onClick={onClick}
      aria-label="Open AI Assistant"
      title="AI Assistant"
    >
      ✦
    </button>
  );
}