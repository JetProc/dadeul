import { JOIN_CAPABILITIES_FULL, JOIN_MESSAGES, JOIN_SERVICE_NAMES } from '@dadeul/room-protocol';
import { useQueryClient } from '@tanstack/react-query';
import { useCallback, useEffect, useRef, useState } from 'react';
import {
  cancelLink,
  currentLinkKey,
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
import { useMe } from '../../api/auth';
import { ApiError } from '../../api/http';
import { FeltAccordion, FeltToast } from '../../components/FeltControls';
import { Notice } from '../../components/Notice';
import { ReadOnlyApproval } from './ReadOnlyApproval';

const button =
  'inline-flex min-h-11 items-center justify-center rounded-full px-4 text-sm font-semibold transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-ink disabled:opacity-50';
const primary = `${button} felt-brand felt-press bg-brand text-on-brand hover:bg-brand-ink`;
const secondary = `${button} felt-control felt-press border border-ai-line text-ink`;
const panel = 'felt-control felt-card flex flex-col gap-3 rounded-card border border-ai-line p-4';
const copyBox =
  'min-h-11 rounded-2xl border border-line bg-bg p-3 text-sm leading-relaxed text-ink select-all [overflow-wrap:anywhere]';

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
  const queryClient = useQueryClient();
  const me = useMe();
  const signedOut = me.isSuccess && !me.data?.displayName;
  const linkQuery = useCurrentLink({ refetchInterval: 1500 });
  const rooms = useRoomsForConnect();
  const options = useConnectOptions();
  const [addressCopied, setAddressCopied] = useState(false);
  const [issued, setIssued] = useState<IssuedLink | null>(null);
  const [now, setNow] = useState(() => Date.now());
  const [problem, setProblem] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [busy, setBusy] = useState(false);
  const [endedId, setEndedId] = useState<string | null>(null);
  const [readOnlyResult, setReadOnlyResult] = useState<ReadOnlyApproved | null>(null);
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
  const currentStatus = currentActive?.status as string | undefined;
  const pendingActive =
    currentActive &&
    (currentStatus === 'full_pending' ||
      currentStatus === 'full_approved' ||
      currentStatus === 'pending' ||
      currentStatus === 'approved')
      ? currentActive
      : null;
  const issuedActive = currentActive && currentActive.status === 'issued' ? currentActive : null;
  const readOnlyActive =
    currentActive && currentStatus === 'read_only_approved' ? currentActive : null;
  const expiresAt =
    pendingActive?.expires_at ?? issued?.expires_at ?? issuedActive?.expires_at ?? null;
  const expired = expiresAt !== null && new Date(expiresAt).getTime() <= now;

  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);

  useEffect(() => {
    if (expired && (issued || pendingActive || issuedActive)) {
      setIssued(null);
      setProblem(JOIN_MESSAGES.link_invalid);
    }
  }, [expired, issued, pendingActive, issuedActive]);

  const previousStatus = useRef<string | undefined>(undefined);
  useEffect(() => {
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
  }, [currentStatus, refreshAccountGate]);

  async function startLink() {
    setBusy(true);
    setProblem(null);
    setCopied(false);
    setSummaryCopied(false);
    setReadOnlyResult(null);
    setEndedId(null);
    try {
      const next = await issueLink(selectedRoom);
      setIssued(next);
      setNow(Date.now());
      await queryClient.invalidateQueries({ queryKey: currentLinkKey });
      void linkQuery.refetch();
    } catch (error) {
      setProblem(failureMessage(error));
    } finally {
      setBusy(false);
    }
  }

  async function copySentence() {
    const sentence = issued?.sentence ?? issuedActive?.sentence;
    if (!sentence) return;
    try {
      await navigator.clipboard.writeText(sentence);
      setCopied(true);
      setProblem(null);
    } catch {
      setProblem(JOIN_MESSAGES.copy_failed);
    }
  }

  async function cancelActive() {
    setBusy(true);
    setProblem(null);
    try {
      if (currentActive) setEndedId(currentActive.request_id);
      await cancelLink();
      setIssued(null);
      setReadOnlyResult(null);
      queryClient.setQueryData(currentLinkKey, null);
      setProblem(JOIN_MESSAGES.link_invalid);
      await queryClient.invalidateQueries({ queryKey: currentLinkKey });
    } catch (error) {
      setProblem(failureMessage(error));
    } finally {
      setBusy(false);
    }
  }

  async function answer(approve: boolean) {
    if (!pendingActive) return;
    setBusy(true);
    setProblem(null);
    try {
      if (!approve) setEndedId(pendingActive.request_id);
      await decideLink(
        pendingActive.request_id,
        approve,
        approve ? pendingActive.user_code : undefined,
      );
      await queryClient.invalidateQueries({ queryKey: currentLinkKey });
      void linkQuery.refetch();
      refreshAccountGate();
      if (!approve) setProblem(JOIN_MESSAGES.link_invalid);
    } catch (error) {
      setProblem(failureMessage(error));
      if (approve && error instanceof ApiError && (error.status === 400 || error.status === 429)) {
        setEndedId(pendingActive.request_id);
      }
      void linkQuery.refetch();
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
      const result = await readOnlyDecision(target.request_id, true, include, target.user_code);
      if ('status' in result && result.status === 'approved') {
        setReadOnlyResult(result);
        setSummaryCopied(false);
      } else {
        setEndedId(target.request_id);
        setProblem(JOIN_MESSAGES.link_invalid);
      }
      await queryClient.invalidateQueries({ queryKey: currentLinkKey });
      void linkQuery.refetch();
      if ('status' in result && result.status === 'approved') refreshAccountGate();
    } catch (error) {
      setProblem(failureMessage(error));
      void linkQuery.refetch();
    } finally {
      setBusy(false);
    }
  }

  async function copySummaryLink() {
    if (!readOnlyResult) return;
    try {
      await navigator.clipboard.writeText(readOnlyResult.summary_link);
      setSummaryCopied(true);
      setProblem(null);
    } catch {
      setProblem(JOIN_MESSAGES.copy_failed);
    }
  }

  async function stopReadOnly() {
    if (!readOnlyActive && !readOnlyResult) return;
    const id = readOnlyActive?.request_id;
    setBusy(true);
    setProblem(null);
    try {
      if (id) await revokeReadOnly(id);
      setReadOnlyResult(null);
      setProblem(JOIN_MESSAGES.read_only_ended);
      await queryClient.invalidateQueries({ queryKey: currentLinkKey });
      void linkQuery.refetch();
      refreshAccountGate();
    } catch (error) {
      setProblem(failureMessage(error));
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
    if (!url) return;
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
      setPairingCode(next);
    } catch (error) {
      setPairingProblem(failureMessage(error));
    } finally {
      setPairingBusy(false);
    }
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

  return (
    <section aria-labelledby="bring-ai" className="flex flex-col gap-3">
      <ul aria-label="연결할 수 있는 AI 비서" className="flex flex-nowrap items-center gap-1">
        {JOIN_SERVICE_NAMES.map((name) => (
          <li
            key={name}
            className="felt-chip inline-flex min-h-9 min-w-0 flex-1 items-center justify-center px-0.5 text-meta font-semibold whitespace-nowrap text-brand-ink sm:text-sm"
          >
            {name}
          </li>
        ))}
      </ul>
      <div className="felt-surface flex flex-col gap-4 rounded-card border border-line p-4">
        <div className="flex flex-col gap-1">
          <h2
            id="bring-ai"
            className="font-title text-[20px] leading-tight font-bold text-balance break-keep text-ink"
          >
            {JOIN_MESSAGES.header}
          </h2>
          <p className="text-sm leading-relaxed text-sub-chip">{JOIN_MESSAGES.header_note}</p>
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

        {!pendingActive && !issued && !issuedActive ? (
          <div className="flex flex-col gap-3">
            {rooms.data && rooms.data.length > 0 ? (
              <div className="flex flex-col gap-2">
                <p className="text-sm text-sub-chip">어느 방에 연결할까요?</p>
                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    aria-pressed={selectedRoom === null}
                    className={selectedRoom === null ? primary : secondary}
                    onClick={() => setRoomChoice(null)}
                  >
                    방 없이 계정에 연결
                  </button>
                  {rooms.data.map((room) => (
                    <button
                      key={room.id}
                      type="button"
                      aria-pressed={selectedRoom === room.id}
                      className={selectedRoom === room.id ? primary : secondary}
                      onClick={() => setRoomChoice(room.id)}
                    >
                      {room.name}
                    </button>
                  ))}
                </div>
              </div>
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
          <div className={panel}>
            {currentActive?.room_id === null ? (
              <p className="text-sm text-sub-chip">대상: 내 계정</p>
            ) : currentActive?.room_name ? (
              <p className="text-sm text-sub-chip">대상 방: {currentActive.room_name}</p>
            ) : null}
            <p className="text-sm text-sub-chip">{JOIN_MESSAGES.pre_copy_warning}</p>
            <p className={copyBox}>{sentence}</p>
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                className={primary}
                disabled={busy || expired}
                onClick={() => void copySentence()}
              >
                {JOIN_MESSAGES.copy_sentence}
              </button>
              {showCopyCancel ? (
                <>
                  <button
                    type="button"
                    className={secondary}
                    disabled={busy}
                    onClick={() => void cancelActive()}
                  >
                    {JOIN_MESSAGES.cancel_link}
                  </button>
                  <button
                    type="button"
                    className={secondary}
                    disabled={busy}
                    onClick={() => void startLink()}
                  >
                    {JOIN_MESSAGES.remake}
                  </button>
                </>
              ) : null}
            </div>
            {copied ? <FeltToast tone="ink">문장을 복사했어요.</FeltToast> : null}
            {expired ? (
              <FeltToast role="alert" tone="alert">
                {JOIN_MESSAGES.link_invalid}
              </FeltToast>
            ) : (
              <p role="status" className="text-sm text-sub-chip">
                {JOIN_MESSAGES.remaining} {Math.floor(secondsLeft / 60)}분 {secondsLeft % 60}초
              </p>
            )}
          </div>
        ) : null}

        {issuedActive && !issued && !sentence ? (
          <div className={panel}>
            <p className="text-sm text-sub-chip">{JOIN_MESSAGES.pre_copy_warning}</p>
            <p role="status" className="text-sm text-sub-chip">
              {JOIN_MESSAGES.remaining} {Math.floor(secondsLeft / 60)}분 {secondsLeft % 60}초
            </p>
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                className={secondary}
                disabled={busy}
                onClick={() => void startLink()}
              >
                {JOIN_MESSAGES.remake}
              </button>
              <button
                type="button"
                className={secondary}
                disabled={busy}
                onClick={() => void cancelActive()}
              >
                {JOIN_MESSAGES.cancel_link}
              </button>
            </div>
          </div>
        ) : null}

        {pendingActive ? (
          <div className={panel}>
            <p className="text-sm text-sub-chip">
              {pendingActive.room_id === null
                ? '대상: 내 계정'
                : `대상 방: ${pendingActive.room_name}`}
            </p>
            <p className="text-sm font-semibold">{pendingActive.confirmation}</p>
            <p className="text-sm text-sub-chip">{JOIN_MESSAGES.number_guide}</p>
            <fieldset
              aria-label="4자리 숫자"
              className="border-0 p-0 text-4xl font-bold tracking-widest tabular-nums text-brand-ink"
            >
              {pendingActive.user_code}
            </fieldset>
            <p className="text-sm">{pendingActive.capabilities ?? JOIN_CAPABILITIES_FULL}</p>
            {pendingActive.existing_connection ? (
              <div className="felt-control felt-card rounded-card border border-line p-3 text-sm">
                <p>지금 연결된 비서: {pendingActive.existing_connection.provider_name}</p>
                <p>{pendingActive.warning ?? JOIN_MESSAGES.existing_warning}</p>
              </div>
            ) : null}
            <p className="text-sm font-semibold">{JOIN_MESSAGES.approve_prompt_a}</p>
            <p className="text-sm text-sub-chip">{JOIN_MESSAGES.mismatch}</p>
            {(pendingActive.status as string) === 'full_pending' ||
            (pendingActive.status as string) === 'pending' ? (
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  className={secondary}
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
                className={secondary}
                disabled={busy}
                onClick={() => void cancelActive()}
              >
                {JOIN_MESSAGES.cancel_link}
              </button>
            ) : null}
          </div>
        ) : null}

        {readOnlyResult ? (
          <div className={panel}>
            {readOnlyResult.room_name ? (
              <p className="text-sm text-sub-chip">대상 방: {readOnlyResult.room_name}</p>
            ) : null}
            <p role="status">{JOIN_MESSAGES.read_only_complete}</p>
            <p className="text-sm text-sub-chip">{JOIN_MESSAGES.summary_link_warning}</p>
            <p className={copyBox}>{readOnlyResult.summary_link}</p>
            <div className="flex flex-wrap gap-2">
              <button type="button" className={primary} onClick={() => void copySummaryLink()}>
                {JOIN_MESSAGES.copy_summary_link}
              </button>
              <button
                type="button"
                className={secondary}
                disabled={busy}
                onClick={() => void stopReadOnly()}
              >
                {JOIN_MESSAGES.read_only_stop}
              </button>
            </div>
            {summaryCopied ? <FeltToast tone="ink">요약 링크를 복사했어요.</FeltToast> : null}
          </div>
        ) : readOnlyActive && readOnlyActive.room_id !== null ? (
          <div className={panel}>
            <p className="text-sm text-sub-chip">
              {readOnlyActive.room_id === null
                ? '대상: 내 계정'
                : `대상 방: ${readOnlyActive.room_name}`}
            </p>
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
              className={secondary}
              disabled={busy}
              onClick={() => void stopReadOnly()}
            >
              {JOIN_MESSAGES.read_only_stop}
            </button>
          </div>
        ) : approvalLink && approvalLink.room_id !== null ? (
          <ReadOnlyApproval
            link={approvalLink}
            includePlan={includePlan}
            includeMessages={includeMessages}
            busy={busy}
            showCancel={!showCopyCancel}
            onTogglePlan={togglePlan}
            onToggleMessages={toggleMessages}
            onApprove={() => void approveReadOnly()}
            onCancel={() => void cancelActive()}
          />
        ) : null}

        <div className="felt-control flex flex-col gap-2 rounded-card border border-line p-3">
          <p className="text-sm text-sub-chip">연결 코드로 연결</p>
          <button
            type="button"
            className={secondary}
            disabled={pairingBusy}
            onClick={() => void startPairingCode()}
          >
            연결 코드 만들기
          </button>
          {pairingProblem ? (
            <p role="alert" className="text-sm text-brand-ink">
              {pairingProblem}
            </p>
          ) : null}
          {pairingCode ? (
            <div role="status" className="flex flex-col gap-1 text-sm text-ink">
              <p>
                연결 코드:{' '}
                <strong className="text-base tracking-widest tabular-nums">
                  {pairingCode.code}
                </strong>
              </p>
              <a
                className="min-h-11 text-sm font-semibold text-brand-ink underline"
                href={pairingCode.connect_url}
                target="_blank"
                rel="noreferrer"
              >
                연결 코드 열기
              </a>
            </div>
          ) : null}
        </div>
        <FeltAccordion className="text-sm">
          <summary className="min-h-11 cursor-pointer py-3 text-brand-ink">
            <span>{JOIN_MESSAGES.advanced_title}</span>
            <span className="ml-1 text-sub-chip">{JOIN_MESSAGES.link_not_open}</span>
          </summary>
          <div className="flex flex-col gap-2">
            <a
              className="felt-control felt-press inline-flex min-h-11 items-center justify-center rounded-full border border-ai-line px-4 text-sm font-semibold text-brand-ink"
              href="https://claude.ai/plugins"
              target="_blank"
              rel="noreferrer"
            >
              {JOIN_MESSAGES.advanced_direct}
            </a>
            <button type="button" className={secondary} onClick={() => void copyAddress()}>
              {JOIN_MESSAGES.advanced_copy_address}
            </button>
            {addressCopied ? <FeltToast tone="ink">다들 주소를 복사했어요.</FeltToast> : null}
            <p>{JOIN_MESSAGES.advanced_steps}</p>
            <a
              className="felt-control felt-press inline-flex min-h-11 items-center justify-center rounded-full border border-ai-line px-4 text-sm font-semibold text-brand-ink"
              href={next ? `/connect-agent?next=${encodeURIComponent(next)}` : '/connect-agent'}
            >
              비서 연결 요청 확인하기
            </a>
            <p className="text-sub">{JOIN_MESSAGES.link_cannot_open_app}</p>
            <p className="text-sub">{JOIN_MESSAGES.link_cannot_open}</p>
            <p className="text-sub">{JOIN_MESSAGES.unsupported}</p>
            {signedOut ? (
              <a
                className="felt-control felt-press inline-flex min-h-11 items-center justify-center rounded-full border border-ai-line px-4 text-sm font-semibold text-brand-ink"
                href="/sign-in"
              >
                {JOIN_MESSAGES.advanced_sign_in}
              </a>
            ) : null}
          </div>
        </FeltAccordion>

        {linkQuery.isPending && !issued ? (
          <Notice compact loading title="연결 상태를 확인하는 중이에요" />
        ) : null}
      </div>
    </section>
  );
}
