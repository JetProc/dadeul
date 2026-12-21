import {
  type ApprovalView,
  type MemberSlotStatus,
  type RequestView,
  withKoreanParticle,
} from '@dadeul/room-protocol';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { CalendarCheck, CalendarX, Check, ChevronDown, Download, X } from 'lucide-react';
import { useEffect, useId, useState } from 'react';
import { type Member, useCurrentUser, useRoomApi } from '../api';
import { Avatar } from './Avatar';
import { Icon } from './Icon';

const STATUS_LABEL: Record<MemberSlotStatus, string> = {
  free: '가능',
  tentative: '아마 가능',
  unavailable: '어려움',
  private: '비공개',
};

const monthOf = new Intl.DateTimeFormat('ko-KR', { month: 'long' });
const dayOf = new Intl.DateTimeFormat('ko-KR', { day: 'numeric' });
const weekdayOf = new Intl.DateTimeFormat('ko-KR', { weekday: 'long' });
const clock = new Intl.DateTimeFormat('ko-KR', { hour: 'numeric', minute: '2-digit' });

const STATUS_CHIP = {
  voting: { label: '투표 중', className: 'bg-brand-soft text-brand-ink' },
  open: { label: '투표 중', className: 'bg-brand-soft text-brand-ink' },
  confirmed: { label: '확정됨', className: 'bg-guard-soft text-guard-chip' },
  cancelled: { label: '취소됨', className: 'bg-fill text-sub' },
} as const;

/** Calendar-page tile plus the day and time range of the confirmed slot. */
function ConfirmedSlot({ start, end }: { start: string; end: string }) {
  const from = new Date(start);
  const to = new Date(end);
  return (
    <div className="flex items-center gap-3">
      <span
        aria-hidden
        className="flex w-12 shrink-0 flex-col overflow-hidden rounded-action border border-line bg-surface text-center"
      >
        <span className="bg-brand py-0.5 text-[11px] leading-4 font-semibold text-on-brand">
          {monthOf.format(from)}
        </span>
        <span className="py-1 text-lg leading-6 font-bold text-ink tabular-nums">
          {dayOf.format(from).replace('일', '')}
        </span>
      </span>
      <p className="min-w-0">
        <span className="block text-base font-semibold text-ink">
          {weekdayOf.format(from)} {clock.format(from)}
        </span>
        <span className="block text-meta text-sub tabular-nums">
          <span className="sr-only">{when.format(from)}, </span>
          {clock.format(to)}까지
        </span>
      </p>
    </div>
  );
}

const when = new Intl.DateTimeFormat('ko-KR', {
  month: 'long',
  day: 'numeric',
  weekday: 'short',
  hour: 'numeric',
  minute: '2-digit',
});

