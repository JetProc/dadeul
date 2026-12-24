import { useQueryClient } from '@tanstack/react-query';
import { type FormEvent, useEffect, useId, useRef, useState } from 'react';
import { ApiError, apiFetch } from '../../api/http';
import { errorBody } from '../../api/room-api';
import { Icon } from '../../components/Icon';
import { withheldText } from '../disclosure/answer-basis';
import { useRoomAiGate } from '../gate/use-room-ai-gate';
import { primary, secondary } from '../review/styles';
import { type OneTimeShare, sharePath, sharesKey } from './use-one-time-shares';

/** Same limit as the server (spec 055 contract). */
const MAX_LENGTH = 500;
const clock = new Intl.DateTimeFormat('ko-KR', { hour: 'numeric', minute: '2-digit' });

const REFUSAL: Record<string, string> = {
  not_sendable: '링크, 연락처, 주소, 계좌번호나 AI에게 하는 지시가 있으면 보낼 수 없어요.',
  text_changed: '다른 기기에서 문장을 고쳤어요. 바뀐 문장을 다시 확인해 주세요.',
  members_changed: '방에 있는 사람이 바뀌었어요. 다시 확인해 주세요.',
  order: '지금은 보낼 수 없어요. 잠시 뒤 다시 시도해 주세요.',
};
const GONE = '기한이 지났거나 이미 처리한 문장이에요. 새로 보낸 것은 없어요.';
const FAILED = '처리하지 못했어요. 다시 시도해 주세요.';

/**
 * Under the question that needs my private information, for me only (spec 055). The sentence on
 * screen is the one sent to the server, and the server sends only that.
 */
