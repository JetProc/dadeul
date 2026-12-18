import {
  CLAUDE_PLUGINS_URL,
  CONNECT_MEMORY_WARNING,
  type ConnectFailure,
  connectFailureMessage,
  LINK_MESSAGES,
} from '@dadeul/room-protocol';
import { useQueryClient } from '@tanstack/react-query';
import { type ReactNode, useEffect, useState } from 'react';
import { Link } from 'react-router';
import {
  type AgentConnection,
  cancelLink,
  currentLinkKey,
  decideLink,
  type IssuedLink,
  issueLink,
  useAgentConnections,
  useConnectOptions,
  useCurrentLink,
  useDisconnectAgent,
} from '../api/agents';
import { ApiError } from '../api/http';
import { AppTabs } from '../components/AppTabs';
import { Notice } from '../components/Notice';
import { ProfileEditor } from '../components/ProfileEditor';

const timeFormat = new Intl.DateTimeFormat('ko-KR', {
  year: 'numeric',
  month: 'long',
  day: 'numeric',
  hour: 'numeric',
  minute: '2-digit',
});

const button =
  'inline-flex min-h-11 items-center justify-center rounded-xl px-4 text-sm font-semibold focus-visible:ring-2 focus-visible:ring-brand-ink focus-visible:outline-none disabled:opacity-50';
const primary = `${button} bg-brand-ink text-on-brand`;
const secondary = `${button} border border-line bg-surface text-brand-ink`;

/** "피클 · 연결 코드로 연결됨" for code connections, the name alone otherwise (FR-023). */
export function connectionTitle(c: AgentConnection): string {
  return c.transport === 'pairing_code'
    ? `${c.provider_name} · 연결 코드로 연결됨`
    : c.provider_name;
}

/** What the person should do next, in one sentence (FR-005). */
function failureOf(error: unknown): { failure: ConnectFailure; assistant?: string } {
  if (error instanceof ApiError) {
    const body = error.body as { error?: string; provider_name?: string } | undefined;
    if (error.status === 409 || body?.error === 'other_assistant_connected')
      return { failure: 'other_assistant_connected', assistant: body?.provider_name ?? '' };
    if (error.status === 429) return { failure: 'rate_limited' };
  }
  return { failure: 'unknown' };
}

/**
 * "내 AI 연결" (spec 035): one copied link sentence brings the owner's AI in. The owner approves
 * the assistant's matching phrase in their own signed-in session; connecting never creates room
 * messages or notifications. Existing 022/023 connection management stays here.
 */
