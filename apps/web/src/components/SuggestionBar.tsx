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
      className="mx-4 mb-2 flex items-center gap-2 rounded-xl border border-line bg-surface py-1 pr-1 pl-4 text-sm shadow-soft"
    >
      <span className="min-w-0 flex-1">{text}</span>
      <button
        type="button"
        onClick={onStart}
        className="min-h-11 shrink-0 rounded-lg bg-brand px-3 text-meta font-semibold text-on-brand"
      >
        시작
      </button>
      <button
        type="button"
        onClick={onDismiss}
        className="min-h-11 min-w-11 shrink-0 px-2 text-meta text-sub"
      >
        닫기
      </button>
    </aside>
  );
}
