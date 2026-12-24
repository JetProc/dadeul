import { describe, expect, it } from 'vitest';
import { coarsenCard } from './coarsen.js';
import {
  DISCLOSURE_ITEMS,
  describePublicItem,
  disclosureItems,
  previewDisclosure,
} from './disclosure-preview.js';
import type { DisclosureLevels } from './policy.js';

const now = new Date('2026-12-24T00:00:00Z');
const closed: DisclosureLevels = { time: 'none', location: 'none', budget: 'none', food: 'none' };
const card = {
  room_id: 'room-a',
  valid_until: '2026-12-31T00:00Z',
  availability: [{ start: '2026-12-26T09:00Z', end: '2026-12-26T14:00Z', status: 'free' as const }],
  busy_reasons: [{ start: '2026-12-25T10:00Z', end: '2026-12-25T16:00Z', title: '합성 제목' }],
  origin: { station: '합성역' },
  budget: { per_person_max: 12_345 },
  food: { avoid: ['가지', '새우', '우유'], like: ['국수'] },
  tastes: { like: ['산책'], dislike: ['소음'] },
  routines: [{ days: [1, 3], start: '19:00', end: '21:00', label: '합성 리듬' }],
  remember: [{ text: '합성 메모', due: '2026-12-26T00:00Z' }],
};

describe('disclosure preview (spec 051 US1)', () => {
  it('US1.3 describes saved values at each level and nothing at the private level', () => {
    const preview = previewDisclosure({ delegated: coarsenCard(card, closed) }, now);
    expect(preview.time.availability).toEqual({
      text: '12월 25일 금요일 19:00~12월 26일 토요일 01:00 어려워요, 12월 26일 토요일 18:00~23:00 가능해요',
      source: 'saved',
      pending: null,
    });
    expect(preview.time.details?.text).toContain('합성 제목');
    expect(preview.location.station?.text).toBe('합성역에서 출발해요');
    expect(preview.budget.amount?.text).toBe('한 사람에 12,345원까지 괜찮아요');
    expect(preview.food.preferences?.text).toBe('가지, 새우 외 1개는 피해요, 국수를 좋아해요');
    for (const item of disclosureItems)
      expect(preview[item].none).toEqual({ text: null, source: 'saved', pending: null });
    expect(JSON.stringify(preview.time.availability)).not.toContain('합성 제목');
  });

  it('US1.3 matches the public part the server makes at every level', () => {
    const preview = previewDisclosure({ delegated: coarsenCard(card, closed) }, now);
    for (const item of disclosureItems)
      for (const level of DISCLOSURE_ITEMS[item]) {
        const pub = coarsenCard(card, { ...closed, [item]: level }).public;
        const cell = preview[item][level];
        const full = describePublicItem(pub, item, now);
        if (cell?.pending) expect(cell.text).toBeNull();
        else expect(cell?.text).toBe(full);
      }
  });

  it('US1.4 marks made-up text as an example and never mixes it with saved values', () => {
    const empty = previewDisclosure({}, now);
    for (const item of disclosureItems) {
      const levels = DISCLOSURE_ITEMS[item];
      expect(empty[item].none?.text).toBeNull();
      expect(empty[item][levels.at(-1) as string]).toMatchObject({
        text: expect.any(String),
        source: 'example',
        pending: null,
      });
    }
    expect(empty.time.availability?.text).not.toContain('치과');
    expect(empty.routines.summary?.text).not.toContain('운동');
    const { availability: _a, busy_reasons: _b, ...withoutTime } = card;
    const partly = previewDisclosure({ delegated: coarsenCard(withoutTime, closed) }, now);
    expect(partly.time.availability?.source).toBe('example');
    expect(partly.food.preferences?.source).toBe('saved');
  });

  it('US1.5 shows only what applies now when widening waits for a new card', () => {
    const manual = previewDisclosure(
      { manual: coarsenCard({ ...card, valid_until: null }, { ...closed, time: 'availability' }) },
      now,
    );
    expect(manual.food.preferences).toEqual({ text: null, source: 'saved', pending: 'card_save' });
    expect(manual.time.availability?.pending).toBeNull();
    expect(manual.time.details).toMatchObject({ source: 'saved', pending: 'card_save' });
    expect(manual.time.details?.text).toBe(manual.time.availability?.text);
    const delegated = previewDisclosure({ delegated: coarsenCard(card, closed) }, now);
    expect(delegated.food.preferences?.pending).toBeNull();
    expect(delegated.remember.shared).toEqual({
      text: null,
      source: 'saved',
      pending: 'agent_update',
    });
  });

  it('uses the agent card first and the manual card for what it lacks', () => {
    const preview = previewDisclosure(
      {
        delegated: coarsenCard(
          {
            room_id: 'room-a',
            valid_until: '2026-12-31T00:00Z',
            food: { avoid: ['위임'], like: [] },
          },
          { ...closed, food: 'preferences' },
        ),
        manual: coarsenCard(
          {
            room_id: 'room-a',
            valid_until: null,
            food: { avoid: ['수동'], like: [] },
            remember: [{ text: '수동 메모' }],
          },
          { ...closed, food: 'preferences', remember: 'shared' },
        ),
      },
      now,
    );
    expect(preview.food.preferences?.text).toBe('위임은 피해요');
    expect(preview.remember.shared?.text).toBe('수동 메모');
  });
});
