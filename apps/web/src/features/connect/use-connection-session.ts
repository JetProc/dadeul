import { useQueryClient } from '@tanstack/react-query';
import type { SyntheticEvent } from 'react';
import { type Me, meQueryKey, useMe } from '../../api/auth';

/** A cached identity is not proof of who owns the cookie during a refresh. */
export function useConnectionSession() {
  const client = useQueryClient();
  const me = useMe();
  const owner = me.data?.id;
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
      live.dataUpdatedAt === checkedAt
    );
  }

  function guardClick(event: SyntheticEvent) {
    if (isCurrent()) return;
    event.preventDefault();
    event.stopPropagation();
  }

  return { me, scope, isCurrent, guardClick };
}
