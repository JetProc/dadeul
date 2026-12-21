import { fireEvent, render, screen, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { SituationCardPresets } from './SituationCardPresets';

describe('situation card preset content', () => {
  it('offers the four preset guides without selecting a room type by default', () => {
    render(<SituationCardPresets />);
    expect(screen.getAllByRole('radio')).toHaveLength(4);
    for (const radio of screen.getAllByRole('radio')) expect(radio).not.toBeChecked();
    fireEvent.click(screen.getByRole('radio', { name: '가족 톡방' }));
    const family = within(screen.getByRole('region', { name: '가족 톡방' }));
    expect(family.getAllByRole('listitem').map((item) => item.textContent)).toEqual([
      '일정',
      '먹지 못하는 음식',
      '생활 리듬',
      '기억해 둘 일',
      '우유 사 오기',
      '평일 저녁 7시 전에는 통화 어려워요',
      '엄마 생신 3월 5일',
    ]);
    fireEvent.click(screen.getByRole('radio', { name: '모임과 동호회' }));
    expect(screen.queryByRole('region', { name: '가족 톡방' })).not.toBeInTheDocument();
    expect(screen.getByRole('region', { name: '모임과 동호회' })).toBeVisible();
    expect(screen.queryByRole('checkbox')).not.toBeInTheDocument();
  });
});
