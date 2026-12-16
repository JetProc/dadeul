import {
  coarsenCard,
  DEFAULT_DISCLOSURE_LEVELS,
  type DisclosureLevels,
} from '@dadeul/privacy-guard';
import type { DelegationCard } from '@dadeul/room-protocol';
import { describe, expect, it } from 'vitest';
import {
  type CandidateCard,
  type CandidateMember,
  type CandidateRequest,
  CandidateRequestError,
  computeCandidates,
  enumerateSlots,
  toCandidateCard,
} from './candidates.js';

// All fixtures are fictional. 2026-12-21 is a Monday.
const NOW = new Date('2026-12-20T00:00:00+09:00');
const VALID_UNTIL = '2026-12-31T00:00:00+09:00';
const SEOUL = 'Asia/Seoul';

const evening: CandidateRequest = {
  date_from: '2026-12-21',
  date_to: '2026-12-27',
  duration_minutes: 120,
  window: { start: '18:00', end: '23:00' },
  time_zone: SEOUL,
};

type Status = 'free' | 'tentative';
const slot = (start: string, end: string, status: Status = 'free') => ({ start, end, status });
const kst = (date: string, time: string) => `${date}T${time}:00+09:00`;
const card = (
  availability: ReturnType<typeof slot>[],
  extra: Partial<CandidateCard> = {},
): CandidateCard => ({ valid_until: VALID_UNTIL, availability, ...extra });
const member = (member_id: string, c: CandidateCard | null): CandidateMember => ({
  member_id,
  card: c,
});

const run = (members: CandidateMember[], request = evening, limit?: 1 | 2 | 3) =>
  computeCandidates(request, members, limit ? { now: NOW, limit } : { now: NOW });

const errorCode = (fn: () => unknown): string | undefined => {
  try {
    fn();
  } catch (e) {
    if (e instanceof CandidateRequestError) return e.code;
    throw e;
  }
  return undefined;
};

