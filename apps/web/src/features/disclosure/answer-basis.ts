import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { apiFetch } from '../../api/http';
import { type DisclosureItem, disclosureField, levelLabel } from './fields';

/** What the server itself used for one answer. Only the owner can read it (spec 051 FR-008). */
export interface AnswerBasis {
  message_id: string;
  made_by: 'rule' | 'model';
  used: { item: DisclosureItem; level: string }[];
  withheld: string[];
}

const PAGE = 100;

/** Records for the owner's own answers. A failed read simply shows no line. */
export function useAnswerBasis(
  roomId: string,
  ownerId: string | undefined,
  messageIds: string[],
): Map<string, AnswerBasis> {
  const { data } = useQuery({
    queryKey: ['answer-basis', ownerId, roomId, messageIds],
    queryFn: async () => {
      const pages = Array.from({ length: Math.ceil(messageIds.length / PAGE) }, (_, page) =>
        messageIds.slice(page * PAGE, (page + 1) * PAGE),
      );
      const results = await Promise.all(
        pages.map((ids) =>
          apiFetch<{ entries: AnswerBasis[] }>(
            `/audit/rooms/${encodeURIComponent(roomId)}/answer-basis?message_ids=${ids
              .map(encodeURIComponent)
              .join(',')}`,
          ),
        ),
      );
      return new Map(
        results.flatMap(({ entries }) => entries.map((entry) => [entry.message_id, entry])),
      );
    },
    enabled: Boolean(ownerId) && messageIds.length > 0,
    placeholderData: keepPreviousData,
    gcTime: 0,
    retry: false,
  });
  return data ?? new Map();
}

const withheldLabels: Record<string, string> = {
  time: '시간',
  busy_titles: '일정 제목',
  exact_times: '정확한 시간',
  location: '출발지',
  budget: '예산',
  food: '음식 취향',
  food_list: '적어 둔 음식 목록',
  food_like: '좋아하는 음식',
  tastes: '취향',
  routines: '생활 리듬',
  routine_labels: '생활 리듬 이름',
  routine_times: '정확한 요일과 시간',
  remember: '기억해 둘 일',
};

export function withheldText(names: readonly string[]): string {
  return names
    .map((name) => withheldLabels[name])
    .filter(Boolean)
    .join(', ');
}

/** The strong part of the line under an answer: one item with its level, or how many. */
export function usedText(used: AnswerBasis['used']): string {
  const [first, ...rest] = used;
  if (!first) return '';
  const { label } = disclosureField(first.item);
  return rest.length
    ? `${label} 외 ${rest.length}개 항목`
    : `${label}, ${levelLabel(first.item, first.level)}`;
}
