import { type DisclosureLevels, type MemorySharedField, MemorySharedFields } from './policy.js';

export interface ConfirmedMemory {
  ownerId: string;
  content: string;
  publicField: string;
  fieldLevel: string;
  visibility: string;
  visibilityRoomId: string | null;
  card?: { roomId: string; expiresAt: Date; currentAndPublic: boolean };
}

interface MemoryRoom {
  roomId: string;
  ownerId: string;
  ownerIsMember: boolean;
  levels: DisclosureLevels;
  now: Date;
}

/** The public field and level a memory gets when its owner shares it (spec 040 FR-020). */
const SHARE_TARGETS: Readonly<Record<string, { publicField: string; fieldLevel: string }>> = {
  schedule: { publicField: 'time', fieldLevel: 'details' },
  food: { publicField: 'food', fieldLevel: 'preferences' },
  favorites: { publicField: 'favorites', fieldLevel: 'shared' },
  dates: { publicField: 'dates', fieldLevel: 'shared' },
  errands: { publicField: 'errands', fieldLevel: 'shared' },
  contact: { publicField: 'contact', fieldLevel: 'shared' },
};

/** Categories a memory can be shared from. Not `places` (free text) nor `health`. */
export const SHAREABLE_MEMORY_CATEGORIES: readonly string[] = Object.keys(SHARE_TARGETS);

/** Null for a category that cannot be shared. */
export function memoryShareTarget(category: string) {
  return Object.hasOwn(SHARE_TARGETS, category) ? (SHARE_TARGETS[category] ?? null) : null;
}

export function memoryVisibility(
  value: string,
  roomId: string | null,
  isMember: (roomId: string) => boolean,
): 'owner_only' | 'all_rooms' | 'room' {
  if (value === 'room' && roomId && isMember(roomId)) return 'room';
  if (value === 'all_rooms' && roomId === null) return 'all_rooms';
  return 'owner_only';
}

function meetsRoomLevel(
  item: Pick<ConfirmedMemory, 'publicField' | 'fieldLevel'>,
  levels: DisclosureLevels,
): boolean {
  switch (item.publicField) {
    case 'time':
      return (
        (item.fieldLevel === 'availability' &&
          (levels.time === 'availability' || levels.time === 'details')) ||
        (item.fieldLevel === 'details' && levels.time === 'details')
      );
    case 'location':
      return item.fieldLevel === 'station' && levels.location === 'station';
    case 'food':
      return item.fieldLevel === 'preferences' && levels.food === 'preferences';
    default:
      return (
        MemorySharedFields.includes(item.publicField as MemorySharedField) &&
        item.fieldLevel === 'shared' &&
        levels[item.publicField as MemorySharedField] === 'shared'
      );
  }
}

/** Whether a room's levels let memories of this category through (spec 040 US11.2). */
export function memoryCategoryOpen(category: string, levels: DisclosureLevels): boolean {
  const target = memoryShareTarget(category);
  return target !== null && meetsRoomLevel(target, levels);
}

function canSee(item: ConfirmedMemory, room: MemoryRoom): boolean {
  if (!room.ownerIsMember || item.ownerId !== room.ownerId || !meetsRoomLevel(item, room.levels)) {
    return false;
  }
  if (
    item.card &&
    (item.card.roomId !== room.roomId ||
      !item.card.currentAndPublic ||
      !(item.card.expiresAt > room.now))
  )
    return false;
  return (
    memoryVisibility(item.visibility, item.visibilityRoomId, (id) => id === room.roomId) !==
    'owner_only'
  );
}

/** Caller revalidates membership and origin immediately before using this projection. */
export function visibleMemoryForRoom<T extends ConfirmedMemory>(
  items: readonly T[],
  room: MemoryRoom,
): T[] {
  return items.filter((item) => canSee(item, room));
}

export function filterMemoryForAi(items: readonly ConfirmedMemory[], room: MemoryRoom): string[] {
  return visibleMemoryForRoom(items, room).map((item) => item.content);
}

export function hiddenMemoryCount(items: readonly ConfirmedMemory[], room: MemoryRoom): number {
  return items.filter((item) => item.ownerId === room.ownerId && !canSee(item, room)).length;
}

/** Compute across members with each member's own effective room context. */
export function memoryOutputForbiddenValues(
  members: readonly {
    items: readonly ConfirmedMemory[];
    room: MemoryRoom;
  }[],
): string[] {
  return [
    ...new Set(
      members.flatMap(({ items, room }) =>
        items
          .filter((item) => item.ownerId === room.ownerId && !canSee(item, room))
          .map((item) => item.content),
      ),
    ),
  ];
}

/**
 * Split one owner's memories into the ones their AI may read and say in this room and the ones it
 * must not (spec 040 FR-020, FR-021). Only sharing to one named room exists so far. A row whose
 * stored field, level or category does not match counts as owner only.
 */
export function splitMemoriesForRoom<T extends ConfirmedMemory & { category: string }>(
  items: readonly T[],
  room: MemoryRoom,
): { shared: T[]; hidden: T[] } {
  const matching = items.filter((item) => {
    const target = memoryShareTarget(item.category);
    return (
      item.visibility === 'room' &&
      target?.publicField === item.publicField &&
      target.fieldLevel === item.fieldLevel
    );
  });
  const shared = visibleMemoryForRoom(matching, room);
  const open = new Set(shared);
  return {
    shared,
    hidden: items.filter((item) => item.ownerId === room.ownerId && !open.has(item)),
  };
}
