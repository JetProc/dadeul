import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect } from 'react';
import { useConnection, useRoomApi } from '../../api';
import { apiFetch } from '../../api/http';

/** A sentence made from my private information, waiting for me to confirm it (spec 055). */
export interface OneTimeShare {
  id: string;
  source_message_id: string;
  text: string;
  withheld: string[];
  /** People in the room other than me. */
  audience: number;
  membership_version: number;
  expires_at: string;
}

export const sharesKey = (ownerId: string | undefined, roomId: string) =>
  ['one-time-shares', ownerId, roomId] as const;

export const sharePath = (roomId: string, id?: string) =>
  `/rooms/${encodeURIComponent(roomId)}/one-time-shares${id ? `/${encodeURIComponent(id)}` : ''}`;

/**
 * My waiting sentences in this room. Read again when the server says they changed and after
 * every reconnect. A failed read shows no card and never blocks the conversation.
 */
export function useOneTimeShares(roomId: string, ownerId: string | undefined): OneTimeShare[] {
  const api = useRoomApi();
  const client = useQueryClient();
  const ready = useConnection().status === 'ready';
  const { data } = useQuery({
    queryKey: sharesKey(ownerId, roomId),
    queryFn: async () => (await apiFetch<{ shares: OneTimeShare[] }>(sharePath(roomId))).shares,
    enabled: Boolean(ownerId),
    staleTime: 0,
    gcTime: 0,
    retry: false,
  });
  useEffect(() => {
    if (!ready || !ownerId) return;
    const refresh = () => void client.invalidateQueries({ queryKey: sharesKey(ownerId, roomId) });
    refresh();
    return api.subscribeOneTimeShares?.((changed) => {
      if (changed.room_id === roomId) refresh();
    });
  }, [api, client, ownerId, ready, roomId]);
  return data ?? [];
}
