import { describe, expect, it } from 'vitest';
import { findAccountNumbers } from './account.js';

// All account numbers are made up.

const values = (text: string) => findAccountNumbers(text).map((m) => m.value);

describe('findAccountNumbers detects', () => {
  it.each([
    ['110-555-012345', '110-555-012345'],
    ['1002-555-012345', '1002-555-012345'],
    ['3333-01-0001234', '3333-01-0001234'],
    ['123-45-678901', '123-45-678901'],
    ['000-0000-0000-00', '000-0000-0000-00'],
    ['국민 123456789012', '123456789012'],
    ['계좌 1234567890로 보내줘', '1234567890'],
    ['카카오뱅크 33330100012345', '33330100012345'],
    ['입금은 여기로: 1002555012345', '1002555012345'],
  ])('%s', (text, expected) => {
    expect(values(text)).toEqual([expected]);
  });
});

describe('findAccountNumbers does not detect', () => {
  it.each([
    // phone numbers are left to the phone detector
    '010-0000-1234',
    '02-555-0123',
    '계좌 말고 010-0000-1234로 연락',
    '우리 01000001234',
    // plain long numbers without a bank word
    '주문번호 1234567890',
    '20261226180000',
    // dates, times, money
    '2026-12-26',
    '18:00-23:00',
    '40,000원',
    '1,000,000,000원',
    // too few or too many digits
    '110-55-0123',
    '1234-5678-9012-3456-78',
  ])('%s', (text) => {
    expect(findAccountNumbers(text)).toEqual([]);
  });
});
