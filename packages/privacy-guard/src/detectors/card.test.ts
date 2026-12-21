import { DelegationCard } from '@dadeul/room-protocol';
import { describe, expect, it } from 'vitest';
import { coarsenCard } from '../coarsen.js';
import { DEFAULT_DISCLOSURE_LEVELS } from '../policy.js';
import { findCardDisclosures } from './card.js';

const card = DelegationCard.parse({
  room_id: 'r_1',
  valid_until: '2026-12-22T00:00:00+09:00',
  busy_reasons: [{ start: '2026-12-24T18:00+09:00', end: '2026-12-24T22:00+09:00', title: '야근' }],
  food: { avoid: ['매운 음식', '갑각류'], like: ['일식'] },
  origin: { station: '강남역' },
  budget: { per_person_max: 40000 },
  standing_rules: ['확정 전에 나에게 꼭 물어볼 것'],
});

/** Private part at levels where everything is private. */
const { private: priv } = coarsenCard(card, {
  ...DEFAULT_DISCLOSURE_LEVELS,
  location: 'none',
});

const fields = (text: string) => findCardDisclosures(text, priv).map((d) => [d.field, d.value]);

describe('findCardDisclosures finds private values', () => {
  it.each([
    ['budget, won', '저는 1인당 40,000원까지 괜찮대요', [['budget', '40,000원']]],
    ['budget, 만 원', '예산은 4만 원이에요', [['budget', '4만 원']]],
    ['budget, bare number', '최대 40000', [['budget', '40000']]],
    ['busy title', '24일은 야근이라 안 돼요', [['busy_title', '야근']]],
    ['private liked food', '일식 어때요?', [['food', '일식']]],
    ['avoided food', '매운 음식은 빼 주세요', [['food', '매운 음식']]],
    ['avoided food, spacing differs', '매운음식 말고요', [['food', '매운음식']]],
    ['station', '강남역에서 출발해요', [['origin', '강남역']]],
    [
      'standing rule',
      '확정 전에 나에게 꼭 물어볼 것이라고 했어요',
      [['standing_rule', '확정 전에 나에게 꼭 물어볼 것']],
    ],
    [
      'several at once',
      '야근 끝나고 강남역, 4만원 이하',
      [
        ['busy_title', '야근'],
        ['origin', '강남역'],
        ['budget', '4만원'],
      ],
    ],
  ])('%s', (_, text, expected) => {
    expect(fields(text)).toEqual(expected);
  });
});

describe('findCardDisclosures leaves alone', () => {
  it.each([
    ['other amounts', '이 집은 1인당 3만 5천 원 정도예요'],
    ['a range that is not exact', '3만~5만 원대 어때요'],
    ['busy window without its title', '24일 저녁은 어려워요'],
    ['other stations', '홍대입구역 어때요?'],
    ['a short fragment of a standing rule', '확정 전에 한번 볼게요'],
    ['plain scheduling', '토요일 7시 3명 가능해요'],
  ])('%s', (_, text) => {
    expect(findCardDisclosures(text, priv)).toEqual([]);
  });

  it('ignores values already public in the room', () => {
    expect(findCardDisclosures('강남역 근처 어때요?', priv, ['후보: 강남역 일식집'])).toEqual([]);
  });

  it('only checks what the levels keep private', () => {
    const open = coarsenCard(card, {
      time: 'details',
      location: 'station',
      budget: 'amount',
      food: 'preferences',
    }).private;
    expect(findCardDisclosures('야근 끝나고 강남역, 4만원, 매운 음식 빼고 일식', open)).toEqual([]);
  });
});
