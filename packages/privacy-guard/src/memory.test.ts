import { describe, expect, it } from 'vitest';
import { containsHiddenValue } from './ai-guard.js';
import {
  type ConfirmedMemory,
  filterMemoryForAi,
  hiddenMemoryCount,
  memoryOutputForbiddenValues,
  memoryShareTarget,
  memoryVisibility,
  splitMemoriesForRoom,
  visibleMemoryForRoom,
} from './memory.js';
import { parseRoomPrivacySettings } from './scope.js';

const room = {
  ownerId: 'owner',
  roomId: 'A',
  ownerIsMember: true,
  now: new Date('2026-12-26T00:00Z'),
  levels: parseRoomPrivacySettings({}).levels,
};

const item = (overrides: Partial<ConfirmedMemory> = {}): ConfirmedMemory => ({
  ownerId: 'owner',
  content: '가능한 시간',
  publicField: 'time',
  fieldLevel: 'availability',
  visibility: 'all_rooms',
  visibilityRoomId: null,
  ...overrides,
});

describe('memory room projection', () => {
  it('closes malformed or unreachable visibility', () => {
    expect(memoryVisibility('room', 'A', () => false)).toBe('owner_only');
    expect(memoryVisibility('room', null, () => true)).toBe('owner_only');
    expect(memoryVisibility('all_rooms', 'A', () => true)).toBe('owner_only');
    expect(memoryVisibility('shared', null, () => true)).toBe('owner_only');
    expect(memoryVisibility('room', 'A', () => true)).toBe('room');
  });

  it('returns the current room intersection with no AI metadata', () => {
    const aOnly = item({ content: 'A 방의 시간', visibility: 'room', visibilityRoomId: 'A' });
    const global = item();
    const items = [
      global,
      aOnly,
      item({ content: '숨긴 내용', visibility: 'owner_only' }),
      item({ content: '다른 주인', ownerId: 'other' }),
      item({ content: '장소 상세 주소', publicField: 'location', fieldLevel: 'details' }),
      item({
        content: '만료된 카드',
        card: { roomId: 'A', expiresAt: room.now, currentAndPublic: true },
      }),
    ];
    expect(visibleMemoryForRoom(items, room)).toEqual([global, aOnly]);
    expect(filterMemoryForAi(items, room)).toEqual(['가능한 시간', 'A 방의 시간']);
    expect(hiddenMemoryCount(items, room)).toBe(3);
    expect(filterMemoryForAi(items, { ...room, roomId: 'B' })).toEqual(['가능한 시간']);
    expect(filterMemoryForAi(items, { ...room, ownerIsMember: false })).toEqual([]);
  });

  it('keeps food, details and new fields private until their exact required level is enabled', () => {
    const items = [
      item({ content: '숨긴 일정 이름', fieldLevel: 'details' }),
      item({ content: '숨긴 음식', publicField: 'food', fieldLevel: 'preferences' }),
      item({ content: '숨긴 취향', publicField: 'favorites', fieldLevel: 'shared' }),
      item({ content: '분류 불가', publicField: 'none', fieldLevel: 'none' }),
    ];
    expect(filterMemoryForAi(items, room)).toEqual([]);
    const open = {
      ...room,
      levels: { ...room.levels, time: 'details', food: 'preferences', favorites: 'shared' },
    } as const;
    expect(filterMemoryForAi(items, open)).toEqual(['숨긴 일정 이름', '숨긴 음식', '숨긴 취향']);
    const forbidden = memoryOutputForbiddenValues([{ items, room }]);
    expect(containsHiddenValue('숨긴 음식', forbidden)).toBe(true);
    expect(containsHiddenValue('이름은 봄이에요', ['봄'])).toBe(true);
    expect(containsHiddenValue('☕ 모임', ['☕'])).toBe(true);
    expect(containsHiddenValue('정상 방', ['☕'])).toBe(false);
    expect(containsHiddenValue('정상 방', ['   '])).toBe(false);
    expect(containsHiddenValue('안녕하세요', forbidden)).toBe(false);
  });
});

describe('memories shared to one room (spec 040 US11)', () => {
  const open = parseRoomPrivacySettings({
    levels: {
      time: 'details',
      food: 'preferences',
      favorites: 'shared',
      dates: 'shared',
      errands: 'shared',
      contact: 'shared',
      health: 'shared',
    },
  }).levels;
  const CATEGORIES = ['schedule', 'food', 'favorites', 'dates', 'errands', 'contact'];
  const shared = (category: string, overrides: Partial<ConfirmedMemory> = {}) => ({
    ...item({
      content: `${category} 기억`,
      visibility: 'room',
      visibilityRoomId: 'A',
      ...(memoryShareTarget(category) ?? { publicField: 'favorites', fieldLevel: 'shared' }),
      ...overrides,
    }),
    category,
  });
  const split = (items: ReturnType<typeof shared>[], levels = open) =>
    splitMemoriesForRoom(items, { ...room, levels });

  it('US11.2 opens a memory only while the room level of its category allows it', () => {
    const items = CATEGORIES.map((category) => shared(category));
    expect(split(items)).toEqual({ shared: items, hidden: [] });
    expect(split(items, room.levels)).toEqual({ shared: [], hidden: items });
    expect(split(items, { ...open, time: 'availability' }).hidden).toEqual([items[0]]);
  });

  it('US11.3 never opens places or health, whatever is stored', () => {
    expect(memoryShareTarget('places')).toBeNull();
    expect(memoryShareTarget('health')).toBeNull();
    expect(memoryShareTarget('constructor')).toBeNull();
    const items = [
      shared('places'),
      shared('places', { publicField: 'location', fieldLevel: 'station' }),
      shared('health', { publicField: 'health', fieldLevel: 'shared' }),
      shared('food', { publicField: 'favorites', fieldLevel: 'shared' }),
      shared('favorites', { visibility: 'all_rooms', visibilityRoomId: null }),
      shared('favorites', { visibilityRoomId: null }),
      shared('unknown'),
    ];
    expect(split(items)).toEqual({ shared: [], hidden: items });
  });

  it('US11.4 keeps other rooms out and ignores other owners', () => {
    const elsewhere = shared('food', { visibilityRoomId: 'B' });
    const priv = shared('food', { visibility: 'owner_only', visibilityRoomId: null });
    const other = shared('food', { ownerId: 'other' });
    expect(split([elsewhere, priv, other])).toEqual({ shared: [], hidden: [elsewhere, priv] });
    const left = splitMemoriesForRoom([shared('food')], {
      ...room,
      levels: open,
      ownerIsMember: false,
    });
    expect(left.shared).toEqual([]);
  });
});
