import { CONNECT_MEMORY_WARNING } from '@dadeul/room-protocol';
import { type FormEvent, type ReactNode, useEffect, useId, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router';
import { type AgentConnection, useAgentConnections, useDisconnectAgent } from '../api/agents';
import { useMe } from '../api/auth';
import { AppTabs } from '../components/AppTabs';
import { FeltAccordion, FeltInput, FeltToast } from '../components/FeltControls';
import { Notice } from '../components/Notice';
import { ProfileEditor } from '../components/ProfileEditor';
import { ConnectLink } from '../features/connect/ConnectLink';
import { invitePath, safeNextPath } from '../features/gate/safe-next';

const timeFormat = new Intl.DateTimeFormat('ko-KR', {
  year: 'numeric',
  month: 'long',
  day: 'numeric',
  hour: 'numeric',
  minute: '2-digit',
});

const button =
  'inline-flex min-h-11 items-center justify-center rounded-full px-4 text-sm font-semibold transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-ink disabled:opacity-50';
const secondary = `${button} felt-control felt-press border border-ai-line text-ink`;

/** "피클 · 연결 코드로 연결됨" for code connections, the name alone otherwise (FR-023). */
export function connectionTitle(c: AgentConnection): string {
  return c.transport === 'pairing_code'
    ? `${c.provider_name} · 연결 코드로 연결됨`
    : c.provider_name;
}

export function isConnectionActive(c: AgentConnection): boolean {
  if (c.status !== undefined) return c.status === 'active';
  if (typeof c.active === 'boolean') return c.active;
  return true;
}

/**
 * "내 AI 연결" (spec 035): one copied sentence brings the owner's AI in, with the 4-digit number
 * matching step and optional read-only approval. Existing connection management stays here.
 */
export function AgentConnectionsPage() {
  const me = useMe();
  const [searchParams] = useSearchParams();
  const navigate = useNavigate();
  const next = safeNextPath(searchParams.get('next'));
  const connected = me.data?.aiGate?.connected === true;
  const unconnected = me.data?.aiGate?.connected === false;
  const inviteInputId = useId();
  const [inviteCode, setInviteCode] = useState('');
  const { data, isPending, isError, refetch } = useAgentConnections();
  const disconnect = useDisconnectAgent();

  useEffect(() => {
    if (next && connected) navigate(next, { replace: true });
  }, [connected, navigate, next]);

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
  else if (data.length > 0)
    currentView = (
      <section aria-label="지금 연결된 AI 비서" className="flex flex-col gap-4">
        <ul className="flex flex-col gap-4">
          {data.map((c) => {
            const active = isConnectionActive(c);
            const status = c.status ?? (active ? 'active' : 'expired');
            return (
              <li
                key={c.id}
                className="felt-surface felt-ai min-w-0 rounded-card border border-ai-line bg-ai-surface p-4 [overflow-wrap:anywhere]"
              >
                {active ? <ProfileEditor connection={c} refresh={refetch} /> : null}
                <h2 className="text-meta font-semibold text-sub-chip">
                  {active ? connectionTitle(c) : c.provider_name}
                  {active && c.provider_verified ? '와 연동됨' : ''}
                </h2>
                {!active ? (
                  <div role="status" className="mt-2 flex flex-col gap-1 text-sm text-ink">
                    <p className="font-semibold">
                      {status === 'revoked' ? '연결이 해제됐어요.' : '연결이 만료됐어요.'}
                    </p>
                    <p className="text-sub-chip">
                      {status === 'revoked'
                        ? '이 연결은 더 이상 활성 상태가 아니에요. 새 연결을 만들어 주세요.'
                        : '이 연결은 더 이상 활성 상태가 아니에요. 다시 연결해 주세요.'}
                    </p>
                    <a
                      href="/settings/agents/connect"
                      className="inline-flex min-h-11 w-fit items-center font-semibold text-brand-ink underline"
                    >
                      {status === 'revoked' ? '새로 연결하기' : '다시 연결하기'}
                    </a>
                  </div>
                ) : null}
                <dl className="mt-2 grid grid-cols-[auto_1fr] gap-x-3 text-sm tabular-nums">
                  <dt className="text-sub-chip">연결</dt>
                  <dd>{timeFormat.format(new Date(c.created_at))}</dd>
                  <dt className="text-sub-chip">마지막 사용</dt>
                  <dd>
                    {c.last_used_at
                      ? timeFormat.format(new Date(c.last_used_at))
                      : '사용 기록 없음'}
                  </dd>
                </dl>
                {c.scopes.some((s) => s.label) ? (
                  <ul className="mt-2 list-disc pl-5 text-sm">
                    {c.scopes
                      .filter((s) => s.label)
                      .map((s) => (
                        <li key={s.scope}>{s.label}</li>
                      ))}
                  </ul>
                ) : null}
                {c.transport === 'pairing_code' || c.transport === 'connection_link' ? (
                  <FeltAccordion className="mt-2 text-sm">
                    <summary className="min-h-11 cursor-pointer py-3 text-brand-ink">
                      자세히 보기
                    </summary>
                    <p className="mt-1 text-sub-chip">다들이 비서 종류를 직접 확인하지는 못해요.</p>
                    <p className="mt-1 text-sub-chip">{CONNECT_MEMORY_WARNING}</p>
                  </FeltAccordion>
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
            );
          })}
        </ul>
      </section>
    );
  else
    currentView = (
      <p className="felt-surface rounded-card border border-line px-4 py-4 text-sm text-sub-chip">
        연결된 AI 비서가 없어요
      </p>
    );

  return (
    <div className="settings-shell felt-screen">
      <main className="mx-auto flex w-full max-w-[640px] flex-col gap-4 px-4 pt-[max(env(safe-area-inset-top),20px)] pb-6">
        <h1 className="font-title text-title font-bold text-ink">내 AI 연결</h1>
        {unconnected ? (
          <p className="felt-surface rounded-card border border-line px-4 py-3 text-sm leading-relaxed text-ink">
            내 AI를 연결하면 방을 만들고 대화할 수 있어요.
          </p>
        ) : null}
        {unconnected ? (
          <section
            aria-labelledby="onboarding-invite-title"
            className="felt-surface flex flex-col gap-3 rounded-card border border-line p-4"
          >
            <h2
              id="onboarding-invite-title"
              className="font-title text-[20px] leading-tight font-bold text-ink"
            >
              초대 코드로 참여
            </h2>
            <p className="text-sm leading-relaxed text-sub-chip">
              초대 코드를 입력하면 AI 연결과 참여 확인을 거쳐 방에 들어갈 수 있어요.
            </p>
            <form
              aria-label="초대 코드로 참여"
              className="flex flex-wrap items-center gap-2"
              onSubmit={(event: FormEvent) => {
                event.preventDefault();
                const code = inviteCode.trim();
                if (code) navigate(invitePath(code));
              }}
            >
              <label htmlFor={inviteInputId} className="w-full text-meta text-sub">
                초대 코드
              </label>
              <FeltInput
                id={inviteInputId}
                autoComplete="off"
                value={inviteCode}
                onChange={(event) => setInviteCode(event.target.value)}
                className="min-w-0 flex-1"
              />
              <button type="submit" disabled={!inviteCode.trim()} className={secondary}>
                초대 코드로 참여
              </button>
            </form>
          </section>
        ) : null}
        {disconnect.isError ? (
          <FeltToast role="alert" tone="alert">
            연결을 해제하지 못했어요. 잠시 후 다시 시도해 주세요.
          </FeltToast>
        ) : null}
        {currentView}
        <ConnectLink next={next ?? undefined} />
      </main>
      <AppTabs />
    </div>
  );
}
