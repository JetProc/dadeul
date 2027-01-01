import { describe, expect, it } from 'vitest';
import { DEFAULT_DISCLOSURE_LEVELS, VisibilityScope } from './policy.js';
import {
  changeScope,
  DEFAULT_ROOM_PRIVACY_SETTINGS,
  filterForScope,
  isClosedQuestion,
  type MessageKind,
  parseRoomPrivacySettings,
  type RoomPrivacySettings,
  resolveScope,
} from './scope.js';

const owner = { userId: 'u_minji', agentId: 'a_minji' };

interface Msg {
  id: string;
  kind: MessageKind;
  mentions: string[];
}
const msg = (id: string, kind: MessageKind, mentions: string[] = []): Msg => ({
  id,
  kind,
  mentions,
});

const room: Msg[] = [
  msg('chat', 'chat'),
  msg('chat-mentions-owner', 'chat', ['u_minji']),
  msg('chat-mentions-agent', 'chat', ['a_minji']),
  msg('chat-mentions-other', 'chat', ['u_junho']),
  msg('request', 'request'),
  msg('vote', 'vote'),
  msg('confirmation', 'confirmation'),
  msg('system', 'system'),
];

const ids = (scope: VisibilityScope) => filterForScope(room, scope, owner).map((m) => m.id);

describe('filterForScope', () => {
  it.each([
    ['mentions', ['chat-mentions-owner', 'chat-mentions-agent']],
    [
      'schedule_signals',
      ['chat-mentions-owner', 'chat-mentions-agent', 'request', 'vote', 'confirmation', 'system'],
    ],
    ['full_room', room.map((m) => m.id)],
  ] as const)('%s', (scope, expected) => {
    expect(ids(scope)).toEqual(expected);
  });

  it('never shows ordinary chat below full_room', () => {
    for (const scope of ['mentions', 'schedule_signals'] as const) {
      expect(ids(scope)).not.toContain('chat');
      expect(ids(scope)).not.toContain('chat-mentions-other');
    }
  });

  it('widens monotonically: mentions ⊆ schedule_signals ⊆ full_room', () => {
    const [m, s, f] = VisibilityScope.map((scope) => new Set(ids(scope)));
    for (const id of m ?? []) expect(s?.has(id)).toBe(true);
    for (const id of s ?? []) expect(f?.has(id)).toBe(true);
  });

  it('keeps extra fields and order, and does not mutate the input', () => {
    const before = JSON.parse(JSON.stringify(room));
    const out = filterForScope(room, 'full_room', owner);
    expect(out).toEqual(room);
    expect(out).not.toBe(room);
    expect(room).toEqual(before);
  });
});

const settings = (patch: Partial<RoomPrivacySettings> = {}): RoomPrivacySettings => ({
  ...DEFAULT_ROOM_PRIVACY_SETTINGS,
  ...patch,
});
const consentAt = '2026-12-15T21:00:00+09:00';

describe('resolveScope', () => {
  it.each([
    ['mentions', null, false, 'mentions'],
    ['schedule_signals', null, false, 'schedule_signals'],
    ['full_room', consentAt, false, 'full_room'],
    ['full_room', null, false, 'schedule_signals'],
    // the room owner's ban overrides the owner's consent
    ['full_room', consentAt, true, 'schedule_signals'],
    ['mentions', null, true, 'mentions'],
  ] as const)('%s, consent %s, forbidden %s -> %s', (scope, consent, forbidden, expected) => {
    expect(
      resolveScope({ scope, fullRoomConsentAt: consent }, { fullRoomForbidden: forbidden }),
    ).toBe(expected);
  });

  it('a ban hides ordinary chat even from an agent that had full_room', () => {
    const s = settings({ scope: 'full_room', fullRoomConsentAt: consentAt });
    const scope = resolveScope(s, { fullRoomForbidden: true });
    expect(filterForScope(room, scope, owner).map((m) => m.id)).not.toContain('chat');
  });
});

describe('changeScope', () => {
  const allowed = { fullRoomForbidden: false };

  it.each([
    ' ',
    '0',
    '2026-01-01',
    '2026-01-01T12:00:00',
    '2026-02-29T12:00:00Z',
    '2026-01-01T24:00:00Z',
    '2026-01-01T12:00:00+09:60',
  ])('rejects invalid consent %j throughout', (value) => {
    expect(changeScope(settings(), 'full_room', allowed, value)).toEqual({
      ok: false,
      reason: 'consent_required',
    });
    const raw = settings({ scope: 'full_room', fullRoomConsentAt: value });
    const parsed = parseRoomPrivacySettings(raw);
    expect(parsed).toEqual(settings());
    for (const input of [raw, parsed]) {
      const scope = resolveScope(input, allowed);
      expect(scope).toBe('schedule_signals');
      expect(filterForScope(room, scope, owner).map((m) => m.id)).not.toContain('chat');
    }
  });

  it.each([consentAt, '2024-02-29T23:59:59.123Z'])('round trips consent %s', (value) => {
    const change = changeScope(settings(), 'full_room', allowed, value);
    if (!change.ok) throw new Error(change.reason);
    const parsed = parseRoomPrivacySettings(JSON.parse(JSON.stringify(change.settings)));
    expect(parsed).toEqual(change.settings);
    expect(resolveScope(parsed, allowed)).toBe('full_room');
  });

  it('turning on full_room needs consent and notifies every member', () => {
    expect(changeScope(settings(), 'full_room', allowed)).toEqual({
      ok: false,
      reason: 'consent_required',
    });
    const change = changeScope(settings(), 'full_room', allowed, consentAt);
    expect(change).toEqual({
      ok: true,
      settings: settings({ scope: 'full_room', fullRoomConsentAt: consentAt }),
      notifyMembers: true,
    });
  });

  it('is refused when the room owner forbids full_room, even with consent', () => {
    expect(changeScope(settings(), 'full_room', { fullRoomForbidden: true }, consentAt)).toEqual({
      ok: false,
      reason: 'full_room_forbidden',
    });
  });

  it('does not notify again when full_room is already on', () => {
    const on = settings({ scope: 'full_room', fullRoomConsentAt: consentAt });
    const change = changeScope(on, 'full_room', allowed, '2026-12-16T09:00:00+09:00');
    expect(change).toMatchObject({ ok: true, notifyMembers: false });
  });

  it('leaving full_room clears the consent and does not notify', () => {
    const on = settings({ scope: 'full_room', fullRoomConsentAt: consentAt });
    expect(changeScope(on, 'mentions', allowed)).toEqual({
      ok: true,
      settings: settings({ scope: 'mentions' }),
      notifyMembers: false,
    });
  });

  it('narrowing is always allowed, even when full_room is forbidden', () => {
    for (const scope of ['mentions', 'schedule_signals'] as const) {
      expect(changeScope(settings(), scope, { fullRoomForbidden: true })).toMatchObject({
        ok: true,
        notifyMembers: false,
      });
    }
  });

  it('does not mutate the current settings', () => {
    const current = settings();
    const before = JSON.parse(JSON.stringify(current));
    changeScope(current, 'full_room', allowed, consentAt);
    expect(current).toEqual(before);
  });
});

