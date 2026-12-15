/// <reference types="node" />
import { readFileSync } from 'node:fs';
import { render, screen } from '@testing-library/react';
import { compile } from 'tailwindcss';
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

// WCAG 2 relative luminance of an `rgb(r, g, b)` computed color.
function luminance(color: string): number {
  const channels = color
    .match(/\d+(\.\d+)?/g)
    ?.slice(0, 3)
    .map(Number);
  if (channels?.length !== 3) throw new Error(`Unexpected color: ${color}`);
  const [r = 0, g = 0, b = 0] = channels.map((value) => {
    const c = value / 255;
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function contrast(a: string, b: string): number {
  const [light, dark] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return ((light ?? 0) + 0.05) / ((dark ?? 0) + 0.05);
}

describe('Chip contrast (US3.1)', () => {
  // Build the app's real Tailwind CSS for the chips' classes and apply it to the rendered DOM.
  beforeEach(async () => {
    const variants = ['fact', 'guard', 'mute'] as const;
    const { unmount } = render(
      <>
        {variants.map((variant) => (
          <Chip key={variant} variant={variant}>
            {variant}
          </Chip>
        ))}
      </>,
    );
    const candidates = variants.flatMap((variant) =>
      screen.getByText(variant).className.split(/\s+/),
    );
    unmount();
    // Vitest does not load CSS, so read the app stylesheet and compile only its tokens and utilities.
    const appCss = readFileSync(`${import.meta.dirname}/../index.css`, 'utf8');
    const compiler = await compile(
      appCss.replace('@import "tailwindcss";', '@tailwind utilities;'),
    );
    const style = document.createElement('style');
    style.textContent = compiler.build(candidates);
    document.head.append(style);
    return () => style.remove();
  });

  it.each(['fact', 'guard', 'mute'] as const)(
    '%s chip text is at least 4.5:1 without rounding',
    (variant) => {
      render(<Chip variant={variant}>설명</Chip>);
      const { color, backgroundColor } = getComputedStyle(screen.getByText('설명'));
      expect(color).toMatch(/^rgb\(/);
      expect(backgroundColor).toMatch(/^rgb\(/);
      expect(contrast(color, backgroundColor)).toBeGreaterThanOrEqual(4.5);
    },
  );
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
