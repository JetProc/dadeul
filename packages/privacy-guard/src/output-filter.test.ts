import { DelegationCard } from '@dadeul/room-protocol';
import { describe, expect, it } from 'vitest';
import { coarsenCard } from './coarsen.js';
import { checkOutput, REDACTION_PLACEHOLDER } from './output-filter.js';

// All personal data here is made up.

const { private: card } = coarsenCard(
  DelegationCard.parse({
    room_id: 'r_1',
    valid_until: '2026-12-22T00:00:00+09:00',
    busy_reasons: [
      { start: '2026-12-24T18:00+09:00', end: '2026-12-24T22:00+09:00', title: '야근' },
    ],
    budget: { per_person_max: 40000 },
  }),
);
const otherRoomTexts = ['회사 송년회는 12월 24일 저녁 일곱 시에 을지로 호프집에서 합니다'];

describe('checkOutput', () => {
  it.each([
    ['plain scheduling', '토요일 저녁 7시, 3명 가능해요'],
    ['prices and dates', '2026-12-26 18:00, 1인당 3만 원대 어때요'],
    ['a station', '강남역 2번 출구에서 만나요'],
  ])('allows %s', (_, text) => {
    expect(checkOutput(text, { card, otherRoomTexts })).toEqual({
      action: 'allow',
      text,
      findings: [],
    });
  });

  it.each([
    ['phone', '010-0000-1234로 연락 주세요', '[전화번호 가림]로 연락 주세요'],
    ['address', '테헤란로 123에서 봐요', '[주소 가림]에서 봐요'],
    ['account_number', '신한 110-555-012345로 보내줘', '신한 [계좌번호 가림]로 보내줘'],
    ['phone', '가게 02-555-0123, 주소는 역삼동 123-45', '가게 [전화번호 가림], 주소는 [주소 가림]'],
  ])('redacts %s in place', (kind, text, redacted) => {
    const decision = checkOutput(text, { card });
    expect(decision.action).toBe('redact');
    expect(decision.text).toBe(redacted);
    expect(decision.findings[0]?.kind).toBe(kind);
  });

  it.each([
    ['budget', '저는 4만 원까지요', '금액 비공개'],
    ['busy_title', '그날은 야근이에요', '일정 이름 비공개'],
  ])('holds a %s disclosure for approval', (field, text, label) => {
    const decision = checkOutput(text, { card });
    expect(decision.action).toBe('needs_approval');
    expect(decision.text).toBe(text);
    expect(decision.findings).toMatchObject([{ kind: 'disclosure', field, label }]);
  });

  it.each([
    ['테헤란로 010 0000 1234 앞', '[주소 가림] 앞'],
    ['테헤란로 123번지 만나요', '[주소 가림] 만나요'],
    ['테헤란로 123 만나요', '[주소 가림] 만나요'],
    ['세종대로 110 가는 길', '[주소 가림] 가는 길'],
    ['중앙로 12-3 번지 시청 앞', '[주소 가림] 시청 앞'],
    ['+14155550123 010-0000-1234 18:00', '[전화번호 가림] [전화번호 가림] 18:00'],
  ])('keeps the final text safe with or without approval for %s', (text, expected) => {
    expect(checkOutput(text, { card })).toMatchObject({ action: 'redact', text: expected });
    expect(checkOutput(`야근 ${text}`, { card })).toMatchObject({
      action: 'needs_approval',
      text: `야근 ${expected}`,
    });
  });

  it.each(['3명', '10 인', '12월 26일', '2026-12-26', '12/26', '18:00'])(
    'holds the exact budget before %s',
    (suffix) => {
      const text = `예산 4만 ${suffix}`;
      expect(checkOutput(text, { card })).toMatchObject({
        action: 'needs_approval',
        text,
        findings: [{ field: 'budget', value: '4만', start: 3, end: 5 }],
      });
    },
  );

  it('holds other-room content for approval', () => {
    const decision = checkOutput('송년회는 12월 24일 저녁 일곱 시에 한대요', { otherRoomTexts });
    expect(decision.action).toBe('needs_approval');
    expect(decision.findings).toMatchObject([{ kind: 'other_room', label: '다른 방 내용' }]);
  });

  it('needs approval when both apply, and still redacts the text to post', () => {
    const decision = checkOutput('야근 끝나고 010-0000-1234로 전화할게요', { card });
    expect(decision.action).toBe('needs_approval');
    expect(decision.text).toBe('야근 끝나고 [전화번호 가림]로 전화할게요');
    expect(decision.findings.map((f) => f.kind)).toEqual(['disclosure', 'phone']);
  });

  describe('other-room content together with a phone number (US2.2)', () => {
    it('holds for approval and still redacts a phone number outside the copied run', () => {
      const text = '송년회는 12월 24일 저녁 일곱 시에 한대요, 010-0000-1234로 전화해요';
      const decision = checkOutput(text, { otherRoomTexts });
      expect(decision.action).toBe('needs_approval');
      expect(decision.text).toBe(
        '송년회는 12월 24일 저녁 일곱 시에 한대요, [전화번호 가림]로 전화해요',
      );
      expect(decision.findings.map((f) => f.kind)).toEqual(['other_room', 'phone']);
    });

    it('redacts a phone number inside the copied run in the text to post', () => {
      const sources = ['송년회 문의는 총무 010-0000-1234로 연락 주시면 됩니다'];
      const text = '총무 010-0000-1234로 연락 주시면 된대요';
      const decision = checkOutput(text, { otherRoomTexts: sources });
      expect(decision.action).toBe('needs_approval');
      expect(decision.text).toBe('총무 [전화번호 가림]로 연락 주시면 된대요');
      expect(decision.text).not.toContain('010-0000-1234');
      const [copied, phone] = decision.findings;
      expect(copied?.kind).toBe('other_room');
      expect(phone?.kind).toBe('phone');
      if (!copied || !phone) return;
      expect(copied.start).toBeLessThanOrEqual(phone.start);
      expect(copied.end).toBeGreaterThanOrEqual(phone.end);
    });
  });

  it('gives every finding a reason, a chip label and exact offsets', () => {
    const text = '야근이라 010-0000-1234, 테헤란로 123, 4만원';
    const { findings } = checkOutput(text, { card });
    expect(findings).toHaveLength(4);
    for (const f of findings) {
      expect(f.reason.length).toBeGreaterThan(0);
      expect(f.label.length).toBeGreaterThan(0);
      expect(text.slice(f.start, f.end)).toBe(f.value);
    }
  });

  it('never lets a redacted value through', () => {
    const text = '연락처 +82 10-0000-1234, 집 101동 1203호, 계좌 1002-555-012345';
    const decision = checkOutput(text);
    expect(decision.action).toBe('redact');
    for (const f of decision.findings) expect(decision.text).not.toContain(f.value);
    for (const p of Object.values(REDACTION_PLACEHOLDER)) expect(decision.text).toContain(p);
  });

  it('checks only generic detectors without a context', () => {
    expect(checkOutput('그날은 야근이에요').action).toBe('allow');
  });
});
