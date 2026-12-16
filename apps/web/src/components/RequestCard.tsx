import type { ApprovalView, MemberSlotStatus, RequestView } from '@dadeul/room-protocol';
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
 */
export function RequestCard({
  requestId,
  roomId,
  members,
}: {
  requestId: string;
  roomId: string;
  members: Member[];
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
  const confirmed = request.candidates.find((c) => c.id === request.confirmed_candidate_id);

  return (
    <section aria-labelledby={titleId} className="rounded-[14px] border border-line bg-surface p-3">
      <h2 id={titleId} className="mb-1 text-[13.5px] font-semibold">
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
                <div className="flex items-center justify-between gap-2">
                  <b className="font-semibold">{when.format(new Date(c.start))}</b>
                  {request.status === 'voting' ? (
                    <span className="flex gap-1">
                      <button
                        type="button"
                        disabled={busy || mine}
                        aria-pressed={mine}
                        onClick={() => act(() => api.vote(requestId, c.id))}
                        className="min-h-9 rounded-lg border border-line px-2.5 disabled:opacity-60"
                      >
                        {mine ? '투표함' : '투표'}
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
                {c.voters.length ? (
                  <p className="text-[11px]">투표: {c.voters.map(name).join(', ')}</p>
                ) : null}
              </li>
            );
          })}
        </ul>
      )}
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
        <button
          type="button"
          onClick={download}
          className="min-h-9 rounded-lg border border-line px-2.5 font-semibold"
        >
          캘린더 파일(ICS) 받기
        </button>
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
