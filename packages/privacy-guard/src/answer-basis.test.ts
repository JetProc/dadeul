import { describe, expect, it } from 'vitest';
import { modelAnswerBasis, parseAnswerBasis, ruleAnswerBasis } from './answer-basis.js';
import { coarsenCard } from './coarsen.js';
import { DEFAULT_DISCLOSURE_LEVELS, type DisclosureLevels } from './policy.js';

const card = {
  room_id: 'room-a',
  valid_until: '2026-12-31T00:00Z',
  busy_reasons: [{ start: '2026-12-25T10:00Z', end: '2026-12-25T11:00Z', title: '숨김표식 제목' }],
  origin: { station: '숨김표식역' },
  budget: { per_person_max: 98_765 },
  food: { avoid: ['숨김표식 음식'], like: [] },
  routines: [{ start: '19:00', end: '20:00', label: '숨김표식 리듬' }],
  standing_rules: ['숨김표식 지시'],
};

describe('answer basis (spec 051 US2)', () => {
  it('US2.2 lists every item a model was given and only the names of the rest', () => {
    const levels = DEFAULT_DISCLOSURE_LEVELS;
    expect(modelAnswerBasis(coarsenCard(card, levels), levels)).toEqual({
      made_by: 'model',
      used: [
        { item: 'time', level: 'availability' },
        { item: 'location', level: 'station' },
      ],
      withheld: ['busy_titles', 'budget', 'food', 'routines'],
    });
  });

  it('US2.2 separates a shared summary from the private routine name', () => {
    const levels: DisclosureLevels = {
      ...DEFAULT_DISCLOSURE_LEVELS,
      time: 'details',
      routines: 'summary',
    };
    const basis = modelAnswerBasis(coarsenCard(card, levels), levels);
    expect(basis?.used.map(({ item }) => item)).toEqual(['time', 'location', 'routines']);
    expect(basis?.withheld).toEqual(['budget', 'food', 'routine_labels']);
  });

  it('US2.3 knows nothing when no item was given', () => {
    const levels: DisclosureLevels = {
      time: 'none',
      location: 'none',
      budget: 'none',
      food: 'none',
    };
    expect(modelAnswerBasis(coarsenCard(card, levels), levels)).toBeNull();
  });

  it('US2.1 names the item each rule computed on and the level at that time', () => {
    const levels = DEFAULT_DISCLOSURE_LEVELS;
    const parts = coarsenCard(card, levels);
    expect(ruleAnswerBasis('R1', parts, levels)).toEqual({
      made_by: 'rule',
      used: [{ item: 'time', level: 'availability' }],
      withheld: ['busy_titles', 'exact_times'],
    });
    expect(ruleAnswerBasis('R2', parts, levels)).toEqual({
      made_by: 'rule',
      used: [{ item: 'food', level: 'none' }],
      withheld: ['food_list'],
    });
    expect(ruleAnswerBasis('R3', parts, levels)).toMatchObject({
      used: [{ item: 'routines', level: 'none' }],
      withheld: ['routine_labels', 'routine_times'],
    });
    const noTime = coarsenCard({ room_id: 'room-a', valid_until: null, food: card.food }, levels);
    expect(ruleAnswerBasis('R1', noTime, levels)).toBeNull();
    expect(ruleAnswerBasis('R5', parts, levels)).toBeNull();
  });

  it('US2.5 never carries a card value', () => {
    const levels = DEFAULT_DISCLOSURE_LEVELS;
    const parts = coarsenCard(card, levels);
    const all = JSON.stringify([
      modelAnswerBasis(parts, levels),
      ...['R1', 'R2', 'R3'].map((rule) => ruleAnswerBasis(rule, parts, levels)),
    ]);
    expect(all).not.toContain('숨김표식');
    expect(all).not.toContain('98765');
  });

  it('US2.3 reads back only known names', () => {
    const basis = modelAnswerBasis(
      coarsenCard(card, DEFAULT_DISCLOSURE_LEVELS),
      DEFAULT_DISCLOSURE_LEVELS,
    );
    expect(parseAnswerBasis(JSON.parse(JSON.stringify(basis)))).toEqual(basis);
    for (const broken of [
      undefined,
      null,
      '시간을 봤어요',
      { made_by: 'agent', used: basis?.used, withheld: [] },
      { made_by: 'rule', used: [], withheld: [] },
      { made_by: 'rule', used: [{ item: 'toString', level: 'none' }], withheld: [] },
      { made_by: 'rule', used: [{ item: 'time', level: '숨김표식' }], withheld: [] },
      { made_by: 'rule', used: [{ item: 'time', level: 'none' }], withheld: ['숨김표식'] },
      { made_by: 'rule', used: [null], withheld: [] },
    ])
      expect(parseAnswerBasis(broken)).toBeNull();
  });
});
