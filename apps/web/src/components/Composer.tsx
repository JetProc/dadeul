import { MESSAGE_MAX_LENGTH } from '@dadeul/room-protocol';
import { AtSign } from 'lucide-react';
import {
  type FormEvent,
  Fragment,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
} from 'react';
import type { Member } from '../api';
import { Icon } from './Icon';
import { MentionPicker, mentionOnEnter, navigate, type Target } from './MentionPicker';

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
  /** Called whenever mention chips are added or cleared. */
  onChipsChange?: (hasChips: boolean) => void;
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
      data-tone={person ? 'person' : 'ai'}
      className={`felt-chip inline-flex h-8 max-w-full items-center gap-1.5 rounded-full border text-sm font-semibold ${
        person
          ? 'border-brand/35 bg-brand-soft pl-3 pr-1 text-brand-ink'
          : 'border-ai-line/80 bg-ai-surface pl-2 pr-1 text-ink'
      }`}
    >
      {!person && (
        <span className="inline-flex shrink-0 items-center rounded-full border border-ai-line/60 bg-surface px-1.5 py-0.5 text-[11px] leading-none font-semibold text-sub">
          AI
        </span>
      )}
      <span className="truncate">@{chip.label}</span>
      <button
        type="button"
        disabled={disabled}
        aria-label={`${person ? '사람 ' : 'AI '}${chip.label} 멘션 삭제`}
        className="-my-1.5 -mr-1.5 grid size-11 shrink-0 place-items-center rounded-full opacity-70 hover:opacity-100 disabled:opacity-40"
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
  onChipsChange,
  error,
}: ComposerProps) {
  const [ownValue, setOwnValue] = useState('');
  const [lengthError, setLengthError] = useState(false);
  const errorId = useId();
  const readOnlyId = useId();
  const text = value ?? ownValue;
  const setText = onChange ?? setOwnValue;

  const input = useRef<HTMLTextAreaElement>(null);
  const [caret, setCaret] = useState(0);
  const [chips, setChips] = useState<(Target & { before: string; uid: number })[]>([]);
  const nextChipUid = useRef(0);
  const nextCaret = useRef<number | null>(null);
  const [sheet, open] = useState(false),
    [dismissed, dismiss] = useState(false);
  const [unclear, setUnclear] = useState(false);
  const [cleared, setCleared] = useState(sentCount);
  if (cleared !== sentCount) {
    setCleared(sentCount);
    setChips([]);
    setCaret(0);
    dismiss(false);
  }
  useEffect(() => {
    onChipsChange?.(chips.length > 0);
  }, [chips.length, onChipsChange]);
  const trigger = useRef<HTMLButtonElement>(null);
  const openedByKeyboard = useRef(false);
  const token = dismissed ? null : /(?:^|\s)@([^@\n]*)$/u.exec(text.slice(0, caret));
  const query = token?.[1] ?? '';
  const close = () => {
    const restoreTrigger = sheet && openedByKeyboard.current;
    openedByKeyboard.current = false;
    open(false);
    dismiss(true);
    if (!sheet) requestAnimationFrame(() => input.current?.focus());
    else if (restoreTrigger) requestAnimationFrame(() => trigger.current?.focus());
  };
  const choose = (target: Target) => {
    setUnclear(false);
    const pos = token && !sheet ? caret - query.length - 1 : caret;
    setChips((prev) => [
      ...prev,
      { ...target, before: text.slice(0, pos), uid: ++nextChipUid.current },
    ]);
    const rest = text.slice(caret);
    setText(rest);
    setCaret(0);
    open(false);
    dismiss(true);
    moveCaret(0);
  };
  /**
   * Put the caret at `at` as soon as the new text is rendered. Waiting for the next frame would let
   * a letter typed in between land in the wrong place and save the message out of order. The frame
   * only returns focus, for when the closing sheet still held it.
   */
  function moveCaret(at: number) {
    nextCaret.current = at;
    requestAnimationFrame(() => input.current?.focus());
  }
  useLayoutEffect(() => {
    const at = nextCaret.current;
    if (at === null) return;
    nextCaret.current = null;
    input.current?.focus();
    input.current?.setSelectionRange(at, at);
  });
  function remove(index: number) {
    const chip = chips[index];
    if (!chip) return;
    if (index === chips.length - 1) {
      setText(chip.before + text);
      setCaret(chip.before.length);
      moveCaret(chip.before.length);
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
  const canSend = Boolean(composed) && (chips.length > 0 || composed !== '@');
  const plain = [...chips.map((c) => c.before), text].join(' ');
  const sendDraft = () => {
    if (disabled || sending || readOnly || !canSend) return;
    const trimmed = composed;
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

  return (
    <form
      onSubmit={submit}
      aria-busy={sending}
      className={`room-composer relative shrink-0 ${onAdd ? 'pl-1 pr-3' : 'px-3'} pt-2 pb-[max(env(safe-area-inset-bottom),8px)]`}
    >
      <p id={errorId} role="alert" className="empty:hidden mb-2 text-footnote text-brand-ink">
        {message}
      </p>
      {readOnly ? (
        <p id={readOnlyId} role="status" className="mb-2 text-footnote text-sub-chip">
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
          unclear={!sheet && unclear}
        />
      )}
      <div className="flex min-w-0 flex-col gap-1">
        {chips.length ? (
          <div className="flex max-h-[20dvh] flex-wrap items-center gap-1.5 overflow-y-auto px-1 pb-1.5">
            {chips.map((chip, index) => (
              <Fragment key={chip.kind + chip.id}>
                {chip.before && (
                  <input
                    aria-label={`멘션 앞 내용 ${index + 1}`}
                    className="min-h-12 min-w-0 max-w-full bg-transparent px-1 text-base"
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
        <div className="flex items-end">
          {onAdd && (
            <button
              type="button"
              aria-label="약속 잡기"
              aria-haspopup="dialog"
              aria-expanded={expanded}
              disabled={readOnly}
              onClick={onAdd}
              className="felt-press grid size-12 shrink-0 place-items-center rounded-full text-sub hover:bg-fill disabled:opacity-50 aria-expanded:bg-brand-soft aria-expanded:text-brand-ink"
            >
              <Icon name="plus" size={24} />
            </button>
          )}
          <div className="room-message-field flex min-w-0 flex-1 items-end rounded-[24px] bg-fill pl-4 has-[textarea:focus]:ring-1 has-[textarea:focus]:ring-brand">
            <textarea
              rows={1}
              ref={input}
              onKeyDown={(e) => {
                if (sending || readOnly || e.nativeEvent.isComposing || e.keyCode === 229) return;
                if (e.key === 'Enter' && !e.shiftKey) {
                  e.preventDefault();
                  // A held Enter must not pick a mention and then send the message.
                  if (e.repeat) return;
                  // While the list shows a match, Enter picks it rather than sending a half
                  // typed name such as "@QA 다" as plain text (N2).
                  const match = token ? mentionOnEnter(members, chips, query) : null;
                  if (match === 'unclear') setUnclear(true);
                  else if (match) choose(match);
                  else sendDraft();
                  return;
                }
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
                setUnclear(false);
                setCaret(e.target.selectionStart ?? 0);
                setText(e.target.value);
                if (lengthError && e.target.value.trim().length <= MESSAGE_MAX_LENGTH) {
                  setLengthError(false);
                }
              }}
              enterKeyHint="send"
              className="max-h-[144px] min-h-12 min-w-0 flex-1 resize-none bg-transparent py-3 text-base leading-6 text-ink outline-none placeholder:text-sub-chip [field-sizing:content]"
            />
            <button
              type="button"
              ref={trigger}
              aria-label="멘션"
              aria-haspopup="dialog"
              className="felt-press grid size-12 shrink-0 place-items-center rounded-full text-sub hover:text-brand-ink disabled:opacity-50"
              disabled={sending || readOnly}
              onClick={(event) => {
                openedByKeyboard.current =
                  event.detail === 0 || (trigger.current?.matches?.(':focus-visible') ?? false);
                open(true);
              }}
            >
              <AtSign size={21} aria-hidden="true" />
            </button>
            <button
              aria-label={sending ? '보내는 중' : '보내기'}
              aria-describedby={readOnly ? readOnlyId : undefined}
              type="submit"
              disabled={disabled || sending || readOnly || !canSend}
              className="group grid size-12 shrink-0 place-items-center rounded-full disabled:cursor-default enabled:cursor-pointer"
            >
              <span className="grid size-9 place-items-center rounded-full bg-brand text-on-brand group-enabled:active:scale-95 group-disabled:bg-transparent group-disabled:text-sub-chip">
                <Icon name="send" size={22} strokeWidth={2.2} />
              </span>
            </button>
          </div>
        </div>
      </div>
    </form>
  );
}
