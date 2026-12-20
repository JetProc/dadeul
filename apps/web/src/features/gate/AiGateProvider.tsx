import { useQueryClient } from '@tanstack/react-query';
import { type ReactNode, useCallback, useEffect, useMemo } from 'react';
import { useAgentConnections } from '../../api/agents';
import { subscribeAiConnectionChanged } from '../../api/ai-events';
import { useMe } from '../../api/auth';
import { acquireChatSocket } from '../../api/chat-socket';
import { AiGateContext, type AiGateState } from './context';

/**
 * Keeps the account gate in sync with the server: re-reads `/auth/me` and the connection list
 * on `ai.connection.changed`, on focus/visibility, and after a socket reconnect (FR-001/FR-030).
 */
export function AiGateProvider({ children }: { children: ReactNode }) {
  const me = useMe();
  const connections = useAgentConnections({
    enabled: Boolean(me.data?.displayName),
  });
  const queryClient = useQueryClient();

  const refresh = useCallback(() => {
    void queryClient.invalidateQueries({ queryKey: ['auth', 'me'] });
    void queryClient.invalidateQueries({ queryKey: ['agent-connections'] });
  }, [queryClient]);

  const userId = me.data?.id;
  const displayName = me.data?.displayName;

  useEffect(() => {
    if (!userId || !displayName) return;
    const shared = acquireChatSocket();
    shared.socket.connect();
    return () => shared.release();
  }, [userId, displayName]);

  useEffect(() => {
    const offSocket = subscribeAiConnectionChanged(() => refresh());
    const onFocus = () => refresh();
    const onVisibility = () => {
      if (typeof document !== 'undefined' && document.visibilityState === 'visible') refresh();
    };
    window.addEventListener('focus', onFocus);
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      offSocket();
      window.removeEventListener('focus', onFocus);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [refresh]);

  const aiGate = me.data?.aiGate;
  const reviewExemptRoomIds = me.data?.reviewExemptRoomIds ?? [];
  const connected = aiGate?.connected ?? true;
  const refreshFailed =
    Boolean(aiGate) && (me.isError || (connections.isError && connections.data !== undefined));
  const readOnly = !connected || refreshFailed;

  const value = useMemo<AiGateState>(
    () => ({
      connected,
      refreshFailed,
      readOnly,
      canWrite: !readOnly,
      refresh,
      reviewExemptRoomIds,
      provided: true,
    }),
    [connected, refreshFailed, readOnly, refresh, reviewExemptRoomIds],
  );

  return <AiGateContext.Provider value={value}>{children}</AiGateContext.Provider>;
}
