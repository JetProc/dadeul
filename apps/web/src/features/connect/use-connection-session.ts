import { useQueryClient } from '@tanstack/react-query';
import { type SyntheticEvent, useState } from 'react';
import { type Me, meQueryKey, useMe } from '../../api/auth';
import { apiFetch } from '../../api/http';

/** A cached identity is not proof of who owns the cookie during a refresh. */
export function useConnectionSession() {
  const client = useQueryClient();
  const me = useMe();
  const [checking, setChecking] = useState(false);
  const owner = me.data?.id;
  const csrf = me.data?.csrf_token;
  const checkedAt = me.dataUpdatedAt;
  const scope =
    owner && me.isSuccess && me.fetchStatus === 'idle'
      ? JSON.stringify([owner, checkedAt])
      : undefined;

  // Query notifications are batched. A click can arrive before React hides the old controls.
  function isCurrent() {
    const live = client.getQueryState<Me | null>(meQueryKey);
    return (
      Boolean(scope) &&
      live?.status === 'success' &&
      live.fetchStatus === 'idle' &&
      live.data?.id === owner &&
      live.data?.csrf_token === csrf &&
      live.dataUpdatedAt === checkedAt
    );
  }

  // Another tab can replace the session without this window receiving focus.
  async function verifyOwner(signal?: AbortSignal): Promise<boolean> {
    if (signal?.aborted || !isCurrent()) return false;
    if (!signal) setChecking(true);
    const fresh = await apiFetch<Me>('/auth/me', { signal }).catch(() => null);
    if (!signal) setChecking(false);
    if (signal?.aborted || !isCurrent()) return false;
    if (fresh && fresh.id === owner && fresh.csrf_token === csrf) return true;
    void me.refetch();
    return false;
  }

  function guardClick(event: SyntheticEvent) {
    if (isCurrent()) return;
    event.preventDefault();
    event.stopPropagation();
  }

  return { me, scope, isCurrent, verifyOwner, checking, guardClick };
}
