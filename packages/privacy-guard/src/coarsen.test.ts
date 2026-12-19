import { DelegationCard } from '@dadeul/room-protocol';
import { describe, expect, it } from 'vitest';
import { cardFieldNames, coarsenCard, isCardExpired, restoreCard } from './coarsen.js';
import {
  BudgetDisclosure,
  DEFAULT_DISCLOSURE_LEVELS,
  type DisclosureLevels,
  FoodDisclosure,
  LocationDisclosure,
  TimeDisclosure,
} from './policy.js';

const card = DelegationCard.parse({
  room_id: 'r_123',
  valid_until: '2026-12-22T00:00:00+09:00',
  availability: [
    { start: '2026-12-26T18:00+09:00', end: '2026-12-26T23:00+09:00', status: 'free' },
  ],
  busy_reasons: [{ start: '2026-12-24T18:00+09:00', end: '2026-12-24T22:00+09:00', title: '야근' }],
  food: { avoid: ['매운 음식'], like: ['일식'] },
  origin: { station: '강남역' },
  budget: { per_person_max: 40000 },
  standing_rules: ['확정 전에 나에게 물어볼 것'],
});

const levels = (overrides: Partial<DisclosureLevels>): DisclosureLevels => ({
  ...DEFAULT_DISCLOSURE_LEVELS,
  ...overrides,
});

describe('coarsenCard with default levels', () => {
  const { public: pub, private: priv } = coarsenCard(card);

  it('shares availability and station', () => {
    expect(pub.availability).toEqual(card.availability);
    expect(pub.origin).toEqual({ station: '강남역' });
  });

  it('shares busy windows but never their titles', () => {
    expect(pub.busy).toEqual([{ start: '2026-12-24T18:00+09:00', end: '2026-12-24T22:00+09:00' }]);
    expect(pub.busy_reasons).toBeUndefined();
    expect(JSON.stringify(pub)).not.toContain('야근');
    expect(priv.busy_reasons).toEqual(card.busy_reasons);
  });

  it('keeps budget, food and standing rules private', () => {
    expect(pub.budget).toBeUndefined();
    expect(pub.food).toBeUndefined();
    expect(JSON.stringify(pub)).not.toContain('40000');
    expect(priv.budget).toEqual({ per_person_max: 40000 });
    expect(priv.food).toEqual(card.food);
    expect(priv.standing_rules).toEqual(card.standing_rules);
  });

  it('keeps room id and validity on both sides', () => {
    expect(pub.room_id).toBe('r_123');
    expect(priv.valid_until).toBe(card.valid_until);
  });
});

describe('coarsenCard levels', () => {
  it('time = none moves all time information private', () => {
    const { public: pub, private: priv } = coarsenCard(card, levels({ time: 'none' }));
    expect(pub.availability).toBeUndefined();
    expect(pub.busy).toBeUndefined();
    expect(pub.busy_reasons).toBeUndefined();
    expect(priv.availability).toEqual(card.availability);
    expect(priv.busy_reasons).toEqual(card.busy_reasons);
  });

  it('time = details shares busy titles', () => {
    const { public: pub, private: priv } = coarsenCard(card, levels({ time: 'details' }));
    expect(pub.busy_reasons).toEqual(card.busy_reasons);
    expect(pub.busy).toBeUndefined();
    expect(priv.busy_reasons).toBeUndefined();
  });

  it('location = none hides the station', () => {
    const { public: pub, private: priv } = coarsenCard(card, levels({ location: 'none' }));
    expect(pub.origin).toBeUndefined();
    expect(priv.origin).toEqual({ station: '강남역' });
  });

  it('budget = amount and food = preferences share them', () => {
    const { public: pub, private: priv } = coarsenCard(
      card,
      levels({ budget: 'amount', food: 'preferences' }),
    );
    expect(pub.budget).toEqual({ per_person_max: 40000 });
    expect(pub.food).toEqual(card.food);
    expect(priv.budget).toBeUndefined();
    expect(priv.food).toBeUndefined();
  });

  it('never shares standing rules, even at the most open levels', () => {
    const open = levels({
      time: 'details',
      location: 'station',
      budget: 'amount',
      food: 'preferences',
    });
    const { public: pub } = coarsenCard(card, open);
    expect(JSON.stringify(pub)).not.toContain('확정 전에');
  });

  it('omits absent fields from both parts', () => {
    const minimal = DelegationCard.parse({ room_id: 'r_1', valid_until: '2026-12-22T00:00+09:00' });
    const result = coarsenCard(minimal);
    expect(result.public).toEqual({ room_id: 'r_1', valid_until: '2026-12-22T00:00+09:00' });
    expect(result.private).toEqual({ room_id: 'r_1', valid_until: '2026-12-22T00:00+09:00' });
  });

  it('does not mutate or alias the input', () => {
    const before = JSON.parse(JSON.stringify(card));
    const { public: pub, private: priv } = coarsenCard(card);
    pub.availability?.push({ start: 'x', end: 'y', status: 'free' });
    priv.food?.avoid.push('x');
    expect(card).toEqual(before);
  });
});

