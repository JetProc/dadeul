import { describe, expect, it } from 'vitest';
import { SituationCardFields } from './delegation-card.js';

describe('situation card field validation', () => {
  const routine = { start: '19:00', end: '22:00', days: [6], label: 'r'.repeat(100) };
  const memory = { text: 'm'.repeat(200) };

  it('accepts the item limits and drops unknown fields', () => {
    const fields = {
      tastes: { like: Array(20).fill('t'.repeat(100)), dislike: [] },
      routines: Array(20).fill(routine),
      remember: Array(30).fill(memory),
    };
    expect(SituationCardFields.parse({ ...fields, arbitrary: 'discard' })).toEqual(fields);
  });

  it.each([
    { tastes: { like: Array(21).fill('t'), dislike: [] } },
    { tastes: { like: [], dislike: ['t'.repeat(101)] } },
    { routines: Array(21).fill(routine) },
    { routines: [{ ...routine, label: 'r'.repeat(101) }] },
    { routines: [{ ...routine, start: 'invalid' }] },
    { remember: Array(31).fill(memory) },
    { remember: [{ text: 'm'.repeat(201) }] },
  ])('rejects out-of-range fields', (fields) => {
    expect(SituationCardFields.safeParse(fields).success).toBe(false);
  });
});
