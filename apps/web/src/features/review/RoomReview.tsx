import { useQuery } from '@tanstack/react-query';
import { useEffect, useRef } from 'react';
import { Link } from 'react-router';
import { useRoomApi } from '../../api';
import { Icon } from '../../components/Icon';
import { fromState } from '../../lib/navigation';
import { inboxApprovals, PENDING_PATH } from './rules';

const POLL_MS = 60_000;

/** The server's fixed room notice for an approval request (`PROXY_NOTICE.askOwner`). */
const askOwnerNotice = (name: string) => `${name}에게 직접 확인이 필요해요`;

/**
 * The signed-in member's own held messages and approvals in this room. The server has no event
 * for them, so read again when `signal` changes (a new message or reply progress) and every
 * minute. A failed read shows nothing and never blocks the conversation.
 */
export function useRoomReview(roomId: string, signal: string, myName: string | undefined) {
  const api = useRoomApi();
  const held = useQuery({
    queryKey: [...api.scope, 'held', roomId],
    queryFn: () => api.listHeld(roomId),
    staleTime: 0,
    gcTime: 0,
    refetchInterval: POLL_MS,
    retry: false,
  });
  const approvals = useQuery({
    queryKey: [...api.scope, 'approvals'],
    queryFn: () => api.listApprovals(),
    staleTime: 0,
    refetchInterval: POLL_MS,
    retry: false,
  });
  const refetch = useRef(() => {});
  refetch.current = () => {
    void held.refetch();
    void approvals.refetch();
  };
  const seen = useRef(signal);
  useEffect(() => {
    if (seen.current === signal) return;
    seen.current = signal;
    refetch.current();
  }, [signal]);

  const waiting = inboxApprovals(approvals.data ?? [], [roomId]).length;
  return {
    count: (held.data?.length ?? 0) + waiting,
    /** This room notice asks me, and there is something for me to decide. */
    asksMe: (text: string) =>
      waiting > 0 && myName !== undefined && text === askOwnerNotice(myName),
  };
}

const linkClass =
  'felt-press min-h-12 shrink-0 items-center justify-center rounded-action px-4 text-sm font-semibold focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-ink';

/** Quiet owner-only bar above the conversation (011 D-18: an in-app badge). */
export function RoomReviewBar({ roomId, count }: { roomId: string; count: number }) {
  if (count === 0) return null;
  return (
    <div className="felt-strip flex items-center justify-between gap-2 border-b border-line px-4 py-2 text-sm text-ink">
      <p role="status" className="min-w-0 flex-1 leading-relaxed">
        내 확인을 기다리는 것이 {count}개 있어요. 나에게만 보여요.
      </p>
      <Link
        to={PENDING_PATH}
        state={fromState(`/rooms/${roomId}`)}
        className={`felt-brand inline-flex bg-brand text-on-brand hover:bg-brand-ink ${linkClass}`}
      >
        확인하기
      </Link>
    </div>
  );
}

/** Under the room's "직접 확인이 필요해요" notice, only for the member it asks. */
export function AskedMeLink({ roomId }: { roomId: string }) {
  return (
    <Link
      to={PENDING_PATH}
      state={fromState(`/rooms/${roomId}`)}
      className={`felt-control mx-auto mt-2 flex w-fit gap-1 border border-line bg-surface text-ink hover:bg-fill ${linkClass}`}
    >
      요청 확인하기
      <Icon name="chevron-right" size={16} />
    </Link>
  );
}
