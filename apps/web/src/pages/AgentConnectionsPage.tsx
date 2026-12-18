import { CONNECT_MEMORY_WARNING } from '@dadeul/room-protocol';
import type { ReactNode } from 'react';
import { type AgentConnection, useAgentConnections, useDisconnectAgent } from '../api/agents';
import { AppTabs } from '../components/AppTabs';
import { FeltAccordion, FeltToast } from '../components/FeltControls';
import { Notice } from '../components/Notice';
import { ProfileEditor } from '../components/ProfileEditor';
import { ConnectLink } from '../features/connect/ConnectLink';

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

/**
 * "내 AI 연결" (spec 035): one copied sentence brings the owner's AI in, with the 4-digit number
 * matching step and optional read-only approval. Existing connection management stays here.
 */
export function AgentConnectionsPage() {
  const { data, isPending, isError, refetch } = useAgentConnections();
  const disconnect = useDisconnectAgent();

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
              <h2 className="text-meta font-semibold text-sub-chip">
                {connectionTitle(c)}
                {c.provider_verified ? '와 연동됨' : ''}
              </h2>
              <dl className="mt-2 grid grid-cols-[auto_1fr] gap-x-3 text-sm tabular-nums">
                <dt className="text-sub-chip">연결</dt>
                <dd>{timeFormat.format(new Date(c.created_at))}</dd>
                <dt className="text-sub-chip">마지막 사용</dt>
                <dd>
                  {c.last_used_at ? timeFormat.format(new Date(c.last_used_at)) : '사용 기록 없음'}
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
        {disconnect.isError ? (
          <FeltToast role="alert" tone="alert">
            연결을 해제하지 못했어요. 잠시 후 다시 시도해 주세요.
          </FeltToast>
        ) : null}
        {currentView}
        <ConnectLink />
      </main>
      <AppTabs />
    </div>
  );
}
