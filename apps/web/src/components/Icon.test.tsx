import { render } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { Icon, iconNames } from './Icon';

describe('hand-drawn inline SVG icon set (spec 034 US1.4)', () => {
  it.each(iconNames)('%s is an inline, decorative SVG with no external asset or emoji', (name) => {
    const { container } = render(<Icon name={name} />);
    const svg = container.querySelector('svg');
    expect(svg).toBeInTheDocument();
    expect(svg).toHaveAttribute('aria-hidden', 'true');
    expect(svg).toHaveAttribute('data-icon', name);
    expect(svg).toHaveAttribute('focusable', 'false');
    expect(svg?.innerHTML.length ?? 0).toBeGreaterThan(10);
    expect(container.textContent ?? '').toBe('');
    expect(container.querySelector('img, link, use[href^="http"]')).toBeNull();
  });

  it('uses round hand-drawn strokes and currentColor', () => {
    const { container } = render(<Icon name="chat" size={22} />);
    const svg = container.querySelector('svg');
    expect(svg).toHaveAttribute('stroke', 'currentColor');
    expect(svg).toHaveAttribute('stroke-linecap', 'round');
    expect(svg).toHaveAttribute('stroke-linejoin', 'round');
    expect(svg).toHaveAttribute('width', '22');
  });
});
