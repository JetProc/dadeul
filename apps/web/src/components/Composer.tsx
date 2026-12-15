import { type FormEvent, useState } from 'react';

export interface ComposerProps {
  onSend: (text: string) => void;
  disabled?: boolean;
  /** Text to put in the field, e.g. "@다들 " after the user taps a suggestion. */
  value?: string;
  onChange?: (value: string) => void;
}

/** Message input row: attach button, rounded field; Enter sends. */
export function Composer({ onSend, disabled = false, value, onChange }: ComposerProps) {
  const [ownValue, setOwnValue] = useState('');
  const text = value ?? ownValue;
  const setText = onChange ?? setOwnValue;

  const submit = (event: FormEvent) => {
    event.preventDefault();
    const trimmed = text.trim();
    if (!trimmed || disabled) return;
    onSend(trimmed);
    setText('');
  };

  return (
    <form
      onSubmit={submit}
      className="flex items-center gap-2 border-t border-line bg-surface px-3 pt-2 pb-[max(env(safe-area-inset-bottom),16px)]"
    >
      <button
        type="button"
        aria-label="첨부"
        disabled
        className="relative size-7 flex-none rounded-full bg-fill before:absolute before:top-1/2 before:left-1/2 before:h-0.5 before:w-3 before:-translate-1/2 before:bg-sub after:absolute after:top-1/2 after:left-1/2 after:h-3 after:w-0.5 after:-translate-1/2 after:bg-sub"
      />
      <input
        aria-label="메시지 입력"
        placeholder="메시지 입력"
        value={text}
        onChange={(e) => setText(e.target.value)}
        enterKeyHint="send"
        className="min-w-0 flex-1 rounded-2xl bg-fill px-3 py-[5px] text-base text-ink outline-none placeholder:text-sub focus-visible:ring-2 focus-visible:ring-brand/40"
      />
      <button type="submit" className="sr-only">
        보내기
      </button>
    </form>
  );
}
