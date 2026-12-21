import { checkGuardInput } from './ai-guard.js';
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

export function memoryVisibility(
  value: string,
  roomId: string | null,
  isMember: (roomId: string) => boolean,
): 'owner_only' | 'all_rooms' | 'room' {
  if (value === 'room' && roomId && isMember(roomId)) return 'room';
  if (value === 'all_rooms' && roomId === null) return 'all_rooms';
  return 'owner_only';
}

function meetsRoomLevel(item: ConfirmedMemory, levels: DisclosureLevels): boolean {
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

export function checkMemoryInput(text: string, forbiddenValues: readonly string[]) {
  return checkGuardInput([{ source: 'memory_input', text }], {
    strictHiddenValues: forbiddenValues,
  });
}
