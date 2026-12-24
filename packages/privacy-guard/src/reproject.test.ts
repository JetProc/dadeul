import { describe, expect, it } from 'vitest';
import { coarsenCard } from './coarsen.js';
import type { DisclosureLevels } from './policy.js';
import { reprojectDelegatedCard, reprojectManualCard } from './reproject.js';

const closed: DisclosureLevels = { time: 'none', location: 'none', budget: 'none', food: 'none' };
const open: DisclosureLevels = {
  time: 'details',
  location: 'station',
  budget: 'amount',
  food: 'preferences',
  tastes: 'preferences',
  routines: 'summary',
  remember: 'shared',
};
const card = {
  room_id: 'room-a',
  valid_until: '2026-12-31T00:00Z',
  busy_reasons: [{ start: '2026-12-26T10:00Z', end: '2026-12-26T11:00Z', title: '합성 제목' }],
  origin: { station: '합성역' },
  budget: { per_person_max: 12_345 },
  food: { avoid: ['합성 음식'], like: [] },
  tastes: { like: ['합성 취향'], dislike: [] },
  routines: [{ start: '19:00', end: '20:00', label: '합성 리듬' }],
  remember: [{ text: '합성 메모' }],
};

describe('stored card split under new levels (spec 051 T001)', () => {
  it('narrows every item at once and keeps the values private', () => {
    for (const reproject of [reprojectDelegatedCard, reprojectManualCard]) {
      const result = reproject(coarsenCard(card, open), closed);
      expect(result.public).toEqual({ room_id: card.room_id, valid_until: card.valid_until });
      expect(result.private).toMatchObject({ food: card.food, remember: card.remember });
    }
  });

  it('widens an agent card at once except for the 041 fields', () => {
    const { public: pub } = reprojectDelegatedCard(coarsenCard(card, closed), open);
    expect(pub).toMatchObject({
      busy_reasons: card.busy_reasons,
      origin: card.origin,
      budget: card.budget,
      food: card.food,
    });
    expect(pub).not.toHaveProperty('tastes');
    expect(pub).not.toHaveProperty('routines');
    expect(pub).not.toHaveProperty('remember');
  });

  it('keeps every widening of a manual card waiting for the owner to save it', () => {
    const hidden = reprojectManualCard(coarsenCard(card, closed), open).public;
    for (const field of ['busy', 'busy_reasons', 'food', 'tastes', 'routines', 'remember'])
      expect(hidden).not.toHaveProperty(field);
    const partly = reprojectManualCard(
      coarsenCard(card, { ...closed, time: 'availability' }),
      open,
    );
    expect(partly.public.busy).toHaveLength(1);
    expect(JSON.stringify(partly.public)).not.toContain('합성 제목');
  });

  it('does not change a card split again under the same levels', () => {
    for (const levels of [closed, open]) {
      const parts = coarsenCard(card, levels);
      expect(reprojectDelegatedCard(parts, levels)).toEqual(parts);
      expect(reprojectManualCard(parts, levels)).toEqual(parts);
    }
  });
});
