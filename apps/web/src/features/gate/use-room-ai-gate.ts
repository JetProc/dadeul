import { useQueryClient } from '@tanstack/react-query';
import { useCallback, useEffect } from 'react';
import { subscribeAiConnectionChanged } from '../../api/ai-events';
import { useMe } from '../../api/auth';
import { type AiGateState, useAiGate } from './context';

/**
 * Chat screens can be rendered either under the authenticated app shell (with AiGateProvider) or
 * directly in component tests/live fixtures. In the latter case read `/auth/me` as well so a
 * mocked `aiGate.connected === false` still switches the room to read-only. An unknown or absent
 * `/auth/me` keeps the legacy writable default.
 */
export function useRoomAiGate(): AiGateState {
  const context = useAiGate();
  const me = useMe();
  const queryClient = useQueryClient();
  const refresh = useCallback(() => {
    if (context.provided) context.refresh();
    else void queryClient.invalidateQueries({ queryKey: ['auth', 'me'] });
  }, [context, queryClient]);

  useEffect(() => {
    if (context.provided) return;
    const onFocus = () => refresh();
    const onVisibility = () => {
      if (typeof document !== 'undefined' && document.visibilityState === 'visible') refresh();
    };
    const offSocket = subscribeAiConnectionChanged(refresh);
    window.addEventListener('focus', onFocus);
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      offSocket();
      window.removeEventListener('focus', onFocus);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [context.provided, refresh]);

  if (context.provided) return { ...context, refresh };
  const aiGate = me.data?.aiGate;
  if (!aiGate) return { ...context, refresh };
  const connected = aiGate.connected;
  const refreshFailed = me.isError;
  const readOnly = !connected || refreshFailed;
  return {
    connected,
    refreshFailed,
    readOnly,
    canWrite: !readOnly,
    refresh,
    provided: false,
  };
}
