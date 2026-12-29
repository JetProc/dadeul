import { JOIN_CAPABILITIES_FULL, JOIN_MESSAGES, JOIN_SERVICE_NAMES } from '@dadeul/room-protocol';
import { useQueryClient } from '@tanstack/react-query';
import { useCallback, useEffect, useRef, useState } from 'react';
import {
  type CurrentLink,
  cancelLink,
  currentLinkKeyFor,
  decideLink,
  type IssuedCode,
  type IssuedLink,
  issueCode,
  issueLink,
  type ReadOnlyApproved,
  readOnlyDecision,
  revokeReadOnly,
  useConnectOptions,
  useCurrentLink,
  useRoomsForConnect,
} from '../../api/agents';
import { ApiError, getCsrfToken } from '../../api/http';
import { FeltAccordion, FeltToast } from '../../components/FeltControls';
import { Notice } from '../../components/Notice';
import { ReadOnlyApproval } from './ReadOnlyApproval';
import { ServiceIcon } from './ServiceIcon';
import { useConnectionSession } from './use-connection-session';

const focus =
  'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-ink disabled:opacity-50';
/** The one main action of a step: full width, 48px. */
const primary = `felt-brand felt-press inline-flex w-full items-center justify-center bg-brand px-4 text-base font-semibold text-on-brand hover:bg-brand-ink ${focus}`;
/** Paired choice (거절 · 승인): 48px, half width each. */
const choice = `felt-control felt-press inline-flex items-center justify-center bg-surface px-4 text-base font-semibold text-ink hover:bg-fill ${focus}`;
/** Quiet inline actions (다시 만들기 · 링크 취소): 40px visible, 48px+ touch area. */
const quiet = `felt-control felt-press felt-compact inline-flex max-w-full [overflow-wrap:anywhere] shrink-0 items-center justify-center bg-surface px-4 text-sm font-semibold text-ink hover:bg-fill ${focus}`;
/** A step inside the single connect card, separated by a dashed stitch instead of a nested box. */
const step = 'felt-step flex flex-col gap-3';
const copyBox =
  'min-h-12 rounded-2xl border border-line bg-bg p-3 text-sm leading-relaxed text-ink select-all [overflow-wrap:anywhere]';

function approvedRoomName(current: unknown, fallback: string): string {
  const name = (current as { room_name?: unknown } | null)?.room_name;
  return typeof name === 'string' && name ? name : fallback;
}

function failureMessage(error: unknown): string {
  if (error instanceof ApiError) {
    const body = error.body as { error?: string; message?: string } | undefined;
    if (error.status === 429) return JOIN_MESSAGES.rate_limited;
    if (body?.error === 'code_mismatch' || error.status === 404) return JOIN_MESSAGES.mismatch;
    if (body?.error === 'include_required') return JOIN_MESSAGES.link_invalid;
    if (body?.message) return body.message;
  }
  return JOIN_MESSAGES.link_invalid;
}

/**
 * Spec 035 "내 AI 데려오기": six service chips, one copy box with the exact sentence, the
 * pre-copy warning, 4-digit number matching, read-only approval, one-time summary link and the
 * collapsed advanced connection. No automatic action is created by connecting.
 */
export function ConnectLink({ next }: { next?: string } = {}) {
  const session = useConnectionSession();
  return <LinkForm key={session.me.data?.id} session={session} next={next} />;
}

