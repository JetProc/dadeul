import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ApiError, apiFetch } from '../../api/http';
import { type DisclosureItem, privacyKey, privacyPath } from './fields';

interface Tastes {
  like: string[];
}

/** What the owner's own AI receives from `context.read` in one room (spec 041 US7). */
export interface OwnerContextValues {
  card: {
    food?: Tastes & { avoid: string[] };
    time?: {
      available: { start: string; end: string; status: 'free' | 'tentative' }[];
      busy: { start: string; end: string; title?: string }[];
    };
    location?: { station: string };
    budget?: { per_person_max: number };
    tastes?: Tastes & { dislike: string[] };
    routines?: { days?: number[]; start: string; end: string }[];
    remember?: { text: string; due?: string }[];
  };
  memories: { topic: string; text: string }[];
  truncated: boolean;
}

export interface UnconfirmedItem {
  item: DisclosureItem;
  level: string;
}

/** `GET /rooms/:roomId/privacy/ai-context`. */
export interface OwnerContextView {
  allowed: boolean;
  context: OwnerContextValues;
  excluded: { item: string; count: number }[];
  unconfirmed: UnconfirmedItem[];
}

const path = (roomId: string) => `${privacyPath(roomId)}/ai-context`;
/** Under the room's privacy key, so reading the settings again reads this again too. */
export const ownerContextKey = (roomId: string | undefined) => [
  ...privacyKey(roomId),
  'ai-context',
];

/** Null when the server has the feature switched off: it answers like an unknown path. */
export function useOwnerContext(roomId: string | undefined) {
  return useQuery({
    queryKey: ownerContextKey(roomId),
    queryFn: () =>
      apiFetch<OwnerContextView>(path(roomId ?? '')).catch((error: unknown) => {
        if (error instanceof ApiError && error.status === 404) return null;
        throw error;
      }),
    enabled: Boolean(roomId),
    gcTime: 0,
    retry: false,
  });
}

/** Let the owner's AI read an item that was open by default (spec 041 FR-022). */
export function useConfirmOwnerContext(roomId: string) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: ({ item, level }: UnconfirmedItem) =>
      apiFetch<OwnerContextView>(`${path(roomId)}/confirm`, {
        method: 'POST',
        body: { item, level },
      }),
    onSuccess: (view) => client.setQueryData(ownerContextKey(roomId), view),
    // The level changed elsewhere: read the settings again too, not only this section.
    onError: (error) =>
      client.invalidateQueries({
        queryKey:
          error instanceof ApiError && error.status === 409
            ? privacyKey(roomId)
            : ownerContextKey(roomId),
      }),
  });
}
