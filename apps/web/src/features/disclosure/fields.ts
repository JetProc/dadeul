/** The items on the room privacy screen with their levels, narrowest first. */
export const disclosureFields = [
  ['time', '시간', { none: '비공개', availability: '가능 여부만', details: '제목까지' }],
  ['location', '출발지', { none: '비공개', station: '출발역 이름' }],
  ['budget', '예산', { none: '비공개', amount: '정확한 금액' }],
  ['food', '음식 취향', { none: '비공개', preferences: '좋아하거나 피하는 음식' }],
  ['tastes', '취향', { none: '비공개', preferences: '좋아하거나 피하는 것' }],
  ['routines', '생활 리듬', { none: '비공개', summary: '요일과 시간대' }],
  ['remember', '기억해 둘 일', { none: '비공개', shared: '이 방 사람들' }],
] as const;
export type DisclosureItem = (typeof disclosureFields)[number][0];
export type DisclosureLevels = Partial<Record<DisclosureItem, string>>;

/** `GET` and `POST /rooms/:roomId/privacy`. */
export interface Privacy {
  levels: DisclosureLevels;
  scope: string;
  fullRoomForbidden: boolean;
  canChangePolicy: boolean;
}

export function disclosureField(item: DisclosureItem): {
  label: string;
  options: Readonly<Record<string, string>>;
} {
  const [, label, options] = disclosureFields.find(([key]) => key === item) ?? disclosureFields[0];
  return { label, options };
}

export function levelLabel(item: DisclosureItem, level: string | undefined): string {
  return disclosureField(item).options[level ?? 'none'] ?? '비공개';
}

/** Position of a level among its item's levels. Unknown levels count as private. */
export function levelRank(item: DisclosureItem, level: string | undefined): number {
  return Math.max(Object.keys(disclosureField(item).options).indexOf(level ?? 'none'), 0);
}

/**
 * The levels this screen may save. The server also returns levels it does not accept back, such as
 * `health`, and refuses the whole request when one of those is sent.
 */
export function editedLevels(levels: DisclosureLevels): DisclosureLevels {
  return Object.fromEntries(
    disclosureFields.flatMap(([item]) => (levels[item] ? [[item, levels[item]]] : [])),
  );
}

const roomPath = (roomId: string) => `/rooms/${encodeURIComponent(roomId)}`;
export const privacyPath = (roomId: string) => `${roomPath(roomId)}/privacy`;
export const privacyKey = (roomId: string | undefined) => ['privacy', roomPath(roomId ?? '')];
