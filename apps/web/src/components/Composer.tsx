import { MESSAGE_MAX_LENGTH } from '@dadeul/room-protocol';
import { type FormEvent, Fragment, useId, useRef, useState } from 'react';
import type { Member } from '../api';
import { Icon } from './Icon';
import { MentionPicker, navigate, type Target } from './MentionPicker';

export interface ComposerProps {
  /** Called with the trimmed text, 1 to 2,000 characters. The parent clears the field once stored. */
  sentCount?: number;
  onAdd?: () => void;
  expanded?: boolean;
  members?: Member[];
  onSend: (text: string, targets?: Target[], plain?: string) => void;
  /** Blocks sending (e.g. offline or leaving); typing a draft still works. */
  disabled?: boolean;
  /** A send is in flight: the field is read-only and submitting again does nothing. */
  sending?: boolean;
  /** Personal AI connection is closed: reading is possible but typing/sending is not. */
  readOnly?: boolean;
  value?: string;
  onChange?: (value: string) => void;
  /** Result of the last send, read out to screen readers. */
  error?: string | null;
}

const tooLong = `${MESSAGE_MAX_LENGTH.toLocaleString('ko-KR')}자까지 보낼 수 있어요. 줄여서 다시 보내 주세요.`;

function ChipLabel({
  chip,
  onRemove,
  disabled,
}: {
  chip: Target;
  onRemove: () => void;
  disabled: boolean;
}) {
  const person = chip.kind === 'person';
  return (
    <span
      data-tone={person ? 'brand' : 'ai'}
      className={`felt-chip inline-flex min-h-8 max-w-full items-center gap-1 border px-2 py-1 text-meta font-semibold ${
        person
          ? 'felt-pill rounded-full border-brand bg-brand-soft text-brand-ink'
          : 'felt-ai rounded-card border-ai-line bg-ai-surface text-ink'
      }`}
    >
      {!person && (
        <span
          data-tone="ai"
          className="felt-chip rounded-chip border border-ai-line px-1 py-0.5 text-meta leading-none font-medium text-ink"
        >
          AI
        </span>
      )}
      <span className="truncate">@{chip.label}</span>
      <button
        type="button"
        disabled={disabled}
        aria-label={`${person ? '사람 ' : 'AI '}${chip.label} 멘션 삭제`}
        className="grid size-11 shrink-0 place-items-center rounded-full hover:bg-fill disabled:opacity-50"
        onClick={onRemove}
      >
        <Icon name="close" size={12} strokeWidth={2.5} />
      </button>
    </span>
  );
}

