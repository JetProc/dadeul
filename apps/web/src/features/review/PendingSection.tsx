import type { ApprovalView } from '@dadeul/room-protocol';
import { useCallback, useEffect, useRef, useState } from 'react';
import { type HeldMessage, usePendingReview } from '../../api/review';
import { Notice } from '../../components/Notice';
import { ApprovalCard, HeldCard } from './PendingCards';
import { inboxApprovals, REFUSED_APPROVAL_TEXT, refusedApproval } from './rules';
import { secondary } from './styles';

type Item =
  | { type: 'held'; id: string; expiresAt: string; roomId: string; held: HeldMessage }
  | { type: 'approval'; id: string; expiresAt: string; roomId: string; approval: ApprovalView };

export type PendingReview = ReturnType<typeof usePendingReview>;

/** Held messages and approvals in one list, the soonest deadline first. */
export function pendingItems({ rooms, approvals, held }: PendingReview): Item[] {
  const roomIds = (rooms.data ?? []).map((r) => r.id);
  return [
    ...held
      .flatMap((q) => q.data ?? [])
      .map((h) => ({
        type: 'held' as const,
        id: h.id,
        expiresAt: h.expires_at,
        roomId: h.room_id,
        held: h,
      })),
    ...inboxApprovals(approvals.data ?? [], roomIds).map((a) => ({
      type: 'approval' as const,
      id: a.id,
      expiresAt: a.expires_at,
      roomId: a.room_id,
      approval: a,
    })),
  ].sort((a, b) => Date.parse(a.expiresAt) - Date.parse(b.expiresAt));
}

export function refetchPending({ rooms, approvals, held }: PendingReview): void {
  // Rooms too: one left on another device must take its items with it.
  void rooms.refetch();
  void approvals.refetch();
  for (const q of held) void q.refetch();
}

/** Count for entry links; undefined until every source answered, so a failure never reads as 0. */
export function usePendingCount(owner: string): number | undefined {
  const review = usePendingReview(owner);
  const complete =
    review.rooms.data && review.approvals.data && review.held.every((q) => q.data !== undefined);
  return complete ? pendingItems(review).length : undefined;
}

export function PendingSection({ owner, review }: { owner: string; review: PendingReview }) {
  const { rooms, approvals, held } = review;
  const [message, setMessage] = useState('');
  const status = useRef<HTMLDivElement>(null);
  const settled = useRef(new Set<string>());
  const shown = useRef<Item[]>([]);
  const items = pendingItems(review);
  const roomName = new Map((rooms.data ?? []).map((r) => [r.id, r.name]));

  const onDone = useCallback((id: string, text: string) => {
    settled.current.add(id);
    setMessage(text);
    status.current?.focus();
  }, []);

  // Items that left the list without a decision here: expired, changed, or handled elsewhere.
  const ids = items.map((i) => i.id).join(' ');
  // biome-ignore lint/correctness/useExhaustiveDependencies: compare only when the set of ids changes.
  useEffect(() => {
    const gone = shown.current.filter(
      (old) => !settled.current.has(old.id) && !items.some((i) => i.id === old.id),
    );
    shown.current = items;
    if (gone.length === 0) return;
    const left = rooms.data !== undefined && gone.every((g) => !roomName.has(g.roomId));
    const changed = gone.some(
      (g) =>
        g.type === 'approval' && refusedApproval(g.approval, approvals.data ?? []) === 'changed',
    );
    setMessage(
      changed
        ? REFUSED_APPROVAL_TEXT.changed
        : left
          ? '참여하지 않는 방의 항목을 목록에서 뺐어요.'
          : '기한이 지났거나 이미 처리된 항목을 목록에서 뺐어요.',
    );
  }, [ids]);

  // Ask the server again at the next deadline. This device's clock alone never hides an item.
  const refetchAll = () => refetchPending(review);
  const refetch = useRef(refetchAll);
  refetch.current = refetchAll;
  const next = items.map((i) => Date.parse(i.expiresAt)).find((at) => at > Date.now());
  useEffect(() => {
    if (next === undefined) return;
    const timer = setTimeout(() => refetch.current(), next - Date.now() + 500);
    return () => clearTimeout(timer);
  }, [next]);

  const failedRooms = (rooms.data ?? []).filter((_, i) => held[i]?.isError);
  const loading =
    rooms.isPending || (rooms.data && (approvals.isPending || held.some((q) => q.isPending)));
  const failed = approvals.isError || failedRooms.length > 0;

  return (
    <section aria-labelledby="pending" className="flex flex-col gap-3">
      <h2
        id="pending"
        tabIndex={-1}
        className="scroll-mt-4 self-start rounded-sm text-headline font-semibold text-ink focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-brand-ink"
      >
        확인할 것
      </h2>
      <div ref={status} role="status" tabIndex={-1} className="outline-none empty:-mt-3">
        {message ? <p className="felt-toast px-4 py-3 text-sm text-ink">{message}</p> : null}
      </div>
      {rooms.isError && !rooms.data ? (
        <Notice
          compact
          role="alert"
          title="확인할 것을 불러오지 못했어요"
          body="잠시 후 다시 시도해 주세요."
          action={{ label: '다시 시도', onClick: () => void rooms.refetch() }}
        />
      ) : (
        <>
          {items.length > 0 ? (
            <ul aria-label="확인할 것" className="flex flex-col gap-3">
              {items.map((item) =>
                item.type === 'held' ? (
                  <HeldCard
                    key={item.id}
                    held={item.held}
                    owner={owner}
                    roomName={roomName.get(item.roomId) ?? ''}
                    onDone={onDone}
                  />
                ) : (
                  <ApprovalCard
                    key={item.id}
                    approval={item.approval}
                    owner={owner}
                    roomName={roomName.get(item.roomId) ?? ''}
                    onDone={onDone}
                  />
                ),
              )}
            </ul>
          ) : null}
          {failed ? (
            <div
              role="alert"
              className="felt-surface flex flex-col gap-3 rounded-card border border-line p-4 text-sm text-ink"
            >
              {approvals.isError ? <p>승인 요청을 불러오지 못했어요.</p> : null}
              {failedRooms.length > 0 ? (
                <p>
                  {failedRooms.map((r) => `'${r.name}'`).join(', ')} 방의 보류된 메시지를 불러오지
                  못했어요.
                </p>
              ) : null}
              <button
                type="button"
                className={secondary}
                onClick={() => {
                  void rooms.refetch();
                  if (approvals.isError) void approvals.refetch();
                  for (const q of held) if (q.isError) void q.refetch();
                }}
              >
                다시 시도
              </button>
            </div>
          ) : loading ? (
            <Notice compact loading title="확인할 것을 불러오는 중이에요" />
          ) : items.length === 0 ? (
            <div className="felt-surface rounded-card border border-line px-4 py-4 text-sm text-sub-chip">
              지금 확인할 것이 없어요.
            </div>
          ) : null}
        </>
      )}
    </section>
  );
}