describe('US1 top candidates', () => {
  it('US1.1 returns up to three non-overlapping slots when everyone is free', () => {
    const both = [
      slot(kst('2026-12-21', '18:00'), kst('2026-12-21', '23:00')),
      slot(kst('2026-12-22', '18:00'), kst('2026-12-22', '23:00')),
    ];
    const result = run([member('a', card(both)), member('b', card(both)), member('c', card(both))]);
    expect(result.map((c) => [c.start, c.end])).toEqual([
      ['2026-12-21T18:00:00+09:00', '2026-12-21T20:00:00+09:00'],
      ['2026-12-21T20:00:00+09:00', '2026-12-21T22:00:00+09:00'],
      ['2026-12-22T18:00:00+09:00', '2026-12-22T20:00:00+09:00'],
    ]);
    for (const c of result) {
      expect(c).toMatchObject({
        free: ['a', 'b', 'c'],
        tentative: [],
        unavailable: [],
        unknown: [],
      });
    }
  });

  it('US1.2 returns single-member candidates when nobody overlaps', () => {
    const result = run([
      member('a', card([slot(kst('2026-12-21', '18:00'), kst('2026-12-21', '20:00'))])),
      member('b', card([slot(kst('2026-12-22', '18:00'), kst('2026-12-22', '20:00'))])),
    ]);
    expect(result).toEqual([
      {
        start: '2026-12-21T18:00:00+09:00',
        end: '2026-12-21T20:00:00+09:00',
        free: ['a'],
        tentative: [],
        unavailable: ['b'],
        unknown: [],
      },
      {
        start: '2026-12-22T18:00:00+09:00',
        end: '2026-12-22T20:00:00+09:00',
        free: ['b'],
        tentative: [],
        unavailable: ['a'],
        unknown: [],
      },
    ]);
  });

  it('US1.3 ranks partial overlaps by how many are free and labels each member', () => {
    const result = run([
      member('a', card([slot(kst('2026-12-21', '18:00'), kst('2026-12-21', '23:00'))])),
      member('b', card([slot(kst('2026-12-21', '20:00'), kst('2026-12-21', '23:00'))])),
      member('c', card([slot(kst('2026-12-21', '18:00'), kst('2026-12-21', '20:00'))])),
    ]);
    expect(result).toEqual([
      expect.objectContaining({
        start: '2026-12-21T18:00:00+09:00',
        free: ['a', 'c'],
        unavailable: ['b'],
      }),
      expect.objectContaining({
        start: '2026-12-21T20:00:00+09:00',
        free: ['a', 'b'],
        unavailable: ['c'],
      }),
    ]);
  });

  it('US1.4 orders by free count, then tentative count, then start', () => {
    const day = (d: string, s: Status) => slot(kst(d, '18:00'), kst(d, '20:00'), s);
    const result = run([
      member(
        'a',
        card([
          day('2026-12-21', 'free'),
          day('2026-12-24', 'free'),
          day('2026-12-23', 'free'),
          day('2026-12-22', 'free'),
        ]),
      ),
      member(
        'b',
        card([
          day('2026-12-21', 'free'),
          day('2026-12-24', 'tentative'),
          day('2026-12-23', 'tentative'),
          day('2026-12-22', 'tentative'),
        ]),
      ),
      member('c', card([day('2026-12-22', 'tentative')])),
    ]);
    expect(result.map((c) => [c.start.slice(0, 10), c.free, c.tentative])).toEqual([
      ['2026-12-21', ['a', 'b'], []],
      ['2026-12-22', ['a'], ['b', 'c']],
      ['2026-12-23', ['a'], ['b']],
    ]);
  });

  it('US1.4 treats a slot spanning touching free and tentative ranges as tentative', () => {
    const result = run([
      member(
        'a',
        card([
          slot(kst('2026-12-21', '18:00'), kst('2026-12-21', '19:00'), 'free'),
          slot(kst('2026-12-21', '19:00'), kst('2026-12-21', '20:00'), 'tentative'),
        ]),
      ),
    ]);
    expect(result[0]).toMatchObject({
      start: '2026-12-21T18:00:00+09:00',
      free: [],
      tentative: ['a'],
    });
  });

  it('US1.4 merges touching free ranges', () => {
    const result = run([
      member(
        'a',
        card([
          slot(kst('2026-12-21', '19:00'), kst('2026-12-21', '20:00')),
          slot(kst('2026-12-21', '18:00'), kst('2026-12-21', '19:00')),
        ]),
      ),
    ]);
    expect(result[0]).toMatchObject({ start: '2026-12-21T18:00:00+09:00', free: ['a'] });
  });

  it('US1.5 is empty only when every slot has zero free and zero tentative members', () => {
    const morning = card([slot(kst('2026-12-21', '09:00'), kst('2026-12-21', '11:00'))]);
    expect(run([member('a', morning), member('b', morning)])).toEqual([]);
    expect(run([member('a', null), member('b', null)])).toEqual([]);
    expect(run([])).toEqual([]);
    // Same window and length as US1.2: one free member is enough for a candidate.
    expect(
      run([
        member('a', morning),
        member('b', card([slot(kst('2026-12-22', '18:00'), kst('2026-12-22', '20:00'))])),
      ]),
    ).toHaveLength(1);
  });

  it('honours the limit option', () => {
    const all = card([slot(kst('2026-12-21', '18:00'), kst('2026-12-27', '23:00'))]);
    expect(run([member('a', all)], evening, 1)).toHaveLength(1);
    expect(run([member('a', all)], evening, 2)).toHaveLength(2);
  });
});

