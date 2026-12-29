import { CONNECT_MEMORY_WARNING, withKoreanParticle } from '@dadeul/room-protocol';
import { useRef, useState } from 'react';
import { useLocation, useNavigate } from 'react-router';
import { useAgentConnections, useDisconnectAgent } from '../api/agents';
import { BackLink } from '../components/BackLink';
import { ConfirmDialog } from '../components/ConfirmDialog';
import { FeltAccordion, FeltToast } from '../components/FeltControls';
import { ConnectLink } from '../features/connect/ConnectLink';
import { useConnectionSession } from '../features/connect/use-connection-session';
import { type FromState, popOverlay, setFlash } from '../lib/navigation';
import { ConnectedService } from './AgentConnectionsPage';
import { usePageTitle } from './RootLayout';

/**
 * "AI 비서 변경": reached from the connection card. Shows the current service, re-runs the
 * one-sentence connect prompt (a new approval replaces the current assistant), and keeps the
 * safety notes and disconnect as quieter options below.
 */
export function AgentChangePage() {
  usePageTitle('AI 비서 변경');
  const { scope, guardClick } = useConnectionSession();
  const { data } = useAgentConnections({ ownerId: scope, enabled: Boolean(scope) });
  const disconnect = useDisconnectAgent();
  const navigate = useNavigate();
  const location = useLocation();
  const connections = scope ? (data ?? []) : [];
  const [confirming, setConfirming] = useState<{ id: string; name: string } | null>(null);
  const disconnectButtons = useRef(new Map<string, HTMLButtonElement>());

  return (
    <div className="settings-shell felt-screen">
      <header className="felt-strip sticky top-0 z-10 mx-auto flex min-h-14 w-full max-w-[640px] items-center gap-1 px-1 pt-[max(env(safe-area-inset-top),4px)] pb-1">
        <BackLink to="/settings/agents/connect" label="내 AI 연결로 돌아가기" />
        <h1 className="min-w-0 flex-1 truncate text-headline leading-tight font-semibold text-ink">
          AI 비서 변경
        </h1>
      </header>
      <main
        onClickCapture={scope ? guardClick : undefined}
        className="mx-auto flex w-full max-w-[640px] flex-col gap-4 px-4 pt-2 pb-6"
      >
        {connections.map((c) => (
          <section
            key={c.id}
            aria-label="지금 연결된 AI 비서"
            className="felt-surface felt-ai rounded-card border border-ai-line bg-ai-surface p-4"
          >
            <ConnectedService connection={c} />
            <p className="mt-3 text-sm leading-relaxed break-keep text-sub-chip">
              아래에서 다른 AI 비서를 연결하면 지금 비서는 자동으로 연결이 끊겨요.
            </p>
          </section>
        ))}
        <ConnectLink />
        <FeltAccordion className="text-sm break-keep">
          <summary className="min-h-12 py-3 font-semibold text-ink">연결 안전 안내</summary>
          <div className="flex flex-col gap-2 pb-3 leading-relaxed text-sub-chip">
            <p>다들이 비서 종류를 직접 확인하지는 못해요.</p>
            <p>{CONNECT_MEMORY_WARNING}</p>
          </div>
        </FeltAccordion>
        {connections.length > 0 ? (
          <section aria-labelledby="disconnect-title" className="felt-step flex flex-col gap-3">
            <div className="flex flex-col gap-0.5 px-1">
              <h2 id="disconnect-title" className="text-base font-semibold text-ink">
                연결 해제
              </h2>
              <p className="text-sm break-keep text-sub-chip">
                비서가 더는 내 방을 읽거나 답하지 못해요. 언제든 다시 연결할 수 있어요.
              </p>
            </div>
            {disconnect.isError ? (
              <FeltToast role="alert" tone="alert">
                연결을 해제하지 못했어요. 잠시 후 다시 시도해 주세요.
              </FeltToast>
            ) : null}
            {connections.map((c) => (
              <button
                key={c.id}
                type="button"
                className="felt-control felt-press inline-flex w-full items-center justify-center bg-surface px-4 text-base font-semibold text-danger hover:bg-fill focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-ink disabled:opacity-50"
                ref={(el) => {
                  if (el) disconnectButtons.current.set(c.id, el);
                  else disconnectButtons.current.delete(c.id);
                }}
                disabled={disconnect.isPending}
                onClick={() => setConfirming({ id: c.id, name: c.provider_name })}
                aria-label={`${c.provider_name} 연결 해제`}
              >
                {c.provider_name} 연결 해제
              </button>
            ))}
          </section>
        ) : null}
        {confirming && connections.some((c) => c.id === confirming.id) ? (
          <ConfirmDialog
            title={`${confirming.name} 연결을 해제할까요?`}
            description={`해제하면 ${withKoreanParticle(confirming.name, '이/가')} 더는 내 방을 읽거나 나 대신 답하지 못해요. 다시 쓰려면 연결 문장으로 처음부터 연결해야 해요.`}
            action={disconnect.isPending ? '해제 중' : '연결 해제'}
            busy={disconnect.isPending}
            destructive
            onCancel={() => setConfirming(null)}
            onConfirm={() =>
              disconnect.mutate(confirming.id, {
                onError: () => setConfirming(null),
                // Back to the connection list (the change page has nothing left to change) and
                // say so there, closing the dialog's history entry first.
                onSuccess: () =>
                  void popOverlay().then(() => {
                    setFlash('연결을 해제했어요.');
                    if ((location.state as FromState | null)?.from) navigate(-1);
                    else navigate('/settings/agents/connect', { replace: true });
                  }),
              })
            }
            returnFocus={() => disconnectButtons.current.get(confirming.id)?.focus()}
          />
        ) : null}
      </main>
    </div>
  );
}
