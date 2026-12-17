import {
  type ApprovalView,
  type MemberSlotStatus,
  type RequestView,
  withKoreanParticle,
} from '@dadeul/room-protocol';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { type Member, useRoomApi } from '../api';

const STATUS_LABEL: Record<MemberSlotStatus, string> = {
  free: '가능',
  tentative: '아마 가능',
  unavailable: '어려움',
  private: '비공개',
};

const when = new Intl.DateTimeFormat('ko-KR', {
  month: 'long',
  day: 'numeric',
  weekday: 'short',
  hour: 'numeric',
  minute: '2-digit',
});

/**
 * A live vote or confirmation card for a scheduling request (spec 017 FR-007). Computed
 * availability shows only what members share (S-03); votes are shown with names. Only the
 * requester or room owner sees the confirm buttons (S-01).
 *
 * The room log holds both the `vote` message and, after confirming, the `confirmation` message
 * for the same request (US1.2, US2.2). Only the confirmation card shows the confirmed time and
 * the calendar approval; the vote card stays the vote record, so the result is not shown twice.
 */
export function RequestCard({
  requestId,
  roomId,
  members,
  card = 'confirmation',
}: {
  requestId: string;
  roomId: string;
  members: Member[];
  card?: 'vote' | 'confirmation';
}) {
  const api = useRoomApi();
  const queryClient = useQueryClient();
  const key = [...api.scope, 'request', requestId];
  const { data: request, isError } = useQuery({
    queryKey: key,
    queryFn: () => api.getRequest(requestId),
  });
  useEffect(
    () =>
      api.subscribeToRequests(roomId, (id) => {
        if (id === requestId)
          void queryClient.invalidateQueries({ queryKey: [...api.scope, 'request', requestId] });
      }),
    [api, roomId, requestId, queryClient],
  );
  const [busy, setBusy] = useState(false);
  const act = (run: () => Promise<RequestView>) => {
    setBusy(true);
    run().then(
      (next) => {
        queryClient.setQueryData(key, next);
        setBusy(false);
      },
      () => setBusy(false),
    );
  };

  if (isError)
    return <p className="text-center text-[11px] text-sub">약속 카드를 불러오지 못했어요</p>;
  if (!request) return <p className="text-center text-[11px] text-sub">약속 카드를 불러오는 중</p>;
  const name = (id: string) => members.find((m) => m.id === id)?.name ?? '나간 구성원';
  const titleId = `${requestId}-title`;
  const confirmed =
    card === 'confirmation'
      ? request.candidates.find((c) => c.id === request.confirmed_candidate_id)
      : undefined;

  return (
    <section aria-labelledby={titleId} className="rounded-[14px] border border-line bg-surface p-4">
      <h2 id={titleId} className="mb-2 text-base font-semibold">
        {request.title}
        <span className="ml-1.5 text-[11px] font-normal text-sub">
          {request.status === 'confirmed'
            ? '확정됨'
            : request.status === 'cancelled'
              ? '취소됨'
              : '투표 중'}
        </span>
      </h2>
      {confirmed ? (
        <>
          <p className="text-[13px]">{when.format(new Date(confirmed.start))}</p>
          <CalendarApproval requestId={requestId} canRerequest={request.can_rerequest_approval} />
        </>
      ) : (
        <ul>
          {request.candidates.map((c) => {
            const mine = request.my_vote === c.id;
            return (
              <li
                key={c.id}
                className={`mt-1.5 rounded-[10px] border px-2.5 py-2 text-[12.5px] ${mine ? 'border-brand bg-brand-soft' : 'border-line'}`}
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <b className="font-semibold">{when.format(new Date(c.start))}</b>
                  {request.status === 'voting' ? (
                    <span className="flex gap-1">
                      <button
                        type="button"
                        disabled={busy || (mine && request.my_vote_by !== 'agent')}
                        aria-pressed={mine}
                        onClick={() => act(() => api.vote(requestId, c.id))}
                        className="min-h-9 rounded-lg border border-line px-2.5 disabled:opacity-60"
                      >
                        {mine ? (request.my_vote_by === 'agent' ? '직접 투표' : '투표함') : '투표'}
                      </button>
                      {request.can_confirm ? (
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => act(() => api.confirmRequest(requestId, c.id))}
                          className="min-h-9 rounded-lg bg-brand-ink px-2.5 font-semibold text-white disabled:opacity-60"
                        >
                          확정
                        </button>
                      ) : null}
                    </span>
                  ) : null}
                </div>
                <p className="mt-1 text-[11px] text-sub">
                  {c.statuses
                    .map((s) => `${name(s.user_id)} ${STATUS_LABEL[s.status]}`)
                    .join(' · ')}
                </p>
                {c.votes.length ? (
                  <p className="text-[11px]">
                    투표:{' '}
                    {c.votes
                      .map((v) =>
                        v.by === 'agent'
                          ? `${name(v.user_id)}의 ${withKoreanParticle(`AI(${v.provider_name ?? 'AI'})`, '이/가')} 대신 투표`
                          : name(v.user_id),
                      )
                      .join(', ')}
                  </p>
                ) : null}
              </li>
            );
          })}
        </ul>
      )}
      {request.status === 'voting' && request.my_vote_by === 'agent' ? (
        <AgentVoteNotice
          requestId={requestId}
          candidateStart={request.candidates.find((c) => c.id === request.my_vote)?.start}
          busy={busy}
          onCancel={() => act(() => api.clearVote(requestId))}
        />
      ) : null}
      {request.can_cancel ? (
        <button
          type="button"
          disabled={busy}
          onClick={() => act(() => api.cancelRequest(requestId))}
          className="mt-2 min-h-9 px-2 text-[12px] text-sub disabled:opacity-60"
        >
          요청 취소
        </button>
      ) : null}
    </section>
  );
}

