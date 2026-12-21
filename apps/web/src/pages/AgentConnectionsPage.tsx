import { type ReactNode, useState } from 'react';
import { Link } from 'react-router';
import { type AgentConnection, useAgentConnections } from '../api/agents';
import { AppTabs } from '../components/AppTabs';
import { Notice } from '../components/Notice';
import { ProfileEditor } from '../components/ProfileEditor';
import { Toast } from '../components/Toast';
import { ConnectLink } from '../features/connect/ConnectLink';
import { ServiceIcon } from '../features/connect/ServiceIcon';
import { fromState, takeFlash } from '../lib/navigation';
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

/**
 * "내 AI 연결" (spec 035): with no AI yet, one copied sentence brings the owner's AI in. Once
 * connected, the card shows the AI's profile and which service it runs on; switching services,
 * the safety notes and disconnecting live on the separate change page.
 */
export function AgentConnectionsPage() {
  usePageTitle('내 AI 연결');
  const [notice, setNotice] = useState(takeFlash);
  const { data, isPending, isError, refetch } = useAgentConnections();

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
          {data.map((c) => (
            <li
              key={c.id}
              className="felt-surface felt-ai min-w-0 rounded-card border border-ai-line bg-ai-surface p-4 [overflow-wrap:anywhere]"
            >
              <ProfileEditor connection={c} refresh={refetch} />
              <div className="mt-4 border-t border-dashed border-ai-line pt-4">
                <ConnectedService connection={c} />
              </div>
              <Link
                to="/settings/agents/change"
                state={fromState('/settings/agents')}
                className={`${changeButton} mt-4`}
              >
                <span className="text-base font-semibold">AI 비서 변경</span>
                <span className="text-meta opacity-90">다른 AI 비서로 바꾸거나 다시 연결해요</span>
              </Link>
            </li>
          ))}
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
        {currentView}
        {data && data.length === 0 ? <ConnectLink /> : null}
      </main>
      <AppTabs />
      {notice ? <Toast message={notice} onClose={() => setNotice(null)} /> : null}
    </div>
  );
}
