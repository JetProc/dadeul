import { describe, expect, it } from 'vitest';
import { findAddresses } from './address.js';

// All addresses are made up or public landmarks with fake building numbers.

const values = (text: string) => findAddresses(text).map((m) => m.value);

describe('findAddresses detects', () => {
  it.each([
    // road-name addresses
    ['테헤란로 123', '테헤란로 123'],
    ['테헤란로123', '테헤란로123'],
    ['세종대로 110', '세종대로 110'],
    ['테헤란로4길 15', '테헤란로4길 15'],
    ['강남대로94길 20-3', '강남대로94길 20-3'],
    ['중앙로 12번길 3', '중앙로 12번길 3'],
    ['서울 강남구 테헤란로 123', '테헤란로 123'],
    ['저희 집은 판교역로 235에 있어요', '판교역로 235'],
    // lot-number addresses
    ['역삼동 123-45', '역삼동 123-45'],
    ['역삼동 123번지', '역삼동 123번지'],
    ['역삼동 123-45번지', '역삼동 123-45번지'],
    ['종로3가 12-3', '종로3가 12-3'],
    ['구암리 55-1', '구암리 55-1'],
    // apartment units
    ['101동 1203호', '101동 1203호'],
    ['101동1203호', '101동1203호'],
  ])('%s', (text, expected) => {
    expect(values(text)).toEqual([expected]);
  });

  it('reports exact offsets', () => {
    const text = '주소는 테헤란로 123 입니다';
    expect(findAddresses(text)).toEqual([{ start: 4, end: 12, value: '테헤란로 123' }]);
  });
});

describe('findAddresses does not detect', () => {
  it.each([
    // stations, districts, places without numbers
    '강남역',
    '강남역 2번 출구',
    '강남구',
    '역삼동',
    '서울 강남구 역삼동',
    '을지로 맛집',
    '을지로 3가',
    '을지로3가역',
    '종로 3가에서',
    // particle 로 followed by a quantity
    '택시로 10분',
    '택시로 10 분',
    '택시로 10 분이면 도착',
    '현금으로 3 만원',
    '현금으로 3 만 원',
    '버스로 2 번 갈아타요',
    '버스로 2번 갈아타요',
    '현금으로 3만 원',
    '카드로 40000원',
    '2명으로 예약',
    '7시로 할까요',
    '다음 주로 3일 미룰까',
    '지하철로 1시간',
    '2호선으로 3정거장',
    // scores, ranges, counts
    '점수가 3-2로 이겼어',
    '이동 1-2시간',
    '활동 2-3명',
    // subway lines and rooms
    '3호선',
    '302호 회의실',
    // dates and times
    '2026-12-26 18:00',
  ])('%s', (text) => {
    expect(findAddresses(text)).toEqual([]);
  });
});