export function OneTimeShareCard({
  roomId,
  ownerId,
  share,
  readOnly,
  onDone,
}: {
  roomId: string;
  ownerId: string;
  share: OneTimeShare;
  readOnly: boolean;
  /** The card is gone; say what happened somewhere that stays. */
  onDone: (message: string) => void;
}) {
  const client = useQueryClient();
  const gate = useRoomAiGate(roomId);
  const [draft, setDraft] = useState<string | null>(null);
  const [edited, setEdited] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const running = useRef(false);
  const heading = useId();
  const fieldId = useId();
  const field = useRef<HTMLTextAreaElement>(null);
  const editButton = useRef<HTMLButtonElement>(null);
  const editing = draft !== null;
  const queryKey = sharesKey(ownerId, roomId);
  const withheld = withheldText(share.withheld);

  useEffect(() => {
    if (editing) field.current?.focus();
  }, [editing]);

  const drop = async () => {
    // A read that started earlier must not bring the card back.
    await client.cancelQueries({ queryKey });
    client.setQueryData<OneTimeShare[]>(queryKey, (list) =>
      list?.filter(({ id }) => id !== share.id),
    );
  };

  /** One request at a time, even for two taps before the first re-render. */
  const run = async (action: () => Promise<void>) => {
    if (running.current) return;
    running.current = true;
    setBusy(true);
    setProblem(null);
    try {
      await action();
    } catch (error) {
      const status = error instanceof ApiError ? error.status : 0;
      if (status === 404) {
        await drop();
        onDone(GONE);
        return;
      }
      if (status === 403) gate.refresh();
      const { reason } = errorBody(error);
      setProblem(
        (typeof reason === 'string' && Object.hasOwn(REFUSAL, reason)
          ? REFUSAL[reason]
          : undefined) ?? FAILED,
      );
      if (reason !== 'not_sendable') await client.invalidateQueries({ queryKey });
    } finally {
      running.current = false;
      setBusy(false);
    }
  };

  const send = () =>
    run(async () => {
      await apiFetch(`${sharePath(roomId, share.id)}/send`, {
        method: 'POST',
        body: { text: share.text, membership_version: share.membership_version },
      });
      await drop();
      onDone('확인한 문장을 한 번 보냈어요.');
    });

  const decline = () =>
    run(async () => {
      await apiFetch(sharePath(roomId, share.id), { method: 'DELETE' });
      await drop();
      onDone('보내지 않았어요. 방에는 알리지 않아요.');
    });

  const closeEditor = () => {
    setDraft(null);
    setTimeout(() => editButton.current?.focus(), 0);
  };

  const save = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const text = draft?.trim();
    if (!text || readOnly) return;
    void run(async () => {
      const next = await apiFetch<OneTimeShare>(sharePath(roomId, share.id), {
        method: 'PUT',
        body: { text },
      });
      await client.cancelQueries({ queryKey });
      client.setQueryData<OneTimeShare[]>(queryKey, (list) =>
        list?.map((item) => (item.id === next.id ? next : item)),
      );
      setEdited(true);
      closeEditor();
    });
  };

  return (
    <section
      aria-labelledby={heading}
      className="felt-surface mt-2 ml-10 flex max-w-[420px] flex-col gap-3 rounded-card border border-line p-4 text-sm break-keep [overflow-wrap:anywhere]"
    >
      <div>
        <p className="flex items-center gap-1.5 text-footnote text-sub-chip">
          <Icon name="lock" size={14} />
          나에게만 보여요
        </p>
        <h3 id={heading} className="mt-1 text-base font-semibold text-ink">
          비공개 정보가 필요한 질문이에요. 다른 {share.audience}명에게 이번만 답할까요?
        </h3>
      </div>
      {editing ? (
        <form className="flex flex-col gap-3" onSubmit={save}>
          <label htmlFor={fieldId} className="font-semibold text-ink">
            보낼 문장
          </label>
          <textarea
            ref={field}
            id={fieldId}
            value={draft}
            maxLength={MAX_LENGTH}
            rows={3}
            disabled={busy}
            onChange={(event) => setDraft(event.target.value)}
            className="min-h-24 w-full resize-none rounded-action border border-line bg-surface px-3 py-2 text-base text-ink focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-ink disabled:opacity-50"
          />
          <p className="text-footnote text-sub">
            아직 보내지 않아요. 고친 문장을 한 번 더 확인해요.
          </p>
          {problem ? (
            <p role="alert" className="text-footnote text-brand-ink">
              {problem}
            </p>
          ) : null}
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              className={`${secondary} flex-1`}
              disabled={busy}
              onClick={() => {
                setProblem(null);
                closeEditor();
              }}
            >
              취소
            </button>
            <button
              type="submit"
              className={`${primary} flex-1 whitespace-nowrap`}
              disabled={busy || readOnly || !draft.trim()}
            >
              고친 내용 확인하기
            </button>
          </div>
        </form>
      ) : (
        <>
          <dl className="flex flex-col gap-2">
            <div className="rounded-xl bg-brand-soft px-3.5 py-3">
              <dt className="text-meta font-semibold text-brand-ink">이렇게 전해요</dt>
              <dd
                aria-live="polite"
                className="mt-0.5 text-base font-semibold whitespace-pre-wrap text-ink"
              >
                {share.text}
              </dd>
            </div>
            {withheld ? (
              <div className="rounded-xl bg-guard-soft px-3.5 py-3 text-guard-chip">
                <dt className="text-meta font-semibold">전하지 않아요</dt>
                <dd className="mt-0.5">{withheld}</dd>
              </div>
            ) : null}
          </dl>
          {edited ? (
            <p role="status" className="font-semibold text-ink">
              고친 문장이에요. 이대로 보낼지 확인해 주세요.
            </p>
          ) : null}
          <p className="text-footnote text-sub">
            공개 설정은 바뀌지 않고, 다음에 물으면 다시 확인해요. 보낸 문장은 이 방의 대화가 되어
            다른 사람의 AI도 읽을 수 있어요.
          </p>
          {readOnly ? (
            <p role="status" className="text-footnote text-brand-ink">
              AI 연결이 끊겨 보내거나 고칠 수 없어요. 안 보내기는 할 수 있어요.
            </p>
          ) : null}
          {problem ? (
            <p role="alert" className="text-footnote text-brand-ink">
              {problem}
            </p>
          ) : null}
          <div className="flex flex-col gap-2">
            <button
              type="button"
              className={primary}
              disabled={busy || readOnly}
              onClick={() => void send()}
            >
              이번만 보내기
            </button>
            <div className="flex gap-2">
              <button
                ref={editButton}
                type="button"
                className={`${secondary} flex-1`}
                disabled={busy || readOnly}
                onClick={() => {
                  setProblem(null);
                  setDraft(share.text);
                }}
              >
                고치기
              </button>
              <button
                type="button"
                className={`${secondary} flex-1`}
                disabled={busy}
                onClick={() => void decline()}
              >
                안 보내기
              </button>
            </div>
          </div>
          <p className="text-meta text-sub-chip">
            <time dateTime={share.expires_at}>{clock.format(new Date(share.expires_at))}</time>까지
            확인할 수 있어요. 방에는 이 카드가 있다는 것을 알리지 않아요.
          </p>
        </>
      )}
    </section>
  );
}
