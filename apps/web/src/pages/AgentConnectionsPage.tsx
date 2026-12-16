import type { ReactNode } from 'react';
import { Link } from 'react-router';
import { useAgentConnections, useDisconnectAgent } from '../api/agents';
import { Notice } from '../components/Notice';

const dateFormat = new Intl.DateTimeFormat('ko-KR', {
  year: 'numeric',
  month: 'long',
  day: 'numeric',
});

/** The owner's connected AI agents, each with a disconnect button (spec 013 US3.1). */
export function AgentConnectionsPage() {
  const { data, isPending, isError, refetch } = useAgentConnections();
  const disconnect = useDisconnectAgent();

  let content: ReactNode;
  if (isPending) content = <Notice title="연결된 에이전트를 불러오는 중이에요" />;
  else if (isError || !data)
    content = (
      <Notice
        role="alert"
        title="연결된 에이전트를 불러오지 못했어요"
        action={{ label: '다시 시도', onClick: () => void refetch() }}
      />
    );
  else if (data.length === 0)
    content = (
      <Notice
        title="연결된 에이전트가 없어요"
        body="에이전트 앱에서 다들을 추가하면 여기에 보여요."
      />
    );
  else
    content = (
      <ul className="flex flex-col gap-3 p-4">
        {data.map((c) => (
          <li key={c.id} className="rounded-lg border border-line bg-surface p-4">
            <h2 className="text-[15px] font-semibold">{c.client_name}</h2>
            <p className="text-[13px] text-sub">
              {c.redirect_hosts.join(', ')} · {dateFormat.format(new Date(c.created_at))} 연결
            </p>
            <ul className="mt-2 list-disc pl-5 text-[13px]">
              {c.scopes.map((s) => (
                <li key={s.scope}>{s.label}</li>
              ))}
            </ul>
            <button
              type="button"
              className="mt-3 min-h-11 rounded-lg border border-line px-4 text-[13px] font-semibold text-brand-ink focus-visible:ring-2 focus-visible:ring-brand/40 focus-visible:outline-none disabled:opacity-50"
              disabled={disconnect.isPending}
              onClick={() => disconnect.mutate(c.id)}
              aria-label={`${c.client_name} 연결 끊기`}
            >
              연결 끊기
            </button>
          </li>
        ))}
      </ul>
    );

  return (
    <main className="flex h-full flex-col">
      <header className="flex items-center gap-2 border-b border-line bg-surface px-4 py-3">
        <Link
          to="/"
          className="inline-flex min-h-11 items-center text-[13px] font-semibold text-brand-ink"
        >
          채팅 목록
        </Link>
        <h1 className="text-[17px] font-bold">연결된 AI 에이전트</h1>
      </header>
      {disconnect.isError ? (
        <p role="alert" className="px-4 pt-3 text-[13px] text-brand-ink">
          연결을 끊지 못했어요. 잠시 후 다시 시도해 주세요.
        </p>
      ) : null}
      {content}
    </main>
  );
}
