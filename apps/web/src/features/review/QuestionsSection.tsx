import type { AiInbox, AiInboxItem } from '@dadeul/room-protocol';
import { useQueryClient } from '@tanstack/react-query';
import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { Link, useLocation } from 'react-router';
import { aiInboxKey, dismissQuestion, type useAiInbox } from '../../api/ai-inbox';
import { MentionHandoff } from '../../components/MentionHandoff';
import { Notice } from '../../components/Notice';
import { fromState } from '../../lib/navigation';
import { useRoomAiGate } from '../gate/use-room-ai-gate';
import {
  askedText,
  emptyView,
  nextView,
  type QuestionsView,
  questionName,
  rows,
  say,
  stateText,
} from './questions';
import { PENDING_PATH, REVIEW_PATH } from './rules';
import { card, primary, roomTag, secondary, textAction } from './styles';

const ENDED_MS = 30_000;
const note = 'felt-surface rounded-card border border-line px-4 py-4 text-sm text-sub-chip';

/** Questions the owner can hand to their AI, from every room (spec 063 US1). */
export function QuestionsSection({
  owner,
  inbox,
}: {
  owner: string;
  inbox: ReturnType<typeof useAiInbox>;
}) {
  const { connected } = useRoomAiGate();
  const client = useQueryClient();
  const [view, setView] = useState<QuestionsView>(emptyView);
  const here = useRef({ dismissed: new Set<string>(), pressed: new Set<string>() });
  const status = useRef<HTMLDivElement>(null);
  const focused = useRef(false);
  const { data } = inbox;

  useLayoutEffect(() => {
    if (data) setView((old) => nextView(old, data, here.current));
  }, [data]);

  // A control that had focus left with its question: keep the reader in this section.
  // biome-ignore lint/correctness/useExhaustiveDependencies: check after every change of the list.
  useLayoutEffect(() => {
    if (!focused.current || document.activeElement !== document.body) return;
    focused.current = false;
    // Shown from now on, not only while focused: hiding it on blur would move the button being
    // pressed out from under the pointer.
    setView((old) => ({ ...old, message: { ...old.message, shown: true } }));
    status.current?.focus();
  }, [view]);

  const { ended, message } = view;
  useEffect(() => {
    if (ended.length === 0) return;
    const timer = setTimeout(() => setView((old) => ({ ...old, ended: [] })), ENDED_MS);
    return () => clearTimeout(timer);
  }, [ended]);

  async function dismiss(item: AiInboxItem) {
    await dismissQuestion(item.message_id);
    here.current.dismissed.add(item.message_id);
    const queryKey = aiInboxKey(owner);
    // A read that began before the removal must not bring the question back.
    await client.cancelQueries({ queryKey });
    client.setQueryData<AiInbox>(
      queryKey,
      (old) => old && { ...old, items: old.items.filter((i) => i.message_id !== item.message_id) },
    );
    setView((old) => say(old, '목록에서 치웠어요. 방에서는 계속 맡길 수 있어요.', true));
    status.current?.focus();
    void inbox.refetch();
  }

  const list = rows(view);
  return (
    <section aria-labelledby="review-questions" className="flex flex-col gap-3">
      <h2 id="review-questions" className="text-headline font-semibold text-ink">
        맡길 질문
      </h2>
      <div
        ref={status}
        role="status"
        tabIndex={-1}
        className={message.shown ? 'outline-none' : 'sr-only'}
      >
        {message.text && (connected || message.about.length === 0) ? (
          <p key={message.seq} className="felt-toast px-4 py-3 text-sm text-ink">
            {message.text}
          </p>
        ) : null}
      </div>
      {!connected ? (
        <p className={note}>AI 연결이 끊겨 맡길 질문을 볼 수 없어요. 다시 연결하면 보여요.</p>
      ) : !view.data ? (
        inbox.isError ? (
          <Notice
            compact
            role="alert"
            title="맡길 질문을 불러오지 못했어요"
            body="잠시 후 다시 시도해 주세요."
            action={{ label: '다시 시도', onClick: () => void inbox.refetch() }}
          />
        ) : (
          <Notice compact loading title="맡길 질문을 불러오는 중이에요" />
        )
      ) : (
        <>
          {inbox.isError ? (
            <div role="alert" className={`${card} text-sm text-ink`}>
              <p>새로 확인하지 못했어요. 아래 내용이 바뀌었을 수 있어요.</p>
              <button type="button" className={secondary} onClick={() => void inbox.refetch()}>
                다시 시도
              </button>
            </div>
          ) : null}
          {list.length > 0 ? (
            <ul
              aria-label="맡길 질문"
              className="flex flex-col gap-3"
              onFocus={() => {
                focused.current = true;
              }}
              onBlur={(event) => {
                // Without a next target the control may just have been removed.
                if (event.relatedTarget) focused.current = false;
              }}
            >
              {list.map((row) =>
                'state' in row ? (
                  <Question
                    key={row.message_id}
                    item={row}
                    onDismiss={dismiss}
                    onRefresh={() => void inbox.refetch()}
                    onPressed={() => here.current.pressed.add(row.message_id)}
                  />
                ) : (
                  <li key={row.id} className={note}>
                    {row.text}
                  </li>
                ),
              )}
            </ul>
          ) : (
            <p className={note}>
              지금 맡길 질문이 없어요. 대화방에서 누가 나를 부르면 여기에 보여요.
            </p>
          )}
          {view.data.has_more ? (
            <p className="text-sm text-sub-chip">더 오래된 질문은 방에서 볼 수 있어요.</p>
          ) : null}
        </>
      )}
    </section>
  );
}