export function AgentConnectionsPage() {
  const queryClient = useQueryClient();
  const [issued, setIssued] = useState<IssuedLink | null>(null);
  const [now, setNow] = useState(() => Date.now());
  const [problem, setProblem] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [addressCopied, setAddressCopied] = useState(false);
  const [busy, setBusy] = useState(false);
  const [ended, setEnded] = useState<{
    id: string;
    reason: 'rejected' | 'cancelled' | 'expired';
  } | null>(null);

  const linkQuery = useCurrentLink({ refetchInterval: 1500 });
  const current = linkQuery.data ?? null;
  const currentPending =
    current && (current.status === 'pending' || current.status === 'approved') ? current : null;
  const expiresAt = currentPending?.expires_at ?? issued?.expires_at ?? null;
  const expired = expiresAt !== null && new Date(expiresAt).getTime() <= now;
  const pendingActive =
    currentPending && !expired && ended?.id !== currentPending.request_id ? currentPending : null;
  const active = issued !== null || pendingActive !== null;
  const { data, isPending, isError, refetch } = useAgentConnections({
    refetchInterval: active ? 2500 : false,
  });
  const options = useConnectOptions();
  const disconnect = useDisconnectAgent();

  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);

  useEffect(() => {
    if (pendingActive) setIssued(null);
  }, [pendingActive]);

  useEffect(() => {
    if (!expired) return;
    if (currentPending) {
      setEnded({ id: currentPending.request_id, reason: 'expired' });
      setProblem(LINK_MESSAGES.link_invalid);
      queryClient.setQueryData(currentLinkKey, null);
      void linkQuery.refetch();
    } else if (issued) {
      setIssued(null);
      setProblem(LINK_MESSAGES.link_invalid);
    }
  }, [expired, currentPending, issued, queryClient, linkQuery]);

  async function startLink() {
    setBusy(true);
    setProblem(null);
    setCopied(false);
    setEnded(null);
    try {
      const next = await issueLink();
      setIssued(next);
      setNow(Date.now());
      await queryClient.invalidateQueries({ queryKey: currentLinkKey });
    } catch (error) {
      const { failure, assistant } = failureOf(error);
      setProblem(
        failure === 'rate_limited'
          ? LINK_MESSAGES.rate_limited
          : connectFailureMessage(failure, assistant),
      );
    } finally {
      setBusy(false);
    }
  }

  async function copySentence() {
    if (!issued) return;
    try {
      await navigator.clipboard.writeText(issued.sentence);
      setCopied(true);
      setProblem(null);
    } catch {
      setProblem(LINK_MESSAGES.copy_failed);
    }
  }

  async function copyAddress() {
    const url = options.data?.mcp_url ?? (await options.refetch()).data?.mcp_url;
    if (!url) return;
    try {
      await navigator.clipboard.writeText(url);
      setAddressCopied(true);
    } catch {
      setProblem(LINK_MESSAGES.copy_failed);
    }
  }

  async function cancelActive() {
    setBusy(true);
    setProblem(null);
    try {
      if (currentPending) setEnded({ id: currentPending.request_id, reason: 'cancelled' });
      await cancelLink();
      setIssued(null);
      queryClient.setQueryData(currentLinkKey, null);
      setProblem(LINK_MESSAGES.link_invalid);
      await queryClient.invalidateQueries({ queryKey: currentLinkKey });
    } catch {
      setProblem(connectFailureMessage('unknown'));
    } finally {
      setBusy(false);
    }
  }

  async function answer(approve: boolean) {
    if (!currentPending) return;
    setBusy(true);
    setProblem(null);
    try {
      if (!approve) {
        setEnded({ id: currentPending.request_id, reason: 'rejected' });
        queryClient.setQueryData(currentLinkKey, null);
        setProblem(LINK_MESSAGES.link_invalid);
      }
      await decideLink(currentPending.request_id, approve);
      await queryClient.invalidateQueries({ queryKey: currentLinkKey });
    } catch (error) {
      if (error instanceof ApiError && error.status === 404) setProblem(LINK_MESSAGES.mismatch);
      else if (error instanceof ApiError && error.status === 429)
        setProblem(LINK_MESSAGES.rate_limited);
      else setProblem(LINK_MESSAGES.link_invalid);
      setEnded({ id: currentPending.request_id, reason: 'rejected' });
      queryClient.setQueryData(currentLinkKey, null);
      await queryClient.invalidateQueries({ queryKey: currentLinkKey });
    } finally {
      setBusy(false);
    }
  }

  const latest = data?.[0] ?? null;
  const secondsLeft = issued
    ? Math.max(0, Math.ceil((new Date(issued.expires_at).getTime() - now) / 1000))
    : 0;

  let currentView: ReactNode = null;
  if (isPending)
    currentView = <Notice compact loading title="연결된 AI 비서를 불러오는 중이에요" />;
  else if (isError || !data)
    currentView = (
      <Notice
        compact
        role="alert"
        title="연결된 AI 비서를 불러오지 못했어요"
        body="잠시 후 다시 시도해 주세요."
        action={{ label: '다시 시도', onClick: () => void refetch() }}
      />
    );
  else if (latest)
    currentView = (
      <section aria-label="지금 연결된 AI 비서" className="flex flex-col gap-4">
        <ul className="flex flex-col gap-4">
          {data.map((c) => (
            <li key={c.id} className="min-w-0 [overflow-wrap:anywhere]">
              <ProfileEditor connection={c} refresh={refetch} />
              <h2 className="text-meta text-sub">
                {connectionTitle(c)}
                {c.provider_verified ? '와 연동됨' : ''}
              </h2>
              <dl className="mt-2 grid grid-cols-[auto_1fr] gap-x-3 text-sm tabular-nums">
                <dt className="text-sub">연결</dt>
                <dd>{timeFormat.format(new Date(c.created_at))}</dd>
                <dt className="text-sub">마지막 사용</dt>
                <dd>
                  {c.last_used_at ? timeFormat.format(new Date(c.last_used_at)) : '사용 기록 없음'}
                </dd>
              </dl>
              <ul className="mt-2 list-disc pl-5 text-sm">
                {c.scopes.map((s) => (
                  <li key={s.scope}>{s.label}</li>
                ))}
              </ul>
              {c.transport === 'pairing_code' ? (
                <details className="mt-2 text-sm">
                  <summary className="min-h-11 cursor-pointer py-3 text-brand-ink">
                    자세히 보기
                  </summary>
                  <p className="mt-1 text-sub">다들이 비서 종류를 직접 확인하지는 못해요.</p>
                  <p className="mt-1 text-sub">{CONNECT_MEMORY_WARNING}</p>
                </details>
              ) : null}
              <button
                type="button"
                className={`${secondary} mt-3`}
                disabled={disconnect.isPending}
                onClick={() => {
                  queryClient.setQueryData(currentLinkKey, null);
                  disconnect.mutate(c.id);
                }}
                aria-label={`${c.provider_name} 연결 해제`}
              >
                연결 해제
              </button>
            </li>
          ))}
        </ul>
      </section>
    );

  let flow: ReactNode = null;
  if (pendingActive) {
    const existing = pendingActive.existing_connection;
    flow = (
      <section
        aria-labelledby="confirm-link"
        className="flex flex-col gap-3 rounded-xl border border-line bg-surface p-4"
      >
        <h2 id="confirm-link" className="text-base font-semibold">
          {pendingActive.status === 'approved'
            ? '승인했어요. 비서가 연결을 마무리하는 중이에요.'
            : '연결 요청을 확인해 주세요'}
        </h2>
        {pendingActive.confirmation ? <p>{pendingActive.confirmation}</p> : null}
        {pendingActive.phrase ? (
          <p className="text-sm text-sub">
            두 곳에 같은 문구가 보여야 해요: <strong>{pendingActive.phrase}</strong>
          </p>
        ) : null}
        {existing ? (
          <div className="rounded-lg border border-line bg-bg p-3 text-sm">
            <p>지금 연결된 비서: {existing.provider_name}</p>
            <p>{pendingActive.warning ?? LINK_MESSAGES.existing_warning}</p>
          </div>
        ) : null}
        <p className="text-sm text-sub">
          모르는 요청이거나 두 곳의 문구가 다르면 {LINK_MESSAGES.mismatch}
        </p>
        {pendingActive.status === 'pending' ? (
          <div className="flex gap-2">
            <button
              type="button"
              className={secondary}
              disabled={busy}
              onClick={() => void answer(false)}
            >
              거절
            </button>
            <button
              type="button"
              className={primary}
              disabled={busy}
              onClick={() => void answer(true)}
            >
              내 AI 맞아요
            </button>
          </div>
        ) : (
          <p role="status">연결이 끝나면 연결 목록에 보여요.</p>
        )}
        <button
          type="button"
          className={secondary}
          disabled={busy}
          onClick={() => void cancelActive()}
        >
          취소
        </button>
      </section>
    );
  } else if (issued) {
    flow = (
      <section
        aria-labelledby="bring-ai"
        className="flex flex-col gap-3 rounded-xl border border-line bg-surface p-4"
      >
        <h2 id="bring-ai" className="text-base font-semibold">
          내 AI 데려오기
        </h2>
        <p className="min-h-11 rounded-lg bg-bg p-3 text-sm select-all [overflow-wrap:anywhere]">
          {issued.sentence}
        </p>
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            className={primary}
            disabled={busy || expired}
            onClick={() => void copySentence()}
          >
            문장 복사
          </button>
          <button
            type="button"
            className={secondary}
            disabled={busy}
            onClick={() => void cancelActive()}
          >
            취소
          </button>
          <button
            type="button"
            className={secondary}
            disabled={busy}
            onClick={() => void startLink()}
          >
            다시 만들기
          </button>
        </div>
        {copied ? <p role="status">문장을 복사했어요.</p> : null}
        {expired ? (
          <p role="alert">{LINK_MESSAGES.link_invalid}</p>
        ) : (
          <p role="status">
            남은 시간 {Math.floor(secondsLeft / 60)}분 {secondsLeft % 60}초
          </p>
        )}
        <p className="text-sm text-sub">{LINK_MESSAGES.only_my_ai_chat}</p>
      </section>
    );
  } else {
    flow = (
      <section aria-labelledby="bring-ai" className="flex flex-col gap-3">
        <h2 id="bring-ai" className="text-base font-semibold">
          내 AI 데려오기
        </h2>
        <p className="text-sm text-sub">{LINK_MESSAGES.only_my_ai_chat}</p>
        <button type="button" className={primary} disabled={busy} onClick={() => void startLink()}>
          내 AI 데려오기
        </button>
      </section>
    );
  }

  return (
    <div className="settings-shell">
      <main className="flex flex-col gap-4 px-4 pt-[max(env(safe-area-inset-top),16px)] pb-6">
        <h1 className="text-title font-semibold">내 AI 연결</h1>
        {disconnect.isError ? (
          <p role="alert" className="px-4 pt-3 text-sm text-brand-ink">
            연결을 해제하지 못했어요. 잠시 후 다시 시도해 주세요.
          </p>
        ) : null}
        {currentView}
        {!isPending && !isError && !latest ? (
          <p className="px-4 pt-4 text-sm text-sub">연결된 AI 비서가 없어요</p>
        ) : null}
        {problem ? (
          <p role="alert" className="text-sm text-brand-ink">
            {problem}
          </p>
        ) : null}
        {flow}
        {addressCopied ? <p role="status">다들 주소를 복사했어요.</p> : null}
        <details className="text-sm">
          <summary className="min-h-11 cursor-pointer py-3 text-brand-ink">
            {LINK_MESSAGES.link_not_open}
          </summary>
          <ol className="list-decimal pl-5 text-sub">
            <li>
              <a
                className="min-h-11 font-semibold text-brand-ink underline"
                href={CLAUDE_PLUGINS_URL}
                target="_blank"
                rel="noreferrer"
              >
                비서 설정 열기
              </a>
            </li>
            <li>
              <button
                type="button"
                className={`${secondary} mt-2`}
                onClick={() => void copyAddress()}
              >
                다들 주소 복사
              </button>
            </li>
            <li>비서에서 연결 추가를 누르고 주소를 붙여 넣으세요</li>
            <li>
              <Link
                className="min-h-11 inline-flex items-center font-semibold text-brand-ink underline"
                to="/sign-in"
              >
                다들로 로그인
              </Link>
            </li>
            <li>다들 화면이 나오면 ‘허용’을 누르세요.</li>
          </ol>
          <p className="mt-2 text-sub">{LINK_MESSAGES.unsupported}</p>
        </details>
      </main>
      <AppTabs />
    </div>
  );
}
