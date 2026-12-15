import { render, screen } from '@testing-library/react';
import { Chip, ChipRow } from './Chip';

describe('Chip', () => {
  it.each([
    ['fact', '캘린더 확인함', ['bg-fact-soft', 'text-fact']],
    ['guard', '예산 금액은 비공개', ['bg-guard-soft', 'text-guard']],
    ['mute', '즉시 응답', ['bg-fill', 'text-sub']],
  ] as const)('renders a %s chip with its colors', (variant, text, classes) => {
    render(<Chip variant={variant}>{text}</Chip>);
    const chip = screen.getByText(text);
    expect(chip).toHaveClass(...classes, 'whitespace-nowrap', 'text-[10.5px]', 'rounded-[5px]');
    expect(chip).toHaveAttribute('data-variant', variant);
  });

  it('defaults to the fact variant', () => {
    render(<Chip>준호 캘린더 기준</Chip>);
    expect(screen.getByText('준호 캘린더 기준')).toHaveClass('bg-fact-soft', 'text-fact');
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
