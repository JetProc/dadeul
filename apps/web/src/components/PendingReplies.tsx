import type { ReplyProgress } from '@dadeul/room-protocol';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { Member, Message, RoomApi } from '../api';
import { ActionSheet } from './ActionSheet';
import { AiAvatar, AiBadge, aiName } from './AiAvatar';
import { Moin } from './Moin';

const labels = {
  reading: '방 읽는 중',
  calendar: '일정 확인 중',
  writing: '답 쓰는 중',
  thinking: '생각 중…',
  failed: '답을 받지 못했어요',
  handoff: '주인 실행 대기',
  done: '',
};
export type Waiting = ReplyProgress & { since: number };
export function useReplies(api: RoomApi, roomId: string, messages: Message[]) {
  const [rows, set] = useState<Waiting[]>([]);
  // Stored mentions mix people and AIs. Only this tab's acknowledged selection is authoritative.
  const [singles, setSingles] = useState<Map<string, string>>(new Map());
  const [groups, setGroups] = useState<GroupQuestion[]>([]);
  const answered = useMemo(() => {
    const owners = new Map<string, Set<string>>();
    for (const message of messages) {
      if (message.kind !== 'text' || !message.replyTo || !message.answeredBy) continue;
      const ids = owners.get(message.replyTo) ?? new Set<string>();
      ids.add(message.senderId);
      owners.set(message.replyTo, ids);
    }
    return (requestId: string, owner: string) => owners.get(requestId)?.has(owner);
  }, [messages]);
  useEffect(() => {
    setGroups((old) => old.filter((q) => !q.owners.some((id) => answered(q.requestId, id))));
    set((old) => old.filter((r) => !answered(r.requestId, r.ownerId)));
  }, [answered]);
  const deadline = groups[0]?.expiresAt;
  useEffect(() => {
    if (deadline === undefined) return;
    const timer = setTimeout(
      () => {
        const now = Date.now();
        setGroups((old) => old.filter((q) => q.expiresAt > now));
      },
      Math.max(0, deadline - Date.now()),
    );
    return () => clearTimeout(timer);
  }, [deadline]);
  useEffect(
    () =>
      api.subscribeProgress?.((p) => {
        if (p.roomId !== roomId) return;
        const now = Date.now();
        set((old) => {
          const same = (r: Waiting) => r.requestId === p.requestId && r.ownerId === p.ownerId;
          const rest = old.filter((r) => !same(r));
          return p.stage === 'done'
            ? rest
            : [
                ...rest.slice(-99),
                {
                  ...p,
                  since: old.find(same)?.stage === 'failed' ? now : (old.find(same)?.since ?? now),
                },
              ];
        });
      }),
    [api, roomId],
  );
  const clear = useCallback(() => {
    set([]);
    setSingles(new Map());
    setGroups([]);
  }, []);
  return {
    rows: rows.filter(
      (r) => singles.get(r.requestId) === r.ownerId && !answered(r.requestId, r.ownerId),
    ),
    groups: groups.filter((q) => !q.owners.some((id) => answered(q.requestId, id))),
    register(requestId: string, owners: string[], sentAt: number) {
      const [owner] = owners;
      if (!owner) return;
      if (owners.length === 1) {
        setSingles((old) => new Map([...old, [requestId, owner] as const].slice(-100)));
      } else {
        const since = Date.now();
        setGroups((old) => [
          ...old.slice(-99),
          { requestId, owners, since, expiresAt: sentAt + 300_000 },
        ]);
      }
    },
    // The receipt may unmount while the room is being rechecked. A lost ACK consumes only
    // this question and a late ACK must never create a fresh entry after removal or logout.
    async retryGroup(question: GroupQuestion, ownerId: string) {
      if (question.retry || Date.now() >= question.expiresAt) return;
      const pending = { ...question, retry: 'sending' as const };
      setGroups((old) => old.map((q) => (q === question ? pending : q)));
      const accepted = await api
        .retryMention?.({ roomId, requestId: question.requestId, ownerId })
        .catch(() => false);
      const since = Date.now();
      setGroups((old) =>
        old.map((q) =>
          q === pending ? { ...q, since, retry: accepted ? 'retried' : 'unknown' } : q,
        ),
      );
    },
    clear,
    retry: async (row: Waiting) => {
      if (!(await api.retryMention?.(row))) set((old) => old.filter((r) => r !== row));
    },
  };
}
function Delay({ since }: { since: number }) {
  const [slow, set] = useState(false);
  useEffect(() => {
    const timer = setTimeout(() => set(true), Math.max(0, since + 30000 - Date.now()));
    return () => clearTimeout(timer);
  }, [since]);
  return slow ? <small className="text-footnote text-sub-chip">조금 걸려요</small> : null;
}
export function PendingReplies({
  rows,
  member,
  retry,
  disabled,
}: {
  rows: Waiting[];
  member: (id: string) => Member;
  retry: (row: Waiting) => void;
  disabled: boolean;
}) {
  if (!rows.length) return null;
  return (
    <div className="mt-3 flex items-start gap-2">
      <Moin variant="avatar" size={36} />
      <div
        role="status"
        className="felt-bubble felt-bubble-ai flex min-w-0 flex-col gap-2 rounded-bubble rounded-tl-[4px] border border-ai-line border-l-2 border-l-ai-accent bg-ai-surface px-4 py-3 text-sm text-on-ai-surface [overflow-wrap:anywhere]"
      >
        {rows.map((row) => (
          <div key={row.ownerId} className="flex flex-wrap items-center gap-2">
            <AiBadge />
            <strong className="font-semibold">{aiName(member(row.ownerId))}</strong>
            <span className="text-footnote text-sub-chip">{labels[row.stage]}</span>
            {row.stage === 'failed' ? (
              <button
                type="button"
                disabled={disabled}
                onClick={() => retry(row)}
                className="min-h-12 px-1 text-sm font-semibold text-brand-ink disabled:opacity-50"
              >
                다시 요청
              </button>
            ) : row.stage === 'handoff' ? null : (
              <Delay since={row.since} />
            )}
          </div>
        ))}
      </div>
    </div>
  );
}