describe('US2 time zones and midnight', () => {
  it('US2.1 matches the same instant written with different offsets', () => {
    const result = run([
      member('a', card([slot('2026-12-21T18:00+09:00', '2026-12-21T20:00+09:00')])),
      member('b', card([slot('2026-12-21T04:00-05:00', '2026-12-21T06:00-05:00')])),
    ]);
    expect(result[0]).toMatchObject({
      start: '2026-12-21T18:00:00+09:00',
      end: '2026-12-21T20:00:00+09:00',
      free: ['a', 'b'],
    });
  });

  it('US2.2 allows only slots inside a window that crosses midnight', () => {
    const late: CandidateRequest = {
      date_from: '2026-12-21',
      date_to: '2026-12-21',
      duration_minutes: 180,
      window: { start: '22:00', end: '02:00' },
      time_zone: SEOUL,
    };
    expect(enumerateSlots(late, NOW).map((s) => new Date(s.start).toISOString())).toEqual([
      '2026-12-21T13:00:00.000Z',
      '2026-12-21T13:30:00.000Z',
      '2026-12-21T14:00:00.000Z',
    ]);
    const result = run(
      [member('a', card([slot(kst('2026-12-21', '23:00'), kst('2026-12-22', '02:00'))]))],
      late,
    );
    expect(result).toEqual([
      expect.objectContaining({
        start: '2026-12-21T23:00:00+09:00',
        end: '2026-12-22T02:00:00+09:00',
        free: ['a'],
      }),
    ]);
  });

  it('US2.2 keeps start dates inside the range for a window crossing midnight', () => {
    const late: CandidateRequest = {
      date_from: '2026-12-21',
      date_to: '2026-12-21',
      duration_minutes: 60,
      window: { start: '22:00', end: '02:00' },
      time_zone: SEOUL,
    };
    const starts = enumerateSlots(late, NOW).map((s) => s.start);
    // Sunday's window spills into Monday 00:00–01:00; Monday's window spills into Tuesday,
    // whose starts are outside the range.
    expect(starts).toEqual(
      ['00:00', '00:30', '01:00', '22:00', '22:30', '23:00', '23:30'].map((t) =>
        Date.parse(kst('2026-12-21', t)),
      ),
    );
  });

  it('US2.3 starts candidates on the request zone :00 or :30', () => {
    const result = run([
      member('a', card([slot('2026-12-21T18:10+09:00', '2026-12-21T21:00+09:00')])),
    ]);
    expect(result[0]?.start).toBe('2026-12-21T18:30:00+09:00');

    const kathmandu = { ...evening, time_zone: 'Asia/Kathmandu' };
    const k = run(
      [member('a', card([slot('2026-12-21T18:00+05:45', '2026-12-21T20:00+05:45')]))],
      kathmandu,
    );
    expect(k[0]?.start).toBe('2026-12-21T18:00:00+05:45');
  });
});

