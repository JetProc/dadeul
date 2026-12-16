import { mentionedIds } from './ChatRoomPage';

const members = [
  { id: 'u_a', name: '가온' },
  { id: 'u_b', name: '다라' },
  { id: 'u_c', name: '다라' },
  { id: 'u_d', name: '다' },
];

describe('mentionedIds (spec 015 FR-009)', () => {
  it('maps exact @names to member ids, including members sharing a name', () => {
    expect(mentionedIds('@다라 금요일 돼?', members)).toEqual(['u_b', 'u_c']);
    expect(mentionedIds('가온 말고 @가온, 너', members)).toEqual(['u_a']);
    expect(mentionedIds('끝에 @가온', members)).toEqual(['u_a']);
  });

  it('ignores partial names and text without @', () => {
    expect(mentionedIds('@다라야 안녕', members)).toEqual([]);
    expect(mentionedIds('다라 안녕', members)).toEqual([]);
    expect(mentionedIds('@다 안녕', members)).toEqual(['u_d']);
  });
});
