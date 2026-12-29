import { useQueryClient } from '@tanstack/react-query';
import { type SyntheticEvent, useState } from 'react';
import { type Me, meQueryKey, useMe } from '../../api/auth';
import { apiFetch, hasCurrentCsrf } from '../../api/http';

/** A cached identity is not proof of who owns the cookie during a refresh. */
export function useConnectionSession() {
  const client = useQueryClient();
  const me = useMe();
  const [checking, setChecking] = useState(false);
  const [blockedOwner, setBlockedOwner] = useState<string>();
  const owner = me.data?.id;
  const csrf = me.data?.csrf_token;
  const checkedAt = me.dataUpdatedAt;
  const blocked = Boolean(owner && owner === blockedOwner);
  const scope =
    owner && !blocked && me.isSuccess && me.fetchStatus === 'idle'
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

  // A delayed /auth/me can set the old readable cookie. /auth/csrf reads the actual
  // session without setting any cookie, so check it after the owner response.
  async function matchesSession(expected?: string) {
    if (!hasCurrentCsrf(expected)) return false;
    const proof = await apiFetch<{ csrf_token: string }>('/auth/csrf', { cache: 'no-store' }).catch(
      () => null,
    );
    return proof?.csrf_token === expected && hasCurrentCsrf(expected);
  }

  async function recheck() {
    setBlockedOwner(owner);
    const next = await me.refetch();
    if (
      next.isSuccess &&
      next.data?.id === owner &&
      (await matchesSession(next.data?.csrf_token))
    ) {
      setBlockedOwner(undefined);
    }
  }

  // Keep this synchronous through the call to clipboard.writeText.
  function confirmSession() {
    if (!isCurrent()) return false;
    if (hasCurrentCsrf(csrf)) return true;
    void recheck();
    return false;
  }

  async function verifyOwner(signal?: AbortSignal, purpose?: 'copy'): Promise<boolean> {
    if (signal?.aborted || !isCurrent()) return false;
    if (!signal) setChecking(true);
    try {
      const fresh = await apiFetch<Me>('/auth/me', { signal, cache: 'no-store' }).catch(() => null);
      if (signal?.aborted || !isCurrent()) return false;
      const sameOwner = fresh && fresh.id === owner && fresh.csrf_token === csrf;
      if (purpose === 'copy') {
        if (sameOwner && (await matchesSession(csrf))) return true;
        if (isCurrent()) void recheck();
        return false;
      }
      if (sameOwner) return true;
      void me.refetch();
      return false;
    } finally {
      if (!signal) setChecking(false);
    }
  }

  function guardClick(event: SyntheticEvent) {
    if (isCurrent()) return;
    event.preventDefault();
    event.stopPropagation();
  }

  return {
    me,
    scope,
    isCurrent,
    verifyOwner,
    verifyCopy: () => verifyOwner(undefined, 'copy'),
    confirmSession,
    checking,
    blocked,
    recheck,
    guardClick,
  };
}
