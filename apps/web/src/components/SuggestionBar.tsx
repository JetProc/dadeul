export interface SuggestionBarProps {
  text: string;
  onStart: () => void;
  onDismiss: () => void;
}

/** A suggestion above the input. The AIs never start on their own; the user taps 시작. */
export function SuggestionBar({ text, onStart, onDismiss }: SuggestionBarProps) {
  return (
    <aside
      aria-label="제안"
      className="felt-surface mx-4 mb-2 flex items-center gap-2 rounded-card border border-ai-line py-1 pr-1 pl-4 text-sm shadow-soft"
    >
      <span className="min-w-0 flex-1">{text}</span>
      <button
        type="button"
        onClick={onStart}
        className="felt-brand felt-press min-h-11 shrink-0 rounded-md bg-brand px-3 text-meta font-semibold text-on-brand hover:bg-brand-ink"
      >
        시작
      </button>
      <button
        type="button"
        onClick={onDismiss}
        className="felt-control felt-press min-h-11 min-w-11 shrink-0 px-2 text-meta text-sub-chip"
      >
        닫기
      </button>
    </aside>
  );
}