function LinkForm({
  session,
  next,
}: {
  session: ReturnType<typeof useConnectionSession>;
  next?: string;
}) {
  const queryClient = useQueryClient();
  const { me, scope, isCurrent, guardClick, verifyOwner } = session;
  const signedOut = me.isSuccess && !me.data?.displayName;
  const currentLinkKey = currentLinkKeyFor(scope);
  const linkQuery = useCurrentLink({ ownerId: scope, refetchInterval: 1500, verifyOwner });
  const rooms = useRoomsForConnect(scope);
  const options = useConnectOptions();
  const [addressCopied, setAddressCopied] = useState(false);
  const [issued, setIssued] = useState<IssuedLink | null>(null);
  const [now, setNow] = useState(() => Date.now());
  const [problem, setProblem] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [busy, setBusy] = useState(false);
  const [recoveringCancel, setRecoveringCancel] = useState(false);
  const [endedId, setEndedId] = useState<string | null>(null);
  // The server returns the summary link only once. Keep its target across same-owner refetches.
  const [approval, setApproval] = useState<(ReadOnlyApproved & { request_id: string }) | null>(
    null,
  );
  const [summaryCopied, setSummaryCopied] = useState(false);
  const [includePlan, setIncludePlan] = useState(true);
  const [includeMessages, setIncludeMessages] = useState(true);
  const [roomChoice, setRoomChoice] = useState<string | null | undefined>(undefined);
  const [pairingCode, setPairingCode] = useState<IssuedCode | null>(null);
  const [pairingProblem, setPairingProblem] = useState<string | null>(null);
  const [pairingBusy, setPairingBusy] = useState(false);
  const selectedRoom = roomChoice === undefined ? (rooms.data?.[0]?.id ?? null) : roomChoice;
  const refreshAccountGate = useCallback(() => {
    void queryClient.invalidateQueries({ queryKey: ['auth', 'me'] });
    void queryClient.invalidateQueries({ queryKey: ['agent-connections'] });
  }, [queryClient]);

  const current = linkQuery.data ?? null;
  const currentActive = current && endedId !== current.request_id ? current : null;
  const conflictingTarget =
    issued && currentActive && issued.request_id !== currentActive.request_id;
  const cancelId = conflictingTarget ? undefined : (issued ?? currentActive)?.request_id;
  const superseded =
    approval &&
    linkQuery.isSuccess &&
    (currentActive?.request_id !== approval.request_id ||
      currentActive.status === 'revoked' ||
      currentActive.status === 'locked');
  const readOnlyResult = superseded ? null : approval;
  useEffect(() => {
    if (superseded) setApproval(null);
  }, [superseded]);
  const currentStatus = currentActive?.status as string | undefined;
  const pendingActive =
    currentActive &&
    (currentStatus === 'full_pending' ||
      currentStatus === 'full_approved' ||
      currentStatus === 'pending' ||
      currentStatus === 'approved')
      ? currentActive
      : null;
  const issuedActive = !readOnlyResult && currentActive?.status === 'issued' ? currentActive : null;
  const readOnlyActive =
    currentActive && currentStatus === 'read_only_approved' ? currentActive : null;
  const expiresAt =
    pendingActive?.expires_at ?? issued?.expires_at ?? issuedActive?.expires_at ?? null;
  const expired = expiresAt !== null && new Date(expiresAt).getTime() <= now;

  const csrf = me.data?.csrf_token;
  const refetchOwner = me.refetch;
  useEffect(() => {
    // A sibling tab can sign in while this window stays visible and current is still pending.
    const checkCookie = () => {
      if (scope && csrf && getCsrfToken() !== csrf) void refetchOwner();
    };
    const timer = setInterval(() => {
      setNow(Date.now());
      checkCookie();
    }, 1000);
    window.cookieStore?.addEventListener('change', checkCookie);
    return () => {
      clearInterval(timer);
      window.cookieStore?.removeEventListener('change', checkCookie);
    };
  }, [scope, csrf, refetchOwner]);

  useEffect(() => {
    if (expired && (issued || pendingActive || issuedActive)) {
      setIssued(null);
      setProblem(JOIN_MESSAGES.link_invalid);
    }
  }, [expired, issued, pendingActive, issuedActive]);

  useEffect(() => {
    if (recoveringCancel && scope && linkQuery.isSuccess) setRecoveringCancel(false);
  }, [recoveringCancel, scope, linkQuery.isSuccess]);

  const previousStatus = useRef<string | undefined>(undefined);
  useEffect(() => {
    if (!scope || !linkQuery.isSuccess) return;
    const previous = previousStatus.current;
    previousStatus.current = currentStatus;
    const wasConnecting =
      previous === 'issued' ||
      previous === 'full_pending' ||
      previous === 'full_approved' ||
      previous === 'pending' ||
      previous === 'approved' ||
      previous === 'read_only_approved';
    const finished =
      currentStatus === undefined || currentStatus === 'revoked' || currentStatus === 'locked';
    if (wasConnecting && finished) refreshAccountGate();
  }, [currentStatus, refreshAccountGate, scope, linkQuery.isSuccess]);

  async function startLink() {
    setBusy(true);
    setProblem(null);
    setCopied(false);
    setSummaryCopied(false);
    setEndedId(null);
    try {
      if (!(await verifyOwner())) return;
      const next = await issueLink(selectedRoom);
      if (!isCurrent()) return;
      setApproval(null);
      setIssued(next);
      setNow(Date.now());
      await queryClient.invalidateQueries({ queryKey: currentLinkKey });
    } catch (error) {
      if (!isCurrent()) return;
      setProblem(failureMessage(error));
    } finally {
      setBusy(false);
    }
  }

  async function copySentence() {
    const sentence = issued?.sentence ?? issuedActive?.sentence;
    if (!sentence || !(await session.verifyCopy())) return;
    try {
      if (!session.confirmSession()) return;
      await navigator.clipboard.writeText(sentence);
      setCopied(true);
      setProblem(null);
    } catch {
      setProblem(JOIN_MESSAGES.copy_failed);
    }
  }

  function reloadTarget() {
    setIssued(null);
    setApproval(null);
    setRecoveringCancel(true);
    queryClient.removeQueries({ queryKey: currentLinkKey, exact: true });
    void session.recheck();
  }

  async function cancelActive() {
    const ownerId = me.data?.id;
    if (!ownerId || !cancelId || !csrf || busy) return;
    // The issue response can arrive before the first poll. Never retarget a click to a later poll.
    const stillDisplayed = () => {
      const latest = queryClient.getQueryData<CurrentLink | null>(currentLinkKey);
      return isCurrent() && (latest ? latest.request_id === cancelId : !currentActive);
    };
    setBusy(true);
    setProblem(null);
    try {
      if (!(await verifyOwner()) || !stillDisplayed() || !session.confirmSession()) return;
      // A poll may clear the request before cancellation settles. Drop its one-time
      // sentence now, since a late response must never update a replacement request.
      setIssued(null);
      await cancelLink(cancelId, ownerId, csrf);
      if (!stillDisplayed()) return;
      setEndedId(cancelId);
      setApproval(null);
      queryClient.setQueryData(currentLinkKey, null);
      setProblem(JOIN_MESSAGES.link_invalid);
      await queryClient.invalidateQueries({ queryKey: currentLinkKey });
    } catch {
      if (!stillDisplayed()) return;
      setProblem('링크를 취소하지 못했어요. 연결 요청을 다시 확인해 주세요.');
      reloadTarget();
    } finally {
      setBusy(false);
    }
  }

  async function answer(approve: boolean) {
    if (!pendingActive) return;
    setBusy(true);
    setProblem(null);
    try {
      if (!(await verifyOwner())) return;
      await decideLink(
        pendingActive.request_id,
        approve,
        approve ? pendingActive.user_code : undefined,
      );
      if (!isCurrent()) return;
      if (!approve) {
        setEndedId(pendingActive.request_id);
        setProblem(JOIN_MESSAGES.link_invalid);
      }
      await queryClient.invalidateQueries({ queryKey: currentLinkKey });
      if (isCurrent()) refreshAccountGate();
    } catch (error) {
      if (!isCurrent()) return;
      setProblem(failureMessage(error));
      if (approve && error instanceof ApiError && (error.status === 400 || error.status === 429)) {
        setEndedId(pendingActive.request_id);
      }
      void queryClient.invalidateQueries({ queryKey: currentLinkKey });
    } finally {
      setBusy(false);
    }
  }

  async function approveReadOnly() {
    if (!issuedActive && !currentActive) return;
    const target = issuedActive ?? currentActive;
    if (!target || target.room_id === null) return;
    const include: string[] = [];
    if (includePlan) include.push('plan');
    if (includeMessages) include.push('messages');
    setBusy(true);
    setProblem(null);
    try {
      if (!(await verifyOwner())) return;
      const result = await readOnlyDecision(target.request_id, true, include, target.user_code);
      if (!isCurrent()) return;
      if ('status' in result && result.status === 'approved') {
        setIssued(null);
        setApproval({ ...result, request_id: target.request_id });
        setSummaryCopied(false);
      } else {
        setEndedId(target.request_id);
        setProblem(JOIN_MESSAGES.link_invalid);
      }
      await queryClient.invalidateQueries({ queryKey: currentLinkKey });
      if (isCurrent() && result.status === 'approved') refreshAccountGate();
    } catch (error) {
      if (!isCurrent()) return;
      setProblem(failureMessage(error));
      void queryClient.invalidateQueries({ queryKey: currentLinkKey });
    } finally {
      setBusy(false);
    }
  }

  function replaced(id: string) {
    const latest = queryClient.getQueryData<CurrentLink | null>(currentLinkKey);
    return latest !== undefined && latest?.request_id !== id;
  }

  async function copySummaryLink() {
    if (!readOnlyResult || !(await session.verifyCopy()) || replaced(readOnlyResult.request_id))
      return;
    try {
      if (!session.confirmSession()) return;
      await navigator.clipboard.writeText(readOnlyResult.summary_link);
      setSummaryCopied(true);
      setProblem(null);
    } catch {
      setProblem(JOIN_MESSAGES.copy_failed);
    }
  }

  async function stopReadOnly() {
    const id = readOnlyResult?.request_id ?? readOnlyActive?.request_id;
    if (!id || busy) return;
    setBusy(true);
    setProblem(null);
    try {
      if (!(await verifyOwner()) || replaced(id)) return;
      await revokeReadOnly(id, csrf);
      if (!isCurrent() || replaced(id)) return;
      // Revoking read-only access does not change the connected assistant.
      previousStatus.current = undefined;
      setEndedId(id);
      setApproval(null);
      setProblem(JOIN_MESSAGES.read_only_ended);
      void queryClient.invalidateQueries({ queryKey: currentLinkKey });
    } catch {
      if (isCurrent() && !replaced(id))
        setProblem('읽기 허용을 끊지 못했어요. 다시 시도해 주세요.');
    } finally {
      setBusy(false);
    }
  }

  function togglePlan(checked: boolean) {
    setIncludePlan(checked);
  }
  function toggleMessages(checked: boolean) {
    setIncludeMessages(checked);
  }

  async function copyAddress() {
    const url = options.data?.mcp_url ?? (await options.refetch()).data?.mcp_url;
    if (!url || !isCurrent()) return;
    try {
      await navigator.clipboard.writeText(url);
      setAddressCopied(true);
      setProblem(null);
    } catch {
      setProblem(JOIN_MESSAGES.copy_failed);
    }
  }

  const sentence = issued?.sentence ?? issuedActive?.sentence;
  const secondsLeft = expiresAt
    ? Math.max(0, Math.ceil((new Date(expiresAt).getTime() - now) / 1000))
    : 0;
  const showCopyCancel = !pendingActive && Boolean(issued || (issuedActive && sentence));
  const fallbackRoomName = rooms.data?.find((room) => room.id === issued?.room_id)?.name ?? '';

  async function startPairingCode() {
    if (pairingBusy) return;
    setPairingBusy(true);
    setPairingProblem(null);
    try {
      const provider = options.data?.assistants[0]?.id ?? 'claude';
      const next = await issueCode(provider);
      if (!isCurrent()) return;
      setPairingCode(next);
    } catch (error) {
      if (isCurrent()) setPairingProblem(failureMessage(error));
    } finally {
      setPairingBusy(false);
    }
  }
  if (session.checking || (!scope && !signedOut)) {
    if ((me.isError || session.blocked) && me.fetchStatus === 'idle')
      return (
        <Notice
          compact
          role="alert"
          title="로그인 상태를 확인하지 못했어요"
          action={{
            label: '다시 시도',
            onClick: () => void (session.blocked ? session.recheck() : me.refetch()),
          }}
        />
      );
    return <Notice compact loading title="로그인 상태를 확인하는 중이에요" />;
  }

  if (recoveringCancel && !linkQuery.isSuccess) {
    if (linkQuery.isError)
      return (
        <Notice
          compact
          role="alert"
          title="연결 요청을 확인하지 못했어요"
          action={{ label: '다시 시도', onClick: () => void session.recheck() }}
        />
      );
    return <Notice compact loading title="연결 요청을 확인하는 중이에요" />;
  }

  if (conflictingTarget) {
    if (busy) return <Notice compact loading title="연결 요청을 확인하는 중이에요" />;
    return (
      <Notice
        compact
        role="alert"
        title="연결 요청이 바뀌었어요"
        action={{ label: '다시 확인', onClick: reloadTarget }}
      />
    );
  }

  const approvalLink = issuedActive
    ? issuedActive
    : issued
      ? {
          ...issued,
          room_name: approvedRoomName(current, fallbackRoomName),
          status: 'issued' as const,
          user_code:
            (issued as unknown as { user_code?: string }).user_code ??
            (current as unknown as { user_code?: string } | null)?.user_code ??
            '',
          existing_connection: null,
        }
      : null;

  const remaining = (
    <p role="status" className="text-sm text-sub-chip tabular-nums">
      {JOIN_MESSAGES.remaining} {Math.floor(secondsLeft / 60)}분 {secondsLeft % 60}초
    </p>
  );
  const linkActions = (
    <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2">
      {expired ? null : remaining}
      <div className="ml-auto flex gap-2">
        <button type="button" className={quiet} disabled={busy} onClick={() => void startLink()}>
          {JOIN_MESSAGES.remake}
        </button>
        <button
          type="button"
          className={quiet}
          disabled={busy || !cancelId || !csrf}
          onClick={() => void cancelActive()}
        >
          {JOIN_MESSAGES.cancel_link}
        </button>
      </div>
    </div>
  );
  const steps = [JOIN_MESSAGES.step_copy, JOIN_MESSAGES.step_paste, JOIN_MESSAGES.step_approve];

  return (
    <section
      onClickCapture={signedOut ? undefined : guardClick}
      aria-labelledby="bring-ai"
      className="felt-surface flex flex-col gap-4 rounded-card border border-line p-4"
    >
      <div className="flex flex-col gap-1">
        <h2 id="bring-ai" className="text-xl leading-tight font-bold break-keep text-ink">
          {JOIN_MESSAGES.header}
        </h2>
        <p className="text-sm leading-relaxed break-keep text-sub-chip">
          {JOIN_MESSAGES.header_note}
        </p>
      </div>

      <ol aria-label="연결 순서" className="flex flex-col gap-2">
        {steps.map((text, index) => (
          <li key={text} className="flex items-start gap-3 text-sm leading-6 break-keep text-ink">
            <span
              aria-hidden="true"
              className="grid size-6 shrink-0 place-items-center rounded-full bg-brand-soft text-meta font-bold text-brand-ink tabular-nums"
            >
              {index + 1}
            </span>
            {text}
          </li>
        ))}
      </ol>

      <div className="flex flex-col gap-2">
        <span id="join-services" className="text-footnote text-sub-chip">
          연결할 수 있는 AI
        </span>
        <ul aria-label="연결할 수 있는 AI 비서" className="flex flex-wrap gap-x-4 gap-y-2">
          {JOIN_SERVICE_NAMES.map((name) => (
            <li
              key={name}
              className="inline-flex items-center gap-1.5 text-sm font-medium whitespace-nowrap text-ink"
            >
              <ServiceIcon service={name} size={24} />
              {name}
            </li>
          ))}
        </ul>
      </div>

      {problem ? (
        <FeltToast role="alert" tone="alert">
          {problem}
        </FeltToast>
      ) : null}
      {current && (current as { alert?: string }).alert ? (
        <FeltToast role="alert" tone="alert">
          {(current as { alert?: string }).alert}
        </FeltToast>
      ) : currentStatus === 'revoked' ? (
        <FeltToast role="status" tone="ink">
          이 연결 요청은 더 이상 활성 상태가 아니에요. 새 문장을 만들어 주세요.
        </FeltToast>
      ) : null}

      {!pendingActive && !issued && !issuedActive && !readOnlyResult && !readOnlyActive ? (
        <div className="flex flex-col gap-3">
          {rooms.data && rooms.data.length > 0 ? (
            <fieldset className="flex min-w-0 flex-col gap-2">
              <legend className="mb-2 text-sm font-semibold text-sub">어디에 연결할까요?</legend>
              <div className="flex flex-wrap gap-x-2 gap-y-3">
                <button
                  type="button"
                  aria-pressed={selectedRoom === null}
                  className={`${quiet} aria-pressed:border-brand aria-pressed:bg-brand-soft aria-pressed:text-brand-ink`}
                  onClick={() => setRoomChoice(null)}
                >
                  방 없이 계정에 연결
                </button>
                {rooms.data.map((room) => (
                  <button
                    key={room.id}
                    type="button"
                    aria-pressed={selectedRoom === room.id}
                    className={`${quiet} aria-pressed:border-brand aria-pressed:bg-brand-soft aria-pressed:text-brand-ink`}
                    onClick={() => setRoomChoice(room.id)}
                  >
                    {room.name}
                  </button>
                ))}
              </div>
            </fieldset>
          ) : null}
          <button
            type="button"
            className={primary}
            disabled={busy}
            onClick={() => void startLink()}
          >
            {JOIN_MESSAGES.bring_ai}
          </button>
        </div>
      ) : null}

      {(issued || (issuedActive && sentence)) && sentence ? (
        <div className={step}>
          {currentActive?.room_id === null ? (
            <RoomLabel name={null} />
          ) : currentActive?.room_name ? (
            <RoomLabel name={currentActive.room_name} />
          ) : null}
          <p className="text-sm leading-relaxed break-keep text-sub-chip">
            {JOIN_MESSAGES.pre_copy_warning}
          </p>
          <p className={copyBox}>{sentence}</p>
          <button
            type="button"
            className={primary}
            disabled={busy || expired}
            onClick={() => void copySentence()}
          >
            {JOIN_MESSAGES.copy_sentence}
          </button>
          {copied ? <FeltToast tone="ink">문장을 복사했어요.</FeltToast> : null}
          {expired ? (
            <FeltToast role="alert" tone="alert">
              {JOIN_MESSAGES.link_invalid}
            </FeltToast>
          ) : null}
          {showCopyCancel ? linkActions : expired ? null : remaining}
        </div>
      ) : null}

      {issuedActive && !issued && !sentence ? (
        <div className={step}>
          <p className="text-sm leading-relaxed break-keep text-sub-chip">
            {JOIN_MESSAGES.pre_copy_warning}
          </p>
          {linkActions}
        </div>
      ) : null}

      {pendingActive ? (
        <div className={step}>
          <RoomLabel name={pendingActive.room_id === null ? null : pendingActive.room_name} />
          <p className="text-base font-semibold break-keep text-ink">
            {pendingActive.confirmation}
          </p>
          <p className="text-sm text-sub-chip">{JOIN_MESSAGES.number_guide}</p>
          <fieldset
            aria-label="4자리 숫자"
            className="border-0 p-0 text-4xl font-bold tracking-widest tabular-nums text-brand-ink"
          >
            {pendingActive.user_code}
          </fieldset>
          <p className="text-sm leading-relaxed break-keep">
            {pendingActive.capabilities ?? JOIN_CAPABILITIES_FULL}
          </p>
          {pendingActive.existing_connection ? (
            <div className="rounded-sm bg-fill p-3 text-sm break-keep">
              <p>지금 연결된 비서: {pendingActive.existing_connection.provider_name}</p>
              <p>{pendingActive.warning ?? JOIN_MESSAGES.existing_warning}</p>
            </div>
          ) : null}
          <p className="text-sm font-semibold break-keep">{JOIN_MESSAGES.approve_prompt_a}</p>
          <p className="text-sm break-keep text-sub-chip">{JOIN_MESSAGES.mismatch}</p>
          {(pendingActive.status as string) === 'full_pending' ||
          (pendingActive.status as string) === 'pending' ? (
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                className={choice}
                disabled={busy}
                onClick={() => void answer(false)}
              >
                {JOIN_MESSAGES.reject}
              </button>
              <button
                type="button"
                className={primary}
                disabled={busy}
                onClick={() => void answer(true)}
              >
                {JOIN_MESSAGES.approve}
              </button>
            </div>
          ) : (
            <FeltToast tone="ink">승인했어요. 비서가 연결을 마무리하는 중이에요.</FeltToast>
          )}
          {!showCopyCancel ? (
            <button
              type="button"
              className={`${quiet} self-end`}
              disabled={busy || !cancelId || !csrf}
              onClick={() => void cancelActive()}
            >
              {JOIN_MESSAGES.cancel_link}
            </button>
          ) : null}
        </div>
      ) : null}

      {readOnlyResult ? (
        <div className={step}>
          {readOnlyResult.room_name ? <RoomLabel name={readOnlyResult.room_name} /> : null}
          <p role="status" className="text-sm leading-relaxed break-keep">
            {JOIN_MESSAGES.read_only_complete}
          </p>
          <p className="text-sm break-keep text-sub-chip">{JOIN_MESSAGES.summary_link_warning}</p>
          <p className={copyBox}>{readOnlyResult.summary_link}</p>
          <button
            type="button"
            className={primary}
            disabled={busy}
            onClick={() => void copySummaryLink()}
          >
            {JOIN_MESSAGES.copy_summary_link}
          </button>
          {summaryCopied ? <FeltToast tone="ink">요약 링크를 복사했어요.</FeltToast> : null}
          <button
            type="button"
            className={`${quiet} self-end`}
            disabled={busy}
            onClick={() => void stopReadOnly()}
          >
            {JOIN_MESSAGES.read_only_stop}
          </button>
        </div>
      ) : readOnlyActive && readOnlyActive.room_id !== null ? (
        <div className={step}>
          <RoomLabel name={readOnlyActive.room_name} />
          <p className="text-sm text-sub-chip">{JOIN_MESSAGES.number_guide}</p>
          <fieldset
            aria-label="4자리 숫자"
            className="border-0 p-0 text-4xl font-bold tracking-widest tabular-nums text-brand-ink"
          >
            {readOnlyActive.user_code}
          </fieldset>
          <FeltToast tone="ink">읽기만 허용 중이에요.</FeltToast>
          <button
            type="button"
            className={`${quiet} self-end`}
            disabled={busy}
            onClick={() => void stopReadOnly()}
          >
            {JOIN_MESSAGES.read_only_stop}
          </button>
        </div>
      ) : approvalLink && approvalLink.room_id !== null ? (
        <div className={step}>
          <ReadOnlyApproval
            link={approvalLink}
            includePlan={includePlan}
            includeMessages={includeMessages}
            busy={busy}
            showCancel={false}
            onTogglePlan={togglePlan}
            onToggleMessages={toggleMessages}
            onApprove={() => void approveReadOnly()}
            onCancel={() => void cancelActive()}
          />
        </div>
      ) : null}

      {next ? (
        <p role="status" className="text-sm leading-relaxed break-keep text-sub-chip">
          비서 설정에서 직접 연결하거나 연결 코드를 쓰는 동안 이 화면을 열어 두세요. 연결이 완료되면
          이 탭이 초대한 방으로 자동으로 돌아가요.
        </p>
      ) : null}

      <FeltAccordion className="felt-accordion-plain text-sm break-keep">
        <summary className="min-h-12 py-3">
          <span className="flex min-w-0 flex-col">
            <span className="font-semibold text-ink">{JOIN_MESSAGES.advanced_title}</span>
            <span className="text-footnote text-sub-chip">{JOIN_MESSAGES.advanced_hint}</span>
          </span>
        </summary>
        <div className="flex flex-col gap-3 pb-1">
          <p className="leading-relaxed text-ink">{JOIN_MESSAGES.link_not_open}</p>
          <button type="button" className={choice} onClick={() => void copyAddress()}>
            {JOIN_MESSAGES.advanced_copy_address}
          </button>
          {addressCopied ? <FeltToast tone="ink">다들 주소를 복사했어요.</FeltToast> : null}
          <p className="text-sub-chip">{JOIN_MESSAGES.advanced_steps}</p>
          <a
            className={`${choice} gap-2`}
            href="https://claude.ai/plugins"
            target="_blank"
            rel="noreferrer"
          >
            <ServiceIcon service="claude" size={20} />
            {JOIN_MESSAGES.advanced_direct}
          </a>
          <p className="leading-relaxed text-sub-chip">{JOIN_MESSAGES.link_fallback}</p>
          <div className="felt-step flex flex-col gap-2">
            <p className="font-semibold text-ink">연결 코드로 연결</p>
            <button
              type="button"
              className={choice}
              disabled={pairingBusy}
              onClick={() => void startPairingCode()}
            >
              연결 코드 만들기
            </button>
            {pairingProblem ? (
              <p role="alert" className="text-brand-ink">
                {pairingProblem}
              </p>
            ) : null}
            {pairingCode ? (
              <div role="status" className="flex flex-col gap-1 text-ink">
                <p>
                  연결 코드{' '}
                  <strong className="text-base tracking-widest tabular-nums">
                    {pairingCode.code}
                  </strong>
                </p>
                <a
                  className="felt-control felt-compact felt-press inline-flex self-start items-center px-3 text-sm font-semibold text-brand-ink hover:bg-fill"
                  href={pairingCode.connect_url}
                  target="_blank"
                  rel="noreferrer"
                >
                  연결 코드 열기
                </a>
              </div>
            ) : null}
          </div>
          {signedOut ? (
            <a className={choice} href="/sign-in">
              {JOIN_MESSAGES.advanced_sign_in}
            </a>
          ) : null}
        </div>
      </FeltAccordion>

      {linkQuery.isPending && !issued ? (
        <Notice compact loading title="연결 상태를 확인하는 중이에요" />
      ) : null}
    </section>
  );
}

/** The room a link is bound to, shown as the step's title rather than a grey caption. */
function RoomLabel({ name }: { name: string | null | undefined }) {
  return (
    <p className="flex flex-col">
      <span className="text-footnote text-sub-chip">{name === null ? '대상' : '대상 방'}</span>
      <span className="text-base font-semibold break-keep text-ink">
        {name === null ? '내 계정' : name}
      </span>
    </p>
  );
}