type GroupQuestion = {
  requestId: string;
  owners: string[];
  since: number;
  expiresAt: number;
  retry?: 'sending' | 'retried' | 'unknown';
};

export function GroupReceipt({
  question,
  member,
  disabled,
  retry,
}: {
  question: GroupQuestion;
  member: (id: string) => Member;
  disabled: boolean;
  retry: (question: GroupQuestion, id: string) => Promise<void>;
}) {
  const [choosing, setChoosing] = useState(false);
  const [elapsedSince, setElapsedSince] = useState<number>();
  const consumed = useRef(false);
  useEffect(() => {
    const timer = setTimeout(
      () => setElapsedSince(question.since),
      Math.max(0, question.since + 30_000 - Date.now()),
    );
    return () => clearTimeout(timer);
  }, [question.since]);
  function choose(ownerId: string) {
    if (disabled || consumed.current || question.retry || Date.now() >= question.expiresAt) return;
    consumed.current = true;
    setChoosing(false);
    void retry(question, ownerId);
  }
  const elapsed = elapsedSince === question.since;
  const text =
    question.retry === 'sending'
      ? '다시 요청하고 있어요'
      : question.retry === 'unknown'
        ? '다시 요청했는지 확인할 수 없어요'
        : elapsed
          ? '아직 도착한 답이 없어요'
          : '질문을 보냈어요';
  return (
    <div className="mt-1 ml-auto flex w-fit max-w-full flex-wrap items-center justify-end gap-x-3 text-meta text-sub">
      <p role="status">{text}</p>
      {elapsed && !question.retry && (
        <button
          type="button"
          className="felt-press min-h-12 px-1 text-sm font-semibold text-brand-ink disabled:opacity-50"
          disabled={disabled}
          aria-haspopup="dialog"
          onClick={() => setChoosing(true)}
        >
          다시 요청
        </button>
      )}
      {choosing && !disabled && (
        <ActionSheet
          fitVisualViewport
          title="다시 요청할 AI 선택"
          onDismiss={() => setChoosing(false)}
          busy={false}
        >
          {question.owners.map((id, index) => {
            const person = member(id);
            return (
              <button
                type="button"
                key={id}
                data-initial-focus={index === 0 ? '' : undefined}
                onClick={() => void choose(id)}
                className="felt-press flex min-h-14 w-full items-center gap-3 rounded-lg px-2 py-2 text-left text-base text-ink hover:bg-fill focus-visible:outline-2 focus-visible:outline-brand"
              >
                <AiAvatar profile={person.profile} />
                <span className="min-w-0 [overflow-wrap:anywhere]">
                  <strong className="block font-semibold">{aiName(person)}</strong>
                  {person.profile && (
                    <span className="block text-meta text-sub">{person.name}의 AI</span>
                  )}
                </span>
              </button>
            );
          })}
        </ActionSheet>
      )}
    </div>
  );
}
