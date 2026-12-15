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
      className="mx-3 mb-2 flex items-center gap-1.5 rounded-xl border border-line bg-surface py-2 pr-2 pl-3 text-xs shadow-[0_2px_8px_rgba(0,0,0,0.05)]"
    >
      <span>{text}</span>
      <button
        type="button"
        onClick={onStart}
        className="ml-auto rounded-lg bg-brand px-2.5 py-1 text-[11px] font-semibold text-white"
      >
        시작
      </button>
      <button type="button" onClick={onDismiss} className="ml-1.5 text-[11px] text-sub">
        닫기
      </button>
    </aside>
  );
}
