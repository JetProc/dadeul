import { describe, expect, it } from 'vitest';
import { findPhoneNumbers } from './phone.js';

// All numbers are made up: 0000 blocks and the 555 range.

const values = (text: string) => findPhoneNumbers(text).map((m) => m.value);

describe('findPhoneNumbers detects', () => {
  it.each([
    // Korean mobile
    ['010-0000-1234', '010-0000-1234'],
    ['01000001234', '01000001234'],
    ['010 0000 1234', '010 0000 1234'],
    ['010.0000.1234', '010.0000.1234'],
    ['010 - 0000 - 1234', '010 - 0000 - 1234'],
    ['010–0000–1234', '010–0000–1234'], // en dash
    ['011-555-0123', '011-555-0123'], // old 3-digit middle group
    ['070-0000-1234', '070-0000-1234'],
    ['0504-0000-1234', '0504-0000-1234'],
    // Korean landlines
    ['02-555-0123', '02-555-0123'],
    ['02-5550-0123', '02-5550-0123'],
    ['031-555-0123', '031-555-0123'],
    ['(02) 555-0123', '(02) 555-0123'],
    ['(031)555-0123', '(031)555-0123'],
    ['0315550123', '0315550123'],
    // +82
    ['+82 10-0000-1234', '+82 10-0000-1234'],
    ['+821000001234', '+821000001234'],
    ['+82-10-0000-1234', '+82-10-0000-1234'],
    ['+82 (0)10 0000 1234', '+82 (0)10 0000 1234'],
    ['+82 010-0000-1234', '+82 010-0000-1234'],
    ['+82 2-555-0123', '+82 2-555-0123'],
    // Other international numbers
    ['+14155550123', '+14155550123'],
    ['+1 415-555-0123', '+1 415-555-0123'],
    ['+1 (415) 555-0123', '+1 (415) 555-0123'],
    ['+44 20 7946 0000', '+44 20 7946 0000'],
    ['+81 90-0000-1234', '+81 90-0000-1234'],
  ])('%s', (text, expected) => {
    expect(values(text)).toEqual([expected]);
  });
});

describe('findPhoneNumbers in Korean sentences', () => {
  it.each([
    ['제 번호는 010-0000-1234예요', ['010-0000-1234']],
    ['전화:01000001234로 주세요', ['01000001234']],
    ['연락처(010 0000 1234) 남겨요', ['010 0000 1234']],
    ['가게 02-555-0123, 사장님 010-0000-5678', ['02-555-0123', '010-0000-5678']],
    ['7시에 3명, 010-0000-1234로 예약', ['010-0000-1234']],
    ['010 0000 1234 3명 예약', ['010 0000 1234']],
  ])('%s', (text, expected) => {
    expect(values(text)).toEqual(expected);
  });

  it.each([
    ['+14155550123 010-0000-1234', ['+14155550123', '010-0000-1234']],
    ['+44 20 7946 0000 02 555 0123', ['+44 20 7946 0000', '02 555 0123']],
    ['01000001234,01000005678', ['01000001234', '01000005678']],
    ['+14155550123 18:00-23:00', ['+14155550123']],
    ['+1 415-555-0123 2026-12-26', ['+1 415-555-0123']],
    ['+44 20 7946 0000 12월 26일', ['+44 20 7946 0000']],
    ['+14155550123 40,000원', ['+14155550123']],
    ['+14155550123 40000원', ['+14155550123']],
    ['+14155550123 10만원', ['+14155550123']],
  ])('preserves boundaries in %s', (text, expected) => {
    expect(findPhoneNumbers(text)).toEqual(
      expected.map((value) => {
        const start = text.indexOf(value);
        return { start, end: start + value.length, value };
      }),
    );
  });

  it('reports exact start and end offsets', () => {
    const text = '번호 010-0000-1234 입니다';
    expect(findPhoneNumbers(text)).toEqual([{ start: 3, end: 16, value: '010-0000-1234' }]);
    expect(text.slice(3, 16)).toBe('010-0000-1234');
  });
});

describe('findPhoneNumbers does not detect', () => {
  it.each([
    // dates
    '2026-12-26',
    '2026.12.26',
    '2026. 12. 26.',
    '12/26',
    '26.12.2026',
    '2026-01-02부터',
    // times
    '18:00-23:00',
    '오후 7시',
    '7시 30분',
    '02:00-03:30',
    '1800-2300',
    // money
    '40,000원',
    '3만 원',
    '1인당 4만원',
    '2,500,000원',
    '₩ 40000',
    '1500-1800원',
    // counts, durations, short numbers
    '3명',
    '2시간',
    '10명 이상',
    '역에서 5분',
    // business numbers and ranges that look like them
    '1588-0000',
    // longer digit runs and identifiers
    '010-0000-12345',
    '010-0000-1234-5',
    '주문번호 A01000001234',
    '20261226180000',
    // account-number shapes
    '110-555-012345',
    '1002-555-012345',
    // too short or too long international
    '+1 555',
    '+12 3456 7890 1234 5678',
    // version numbers
    'v0.31.5550123',
  ])('%s', (text) => {
    expect(findPhoneNumbers(text)).toEqual([]);
  });
});

/** Small deterministic PRNG so the generated cases are the same on every run. */
function rng(seed: number) {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 2 ** 32;
  };
}

describe('findPhoneNumbers generated cases', () => {
  const rand = rng(20261226);
  const int = (min: number, max: number) => min + Math.floor(rand() * (max - min + 1));
  const pad = (n: number, width: number) => String(n).padStart(width, '0');
  const pick = <T>(items: readonly T[]): T => items[int(0, items.length - 1)] as T;

  it('never flags dates, times, prices or counts in Korean text', () => {
    const makers = [
      () => `${int(2020, 2030)}-${pad(int(1, 12), 2)}-${pad(int(1, 28), 2)}`,
      () => `${int(2020, 2030)}.${pad(int(1, 12), 2)}.${pad(int(1, 28), 2)}`,
      () =>
        `${pad(int(0, 23), 2)}:${pad(int(0, 59), 2)}-${pad(int(0, 23), 2)}:${pad(int(0, 59), 2)}`,
      () => `${int(1, 12)}시 ${int(0, 59)}분`,
      () => `${int(1, 999).toLocaleString('en-US')},000원`,
      () => `${int(1, 99)}만 원`,
      () => `${int(1, 30)}명`,
      () => `${int(1, 12)}시간`,
      () => `${int(1, 12)}월 ${int(1, 28)}일`,
    ];
    for (let i = 0; i < 500; i++) {
      const text = `${pick(makers)()} ${pick(makers)()}에 만나요`;
      expect(findPhoneNumbers(text), text).toEqual([]);
    }
  });

  it('always finds mobile numbers embedded in text, whatever the separator', () => {
    for (let i = 0; i < 500; i++) {
      const sep = pick(['-', ' ', '.', '', ' - ']);
      const phone = `010${sep}${pad(int(0, 9999), 4)}${sep}${pad(int(0, 9999), 4)}`;
      const text = `${int(1, 12)}시에 ${phone}로 연락 주세요`;
      expect(values(text), text).toEqual([phone]);
    }
  });
});