describe('US3 public, unexpired data only', () => {
  const monday = [slot(kst('2026-12-21', '18:00'), kst('2026-12-21', '20:00'))];

  it('US3.1 counts missing and expired cards as unknown without changing the ranking', () => {
    const base = [member('a', card(monday)), member('b', card(monday))];
    const expiredNow = { ...card(monday), valid_until: NOW.toISOString() };
    const expiredBefore = { ...card(monday), valid_until: '2026-12-19T00:00:00+09:00' };
    const withUnknown = [
      ...base,
      member('none', null),
      member('now', expiredNow),
      member('before', expiredBefore),
    ];
    const plain = run(base);
    const mixed = run(withUnknown);
    expect(mixed.map((c) => [c.start, c.free])).toEqual(plain.map((c) => [c.start, c.free]));
    for (const c of mixed) expect(c.unknown).toEqual(['none', 'now', 'before']);

    const justValid = { ...card(monday), valid_until: new Date(NOW.getTime() + 1).toISOString() };
    expect(run([member('a', justValid)])[0]?.free).toEqual(['a']);
  });

  const raw: DelegationCard = {
    room_id: 'r_fixture',
    valid_until: VALID_UNTIL,
    availability: monday,
  };

  it('US3.2 treats time level none as unknown and the default level as public', () => {
    const hidden = coarsenCard(raw, { ...DEFAULT_DISCLOSURE_LEVELS, time: 'none' }).public;
    expect(run([member('a', toCandidateCard(hidden))])).toEqual([]);
    const result = run([
      member('a', toCandidateCard(hidden)),
      member('b', toCandidateCard(coarsenCard(raw).public)),
    ]);
    expect(result[0]).toMatchObject({ free: ['b'], unknown: ['a'] });
  });

  it('US3.3 uses busy titles at level details only as busy time', () => {
    const detailed = coarsenCard(
      {
        ...raw,
        availability: [slot(kst('2026-12-21', '18:00'), kst('2026-12-21', '23:00'))],
        busy_reasons: [
          {
            start: kst('2026-12-21', '18:00'),
            end: kst('2026-12-21', '19:00'),
            title: '비밀 일정',
          },
        ],
      },
      { ...DEFAULT_DISCLOSURE_LEVELS, time: 'details' },
    ).public;
    const result = run([member('a', toCandidateCard(detailed))]);
    expect(result[0]?.start).toBe('2026-12-21T19:00:00+09:00');
    expect(JSON.stringify(result)).not.toContain('비밀 일정');
  });

  // All 1,000 candidate computations can exceed Vitest's 5s default on CI.
  it('SC-002 never outputs hidden markers across 1,000 random cards', () => {
    let seed = 20261216;
    const rand = () => {
      seed = (seed * 1664525 + 1013904223) >>> 0;
      return seed / 2 ** 32;
    };
    const pick = <T>(xs: readonly T[]): T => xs[Math.floor(rand() * xs.length)] as T;
    const markers = ['MARK-TITLE', 'MARK-STATION', 'MARK-FOOD', 'MARK-RULE', '987654321'];
    const levels = (): DisclosureLevels => ({
      time: pick(['none', 'availability', 'details'] as const),
      location: pick(['none', 'station'] as const),
      budget: pick(['none', 'amount'] as const),
      food: pick(['none', 'preferences'] as const),
    });
    for (let i = 0; i < 1000; i++) {
      const count = 1 + Math.floor(rand() * 4);
      const members: CandidateMember[] = [];
      for (let j = 0; j < count; j++) {
        const day = `2026-12-2${1 + Math.floor(rand() * 7)}`;
        const h = 18 + Math.floor(rand() * 3);
        const full: DelegationCard = {
          room_id: 'r_fixture',
          valid_until: VALID_UNTIL,
          availability: [
            slot(kst(day, `${h}:00`), kst(day, '23:00'), pick(['free', 'tentative'] as const)),
          ],
          busy_reasons: [
            { start: kst(day, `${h}:00`), end: kst(day, `${h}:30`), title: markers[0] as string },
          ],
          origin: { station: markers[1] as string },
          food: { avoid: [markers[2] as string], like: [] },
          budget: { per_person_max: 987654321 },
          standing_rules: [markers[3] as string],
        };
        members.push(member(`m${j}`, toCandidateCard(coarsenCard(full, levels()).public)));
      }
      const out = JSON.stringify(run(members));
      for (const m of markers) expect(out).not.toContain(m);
    }
  }, 15_000);

  it('US3.5 lets a public busy window override free time', () => {
    const result = run([
      member(
        'a',
        card([slot(kst('2026-12-21', '18:00'), kst('2026-12-21', '23:00'))], {
          busy: [{ start: kst('2026-12-21', '19:00'), end: kst('2026-12-21', '20:00') }],
        }),
      ),
      member('b', card([slot(kst('2026-12-21', '18:00'), kst('2026-12-21', '23:00'))])),
    ]);
    expect(result[0]).toMatchObject({
      start: '2026-12-21T20:00:00+09:00',
      free: ['a', 'b'],
    });
    const overlapping = computeCandidates(
      { ...evening, date_to: '2026-12-21', window: { start: '18:00', end: '20:00' } },
      [
        member(
          'a',
          card([slot(kst('2026-12-21', '18:00'), kst('2026-12-21', '23:00'))], {
            busy: [{ start: kst('2026-12-21', '19:00'), end: kst('2026-12-21', '20:00') }],
          }),
        ),
        member('b', card([slot(kst('2026-12-21', '18:00'), kst('2026-12-21', '23:00'))])),
      ],
      { now: NOW },
    );
    expect(overlapping[0]).toMatchObject({ free: ['b'], unavailable: ['a'] });
  });
});

