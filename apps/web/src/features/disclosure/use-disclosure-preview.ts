import { useQuery } from '@tanstack/react-query';
import { apiFetch } from '../../api/http';
import { type DisclosureItem, privacyKey, privacyPath } from './fields';

/** One level's result as the server's own disclosure rules make it (spec 051 FR-002). */
export interface PreviewCell {
  text: string | null;
  source: 'saved' | 'example';
  pending: 'card_save' | 'agent_update' | null;
}
export type PreviewItems = Partial<Record<DisclosureItem, Partial<Record<string, PreviewCell>>>>;

export const pendingText = {
  card_save: '내 사정 카드를 다시 저장하면 넓힌 내용이 반영돼요.',
  agent_update: '내 AI가 정보를 새로 보내면 넓힌 내용이 반영돼요.',
} as const;

/** Every level at once, so choosing one needs no further request. */
export function useDisclosurePreview(roomId: string | undefined, enabled = true) {
  return useQuery({
    queryKey: [...privacyKey(roomId), 'preview'],
    queryFn: () => apiFetch<{ items: PreviewItems }>(`${privacyPath(roomId ?? '')}/preview`),
    enabled: Boolean(roomId) && enabled,
    gcTime: 0,
    retry: false,
  });
}
