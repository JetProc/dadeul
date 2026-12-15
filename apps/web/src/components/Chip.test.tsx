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

// Vitest does not load CSS, so compile the app stylesheet (with Tailwind's default theme for
// spacing, weights and radii) for the rendered classes and apply it to the DOM.
async function applyAppStyles(...elements: HTMLElement[]) {
  const theme = readFileSync(
    `${import.meta.dirname}/../../node_modules/tailwindcss/theme.css`,
    'utf8',
  );
  const appCss = readFileSync(`${import.meta.dirname}/../index.css`, 'utf8');
  const compiler = await compile(
    theme + appCss.replace('@import "tailwindcss";', '@tailwind utilities;'),
  );
  const style = document.createElement('style');
  style.textContent = compiler.build(elements.flatMap((element) => element.className.split(/\s+/)));
  document.head.append(style);
}

afterEach(() => {
  for (const style of document.head.querySelectorAll('style')) style.remove();
});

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
    '%s chip uses 10.5px medium text, 2px/7px padding, a 5px radius and no inner wrap',
    async (variant) => {
      render(<Chip variant={variant}>긴 레이블도 칩 안에서 줄바꿈하지 않는다</Chip>);
      const chip = screen.getByText('긴 레이블도 칩 안에서 줄바꿈하지 않는다');
      await applyAppStyles(chip);
      const style = getComputedStyle(chip);
      expect(style.fontSize).toBe('10.5px');
      expect(style.fontWeight).toBe('500');
      expect([style.paddingTop, style.paddingBottom]).toEqual(['2px', '2px']);
      expect([style.paddingLeft, style.paddingRight]).toEqual(['7px', '7px']);
      expect(style.borderTopLeftRadius).toBe('5px');
      expect(style.borderBottomRightRadius).toBe('5px');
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
