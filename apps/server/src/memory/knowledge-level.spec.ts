import { knowledgeLevel } from './knowledge-level.js';

describe('knowledge level', () => {
  const now = new Date('2026-12-26T00:00:00Z');
  const later = new Date('2026-12-27T00:00:00Z');

  it.each([
    [0, 0, '아직 몰라요'],
    [1, 1, '조금 알아요'],
    [2, 1, '조금 알아요'],
    [3, 2, '조금 알아요'],
    [4, 2, '조금 알아요'],
    [5, 3, '잘 알아요'],
    [6, 3, '잘 알아요'],
    [7, 4, '잘 알아요'],
    [8, 4, '잘 알아요'],
    [9, 5, '아주 잘 알아요'],
    [20, 5, '아주 잘 알아요'],
  ])('computes score %d', (score, stitches, label) => {
    const items = Array.from({ length: score }, (_, key) => ({
      key: String(key),
      expiresAt: null,
    }));
    expect(knowledgeLevel(items, [], now)).toEqual({
      stitches,
      label,
      confirmed_items: score,
      active_rules: 0,
    });
  });

  it('counts each confirmed key once and ignores expired and revoked rows', () => {
    expect(
      knowledgeLevel(
        [
          { key: 'same', expiresAt: null },
          { key: 'same', expiresAt: later },
          { key: 'old', expiresAt: now },
        ],
        [
          { expiresAt: later, revokedAt: null },
          { expiresAt: later, revokedAt: now },
          { expiresAt: now, revokedAt: null },
        ],
        now,
      ),
    ).toEqual({ stitches: 1, label: '조금 알아요', confirmed_items: 1, active_rules: 1 });
  });
});