describe('parseRoomPrivacySettings', () => {
  it('fills defaults for empty or broken input', () => {
    for (const input of [undefined, null, 'x', 42, [], {}, { levels: 'open' }]) {
      expect(parseRoomPrivacySettings(input)).toEqual(DEFAULT_ROOM_PRIVACY_SETTINGS);
    }
  });

  it('keeps valid values', () => {
    const input = {
      levels: {
        ...DEFAULT_DISCLOSURE_LEVELS,
        favorites: 'shared',
        time: 'details',
        location: 'none',
        budget: 'amount',
        food: 'preferences',
        tastes: 'preferences',
        routines: 'summary',
        remember: 'shared',
      },
      scope: 'full_room',
      fullRoomConsentAt: consentAt,
    };
    expect(parseRoomPrivacySettings(input)).toEqual(input);
  });

  it('replaces each unknown level with its default, never a wider one', () => {
    const parsed = parseRoomPrivacySettings({
      levels: {
        time: 'everything',
        location: 'home',
        budget: 'amount',
        tastes: true,
        routines: 'shared',
        remember: 'summary',
      },
    });
    expect(parsed.levels).toEqual({ ...DEFAULT_DISCLOSURE_LEVELS, budget: 'amount' });
  });

  it.each([
    [{ scope: 'full_room' }, 'schedule_signals'],
    [{ scope: 'full_room', fullRoomConsentAt: 'yesterday' }, 'schedule_signals'],
    [{ scope: 'everyone' }, 'schedule_signals'],
    [{ scope: 'mentions', fullRoomConsentAt: consentAt }, 'mentions'],
  ])('%j -> scope %s', (input, scope) => {
    const parsed = parseRoomPrivacySettings(input);
    expect(parsed.scope).toBe(scope);
    expect(parsed.fullRoomConsentAt).toBeNull();
  });
});

describe('filterForScope with an @모두 question (spec 036)', () => {
  const question = { id: 'q', kind: 'chat' as const, mentions: [], mentionAll: true };
  it('shows it under schedule_signals and full_room but not under mentions-only', () => {
    expect(filterForScope([question], 'schedule_signals', owner)).toEqual([question]);
    expect(filterForScope([question], 'full_room', owner)).toEqual([question]);
    expect(filterForScope([question], 'mentions', owner)).toEqual([]);
  });
  it('still shows ordinary chat only where the scope allows it', () => {
    const chat = { id: 'c', kind: 'chat' as const, mentions: [] };
    expect(filterForScope([chat], 'schedule_signals', owner)).toEqual([]);
    expect(filterForScope([chat], 'full_room', owner)).toEqual([chat]);
  });
});

describe('isClosedQuestion (spec 063 US2.1, US2.5)', () => {
  const from = new Date('2026-12-20T12:00:00.000Z');
  const at = (ms: number) => new Date(from.getTime() + ms);
  const personal = { authorKind: 'human', mentions: [owner.userId], createdAt: at(-1) };

  it('closes a question up to and including the start, and none after it', () => {
    for (const question of [
      personal,
      { ...personal, mentions: [owner.agentId] },
      { ...personal, mentions: ['u_other', owner.userId] },
      { ...personal, mentions: [], mentionAll: true },
    ]) {
      expect(isClosedQuestion(question, owner, from)).toBe(true);
      expect(isClosedQuestion({ ...question, createdAt: from }, owner, from)).toBe(true);
      expect(isClosedQuestion({ ...question, createdAt: at(1) }, owner, from)).toBe(false);
      expect(isClosedQuestion(question, owner, null)).toBe(false);
    }
  });

  it.each([
    ['ordinary chat', { ...personal, mentions: [] }],
    ['a question to someone else', { ...personal, mentions: ['u_other'] }],
    ['an AI message', { ...personal, authorKind: 'agent' }],
    ['a proxy message', { ...personal, authorKind: 'proxy', mentionAll: true }],
    ['a system notice', { ...personal, authorKind: 'system' }],
  ])('leaves %s alone', (_name, message) => {
    expect(isClosedQuestion(message, owner, from)).toBe(false);
  });
});
