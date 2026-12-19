import { describe, expect, it } from 'vitest';
import { coarsenCard } from './coarsen.js';
import { DEFAULT_DISCLOSURE_LEVELS } from './policy.js';
import { evaluateSituationCardRule } from './situation-card-rules.js';

const window = { start: '2026-12-26T20:00+09:00', end: '2026-12-26T21:00+09:00' };
const card = {
  room_id: 'room',
  valid_until: '2026-12-27T00:00+09:00',
  busy_reasons: [{ ...window, title: '숨긴 일정' }],
  food: { avoid: ['매운 음식'], like: ['간식'] },
  routines: [{ days: [5], start: '23:00', end: '02:00', label: '숨긴 리듬' }],
  remember: [{ text: '준비물 확인' }],
};

describe('situation card rules', () => {
  it('returns only fixed decisions for schedule, food and overnight routine', () => {
    const parts = coarsenCard(card);
    expect(evaluateSituationCardRule(parts, { kind: 'availability', window })).toEqual({
      rule: 'R1',
      text: '어려워요.',
    });
    expect(evaluateSituationCardRule(parts, { kind: 'food', name: '매운 음식' })).toEqual({
      rule: 'R2',
      text: '어려워요.',
    });
    expect(
      evaluateSituationCardRule(parts, { kind: 'routine', day: 6, start: '01:00', end: '02:00' }),
    ).toEqual({ rule: 'R3', text: '어려워요.' });
  });

  it('cannot select hidden memory and returns only references to publicly selected values', () => {
    const question = { kind: 'remember', text: '준비물' } as const;
    expect(evaluateSituationCardRule(coarsenCard(card), question)).toBeNull();
    const shared = coarsenCard(card, { ...DEFAULT_DISCLOSURE_LEVELS, remember: 'shared' });
    expect(evaluateSituationCardRule(shared, question)).toEqual({
      rule: 'R4',
      field: 'remember',
      indices: [0],
    });
    expect(evaluateSituationCardRule(shared, { kind: 'public_field', field: 'food' })).toBeNull();
    expect(evaluateSituationCardRule(shared, { kind: 'public_field', field: 'remember' })).toEqual({
      rule: 'R6',
      field: 'remember',
      indices: [0],
    });
    expect(evaluateSituationCardRule(shared, { kind: 'unavailable' })).toEqual({
      rule: 'R5',
      text: '지금은 바로 답할 수 없어요.',
    });
  });
});
