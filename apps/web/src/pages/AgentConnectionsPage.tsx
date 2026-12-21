import { type FormEvent, type ReactNode, useEffect, useId, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router';
import { type AgentConnection, useAgentConnections } from '../api/agents';
import { useMe } from '../api/auth';
import { AppTabs } from '../components/AppTabs';
import { FeltInput } from '../components/FeltControls';
import { Notice } from '../components/Notice';
import { ProfileEditor } from '../components/ProfileEditor';
import { Toast } from '../components/Toast';
import { ConnectLink } from '../features/connect/ConnectLink';
import { ServiceIcon } from '../features/connect/ServiceIcon';
import { invitePath, safeNextPath } from '../features/gate/safe-next';
import { clearFlash, fromState, takeFlash } from '../lib/navigation';
import { usePageTitle } from './RootLayout';

/** "Claude와", "피클과": picks 와/과 from the name's last Hangul syllable. */
export function withGwa(name: string): string {
  const last = name.trim().slice(-1);
  const code = last.charCodeAt(0) - 0xac00;
  const batchim = code >= 0 && code <= 11171 && code % 28 !== 0;
  return `${name}${batchim ? '과' : '와'}`;
}

/** The one action on a connection card: a full-width "AI 비서 변경" leading to the change page. */
export const changeButton =
  'felt-brand felt-press flex min-h-12 w-full flex-col items-center justify-center gap-0.5 rounded-action bg-brand px-4 py-2 text-on-brand hover:bg-brand-ink focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-ink';

/** Which service this AI talks through, always by name with its icon (Claude, 듀엣, …). */
export function ConnectedService({ connection: c }: { connection: AgentConnection }) {
  return (
    <div className="flex items-center gap-3">
      <ServiceIcon service={c.provider === 'claude' ? 'claude' : c.provider_name} size={40} />
      <div className="flex min-w-0 flex-col">
        <span className="text-meta text-sub-chip">연결된 AI 비서</span>
        <h2 className="text-base font-semibold break-keep text-ink">
          {withGwa(c.provider_name)} 연결됨
        </h2>
      </div>
    </div>
  );
}

export function isConnectionActive(c: AgentConnection): boolean {
  if (c.status !== undefined) return c.status === 'active';
  if (typeof c.active === 'boolean') return c.active;
  return true;
}

/**
 * "내 AI 연결" (spec 035): with no AI yet, one copied sentence brings the owner's AI in. Once
 * connected, the card shows the AI's profile and which service it runs on; switching services,
 * the safety notes and disconnecting live on the separate change page.
 */
export function AgentConnectionsPage() {
  usePageTitle('내 AI 연결');
  const [notice, setNotice] = useState(takeFlash);
  const me = useMe();
  const [searchParams] = useSearchParams();
  const navigate = useNavigate();
  const next = safeNextPath(searchParams.get('next'));
  const connected = me.data?.aiGate?.connected === true;
  const unconnected = me.data?.aiGate?.connected === false;
  const inviteInputId = useId();
  const [inviteCode, setInviteCode] = useState('');
  const { data, isPending, isError, refetch } = useAgentConnections();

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
                {active ? (
                  <>
                    <ProfileEditor connection={c} refresh={refetch} />
                    <div className="mt-4 border-t border-dashed border-ai-line pt-4">
                      <ConnectedService connection={c} />
                    </div>
                    <Link
                      to="/settings/agents/change"
                      state={fromState('/settings/agents/connect')}
                      className={`${changeButton} mt-4`}
                    >
                      <span className="text-base font-semibold">AI 비서 변경</span>
                      <span className="text-meta opacity-90">
                        다른 AI 비서로 바꾸거나 다시 연결해요
                      </span>
                    </Link>
                  </>
                ) : (
                  <div role="status" className="flex flex-col gap-1 text-sm text-ink">
                    <p className="text-meta font-semibold text-sub-chip">{c.provider_name}</p>
                    <p className="font-semibold">
                      {status === 'revoked' ? '연결이 해제됐어요.' : '연결이 만료됐어요.'}
                    </p>
                    <p className="text-sub-chip">
                      {status === 'revoked'
                        ? '이 연결은 더 이상 활성 상태가 아니에요. 아래에서 새로 연결해 주세요.'
                        : '이 연결은 더 이상 활성 상태가 아니에요. 아래에서 다시 연결해 주세요.'}
                    </p>
                  </div>
                )}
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
        {currentView}
        {!data?.some(isConnectionActive) ? <ConnectLink next={next ?? undefined} /> : null}
        {unconnected ? (
          <section
            aria-labelledby="onboarding-invite-title"
            className="felt-surface flex flex-col gap-3 rounded-card border border-line p-4"
          >
            <h2 id="onboarding-invite-title" className="text-headline font-semibold text-ink">
              초대 코드로 참여
            </h2>
            <p className="text-sm leading-relaxed text-sub-chip">
              초대 코드를 입력하면 AI 연결과 참여 확인을 거쳐 방에 들어갈 수 있어요.
            </p>
            <form
              aria-label="초대 코드로 참여"
              className="flex flex-col gap-2"
              onSubmit={(event: FormEvent) => {
                event.preventDefault();
                const code = inviteCode.trim();
                if (code) navigate(invitePath(code));
              }}
            >
              <label htmlFor={inviteInputId} className="text-sm font-semibold text-sub">
                초대 코드
              </label>
              <FeltInput
                id={inviteInputId}
                autoComplete="off"
                value={inviteCode}
                onChange={(event) => setInviteCode(event.target.value)}
              />
              <button
                type="submit"
                disabled={!inviteCode.trim()}
                className="felt-control felt-press inline-flex min-h-12 w-full items-center justify-center rounded-action px-4 text-base font-semibold text-ink hover:bg-fill disabled:opacity-50"
              >
                초대 코드로 참여
              </button>
            </form>
          </section>
        ) : null}
      </main>
      <AppTabs />
      {notice ? (
        <Toast
          message={notice}
          onClose={() => {
            clearFlash();
            setNotice(null);
          }}
        />
      ) : null}
    </div>
  );
}
