import { describe, expect, it } from 'vitest';
import { judgeProxyVote } from './proxy-vote.js';

const now = new Date('2026-12-20T00:00:00+09:00');
const card = {
  valid_until: '2026-12-30T00:00:00+09:00',
  availability: [
    {
      start: '2026-12-22T18:00:00+09:00',
      end: '2026-12-22T23:00:00+09:00',
      status: 'free' as const,
    },
    {
      start: '2026-12-23T18:00:00+09:00',
      end: '2026-12-23T23:00:00+09:00',
      status: 'tentative' as const,
    },
  ],
  busy_reasons: [
    { start: '2026-12-22T21:00:00+09:00', end: '2026-12-22T22:00:00+09:00', title: '치과' },
  ],
};
const at = (start: string, end: string) => ({
  start: `2026-12-${start}:00+09:00`,
  end: `2026-12-${end}:00+09:00`,
});

describe('judgeProxyVote (spec 024 FR-002)', () => {
  it('allows a candidate inside a free slot, boundaries included at start and end', () => {
    expect(judgeProxyVote(card, at('22T18:00', '22T20:00'), now)).toBe('within');
    expect(judgeProxyVote(card, at('22T19:00', '22T21:00'), now)).toBe('within');
    expect(judgeProxyVote(card, at('22T22:00', '22T23:00'), now)).toBe('within');
  });

  it('refuses a candidate that leaves the slot or overlaps a busy window', () => {
    expect(judgeProxyVote(card, at('22T17:30', '22T19:00'), now)).toBe('out_of_card_scope');
    expect(judgeProxyVote(card, at('22T22:00', '22T23:30'), now)).toBe('out_of_card_scope');
    expect(judgeProxyVote(card, at('22T20:00', '22T22:00'), now)).toBe('out_of_card_scope');
    expect(judgeProxyVote(card, at('22T21:30', '22T22:30'), now)).toBe('out_of_card_scope');
  });

  it('does not count tentative slots', () => {
    expect(judgeProxyVote(card, at('23T18:00', '23T20:00'), now)).toBe('out_of_card_scope');
  });

  it('treats a missing or expired card as no card', () => {
    expect(judgeProxyVote(null, at('22T18:00', '22T20:00'), now)).toBe('no_card');
    expect(
      judgeProxyVote(
        { ...card, valid_until: '2026-12-20T00:00:00+09:00' },
        at('22T18:00', '22T20:00'),
        now,
      ),
    ).toBe('no_card');
  });

  it('refuses when the card has no availability', () => {
    expect(judgeProxyVote({ valid_until: card.valid_until }, at('22T18:00', '22T20:00'), now)).toBe(
      'out_of_card_scope',
    );
  });
});
