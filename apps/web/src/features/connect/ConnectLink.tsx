import {
  JOIN_CAPABILITIES_FULL,
  JOIN_CAPABILITIES_READ_ONLY,
  JOIN_MESSAGES,
  JOIN_SERVICE_NAMES,
} from '@dadeul/room-protocol';
import { useQueryClient } from '@tanstack/react-query';
import { type ChangeEvent, useEffect, useState } from 'react';
import {
  cancelLink,
  currentLinkKey,
  decideLink,
  type IssuedLink,
  issueLink,
  type ReadOnlyApproved,
  readOnlyDecision,
  revokeReadOnly,
  useConnectOptions,
  useCurrentLink,
  useRoomsForConnect,
} from '../../api/agents';
import { ApiError } from '../../api/http';
import { Notice } from '../../components/Notice';

const button =
  'inline-flex min-h-11 items-center justify-center rounded-xl px-4 text-sm font-semibold focus-visible:ring-2 focus-visible:ring-brand-ink focus-visible:outline-none disabled:opacity-50';
const primary = `${button} bg-brand-ink text-on-brand`;
const secondary = `${button} border border-line bg-surface text-brand-ink`;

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
export function ConnectLink() {
  const queryClient = useQueryClient();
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
  const [roomId, setRoomId] = useState<string | null>(null);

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
    if (rooms.data && rooms.data.length > 0 && roomId === null)
      setRoomId(rooms.data[0]?.id ?? null);
  }, [rooms.data, roomId]);

  useEffect(() => {
    if (expired && (issued || pendingActive || issuedActive)) {
      setIssued(null);
      setProblem(JOIN_MESSAGES.link_invalid);
    }
  }, [expired, issued, pendingActive, issuedActive]);

  async function startLink() {
    setBusy(true);
    setProblem(null);
    setCopied(false);
    setSummaryCopied(false);
    setReadOnlyResult(null);
    setEndedId(null);
    try {
      const target = roomId ?? rooms.data?.[0]?.id ?? 'room';
      const next = await issueLink(target);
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
    if (!target) return;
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
    } catch (error) {
      setProblem(failureMessage(error));
    } finally {
      setBusy(false);
    }
  }

  function togglePlan(event: ChangeEvent<HTMLInputElement>) {
    setIncludePlan(event.target.checked);
  }
  function toggleMessages(event: ChangeEvent<HTMLInputElement>) {
    setIncludeMessages(event.target.checked);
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
  const selectedRoom = roomId ?? rooms.data?.[0]?.id ?? null;
  const showCopyCancel = !pendingActive && Boolean(issued || (issuedActive && sentence));

  return (
    <section aria-labelledby="bring-ai" className="flex flex-col gap-4">
      <ul aria-label="연결할 수 있는 AI 비서" className="flex flex-wrap items-center gap-2">
        {JOIN_SERVICE_NAMES.map((name) => (
          <li
            key={name}
            className="inline-flex min-h-9 min-w-16 items-center justify-center rounded-full border border-line bg-surface px-3 text-sm font-semibold text-brand-ink"
          >
            {name}
          </li>
        ))}
      </ul>
      <h2 id="bring-ai" className="text-base font-semibold">
        {JOIN_MESSAGES.header}
      </h2>
      <p className="text-sm text-sub">{JOIN_MESSAGES.header_note}</p>

      {problem ? (
        <p role="alert" className="text-sm text-brand-ink">
          {problem}
        </p>
      ) : null}

      {!pendingActive && !issued && !issuedActive ? (
        <div className="flex flex-col gap-3">
          {rooms.data && rooms.data.length > 1 ? (
            <div className="flex flex-col gap-2">
              <p className="text-sm text-sub">어느 방에 연결할까요?</p>
              <div className="flex flex-wrap gap-2">
                {rooms.data.map((room) => (
                  <button
                    key={room.id}
                    type="button"
                    aria-pressed={selectedRoom === room.id}
                    className={selectedRoom === room.id ? primary : secondary}
                    onClick={() => setRoomId(room.id)}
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
        <div className="flex flex-col gap-3 rounded-xl border border-line bg-surface p-4">
          <p className="text-sm text-sub">{JOIN_MESSAGES.pre_copy_warning}</p>
          <p className="min-h-11 rounded-lg bg-bg p-3 text-sm select-all [overflow-wrap:anywhere]">
            {sentence}
          </p>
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
          {copied ? <p role="status">문장을 복사했어요.</p> : null}
          {expired ? (
            <p role="alert">{JOIN_MESSAGES.link_invalid}</p>
          ) : (
            <p role="status">
              {JOIN_MESSAGES.remaining} {Math.floor(secondsLeft / 60)}분 {secondsLeft % 60}초
            </p>
          )}
        </div>
      ) : null}

      {issuedActive && !issued ? (
        <div className="flex flex-col gap-3 rounded-xl border border-line bg-surface p-4">
          <p className="text-sm text-sub">{JOIN_MESSAGES.pre_copy_warning}</p>
          <p role="status">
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
        <div className="flex flex-col gap-3 rounded-xl border border-line bg-surface p-4">
          <p className="text-sm font-semibold">{pendingActive.confirmation}</p>
          <p className="text-sm text-sub">{JOIN_MESSAGES.number_guide}</p>
          <fieldset
            aria-label="4자리 숫자"
            className="border-0 p-0 text-4xl font-bold tracking-widest tabular-nums"
          >
            {pendingActive.user_code}
          </fieldset>
          <p className="text-sm">{pendingActive.capabilities ?? JOIN_CAPABILITIES_FULL}</p>
          {pendingActive.existing_connection ? (
            <div className="rounded-lg border border-line bg-bg p-3 text-sm">
              <p>지금 연결된 비서: {pendingActive.existing_connection.provider_name}</p>
              <p>{pendingActive.warning ?? JOIN_MESSAGES.existing_warning}</p>
            </div>
          ) : null}
          <p className="text-sm font-semibold">{JOIN_MESSAGES.approve_prompt_a}</p>
          <p className="text-sm text-sub">{JOIN_MESSAGES.mismatch}</p>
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
            <p role="status">승인했어요. 비서가 연결을 마무리하는 중이에요.</p>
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

      {issuedActive || readOnlyResult || readOnlyActive ? (
        <div className="flex flex-col gap-3 rounded-xl border border-line bg-surface p-4">
          {readOnlyResult ? (
            <>
              <p role="status">{JOIN_MESSAGES.read_only_complete}</p>
              <p className="text-sm text-sub">{JOIN_MESSAGES.summary_link_warning}</p>
              <p className="min-h-11 rounded-lg bg-bg p-3 text-sm select-all [overflow-wrap:anywhere]">
                {readOnlyResult.summary_link}
              </p>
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
              {summaryCopied ? <p role="status">요약 링크를 복사했어요.</p> : null}
            </>
          ) : (
            <>
              <p className="text-sm text-sub">{JOIN_MESSAGES.number_guide}</p>
              <fieldset
                aria-label="4자리 숫자"
                className="border-0 p-0 text-4xl font-bold tracking-widest tabular-nums"
              >
                {issuedActive?.user_code ??
                  readOnlyActive?.user_code ??
                  (issued as unknown as { user_code?: string } | null)?.user_code ??
                  currentActive?.user_code}
              </fieldset>
              <fieldset className="flex flex-col gap-2">
                <legend className="text-sm font-semibold">{JOIN_MESSAGES.read_only_approve}</legend>
                <label className="flex min-h-11 items-center gap-2 text-sm">
                  <input
                    type="checkbox"
                    checked={includePlan}
                    onChange={togglePlan}
                    disabled={!issuedActive}
                  />
                  {JOIN_MESSAGES.include_plan}
                </label>
                <label className="flex min-h-11 items-center gap-2 text-sm">
                  <input
                    type="checkbox"
                    checked={includeMessages}
                    onChange={toggleMessages}
                    disabled={!issuedActive}
                  />
                  {JOIN_MESSAGES.include_messages}
                </label>
              </fieldset>
              <p className="text-sm">{JOIN_CAPABILITIES_READ_ONLY}</p>
              <p className="text-sm font-semibold">{JOIN_MESSAGES.approve_prompt_b}</p>
              {issued || issuedActive ? (
                <div className="flex flex-wrap gap-2">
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
                  <button
                    type="button"
                    className={primary}
                    disabled={busy || (!includePlan && !includeMessages)}
                    onClick={() => void approveReadOnly()}
                  >
                    {JOIN_MESSAGES.read_only_approve}
                  </button>
                </div>
              ) : (
                <>
                  <p role="status">읽기만 허용 중이에요.</p>
                  <button
                    type="button"
                    className={secondary}
                    disabled={busy}
                    onClick={() => void stopReadOnly()}
                  >
                    {JOIN_MESSAGES.read_only_stop}
                  </button>
                </>
              )}
            </>
          )}
        </div>
      ) : null}

      <details className="text-sm">
        <summary className="min-h-11 cursor-pointer py-3 text-brand-ink">
          <span>{JOIN_MESSAGES.advanced_title}</span>
          <span className="ml-1 text-sub">{JOIN_MESSAGES.link_not_open}</span>
        </summary>
        <div className="flex flex-col gap-2">
          <a
            className="min-h-11 inline-flex items-center font-semibold text-brand-ink underline"
            href="https://claude.ai/plugins"
            target="_blank"
            rel="noreferrer"
          >
            {JOIN_MESSAGES.advanced_direct}
          </a>
          <button type="button" className={secondary} onClick={() => void copyAddress()}>
            {JOIN_MESSAGES.advanced_copy_address}
          </button>
          {addressCopied ? <p role="status">다들 주소를 복사했어요.</p> : null}
          <p>{JOIN_MESSAGES.advanced_steps}</p>
          <p className="text-sub">{JOIN_MESSAGES.link_cannot_open_app}</p>
          <p className="text-sub">{JOIN_MESSAGES.link_cannot_open}</p>
          <p className="text-sub">{JOIN_MESSAGES.unsupported}</p>
          <a
            className="min-h-11 inline-flex items-center font-semibold text-brand-ink underline"
            href="/sign-in"
          >
            {JOIN_MESSAGES.advanced_sign_in}
          </a>
        </div>
      </details>

      {linkQuery.isPending && !issued ? (
        <Notice compact loading title="연결 상태를 확인하는 중이에요" />
      ) : null}
    </section>
  );
}
