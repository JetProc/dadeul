import {
  type ApprovalView,
  type MemberSlotStatus,
  type RequestView,
  withKoreanParticle,
} from '@dadeul/room-protocol';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useId, useState } from 'react';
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
  readOnly = false,
}: {
  requestId: string;
  roomId: string;
  members: Member[];
  card?: 'vote' | 'confirmation';
  readOnly?: boolean;
}) {
  const api = useRoomApi();
  const queryClient = useQueryClient();
  const titleId = useId();
  const key = [...api.scope, 'request', requestId];
  const {
    data: request,
    isError,
    refetch,
  } = useQuery({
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
    return (
      <div
        role="alert"
        className="felt-surface flex flex-col items-center gap-2 rounded-card border border-line p-4 text-center"
      >
        <p className="text-sm text-sub">약속 카드를 불러오지 못했어요</p>
        <button
          type="button"
          onClick={() => void refetch()}
          className="min-h-11 rounded-lg border border-line px-3 text-sm font-semibold text-brand-ink"
        >
          다시 시도
        </button>
      </div>
    );
  if (!request)
    return (
      <div
        role="status"
        className="felt-surface flex items-center justify-center gap-2 rounded-card border border-line p-4 text-sm text-sub"
      >
        <span
          aria-hidden
          className="spinner size-4 rounded-full border-2 border-line border-t-brand"
        />
        약속 카드를 불러오는 중
      </div>
    );
  const name = (id: string) => members.find((m) => m.id === id)?.name ?? '나간 구성원';
  const confirmed =
    card === 'confirmation'
      ? request.candidates.find((c) => c.id === request.confirmed_candidate_id)
      : undefined;

  return (
    <section aria-labelledby={titleId} className="felt-surface rounded-card border border-line p-4">
      <h2 id={titleId} className="mb-2 text-base font-semibold">
        {request.title}
        <span className="ml-2 text-meta font-normal text-sub">
          {request.status === 'confirmed'
            ? '확정됨'
            : request.status === 'cancelled'
              ? '취소됨'
              : '투표 중'}
        </span>
      </h2>
      {confirmed ? (
        <>
          <p className="text-sm">{when.format(new Date(confirmed.start))}</p>
          <CalendarApproval
            requestId={requestId}
            canRerequest={request.can_rerequest_approval}
            onExpired={() => void refetch()}
            readOnly={readOnly}
          />
        </>
      ) : (
        <ul>
          {request.candidates.map((c) => {
            const mine = request.my_vote === c.id;
            return (
              <li
                key={c.id}
                data-selected={mine ? 'true' : undefined}
                className={`mt-2 rounded-2xl border px-3 py-2 text-sm ${mine ? 'border-brand bg-brand-soft' : 'border-line bg-surface'}`}
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <b className="font-semibold">{when.format(new Date(c.start))}</b>
                  {request.status === 'voting' ? (
                    <span className="flex gap-1">
                      <button
                        type="button"
                        disabled={readOnly || busy || (mine && request.my_vote_by !== 'agent')}
                        aria-pressed={mine}
                        onClick={() => act(() => api.vote(requestId, c.id))}
                        className="felt-control felt-press min-h-11 rounded-md border border-line px-3 disabled:opacity-60"
                      >
                        {mine ? (request.my_vote_by === 'agent' ? '직접 투표' : '투표함') : '투표'}
                      </button>
                      {request.can_confirm ? (
                        <button
                          type="button"
                          disabled={readOnly || busy}
                          onClick={() => act(() => api.confirmRequest(requestId, c.id))}
                          className="felt-brand felt-press min-h-11 rounded-md bg-brand px-3 font-semibold text-on-brand hover:bg-brand-ink disabled:opacity-60"
                        >
                          확정
                        </button>
                      ) : null}
                    </span>
                  ) : null}
                </div>
                <p className="mt-2 text-meta text-sub">
                  {c.statuses
                    .map((s) => `${name(s.user_id)} ${STATUS_LABEL[s.status]}`)
                    .join(' · ')}
                </p>
                {c.votes.length ? (
                  <p className="text-meta">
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
          readOnly={readOnly}
          onCancel={() => act(() => api.clearVote(requestId))}
        />
      ) : null}
      {request.can_cancel ? (
        <button
          type="button"
          disabled={readOnly || busy}
          onClick={() => act(() => api.cancelRequest(requestId))}
          className="mt-2 min-h-11 px-3 text-sm text-sub disabled:opacity-60"
        >
          요청 취소
        </button>
      ) : null}
      {readOnly ? (
        <p role="status" className="mt-2 text-meta text-sub-chip">
          AI 연결이 끊겨 지금은 투표·확정·승인을 할 수 없어요. 거절과 나가기는 계속 할 수 있어요.
        </p>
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
  readOnly,
  onCancel,
}: {
  requestId: string;
  candidateStart: string | undefined;
  busy: boolean;
  readOnly: boolean;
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
    <div role="status" className="felt-toast mt-2 px-3 py-2 text-meta text-brand-ink">
      <p>
        {withKoreanParticle(`내 AI(${provider})`, '이/가')}{' '}
        {candidateStart ? `${when.format(new Date(candidateStart))}에 ` : ''}
        대신 투표했어요. 다른 후보의 투표 버튼으로 바꿀 수 있어요.
      </p>
      <button
        type="button"
        disabled={readOnly || busy}
        onClick={onCancel}
        className="mt-1 min-h-11 rounded-lg border border-line px-3 font-semibold disabled:opacity-60"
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
  onExpired,
  readOnly,
}: {
  requestId: string;
  canRerequest: boolean;
  onExpired: () => void;
  readOnly: boolean;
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
        if (fresh?.status === 'expired') onExpired();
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
    <div className="mt-2 text-meta">
      {mine.status === 'pending' ? (
        <div className="flex flex-wrap items-center gap-2">
          <span>승인 대기 중</span>
          <span>내 캘린더에 추가할까요?</span>
          <button
            type="button"
            disabled={readOnly}
            onClick={() => decide(true)}
            className="min-h-11 rounded-lg bg-brand-ink px-3 font-semibold text-on-brand disabled:opacity-50"
          >
            승인
          </button>
          <button type="button" onClick={() => decide(false)} className="min-h-11 px-3 text-sub">
            거절
          </button>
        </div>
      ) : mine.status === 'approved' || mine.status === 'consumed' ? (
        <>
          <span>캘린더 추가를 승인했어요.</span>
          <button
            type="button"
            onClick={download}
            className="min-h-11 rounded-lg border border-line px-3 font-semibold"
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
              disabled={readOnly || rerequesting}
              onClick={rerequest}
              className="min-h-11 rounded-lg border border-line px-3 font-semibold text-ink disabled:opacity-60"
            >
              다시 요청
            </button>
          ) : null}
        </p>
      )}
      {error ? (
        <p role="alert" className="mt-1 text-meta text-brand-ink">
          {error}
        </p>
      ) : null}
    </div>
  );
}