function Question({
  item,
  onDismiss,
  onRefresh,
  onPressed,
}: {
  item: AiInboxItem;
  onDismiss: (item: AiInboxItem) => Promise<void>;
  onRefresh: () => void;
  onPressed: () => void;
}) {
  const heading = useId();
  const location = useLocation();
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const name = questionName(item);
  const { label, guide } = stateText(item);
  const open = item.state === 'available' || item.state === 'handed_off';

  async function remove() {
    if (busy) return;
    setBusy(true);
    setFailed(false);
    try {
      await onDismiss(item);
    } catch {
      setBusy(false);
      setFailed(true);
      onRefresh();
    }
  }

  return (
    <li>
      <article aria-labelledby={heading} className={card}>
        <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
          <h3 id={heading} className="min-w-0 text-base font-semibold text-ink">
            {item.sender_name ?? '탈퇴한 이용자'}의 질문
          </h3>
          <span className={roomTag}>{item.room_name}</span>
        </div>
        {/* Three lines of a long question, unless the text is too large for them to hold much:
            the width is in rem, so enlarged text shows the whole question (US4.2). */}
        <div className="@container flex flex-col gap-1">
          <p className="text-base whitespace-pre-line text-ink @min-[17rem]:line-clamp-3">
            {item.text}
          </p>
          <p className="text-meta text-sub-chip">{askedText(item)}</p>
        </div>
        <p className="text-sm text-sub-chip">
          <strong className="font-semibold text-ink">{label}</strong>
          {guide ? ` ${guide}` : null}
        </p>
        {open ? (
          <MentionHandoff
            key={item.provider}
            roomId={item.room_id}
            messageId={item.message_id}
            provider={item.provider}
            connectionPending={false}
            retryConnection={undefined}
            inbox={{ name, again: item.state === 'handed_off', onPressed, onRecorded: onRefresh }}
          />
        ) : null}
        {item.state === 'needs_review' ? (
          <Link
            to={PENDING_PATH}
            replace
            state={location.state}
            aria-label={`확인하기, ${name}`}
            className={primary}
          >
            확인하기
          </Link>
        ) : null}
        <div className="-mx-2 -my-2 flex flex-wrap gap-x-2">
          <Link
            to={`/rooms/${encodeURIComponent(item.room_id)}`}
            state={fromState(REVIEW_PATH)}
            aria-label={`방에서 보기, ${name}`}
            className={textAction}
          >
            방에서 보기
          </Link>
          {open && item.kind === 'mention' ? (
            <button
              type="button"
              aria-label={`목록에서 치우기, ${name}`}
              aria-disabled={busy}
              className={`${textAction} aria-disabled:opacity-50`}
              onClick={() => void remove()}
            >
              목록에서 치우기
            </button>
          ) : null}
        </div>
        {failed ? (
          <p role="alert" className="text-sm text-brand-ink">
            목록에서 치우지 못했어요. 잠시 후 다시 시도해 주세요.
          </p>
        ) : null}
      </article>
    </li>
  );
}