describe('isCardExpired', () => {
  it('is false before valid_until and true at or after it', () => {
    expect(isCardExpired(card, new Date('2026-12-21T23:59:59+09:00'))).toBe(false);
    expect(isCardExpired(card, new Date('2026-12-22T00:00:00+09:00'))).toBe(true);
    expect(isCardExpired(card, new Date('2026-12-23T00:00:00+09:00'))).toBe(true);
  });
});

describe('restoreCard (spec 014 US3, A5)', () => {
  const all: DisclosureLevels[] = [];
  for (const time of TimeDisclosure)
    for (const location of LocationDisclosure)
      for (const budget of BudgetDisclosure)
        for (const food of FoodDisclosure) all.push({ time, location, budget, food });

  it('restores the original card from parts at every level', () => {
    for (const from of all) {
      const parts = coarsenCard(card, from);
      expect(restoreCard(parts.public, parts.private), JSON.stringify(from)).toEqual(card);
    }
  });

  it('re-splitting after a level change equals splitting the original directly', () => {
    for (const from of all)
      for (const to of all) {
        const parts = coarsenCard(card, from);
        expect(coarsenCard(restoreCard(parts.public, parts.private), to)).toEqual(
          coarsenCard(card, to),
        );
      }
  });

  it('names fields without values', () => {
    const names = cardFieldNames(coarsenCard(card));
    expect(names.public).toContain('availability');
    expect(names.private).toEqual(expect.arrayContaining(['busy_reasons', 'standing_rules']));
    expect(JSON.stringify(names)).not.toContain('야근');
  });
});

describe('situation card disclosure', () => {
  const situation = DelegationCard.parse({
    ...card,
    tastes: { like: ['taste sentinel'], dislike: [] },
    routines: [{ days: [6], start: '19:00', end: '22:00', label: 'routine sentinel' }],
    remember: [{ text: 'memory sentinel' }],
  });

  it('stores new fields privately under the default and under legacy settings', () => {
    const legacy = {
      time: 'availability',
      location: 'station',
      budget: 'none',
      food: 'none',
    } as const;
    for (const settings of [DEFAULT_DISCLOSURE_LEVELS, legacy]) {
      const parts = coarsenCard(situation, settings);
      expect(JSON.stringify(parts.public)).not.toContain('sentinel');
      expect(parts.private).toMatchObject({
        tastes: situation.tastes,
        routines: situation.routines,
        remember: situation.remember,
      });
      expect(restoreCard(parts.public, parts.private)).toEqual(situation);
    }
  });

  it('shares selected fields and only a derived routine summary, then restores the original', () => {
    const parts = coarsenCard(
      situation,
      levels({ tastes: 'preferences', routines: 'summary', remember: 'shared' }),
    );
    expect(parts.public.tastes).toEqual(situation.tastes);
    expect(parts.public.remember).toEqual(situation.remember);
    expect(parts.public.routines).toEqual([{ days: [6], start: '19:00', end: '22:00' }]);
    expect(parts.private.tastes).toBeUndefined();
    expect(parts.private.remember).toBeUndefined();
    expect(restoreCard(parts.public, parts.private)).toEqual(situation);
    expect(coarsenCard(restoreCard(parts.public, parts.private)).public.routines).toBeUndefined();
  });
});
