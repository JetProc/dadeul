import { describe, expect, it } from 'vitest';
import { findMoneyAmounts } from './money.js';

const amounts = (text: string) => findMoneyAmounts(text).map((m) => [m.value, m.amount]);

describe('findMoneyAmounts', () => {
  it.each([
    ['40,000원', [['40,000원', 40000]]],
    ['40000원', [['40000원', 40000]]],
    ['40000', [['40000', 40000]]],
    ['4만 원', [['4만 원', 40000]]],
    ['4만원', [['4만원', 40000]]],
    ['4만', [['4만', 40000]]],
    ['3만 5천 원', [['3만 5천 원', 35000]]],
    ['3만5천원', [['3만5천원', 35000]]],
    ['3만 5000원', [['3만 5000원', 35000]]],
    ['3.5만', [['3.5만', 35000]]],
    ['1억', [['1억', 100000000]]],
    [
      '1인당 4만 원, 총 16만 원',
      [
        ['1', 1],
        ['4만 원', 40000],
        ['16만 원', 160000],
      ],
    ],
  ])('%s', (text, expected) => {
    expect(amounts(text)).toEqual(expected);
  });
});
