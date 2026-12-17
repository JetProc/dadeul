import {
  AssistantChoice,
  CLAUDE_PLUGINS_URL,
  CONNECT_MEMORY_WARNING,
  CONNECT_SECRET_WARNING,
  type ConnectFailure,
  connectFailureMessage,
  connectSentence,
  replacementQuestion,
} from '@dadeul/room-protocol';
import { type ReactNode, useEffect, useState } from 'react';
import { Link } from 'react-router';
import {
  type AgentConnection,
  type IssuedCode,
  issueCode,
  useAgentConnections,
  useConnectOptions,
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

/** Shown until the server's list arrives; the server owns the names (FR-001). */
const FALLBACK_ASSISTANTS = [
  { id: AssistantChoice.Claude, name: 'Claude' },
  { id: AssistantChoice.ChatGPT, name: 'ChatGPT' },
  { id: AssistantChoice.Pickle, name: '피클' },
  { id: AssistantChoice.Other, name: '다른 AI 비서' },
];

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
 * "내 AI 연결" (spec 023 US1, 022 US4.3): the current connection first, then the choice of
 * assistant. Claude opens its own add screen; every other assistant connects by pasting one copied
 * sentence. Nothing has to be typed, and no developer words are shown (FR-006).
 */
export function AgentConnectionsPage() {
  const [code, setCode] = useState<IssuedCode | null>(null);
  const [now, setNow] = useState(() => Date.now());
  const live = code !== null && new Date(code.expires_at).getTime() > now;
  // US2.6: while a code is out, watch for the assistant to finish connecting.
  const { data, isPending, isError, refetch } = useAgentConnections({
    refetchInterval: live ? 3000 : false,
  });
  const options = useConnectOptions();
  const disconnect = useDisconnectAgent();
  const [choice, setChoice] = useState<string | null>(null);
  const [confirmed, setConfirmed] = useState<{ id: string; provider: string } | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!code) return;
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [code]);

  const current = data?.[0] ?? null;
  // The assistant connected with the code: back to the connection view.
  useEffect(() => {
    if (code && current && current.provider === code.provider && live) {
      const made = new Date(current.created_at).getTime();
      if (made >= new Date(code.expires_at).getTime() - 5 * 60 * 1000 - 60_000) {
        setCode(null);
        setChoice(null);
      }
    }
  }, [code, current, live]);

  const assistants = options.data?.assistants ?? FALLBACK_ASSISTANTS;
  const nameOf = (id: string) => assistants.find((a) => a.id === id)?.name ?? id;

  async function copySentence(provider: string) {
    setBusy(true);
    setProblem(null);
    setCopied(false);
    try {
      const issued = await issueCode(
        provider,
        confirmed?.provider === provider ? confirmed.id : undefined,
      );
      await navigator.clipboard.writeText(connectSentence(issued.connect_url, issued.code));
      setNow(Date.now());
      setCode(issued);
      setCopied(true);
    } catch (error) {
      const { failure, assistant } = failureOf(error);
      setProblem(connectFailureMessage(failure, assistant));
    } finally {
      setBusy(false);
    }
  }

  async function copyAddress() {
    if (!options.data) return;
    try {
      await navigator.clipboard.writeText(options.data.mcp_url);
      setCopied(true);
    } catch {
      setProblem(connectFailureMessage('unknown'));
    }
  }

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
  else if (current)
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
                onClick={() => disconnect.mutate(c.id)}
                aria-label={`${c.provider_name} 연결 해제`}
              >
                연결 해제
              </button>
            </li>
          ))}
        </ul>
      </section>
    );

  const sameAsCurrent = current !== null && choice !== null && current.provider === choice;
  const blocked = current !== null && choice !== null && !sameAsCurrent;
  const secondsLeft = code
    ? Math.max(0, Math.ceil((new Date(code.expires_at).getTime() - now) / 1000))
    : 0;

  let action: ReactNode = null;
  if (
    choice !== null &&
    current &&
    blocked &&
    (confirmed?.id !== current.id || confirmed.provider !== choice)
  )
    action = (
      <div className="flex flex-col gap-3">
        <p>{replacementQuestion(current.provider_name, nameOf(choice))}</p>
        <p>새 AI가 연결되면 지금 연결은 끊겨요.</p>
        <div className="flex gap-2">
          <button type="button" className={secondary} onClick={() => setChoice(null)}>
            취소
          </button>
          <button
            type="button"
            className={primary}
            onClick={() => setConfirmed({ id: current.id, provider: choice })}
          >
            바꾸기
          </button>
        </div>
      </div>
    );
  else if (choice === AssistantChoice.Claude)
    action = (
      <div className="flex flex-col gap-2">
        {options.data ? (
          <a className={primary} href={CLAUDE_PLUGINS_URL} target="_blank" rel="noreferrer">
            Claude 설정 열기
          </a>
        ) : null}
        <button
          type="button"
          className={secondary}
          disabled={!options.data}
          onClick={() => void copyAddress()}
        >
          다들 주소 복사
        </button>
        {copied ? <p role="status">다들 주소를 복사했어요.</p> : null}
        <ol className="list-decimal pl-5 text-sm text-sub">
          <li>다들 주소를 복사하고 Claude 설정을 여세요.</li>
          <li>‘추가’ → ‘커스텀 커넥터 추가’를 눌러 이름에 다들, 주소에 복사한 값을 입력하세요.</li>
          <li>다들 화면이 나오면 ‘허용’을 누르세요.</li>
        </ol>
      </div>
    );
  else if (choice !== null)
    action = (
      <div className="flex flex-col gap-2">
        <button
          type="button"
          className={primary}
          disabled={busy}
          onClick={() => void copySentence(choice)}
        >
          연결 문장 복사
        </button>
        <ol className="list-decimal pl-5 text-sm text-sub">
          <li>{nameOf(choice)} 대화창에 붙여 넣고 보내세요.</li>
        </ol>
        {code && code.provider === choice ? (
          <div className="rounded-lg border border-line bg-surface p-3 text-sm">
            {secondsLeft > 0 ? (
              <p role="status">
                {copied ? '연결 문장을 복사했어요. ' : ''}
                {Math.floor(secondsLeft / 60)}분 {secondsLeft % 60}초 안에 붙여 넣어 주세요.
              </p>
            ) : (
              <p role="alert">{connectFailureMessage('code_invalid')}</p>
            )}
            <p className="mt-1 text-sub">{CONNECT_SECRET_WARNING}</p>
            <p className="mt-1 text-sub">{CONNECT_MEMORY_WARNING}</p>
            <button
              type="button"
              className={`${secondary} mt-2`}
              disabled={busy}
              onClick={() => void copySentence(choice)}
            >
              코드 다시 만들기
            </button>
          </div>
        ) : (
          <p className="text-sm text-sub">{CONNECT_SECRET_WARNING}</p>
        )}
        {choice === AssistantChoice.ChatGPT ? (
          <details className="text-sm">
            <summary className="min-h-11 cursor-pointer py-3 text-brand-ink">
              직접 추가하는 방법 보기
            </summary>
            <ol className="mt-1 list-decimal pl-5 text-sub">
              <li>아래 ‘다들 주소 복사’를 누르세요.</li>
              <li>ChatGPT 설정에서 ‘앱’ 메뉴를 여세요.</li>
              <li>새로 추가를 누르고 복사한 주소를 붙여 넣으세요.</li>
              <li>다들 화면이 나오면 ‘허용’을 누르세요.</li>
            </ol>
            <button
              type="button"
              className={`${secondary} mt-2`}
              onClick={() => void copyAddress()}
            >
              다들 주소 복사
            </button>
          </details>
        ) : null}
        <details className="text-sm">
          <summary className="min-h-11 cursor-pointer py-3 text-brand-ink">잘 안 되면</summary>
          <ul className="mt-1 list-disc pl-5 text-sub">
            <li>{connectFailureMessage('unsupported_assistant')}</li>
            <li>{connectFailureMessage('connection_stale')}</li>
          </ul>
        </details>
      </div>
    );

  return (
    <div className="settings-shell">
      <main className="flex flex-col gap-4 px-4 pt-[max(env(safe-area-inset-top),16px)] pb-6">
        <Link
          to="/"
          className="inline-flex min-h-11 items-center text-sm font-semibold text-brand-ink"
        >
          채팅 목록
        </Link>
        <h1 className="text-title font-semibold">내 AI 연결</h1>
        {disconnect.isError ? (
          <p role="alert" className="px-4 pt-3 text-sm text-brand-ink">
            연결을 해제하지 못했어요. 잠시 후 다시 시도해 주세요.
          </p>
        ) : null}
        {currentView}
        {!isPending && !isError && !current ? (
          <p className="px-4 pt-4 text-sm text-sub">연결된 AI 비서가 없어요</p>
        ) : null}
        <section aria-labelledby="pick-assistant" className="flex flex-col gap-3">
          <h2 id="pick-assistant" className="text-base font-semibold">
            어떤 AI 비서를 쓰세요?
          </h2>
          <fieldset
            aria-labelledby="pick-assistant"
            className="m-0 grid grid-cols-2 gap-2 border-0 p-0"
          >
            {assistants.map((a) => (
              <button
                key={a.id}
                type="button"
                aria-pressed={choice === a.id}
                className={choice === a.id ? primary : secondary}
                onClick={() => {
                  setConfirmed(null);
                  setChoice(a.id);
                  setProblem(null);
                  setCopied(false);
                }}
              >
                {a.name}
              </button>
            ))}
          </fieldset>
          {sameAsCurrent ? (
            <p className="text-sm">기존 연결은 해제되고 새 연결로 바뀝니다</p>
          ) : null}
          {action}
          {problem ? (
            <p role="alert" className="text-sm text-brand-ink">
              {problem}
            </p>
          ) : null}
        </section>
      </main>
      <AppTabs />
    </div>
  );
}