describe('US4 invalid requests', () => {
  const cases: [string, CandidateRequest | 'dup', string][] = [
    ['zero duration', { ...evening, duration_minutes: 0 }, 'invalid_duration'],
    ['45 minutes', { ...evening, duration_minutes: 45 }, 'invalid_duration'],
    ['1470 minutes', { ...evening, duration_minutes: 1470 }, 'invalid_duration'],
    [
      'end before start',
      { ...evening, date_from: '2026-12-22', date_to: '2026-12-21' },
      'invalid_range',
    ],
    ['bad date', { ...evening, date_from: '2026-02-30' }, 'invalid_range'],
    ['32 days', { ...evening, date_from: '2026-12-01', date_to: '2027-01-01' }, 'range_too_long'],
    ['unknown zone', { ...evening, time_zone: 'Mars/Base' }, 'invalid_time_zone'],
    ['short window', { ...evening, window: { start: '18:00', end: '19:00' } }, 'invalid_window'],
    ['bad window', { ...evening, window: { start: '25:00', end: '23:00' } }, 'invalid_window'],
    ['duplicate member', 'dup', 'duplicate_member'],
  ];

  it.each(cases)('US4.1 rejects %s', (_name, request, code) => {
    const members =
      request === 'dup' ? [member('a', null), member('a', null)] : [member('a', null)];
    expect(errorCode(() => run(members, request === 'dup' ? evening : request))).toBe(code);
  });

  it('US4.1 accepts the 31-day limit', () => {
    expect(
      errorCode(() => run([], { ...evening, date_from: '2026-12-01', date_to: '2026-12-31' })),
    ).toBeUndefined();
  });

  it('US4.2 drops slots that start before now', () => {
    const now = new Date('2026-12-22T19:00:00+09:00');
    const all = card([slot(kst('2026-12-21', '18:00'), kst('2026-12-27', '23:00'))]);
    const result = computeCandidates(evening, [member('a', all)], { now });
    expect(result[0]?.start).toBe('2026-12-22T19:00:00+09:00');
    for (const c of result) expect(Date.parse(c.start)).toBeGreaterThanOrEqual(now.getTime());
  });
});

describe('purity and scale (T024)', () => {
  it('does not mutate inputs and is deterministic', () => {
    const members = [
      member(
        'a',
        card([
          slot(kst('2026-12-21', '19:00'), kst('2026-12-21', '23:00')),
          slot(kst('2026-12-21', '18:00'), kst('2026-12-21', '19:00')),
        ]),
      ),
      member('b', null),
    ];
    const before = structuredClone(members);
    const request = structuredClone(evening);
    const first = run(members, request);
    expect(members).toEqual(before);
    expect(request).toEqual(evening);
    expect(run(members, request)).toEqual(first);
  });

  it('SC-003 handles 20 members x 200 ranges x 31 days', () => {
    const members: CandidateMember[] = [];
    for (let i = 0; i < 20; i++) {
      const ranges = [];
      for (let k = 0; k < 200; k++) {
        const start =
          Date.parse('2026-12-01T00:00:00+09:00') + (k * 31 * 86_400_000) / 200 + i * 1_800_000;
        ranges.push(
          slot(
            new Date(start).toISOString(),
            new Date(start + 3 * 3_600_000).toISOString(),
            k % 3 === 0 ? 'tentative' : 'free',
          ),
        );
      }
      members.push(member(`m${i}`, card(ranges, { valid_until: '2027-02-01T00:00:00+09:00' })));
    }
    const request: CandidateRequest = {
      date_from: '2026-12-01',
      date_to: '2026-12-31',
      duration_minutes: 120,
      time_zone: SEOUL,
    };
    const t0 = performance.now();
    const result = computeCandidates(request, members, { now: new Date('2026-11-30T00:00:00Z') });
    const ms = performance.now() - t0;
    console.info(`SC-003 computeCandidates: ${ms.toFixed(1)} ms`);
    expect(result).toHaveLength(3);
  });
});