/**
 * A live vote or confirmation card for a scheduling request (spec 017 FR-007). Computed
 * availability shows only what members share (S-03); votes are shown with names. The confirm
 * buttons show only to the requester, as a quiet text action so voting stays the main action
 * (screen feedback 2026-12-21). The server still lets the room owner confirm (S-01).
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
  const me = useCurrentUser();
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
        className="felt-surface flex flex-col items-start gap-2 rounded-card border border-line p-4 text-left"
      >
        <p className="text-sm text-sub">약속 카드를 불러오지 못했어요</p>
        <button
          type="button"
          onClick={() => void refetch()}
          className="min-h-12 rounded-action border border-line px-3 text-sm font-semibold text-brand-ink"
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

  const candidateList = (
    <>
      <ul>
        {request.candidates.map((c) => {
          const mine = request.my_vote === c.id;
          const voting = request.status === 'voting';
          const chosen = request.status === 'confirmed' && c.id === request.confirmed_candidate_id;
          const row = voting
            ? mine
              ? 'border-brand bg-brand-soft'
              : 'border-line'
            : chosen
              ? 'border-guard bg-guard-soft'
              : 'border-line text-sub';
          return (
            <li
              key={c.id}
              data-selected={voting && mine ? 'true' : undefined}
              data-confirmed={chosen || undefined}
              className={`felt-row mt-2 rounded-xl border px-3 py-2 text-sm ${row}`}
            >
              <div
                className={`flex items-center justify-between gap-2 ${voting ? 'min-h-12' : ''}`}
              >
                <b
                  className={`min-w-0 break-keep ${voting || chosen ? 'font-semibold' : 'font-medium'}`}
                >
                  {when.format(new Date(c.start))}
                </b>
                {request.status === 'voting' ? (
                  <span className="flex shrink-0 items-center gap-1">
                    {request.can_confirm && me.data?.id === request.requester_id ? (
                      <button
                        type="button"
                        disabled={readOnly || busy}
                        onClick={() => act(() => api.confirmRequest(requestId, c.id))}
                        className="felt-press min-h-12 rounded-action px-3 text-sm text-sub hover:bg-fill hover:text-ink focus-visible:outline-2 focus-visible:outline-brand disabled:opacity-60"
                      >
                        확정
                      </button>
                    ) : null}
                    <button
                      type="button"
                      disabled={readOnly || busy || (mine && request.my_vote_by !== 'agent')}
                      aria-pressed={mine}
                      aria-label={
                        mine ? (request.my_vote_by === 'agent' ? '직접 투표' : '투표함') : '투표'
                      }
                      aria-describedby={`${c.id}-votes`}
                      onClick={() => act(() => api.vote(requestId, c.id))}
                      className={`felt-press inline-flex min-h-12 min-w-14 items-center justify-center gap-1 rounded-action border px-3 font-semibold tabular-nums disabled:opacity-100 ${
                        mine && request.my_vote_by !== 'agent'
                          ? 'border-brand bg-brand text-on-brand'
                          : 'border-line bg-surface text-ink hover:bg-fill'
                      }`}
                    >
                      <Icon name="check" size={16} strokeWidth={2.6} />
                      <span aria-hidden>{c.votes.length}</span>
                      <span id={`${c.id}-votes`} hidden>
                        {c.votes.length}표
                      </span>
                    </button>
                  </span>
                ) : chosen ? (
                  <span className="inline-flex shrink-0 items-center gap-1 text-meta font-semibold text-guard-chip">
                    <Check aria-hidden size={14} strokeWidth={3} />
                    확정
                  </span>
                ) : (
                  <span className="shrink-0 text-meta text-sub tabular-nums">
                    {c.votes.length}표
                  </span>
                )}
              </div>
              <ul
                aria-label="멤버별 가능 여부"
                className={`mt-2 flex flex-wrap gap-1.5 ${voting || chosen ? '' : 'opacity-60'}`}
              >
                {[
                  ...c.statuses,
                  ...c.votes
                    .filter((v) => !c.statuses.some((s) => s.user_id === v.user_id))
                    .map((v) => ({ user_id: v.user_id, status: 'private' as const })),
                ].map((s) => {
                  const member = members.find((m) => m.id === s.user_id);
                  const vote = c.votes.find((v) => v.user_id === s.user_id);
                  const label = [
                    name(s.user_id),
                    STATUS_LABEL[s.status],
                    vote
                      ? vote.by === 'agent'
                        ? `${name(s.user_id)}의 ${withKoreanParticle(`AI(${vote.provider_name ?? 'AI'})`, '이/가')} 대신 투표`
                        : '투표함'
                      : '',
                  ]
                    .filter(Boolean)
                    .join(', ');
                  return (
                    <li key={s.user_id} data-status={s.status} className="relative">
                      <Avatar
                        name={name(s.user_id)}
                        label={label}
                        photoId={member?.photoId}
                        tone={member?.tone ?? 1}
                        size="md"
                        absent={s.status === 'unavailable' || s.status === 'private' || !member}
                      />
                      {s.status === 'tentative' ? (
                        <span
                          aria-hidden
                          className="absolute -top-1.5 -right-1.5 grid size-[18px] place-items-center rounded-full border border-line bg-surface text-[11px] leading-none font-bold text-sub"
                        >
                          ?
                        </span>
                      ) : null}
                      {vote ? (
                        <span
                          aria-hidden
                          data-vote={vote.by}
                          className={`absolute -right-1 -bottom-1 grid size-[18px] place-items-center rounded-full border-2 ${
                            vote.by === 'agent'
                              ? 'border-brand bg-surface text-brand'
                              : 'border-surface bg-brand text-on-brand'
                          }`}
                        >
                          <Icon name="check" size={10} strokeWidth={3.6} />
                        </span>
                      ) : null}
                    </li>
                  );
                })}
              </ul>
            </li>
          );
        })}
      </ul>
      {request.status === 'voting' ? (
        <p aria-hidden className="mt-3 flex items-center gap-3 text-meta text-sub">
          <span className="inline-flex items-center gap-1">
            <span className="grid size-4 place-items-center rounded-full bg-brand text-on-brand">
              <Check size={10} strokeWidth={3.6} />
            </span>
            투표
          </span>
          <span className="inline-flex items-center gap-1">
            <span className="grid size-[18px] place-items-center rounded-full border border-line bg-surface text-[11px] leading-none font-bold">
              ?
            </span>
            아마 가능
          </span>
          <span className="inline-flex items-center gap-1">
            <span className="size-4 rounded-[5px] bg-absent" />
            어려움
          </span>
        </p>
      ) : null}
    </>
  );

  // After confirming or cancelling, the vote card is only the record: fold it so the
  // confirmation card below is the one place that shows the result.
  if (card === 'vote' && request.status !== 'voting' && request.status !== 'open') {
    return (
      <section
        aria-labelledby={titleId}
        className="felt-surface rounded-card border border-line px-4"
      >
        <details className="group">
          <summary className="flex min-h-12 cursor-pointer list-none items-center gap-2 text-sm text-sub [&::-webkit-details-marker]:hidden">
            <ChevronDown
              aria-hidden
              size={16}
              className="shrink-0 transition-transform group-open:rotate-180"
            />
            <h2 id={titleId} className="min-w-0 flex-1 truncate font-semibold">
              {request.title} 투표 기록
            </h2>
            <span className="sr-only">{STATUS_CHIP[request.status].label}</span>
            <span className="shrink-0 text-meta tabular-nums">
              {request.candidates.reduce((n, c) => n + c.votes.length, 0)}표
            </span>
          </summary>
          <div className="pb-3">{candidateList}</div>
        </details>
      </section>
    );
  }

  return (
    <section aria-labelledby={titleId} className="felt-surface rounded-card border border-line p-4">
      <h2 id={titleId} className="mb-3 flex flex-wrap items-center gap-2 text-base font-semibold">
        <span className="min-w-0 break-keep">{request.title}</span>
        <span
          className={`inline-flex items-center gap-1 rounded-chip px-2 py-0.5 text-meta font-semibold ${STATUS_CHIP[request.status].className}`}
        >
          {request.status === 'confirmed' ? <Check aria-hidden size={13} strokeWidth={3} /> : null}
          {STATUS_CHIP[request.status].label}
        </span>
      </h2>
      {confirmed ? (
        <>
          <ConfirmedSlot start={confirmed.start} end={confirmed.end} />
          <CalendarApproval
            requestId={requestId}
            canRerequest={request.can_rerequest_approval}
            onExpired={() => void refetch()}
            readOnly={readOnly}
          />
        </>
      ) : (
        candidateList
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
          className="mt-2 min-h-12 px-3 text-sm text-sub disabled:opacity-60"
        >
          요청 취소
        </button>
      ) : null}
      {readOnly ? (
        <p role="status" className="mt-2 text-meta text-sub-chip">
          AI 연결이 끊겨 지금은 투표, 확정, 승인을 할 수 없어요. 거절과 나가기는 계속 할 수 있어요.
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
    <div role="status" className="felt-toast mt-2 px-3 py-2 text-footnote text-brand-ink">
      <p>
        {withKoreanParticle(`내 AI(${provider})`, '이/가')}{' '}
        {candidateStart ? `${when.format(new Date(candidateStart))}에 ` : ''}
        대신 투표했어요. 다른 후보의 투표 버튼으로 바꿀 수 있어요.
      </p>
      <button
        type="button"
        disabled={readOnly || busy}
        onClick={onCancel}
        className="mt-1 min-h-12 rounded-action border border-line px-3 font-semibold disabled:opacity-60"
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
  const secondary =
    'felt-control felt-press inline-flex min-h-12 items-center justify-center gap-1.5 rounded-action border border-line bg-surface px-4 text-sm font-semibold text-ink hover:bg-fill focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand disabled:opacity-60';
  return (
    <div className="mt-4 border-t border-dashed border-line pt-4">
      {mine.status === 'pending' ? (
        <>
          <p className="flex items-center gap-2 text-sm font-semibold text-ink">
            <CalendarCheck aria-hidden size={18} className="text-brand" />내 캘린더에 추가할까요?
          </p>
          <div className="mt-3 grid grid-cols-2 gap-2">
            <button type="button" onClick={() => decide(false)} className={secondary}>
              거절
            </button>
            <button
              type="button"
              disabled={readOnly}
              onClick={() => decide(true)}
              className="felt-brand felt-press inline-flex min-h-12 items-center justify-center rounded-action bg-brand px-4 text-sm font-semibold text-on-brand hover:bg-brand-ink focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand"
            >
              승인
            </button>
          </div>
        </>
      ) : mine.status === 'approved' || mine.status === 'consumed' ? (
        <>
          <p className="flex items-center gap-2 text-sm font-semibold text-guard-chip">
            <CalendarCheck aria-hidden size={18} />
            캘린더 추가를 승인했어요.
          </p>
          <button type="button" onClick={download} className={`${secondary} mt-3 w-full`}>
            <Download aria-hidden size={16} />
            캘린더 파일(ICS) 받기
          </button>
        </>
      ) : (
        <>
          <p className="flex items-center gap-2 text-sm text-sub">
            {mine.status === 'rejected' ? (
              <X aria-hidden size={18} />
            ) : (
              <CalendarX aria-hidden size={18} />
            )}
            <span>
              {mine.status === 'rejected' ? '캘린더 추가를 거절했어요' : '승인 요청이 만료됐어요'}
            </span>
          </p>
          {mine.status === 'expired' && canRerequest ? (
            <button
              type="button"
              disabled={readOnly || rerequesting}
              onClick={rerequest}
              className={`${secondary} mt-3 w-full`}
            >
              다시 요청
            </button>
          ) : null}
        </>
      )}
      {error ? (
        <p role="alert" className="mt-1 text-footnote text-brand-ink">
          {error}
        </p>
      ) : null}
    </div>
  );
}