/**
 * Owner-only notice that their AI voted for them (spec 024 US1.3, FR-008). Changing is just voting
 * on another candidate above; cancelling removes the vote and stops AI votes on this request.
 */
function AgentVoteNotice({
  requestId,
  candidateStart,
  busy,
  onCancel,
}: {
  requestId: string;
  candidateStart: string | undefined;
  busy: boolean;
  onCancel: () => void;
}) {
  const api = useRoomApi();
  const { data } = useQuery({
    queryKey: [...api.scope, 'vote-notices'],
    queryFn: () => api.listVoteNotices(),
  });
  const notice = data?.find((n) => n.request_id === requestId);
  const provider = notice?.provider_name ?? 'AI';
  return (
    <div role="status" className="mt-2 rounded-[10px] bg-brand-soft px-2.5 py-2 text-[12px]">
      <p>
        {withKoreanParticle(`내 AI(${provider})`, '이/가')}{' '}
        {candidateStart ? `${when.format(new Date(candidateStart))}에 ` : ''}
        대신 투표했어요. 다른 후보의 투표 버튼으로 바꿀 수 있어요.
      </p>
      <button
        type="button"
        disabled={busy}
        onClick={onCancel}
        className="mt-1 min-h-9 rounded-lg border border-line px-2.5 font-semibold disabled:opacity-60"
      >
        AI 투표 취소
      </button>
    </div>
  );
}

/** The signed-in member's own calendar approval and, once approved, the ICS file (US2.3–2.5). */
function CalendarApproval({
  requestId,
  canRerequest,
}: {
  requestId: string;
  canRerequest: boolean;
}) {
  const api = useRoomApi();
  const queryClient = useQueryClient();
  const key = [...api.scope, 'approvals'];
  const { data } = useQuery({ queryKey: key, queryFn: () => api.listApprovals() });
  const mine = data?.find((a) => a.request_id === requestId && a.kind === 'calendar.add');
  const [error, setError] = useState<string | null>(null);
  const [rerequesting, setRerequesting] = useState(false);
  if (!mine) return null;
  const decide = (approve: boolean) =>
    api.decideApproval(mine.id, approve).then(
      (next) =>
        queryClient.setQueryData<ApprovalView[]>(key, (list) =>
          list?.map((a) => (a.id === next.id ? next : a)),
        ),
      async () => {
        // The server answers 409 for both expired and already decided; read the fresh state.
        const list = await queryClient
          .fetchQuery({ queryKey: key, queryFn: () => api.listApprovals(), staleTime: 0 })
          .catch(() => undefined);
        const fresh = list?.find((a) => a.id === mine.id);
        setError(
          fresh?.status === 'expired'
            ? '승인 요청이 만료됐어요.'
            : '처리하지 못했어요. 잠시 후 다시 시도해 주세요.',
        );
      },
    );
  const rerequest = () => {
    if (rerequesting) return;
    setRerequesting(true);
    api.rerequestApproval(requestId).then(
      (next) => {
        setError(null);
        setRerequesting(false);
        queryClient.setQueryData<ApprovalView[]>(key, (list) => [next, ...(list ?? [])]);
      },
      () => {
        setRerequesting(false);
        setError('다시 요청하지 못했어요.');
      },
    );
  };
  const download = () =>
    api.downloadIcs(requestId).then(
      (blob) => {
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = 'dadeul.ics';
        a.click();
        URL.revokeObjectURL(url);
      },
      () => setError('파일을 받지 못했어요.'),
    );
  return (
    <div className="mt-2 text-[12px]">
      {mine.status === 'pending' ? (
        <div className="flex flex-wrap items-center gap-2">
          <span>승인 대기 중</span>
          <span>내 캘린더에 추가할까요?</span>
          <button
            type="button"
            onClick={() => decide(true)}
            className="min-h-9 rounded-lg bg-brand-ink px-2.5 font-semibold text-white"
          >
            승인
          </button>
          <button type="button" onClick={() => decide(false)} className="min-h-9 px-2 text-sub">
            거절
          </button>
        </div>
      ) : mine.status === 'approved' || mine.status === 'consumed' ? (
        <>
          <span>캘린더 추가를 승인했어요.</span>
          <button
            type="button"
            onClick={download}
            className="min-h-9 rounded-lg border border-line px-2.5 font-semibold"
          >
            캘린더 파일(ICS) 받기
          </button>
        </>
      ) : (
        <p className="flex flex-wrap items-center gap-2 text-sub">
          {mine.status === 'rejected' ? '캘린더 추가를 거절했어요' : '승인 요청이 만료됐어요'}
          {mine.status === 'expired' && canRerequest ? (
            <button
              type="button"
              disabled={rerequesting}
              onClick={rerequest}
              className="min-h-9 rounded-lg border border-line px-2.5 font-semibold text-ink disabled:opacity-60"
            >
              다시 요청
            </button>
          ) : null}
        </p>
      )}
      {error ? <p role="alert">{error}</p> : null}
    </div>
  );
}
