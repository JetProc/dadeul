import { describe, expect, it } from 'vitest';
import { findSharedText } from './shared-text.js';

const other = '회사 송년회는 12월 24일 저녁 일곱 시에 을지로 호프집에서 합니다';

describe('findSharedText', () => {
  it('finds a copied run, ignoring spacing and punctuation', () => {
    const text = '참고로 송년회는 12월24일, 저녁 일곱시에 한대요';
    const [span] = findSharedText(text, [other]);
    expect(span?.value).toBe('송년회는 12월24일, 저녁 일곱시에');
    expect(text.slice(span?.start, span?.end)).toBe(span?.value);
  });

  it.each([
    ['short overlap', '12월 24일 저녁 어때요?'],
    ['unrelated text', '이번 주 금요일 저녁에 다들 시간 괜찮아?'],
    ['empty text', ''],
  ])('ignores %s', (_, text) => {
    expect(findSharedText(text, [other])).toEqual([]);
  });

  it('respects a custom minimum length', () => {
    expect(findSharedText('12월 24일 저녁', [other], 8)).toHaveLength(1);
    expect(findSharedText('12월 24일 저녁', [other], 20)).toEqual([]);
  });

  it('returns nothing without sources', () => {
    expect(findSharedText('송년회는 12월 24일 저녁 일곱 시에', [])).toEqual([]);
  });

  it('merges overlapping copied windows into one span per run', () => {
    const text = `${other} 그리고 다른 이야기 ${other}`;
    expect(findSharedText(text, [other]).map((s) => s.value)).toEqual([other, other]);
  });
});
