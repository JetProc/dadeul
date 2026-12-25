import { describe, expect, it } from 'vitest';
import type { PrivateCard, PublicCard } from './coarsen.js';
import { checkHiddenOutput, type MemberHiddenValues } from './hidden-output.js';

const base = { room_id: 'r', valid_until: null };
const member = (
  ownerId: string,
  priv: Partial<PrivateCard<null>> = {},
  memoryValues: string[] = [],
  pub: Partial<PublicCard<null>> = {},
): MemberHiddenValues => ({
  ownerId,
  cards: [{ ...base, ...priv }],
  publicCards: [{ ...base, ...pub }],
  memoryValues,
});
const hides = { food: { avoid: ['치킨'], like: [] } };

describe('hidden values in AI output (spec 039 FR-012)', () => {
  it.each([
    ['a card value', member('c', hides)],
    ['a memory', member('c', {}, ['치킨'])],
  ])('lets another AI repeat a word people used but not introduce it: %s', (_, c) => {
    const check = (visibleTexts: string[]) =>
      checkHiddenOutput('치킨 좋아요', { members: [c], speakerId: 'b', visibleTexts });
    expect(check(['오늘 치킨 어때?'])).toBe('clear');
    expect(check(['오늘 뭐 먹지?'])).toBe('other');
    expect(check([])).toBe('other');
  });

  it('never lets an AI say its own owner’s hidden value, even after people used the word', () => {
    const options = { members: [member('c', hides)], visibleTexts: ['오늘 치킨 어때?'] };
    expect(checkHiddenOutput('치킨은 못 먹어요', { ...options, speakerId: 'c' })).toBe('own');
    expect(checkHiddenOutput('치킨은 못 먹어요', options)).toBe('own');
    expect(checkHiddenOutput('그건 어려워요', { ...options, speakerId: 'c' })).toBe('clear');
  });

  it('reports the speaker’s own value first when several members hide the same word', () => {
    const members = [member('c', hides), member('b', {}, ['치킨'])];
    expect(checkHiddenOutput('치킨 좋아요', { members, speakerId: 'b' })).toBe('own');
  });

  it('does not treat a value shown to the room as hidden for anyone', () => {
    const shown = member('c', {}, ['치킨'], { food: { avoid: [], like: ['치킨'] } });
    const members = [shown, member('d', hides)];
    expect(checkHiddenOutput('치킨 좋아해요', { members: [shown], speakerId: 'c' })).toBe('clear');
    expect(checkHiddenOutput('치킨 좋아요', { members, speakerId: 'b' })).toBe('clear');
    expect(checkHiddenOutput('치킨 좋아요', { members, speakerId: 'd' })).toBe('own');
  });

  it('compares budgets by amount, whatever way people wrote them', () => {
    const members = [member('c', { budget: { per_person_max: 40000 } })];
    const check = (visibleTexts: string[]) =>
      checkHiddenOutput('40,000원이면 돼요', { members, speakerId: 'b', visibleTexts });
    expect(check(['1인당 4만 원 어때?'])).toBe('clear');
    expect(check(['1인당 3만 원 어때?'])).toBe('other');
  });

  it.each([
    ['busy title', { busy_reasons: [{ start: 's', end: 'e', title: '치과 진료' }] }, '치과 진료'],
    ['station', { origin: { station: '가상역' } }, '가상역'],
    ['taste', { tastes: { like: ['재즈'], dislike: [] } }, '재즈'],
    ['routine', { routines: [{ start: '19:00', end: '20:00', label: '수영반' }] }, '수영반'],
    ['remember', { remember: [{ text: '우산 반납' }] }, '우산 반납'],
    ['standing rule', { standing_rules: ['확정 전에 꼭 물어볼 것'] }, '확정 전에 꼭 물어볼 것'],
  ])('covers every private card field: %s', (_, card, value) => {
    const members = [member('c', card as Partial<PrivateCard<null>>)];
    const text = `${value} 얘기예요`;
    expect(checkHiddenOutput(text, { members, speakerId: 'b' })).toBe('other');
    expect(checkHiddenOutput(text, { members, speakerId: 'c' })).toBe('own');
    expect(checkHiddenOutput(text, { members, speakerId: 'b', visibleTexts: [value] })).toBe(
      'clear',
    );
  });

  it('matches one-character and symbol memories', () => {
    const members = [member('c', {}, ['봄', '☕'])];
    expect(checkHiddenOutput('봄이 좋아요', { members, speakerId: 'b' })).toBe('other');
    expect(checkHiddenOutput('☕ 마셔요', { members, speakerId: 'b' })).toBe('other');
    expect(
      checkHiddenOutput('봄이 좋아요', { members, speakerId: 'b', visibleTexts: ['봄 어때?'] }),
    ).toBe('clear');
  });

  it('judges joined answers by what the room can see, not by who speaks last', () => {
    const options = { members: [member('c', hides)], speakerId: 'c', combined: true };
    const text = '치킨 좋아요\n저는 다 괜찮아요';
    expect(checkHiddenOutput(text, { ...options, visibleTexts: ['치킨 어때?'] })).toBe('clear');
    expect(checkHiddenOutput(text, options)).toBe('other');
  });

  it('blocks the owner’s value from another room even when this room said it (041 US7.11)', () => {
    // The server passes public parts of other rooms as hidden cards of the speaker's owner.
    const elsewhere = { ...base, food: { avoid: ['치킨'], like: [] } };
    const visibleTexts = ['오늘 치킨 어때?'];
    const check = (c: MemberHiddenValues) =>
      checkHiddenOutput('치킨은 못 먹어요', { members: [c], speakerId: 'c', visibleTexts });
    expect(check({ ...member('c'), cards: [elsewhere] })).toBe('own');
    expect(check({ ...member('c', hides), cards: [{ ...base, ...hides }, elsewhere] })).toBe('own');
    expect(check({ ...member('c', {}, [], hides), cards: [elsewhere] })).toBe('clear');
  });

  it('lets an AI say a memory shared to this room, like a public card value (040 US11.6)', () => {
    const text = '조용한 카페가 좋아요';
    const shared = { ...member('c'), publicMemories: ['조용한 카페'] };
    const other = member('d', {}, ['조용한 카페']);
    expect(checkHiddenOutput(text, { members: [shared], speakerId: 'c' })).toBe('clear');
    expect(checkHiddenOutput(text, { members: [shared, other], speakerId: 'c' })).toBe('clear');
    expect(checkHiddenOutput(text, { members: [shared, other], speakerId: 'd' })).toBe('own');
    const hidden = member('c', {}, ['조용한 카페']);
    expect(checkHiddenOutput(text, { members: [hidden], speakerId: 'c' })).toBe('own');
  });
});
