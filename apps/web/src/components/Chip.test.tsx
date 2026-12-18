import { render, screen } from '@testing-library/react';
import { applyAppStyles, contrast, removeAppStyles } from '../test/app-styles';
import { Chip, ChipRow } from './Chip';

describe('Chip', () => {
  it.each([
    ['fact', '캘린더 확인함', ['bg-fact-soft', 'text-fact']],
    ['guard', '예산 금액은 비공개', ['bg-guard-soft', 'text-guard']],
    ['mute', '즉시 응답', ['bg-fill', 'text-sub']],
  ] as const)('renders a %s chip with its colors', (variant, text, classes) => {
    render(<Chip variant={variant}>{text}</Chip>);
    const chip = screen.getByText(text);
    expect(chip).toHaveClass(...classes, 'whitespace-nowrap', 'text-meta', 'rounded-chip');
    expect(chip).toHaveAttribute('data-variant', variant);
  });

  it('defaults to the fact variant', () => {
    render(<Chip>준호 캘린더 기준</Chip>);
    expect(screen.getByText('준호 캘린더 기준')).toHaveClass('bg-fact-soft', 'text-fact');
  });
});

afterEach(removeAppStyles);

describe('Chip contrast (US3.1)', () => {
  it.each(['fact', 'guard', 'mute'] as const)(
    '%s chip text is at least 4.5:1 without rounding',
    async (variant) => {
      render(<Chip variant={variant}>설명</Chip>);
      const chip = screen.getByText('설명');
      await applyAppStyles(chip);
      const { color, backgroundColor } = getComputedStyle(chip);
      expect(color).toMatch(/^rgb\(/);
      expect(backgroundColor).toMatch(/^rgb\(/);
      expect(contrast(color, backgroundColor)).toBeGreaterThanOrEqual(4.5);
    },
  );
});

describe('Chip computed size and wrapping (FR-002, US2.1)', () => {
  it.each(['fact', 'guard', 'mute'] as const)(
    '%s chip uses 12px medium text, 4px/8px padding, a felt pill radius and no inner wrap',
    async (variant) => {
      render(<Chip variant={variant}>긴 레이블도 칩 안에서 줄바꿈하지 않는다</Chip>);
      const chip = screen.getByText('긴 레이블도 칩 안에서 줄바꿈하지 않는다');
      await applyAppStyles(chip);
      const style = getComputedStyle(chip);
      expect(style.fontSize).toBe('12px');
      expect(style.fontWeight).toBe('500');
      expect([style.paddingTop, style.paddingBottom]).toEqual(['4px', '4px']);
      expect([style.paddingLeft, style.paddingRight]).toEqual(['8px', '8px']);
      expect(parseFloat(style.borderTopLeftRadius)).toBeGreaterThanOrEqual(1000);
      expect(parseFloat(style.borderBottomRightRadius)).toBeGreaterThanOrEqual(1000);
      expect(style.borderTopStyle).toBe('solid');
      expect(style.whiteSpace).toBe('nowrap');
    },
  );

  it('lays out a row as a wrapping flex group with a 4px gap', async () => {
    render(
      <ChipRow label="근거">
        <Chip variant="fact">준호 캘린더 기준</Chip>
        <Chip variant="mute">즉시 응답</Chip>
      </ChipRow>,
    );
    const row = screen.getByRole('group', { name: '근거' });
    await applyAppStyles(row);
    const style = getComputedStyle(row);
    expect(style.display).toBe('flex');
    expect(style.flexWrap).toBe('wrap');
    expect([style.rowGap, style.columnGap]).toEqual(['4px', '4px']);
  });
});

describe('ChipRow', () => {
  it('groups chips with a wrapping 4px gap and an accessible name', () => {
    render(
      <ChipRow label="근거">
        <Chip variant="fact">준호 캘린더 기준</Chip>
        <Chip variant="guard">일정 이름 비공개</Chip>
      </ChipRow>,
    );
    const row = screen.getByRole('group', { name: '근거' });
    expect(row).toHaveClass('flex', 'flex-wrap', 'gap-1');
    expect(row).toContainElement(screen.getByText('일정 이름 비공개'));
  });
});