/** The visible send button and Enter share the same submit handler. */
export function Composer({
  sentCount = 0,
  onAdd,
  expanded,
  members = [],
  onSend,
  disabled = false,
  sending = false,
  readOnly = false,
  value,
  onChange,
  error,
}: ComposerProps) {
  const [ownValue, setOwnValue] = useState('');
  const [lengthError, setLengthError] = useState(false);
  const errorId = useId();
  const readOnlyId = useId();
  const text = value ?? ownValue;
  const setText = onChange ?? setOwnValue;

  const input = useRef<HTMLInputElement>(null);
  const [caret, setCaret] = useState(0);
  const [chips, setChips] = useState<(Target & { before: string; uid: number })[]>([]);
  const nextChipUid = useRef(0);
  const [sheet, open] = useState(false),
    [dismissed, dismiss] = useState(false);
  const [cleared, setCleared] = useState(sentCount);
  if (cleared !== sentCount) {
    setCleared(sentCount);
    setChips([]);
    setCaret(0);
    dismiss(false);
  }
  const trigger = useRef<HTMLButtonElement>(null);
  const token = dismissed ? null : /(?:^|\s)@([^@\n]*)$/u.exec(text.slice(0, caret));
  const query = token?.[1] ?? '';
  const close = () => {
    open(false);
    dismiss(true);
    requestAnimationFrame(() => (sheet ? trigger : input).current?.focus());
  };
  const choose = (target: Target) => {
    const pos = token && !sheet ? caret - query.length - 1 : caret;
    setChips((prev) => [
      ...prev,
      { ...target, before: text.slice(0, pos), uid: ++nextChipUid.current },
    ]);
    setText(text.slice(caret));
    setCaret(0);
    open(false);
    dismiss(true);
    requestAnimationFrame(() => {
      input.current?.focus();
      input.current?.setSelectionRange(0, 0);
    });
  };
  function remove(index: number) {
    const chip = chips[index];
    if (!chip) return;
    if (index === chips.length - 1) {
      setText(chip.before + text);
      setCaret(chip.before.length);
      requestAnimationFrame(() => {
        input.current?.focus();
        input.current?.setSelectionRange(chip.before.length, chip.before.length);
      });
    }
    setChips(
      chips
        .map((c, j) => (j === index + 1 ? { ...c, before: chip.before + c.before } : c))
        .filter((c) => c !== chip),
    );
  }
  const mixedAll =
    chips.some((c) => c.kind === 'all') &&
    chips.some((c) => c.kind === 'person' || c.kind === 'ai');
  const composed = [...chips.flatMap((c) => [c.before.trim(), `@${c.label}`]), text.trim()]
    .filter(Boolean)
    .join(' ');
  const plain = [...chips.map((c) => c.before), text].join(' ');
  const sendDraft = () => {
    if (disabled || sending || readOnly) return;
    const trimmed = composed;
    if (!trimmed) return;
    if (trimmed.length > MESSAGE_MAX_LENGTH) {
      setLengthError(true);
      return;
    }
    setLengthError(false);
    if (chips.length) onSend(trimmed, chips, plain);
    else onSend(trimmed);
  };
  const submit = (event: FormEvent) => {
    event.preventDefault();
    sendDraft();
  };

  const message = lengthError ? tooLong : (error ?? null);
  const footer = (
    <div className="room-composer-card felt-control felt-card mt-1 shrink-0 rounded-card border border-ai-line px-2 py-1 focus-within:ring-2 focus-within:ring-brand-ink">
      {chips.length ? (
        <div className="flex flex-wrap items-center gap-1 px-1 pt-1">
          {chips.map((chip, index) => (
            <ChipLabel
              key={chip.uid}
              chip={chip}
              disabled={sending || readOnly}
              onRemove={() => remove(index)}
            />
          ))}
        </div>
      ) : null}
      <div className="flex items-center gap-1 px-1">
        <label className="min-w-0 flex-1">
          <span className="sr-only">멘션 메시지 입력</span>
          <input
            aria-label="멘션 메시지 입력"
            type="text"
            placeholder="부탁할 내용을 적어 주세요"
            enterKeyHint="send"
            value={text}
            readOnly={sending || readOnly}
            onChange={(e) => {
              if (readOnly) return;
              dismiss(false);
              setText(e.target.value);
            }}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.nativeEvent.isComposing) {
                e.preventDefault();
                sendDraft();
              }
            }}
            className="min-h-11 w-full min-w-0 border-0 bg-transparent px-1 py-2 text-base text-ink outline-none placeholder:text-sub-chip"
          />
        </label>
        <button
          type="button"
          aria-label={sending ? '보내는 중' : '보내기'}
          disabled={disabled || sending || readOnly || !composed}
          onClick={sendDraft}
          className="felt-brand felt-press grid size-11 shrink-0 place-items-center rounded-full bg-brand text-on-brand disabled:bg-fill disabled:text-sub-chip"
        >
          <Icon name="send" size={20} strokeWidth={2.2} />
        </button>
      </div>
    </div>
  );

  return (
    <form
      onSubmit={submit}
      aria-busy={sending}
      className="room-composer felt-strip felt-bottom-bar relative shrink-0 border-t border-line px-3 pt-2 pb-[max(env(safe-area-inset-bottom),10px)]"
    >
      <p id={errorId} role="alert" className="empty:hidden mb-2 text-meta text-brand-ink">
        {message}
      </p>
      {readOnly ? (
        <p id={readOnlyId} role="status" className="mb-2 text-meta text-sub-chip">
          AI를 다시 연결하면 새 메시지를 보낼 수 있어요.
        </p>
      ) : null}
      {mixedAll ? (
        <p role="status" className="mb-2 text-meta text-sub">
          전체 호출 한 번으로 처리돼요.
        </p>
      ) : null}
      {(sheet || token) && !sending && !readOnly && (
        <MentionPicker
          query={sheet ? null : query}
          members={members}
          selected={chips}
          choose={choose}
          close={close}
          footer={sheet ? footer : undefined}
        />
      )}
      <div className="room-composer-card felt-control felt-card flex flex-col gap-1 rounded-card border border-ai-line p-2">
        {chips.length ? (
          <div className="flex flex-wrap items-center gap-1 px-1 pb-1">
            {chips.map((chip, index) => (
              <Fragment key={chip.kind + chip.id}>
                {chip.before && (
                  <input
                    aria-label={`멘션 앞 내용 ${index + 1}`}
                    className="min-h-11 min-w-0 max-w-full bg-transparent px-1 text-base"
                    style={{ width: `${chip.before.length + 1}em` }}
                    value={chip.before}
                    readOnly={sending || readOnly}
                    onChange={(e) =>
                      setChips(
                        chips.map((c) => (c === chip ? { ...c, before: e.target.value } : c)),
                      )
                    }
                  />
                )}
                <ChipLabel
                  chip={chip}
                  disabled={sending || readOnly}
                  onRemove={() => remove(index)}
                />
              </Fragment>
            ))}
          </div>
        ) : null}
        <div className="flex items-center gap-1">
          {onAdd && (
            <button
              type="button"
              aria-label="약속 잡기"
              aria-expanded={expanded}
              disabled={readOnly}
              onClick={onAdd}
              className="felt-control felt-inner-control felt-round felt-press grid size-11 shrink-0 place-items-center rounded-full text-ink disabled:opacity-50"
            >
              <Icon name="plus" size={20} />
            </button>
          )}
          <div className="felt-input flex min-h-11 min-w-0 flex-1 items-center gap-1 rounded-full px-1">
            <button
              type="button"
              ref={trigger}
              aria-label="멘션"
              aria-haspopup="dialog"
              className="felt-control felt-inner-control felt-round felt-press flex size-11 shrink-0 items-center justify-center rounded-full text-base font-semibold text-brand disabled:opacity-50"
              disabled={sending || readOnly}
              onClick={() => open(true)}
            >
              @
            </button>
            <input
              ref={input}
              onKeyDown={(e) => {
                if (sending || readOnly || e.nativeEvent.isComposing) return;
                if (
                  e.key === 'Backspace' &&
                  e.currentTarget.selectionStart === 0 &&
                  e.currentTarget.selectionEnd === 0 &&
                  chips.length
                ) {
                  e.preventDefault();
                  remove(chips.length - 1);
                }
                if (token) {
                  navigate(e, e.currentTarget.form);
                  if (e.key === 'Escape') {
                    e.preventDefault();
                    close();
                  }
                }
              }}
              onSelect={(e) => setCaret(e.currentTarget.selectionStart ?? 0)}
              aria-label="메시지 입력"
              aria-describedby={readOnly ? readOnlyId : message ? errorId : undefined}
              aria-invalid={lengthError || undefined}
              placeholder="메시지 입력"
              value={text}
              readOnly={sending || readOnly}
              onChange={(e) => {
                if (readOnly) return;
                dismiss(false);
                setCaret(e.target.selectionStart ?? 0);
                setText(e.target.value);
                if (lengthError && e.target.value.trim().length <= MESSAGE_MAX_LENGTH) {
                  setLengthError(false);
                }
              }}
              enterKeyHint="send"
              className="min-h-11 w-0 min-w-[72px] flex-1 bg-transparent px-2 py-2 text-base text-ink outline-none placeholder:text-sub-chip"
            />
          </div>
          <button
            aria-label={sending ? '보내는 중' : '보내기'}
            aria-describedby={readOnly ? readOnlyId : undefined}
            type="submit"
            disabled={disabled || sending || readOnly || !composed}
            className="felt-brand felt-press grid size-11 shrink-0 place-items-center rounded-full bg-brand text-on-brand disabled:bg-fill disabled:text-sub-chip"
          >
            <Icon name="send" size={20} strokeWidth={2.2} />
          </button>
        </div>
      </div>
    </form>
  );
}
