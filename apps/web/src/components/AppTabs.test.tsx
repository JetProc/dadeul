import { readFileSync } from 'node:fs';
import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { renderAt } from '../test/render-chat';
import { AppTabs, resetTabPillState } from './AppTabs';

const webCss = readFileSync(`${import.meta.dirname}/../index.css`, 'utf8');

function renderTabs(path = '/') {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <AppTabs />
    </MemoryRouter>,
  );
}

function clipInset(
  clip: string,
): { top: number; right: number; bottom: number; left: number } | null {
  const match = /^inset\(([^r]+) round 9999px\)$/.exec(clip);
  if (!match?.[1]) return null;
  const values = match[1]
    .trim()
    .split(/\s+/)
    .map((v) => Number(v.replace(/px$/, '')));
  if (values.length < 1 || values.length > 4 || values.some((n) => !Number.isFinite(n))) {
    return null;
  }
  const a = values[0] ?? 0;
  const b = values[1] ?? a;
  const c = values[2] ?? a;
  const d = values[3] ?? b;
  return values.length === 1
    ? { top: a, right: a, bottom: a, left: a }
    : values.length === 2
      ? { top: a, right: b, bottom: a, left: b }
      : values.length === 3
        ? { top: a, right: b, bottom: c, left: b }
        : { top: a, right: b, bottom: c, left: d };
}

beforeEach(() => {
  resetTabPillState();
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe('bottom three-tab bar and sliding pill (spec 038 US3)', () => {
  it('shows chat, my AI and my info with routes, aria-current and a hidden cream copy', () => {
    renderTabs('/settings/agents');
    const nav = screen.getByRole('navigation', { name: '주 메뉴' });
    const links = within(nav).getAllByRole('link');
    expect(links.map((a) => a.getAttribute('aria-label'))).toEqual(['채팅', '내 AI', '내 정보']);
    expect(links.map((a) => a.textContent)).toEqual(['', '', '']);
    expect(within(nav).getByRole('link', { name: '채팅' })).toHaveAttribute('href', '/');
    expect(within(nav).getByRole('link', { name: '내 AI' })).toHaveAttribute(
      'href',
      '/settings/agents',
    );
    expect(within(nav).getByRole('link', { name: '내 정보' })).toHaveAttribute(
      'href',
      '/settings/account',
    );
    expect(within(nav).getByRole('link', { name: '내 AI' })).toHaveAttribute(
      'aria-current',
      'page',
    );
    expect(within(nav).getByRole('link', { name: '채팅' })).not.toHaveAttribute('aria-current');
    const pill = nav.querySelector('.felt-tab-pill');
    expect(pill).toHaveAttribute('data-index', '1');
    expect(
      (nav.querySelector('.felt-tab-track') as HTMLElement).style.getPropertyValue('--tab-index'),
    ).toBe('1');
    for (const link of links) {
      expect(link).toHaveClass('felt-tab');
      expect(link.querySelector('svg')).toHaveAttribute('aria-hidden', 'true');
    }
    expect(links[0]?.querySelector('svg')).toHaveAttribute('data-icon', 'chat');
    expect(links[1]?.querySelector('svg')).toHaveClass('felt-tab-moin');
    expect(links[1]?.querySelector('svg')).not.toHaveClass('felt-tab-moin-selected');
    expect(links[2]?.querySelector('svg')).toHaveAttribute('data-icon', 'user');
    const copy = nav.querySelector('.felt-tab-copy') as HTMLElement;
    expect(copy).toHaveAttribute('aria-hidden', 'true');
    const copyItems = copy.querySelectorAll('.felt-tab-copy-item');
    expect(copyItems).toHaveLength(3);
    expect([...copyItems].map((item) => item.textContent)).toEqual(['', '', '']);
    expect(copyItems[0]?.querySelector('svg')).toHaveAttribute('data-icon', 'chat');
    expect(copyItems[1]?.querySelector('svg')).toHaveClass(
      'felt-tab-moin',
      'felt-tab-moin-selected',
    );
    expect(copyItems[2]?.querySelector('svg')).toHaveAttribute('data-icon', 'user');
    expect(copy.querySelectorAll('a, button')).toHaveLength(0);
    expect(within(nav).getAllByRole('link')).toHaveLength(3);
  });

  it('keeps base icon shapes constant and inverts colour only inside the pill copy', () => {
    const first = renderTabs('/');
    const chatBefore = within(first.container)
      .getByRole('link', { name: '채팅' })
      .querySelector('svg')?.outerHTML;
    expect(within(first.container).getByRole('link', { name: '채팅' })).toHaveAttribute(
      'aria-current',
      'page',
    );
    first.unmount();
    resetTabPillState();
    const second = renderTabs('/settings/account');
    const chatAfter = within(second.container)
      .getByRole('link', { name: '채팅' })
      .querySelector('svg')?.outerHTML;
    expect(chatAfter).toBe(chatBefore);
    expect(within(second.container).getByRole('link', { name: '채팅' })).not.toHaveAttribute(
      'aria-current',
    );
    expect(within(second.container).getByRole('link', { name: '내 정보' })).toHaveAttribute(
      'aria-current',
      'page',
    );
    expect(webCss).toMatch(/\.felt-tab\s*\{[\s\S]*?color:\s*var\(--color-ink\)/);
    expect(webCss).toMatch(/\.felt-tab-copy-item\s*\{[\s\S]*?color:\s*var\(--color-stitch-cream\)/);
    expect(webCss).not.toMatch(/\.felt-tab\[data-pill-selected/);
    expect(webCss).toMatch(/\.felt-tab-moin-body\s*\{[\s\S]*?fill:\s*var\(--color-brand\)/);
    expect(webCss).toMatch(
      /\.felt-tab-moin-selected \.felt-tab-moin-body\s*\{[\s\S]*?fill:\s*var\(--color-stitch-cream\)/,
    );
    expect(webCss).toMatch(
      /\.felt-tab-moin-selected \.felt-tab-moin-eyes\s*\{[\s\S]*?fill:\s*var\(--color-brand-ink\)/,
    );
  });

  it('sizes the felt bar and sliding pill from the reference proportions', () => {
    expect(webCss).toMatch(
      /\.felt-tabbar\s*\{[\s\S]*?border-radius:\s*9999px;[\s\S]*?border:\s*2px solid rgb\(138 117 96 \/ 0\.28\)/,
    );
    expect(webCss).toMatch(/\.felt-tabbar::before[\s\S]*?border:\s*var\(--stitch\)/);
    expect(webCss).toMatch(/\.felt-tab-track\s*\{[\s\S]*?min-height:\s*68px/);
    expect(webCss).toMatch(/\.felt-tab\s*\{[\s\S]*?min-height:\s*68px;[\s\S]*?min-width:\s*44px/);
    expect(webCss).toMatch(/\.felt-tab-copy\s*\{[\s\S]*?pointer-events:\s*none/);
    const pill = webCss.match(/\.felt-tab-pill\s*\{([^}]*)\}/)?.[1] ?? '';
    expect(pill).toMatch(/left:\s*0;/);
    expect(pill).toMatch(/width:\s*24%/);
    expect(pill).toMatch(/top:\s*16%/);
    expect(pill).toMatch(/bottom:\s*16%/);
    expect(pill).toMatch(/border-radius:\s*9999px/);
    expect(pill).toMatch(/background-color:\s*var\(--color-brand\)/);
    expect(pill).toMatch(/background-image:\s*var\(--felt-top-light\),\s*var\(--felt-texture\)/);
    expect(pill).toMatch(/box-shadow:\s*var\(--shadow-felt-pill\)/);
    expect(pill).toMatch(
      /transform:\s*translateX\(calc\(var\(--tab-index, 0\) \* 138\.889% \+ 19\.444%\)\)/,
    );
    expect(webCss).toMatch(/\.felt-tab-pill::before[\s\S]*?border:\s*var\(--stitch-cream\)/);
  });

  it('slides with subtle stretch and squash and a pill-clipped cream copy', () => {
    const width = 358;
    const height = 68;
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (
      this: HTMLElement,
    ) {
      const w = this.classList.contains('felt-tab-pill') ? width * 0.24 : width;
      return {
        x: 0,
        y: 0,
        top: 0,
        left: 0,
        right: w,
        bottom: height,
        width: w,
        height,
        toJSON: () => ({}),
      } as DOMRect;
    });
    let now = 0;
    vi.spyOn(performance, 'now').mockImplementation(() => now);
    const queue: FrameRequestCallback[] = [];
    let nextId = 0;
    vi.spyOn(window, 'requestAnimationFrame').mockImplementation((cb) => {
      queue.push(cb);
      return ++nextId;
    });
    vi.spyOn(window, 'cancelAnimationFrame').mockImplementation(() => {});

    renderTabs('/');
    const pill = document.querySelector('.felt-tab-pill') as HTMLElement;
    const copy = document.querySelector('.felt-tab-copy') as HTMLElement;
    fireEvent.click(screen.getByRole('link', { name: '내 AI' }));
    expect(queue.length).toBeGreaterThan(0);
    expect(pill.style.transform).toMatch(/^translate3d\(/);
    expect(pill.style.transform).not.toMatch(/scale\(1\.0, 1\.0\)/);

    const pillWidth = width * 0.24;
    let maxStretch = 1;
    let minSquash = 1;
    let frames = 0;
    const positions: number[] = [];
    const clips = new Set<string>();
    let coveredNewCenter = false;
    for (let i = 0; i < 240 && queue.length; i++) {
      now += 16;
      const cb = queue.shift();
      act(() => cb?.(now));
      const transform = pill.style.transform;
      const scale = /scale\(([\d.]+),\s*([\d.]+)\)/.exec(transform);
      const sx = scale ? Number(scale[1]) : 1;
      const sy = scale ? Number(scale[2]) : 1;
      if (scale) {
        maxStretch = Math.max(maxStretch, sx);
        minSquash = Math.min(minSquash, sy);
      }
      const xMatch = /translate3d\((-?[\d.]+)px/.exec(transform);
      const x = xMatch ? Number(xMatch[1]) : 0;
      positions.push(x);
      const clip = copy.style.clipPath;
      clips.add(clip);
      const inset = clipInset(clip);
      expect(inset).not.toBeNull();
      if (inset) {
        const origin = pill.style.transformOrigin;
        const baseLeft =
          origin === 'left center'
            ? x
            : origin === 'right center'
              ? x + pillWidth - pillWidth * sx
              : x + pillWidth / 2 - (pillWidth * sx) / 2;
        const baseTop = height * 0.16 + (height * 0.68) / 2 - (height * 0.68 * sy) / 2;
        expect(inset.left).toBeCloseTo(baseLeft, 1);
        expect(inset.right).toBeCloseTo(width - (baseLeft + pillWidth * sx), 1);
        expect(inset.top).toBeCloseTo(baseTop, 1);
        expect(inset.bottom).toBeCloseTo(height - (baseTop + height * 0.68 * sy), 1);
        const newCenter = width * (1.5 / 3);
        if (inset.left <= newCenter && width - inset.right >= newCenter) coveredNewCenter = true;
      }
      frames++;
    }
    expect(frames).toBeGreaterThan(4);
    expect(maxStretch).toBeGreaterThanOrEqual(1.05);
    expect(maxStretch).toBeLessThanOrEqual(1.3);
    expect(minSquash).toBeLessThan(1);
    expect(minSquash).toBeGreaterThanOrEqual(0.9);
    expect(coveredNewCenter).toBe(true);
    expect(clips.size).toBeGreaterThan(4);
    expect(positions.length).toBeGreaterThan(4);
    const finalCentered = (positions.at(-1) ?? 0) + pillWidth / 2;
    expect(Math.abs(finalCentered - width * (1.5 / 3))).toBeLessThan(0.01);
    expect(pill.style.transform).not.toMatch(/scale\(/);
    expect(pill).toHaveAttribute('data-index', '1');
    const finalInset = clipInset(copy.style.clipPath);
    expect(finalInset?.left).toBeCloseTo(width * (1.5 / 3) - pillWidth / 2, 1);
  });

  it('lays out the pill and its clip synchronously before the first spring callback on a fresh mount', () => {
    const width = 358;
    const height = 68;
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (
      this: HTMLElement,
    ) {
      const w = this.classList.contains('felt-tab-pill') ? width * 0.24 : width;
      return {
        x: 0,
        y: 0,
        top: 0,
        left: 0,
        right: w,
        bottom: height,
        width: w,
        height,
        toJSON: () => ({}),
      } as DOMRect;
    });
    const queue: FrameRequestCallback[] = [];
    let nextId = 0;
    vi.spyOn(window, 'requestAnimationFrame').mockImplementation((cb) => {
      queue.push(cb);
      return ++nextId;
    });
    vi.spyOn(window, 'cancelAnimationFrame').mockImplementation(() => {});

    const first = renderTabs('/');
    const startPill = first.container.querySelector('.felt-tab-pill') as HTMLElement;
    const startX = Number(/translate3d\((-?[\d.]+)px/.exec(startPill.style.transform)?.[1]);
    expect(Number.isFinite(startX)).toBe(true);
    first.unmount();

    // A route change mounts a new tab bar while the shared spring remembers the old position.
    const second = renderTabs('/settings/agents');
    const pill = second.container.querySelector('.felt-tab-pill') as HTMLElement;
    const copy = second.container.querySelector('.felt-tab-copy') as HTMLElement;
    expect(queue.length).toBeGreaterThan(0);
    const beforeCallback =
      /^translate3d\((-?[\d.]+)px, 0(?:px)?, 0(?:px)?\)(?: scale\([\d.]+(?:, [\d.]+)?\))?$/.exec(
        pill.style.transform,
      );
    expect(beforeCallback).not.toBeNull();
    const x0 = Number(beforeCallback?.[1]);
    const pillWidth = width * 0.24;
    const targetX = width * (1.5 / 3) - pillWidth / 2;
    expect(Math.abs(x0 - startX)).toBeLessThan(0.01);
    expect(Math.abs(x0 - targetX)).toBeGreaterThan(50);
    const sx0 = Number(/scale\(([\d.]+)/.exec(pill.style.transform)?.[1] ?? 1);
    const inset0 = clipInset(copy.style.clipPath);
    expect(inset0?.left).toBeCloseTo(x0, 1);
    expect(inset0?.right).toBeCloseTo(width - (x0 + pillWidth * sx0), 1);

    // The first spring callback moves the pill and clip together.
    const cb = queue.shift();
    if (!cb) throw new Error('missing first spring callback');
    act(() => cb(16));
    const x1 = Number(/translate3d\((-?[\d.]+)px/.exec(pill.style.transform)?.[1]);
    const sx1 = Number(/scale\(([\d.]+)(?:, ([\d.]+))?/.exec(pill.style.transform)?.[1] ?? 1);
    const sy1 = Number(/scale\(([\d.]+)(?:, ([\d.]+))?/.exec(pill.style.transform)?.[2] ?? 1);
    const inset1 = clipInset(copy.style.clipPath);
    expect(inset1?.left).toBeCloseTo(x1, 1);
    expect(inset1?.right).toBeCloseTo(width - (x1 + pillWidth * sx1), 1);
    const top1 = height * 0.16 + (height * 0.68) / 2 - (height * 0.68 * sy1) / 2;
    expect(inset1?.top).toBeCloseTo(top1, 1);
    expect(inset1?.bottom).toBeCloseTo(height - (top1 + height * 0.68 * sy1), 1);
  });

  it('jumps without springing and clips the cream copy under prefers-reduced-motion', () => {
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (
      this: HTMLElement,
    ) {
      const w = this.classList.contains('felt-tab-pill') ? 86 : 358;
      return {
        x: 0,
        y: 0,
        top: 0,
        left: 0,
        right: w,
        bottom: 68,
        width: w,
        height: 68,
        toJSON: () => ({}),
      } as DOMRect;
    });
    const raf = vi.spyOn(window, 'requestAnimationFrame');
    const original = window.matchMedia;
    window.matchMedia = vi.fn().mockReturnValue({
      matches: true,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    }) as unknown as typeof window.matchMedia;
    try {
      renderTabs('/');
      const pill = document.querySelector('.felt-tab-pill') as HTMLElement;
      const copy = document.querySelector('.felt-tab-copy') as HTMLElement;
      fireEvent.click(screen.getByRole('link', { name: '내 정보' }));
      expect(raf).not.toHaveBeenCalled();
      expect(pill.style.transform).toMatch(/^translate3d\(/);
      expect(pill.style.transform).not.toMatch(/scale\(/);
      const x = Number(/translate3d\((-?[\d.]+)px/.exec(pill.style.transform)?.[1] ?? NaN);
      const pillWidth = 358 * 0.24;
      expect(Math.abs(x + pillWidth / 2 - 358 * (2.5 / 3))).toBeLessThan(0.01);
      const inset = clipInset(copy.style.clipPath);
      expect(inset?.left).toBeCloseTo(x, 1);
      expect(inset?.right).toBeCloseTo(358 - (x + pillWidth), 1);
      expect(webCss).toMatch(
        /prefers-reduced-motion:\s*reduce[\s\S]*?\.felt-tab-pill\s*\{[\s\S]*?transition:\s*none/,
      );
    } finally {
      window.matchMedia = original;
    }
  });

  it('hides the bottom tab bar inside chat rooms so the input bar sits at the bottom', async () => {
    renderAt('/rooms/r_classmates');
    await screen.findByRole('heading', { name: '대학 동기' });
    expect(screen.queryByRole('navigation', { name: '주 메뉴' })).not.toBeInTheDocument();
    expect(screen.queryByRole('link', { name: '내 AI' })).not.toBeInTheDocument();
    expect(screen.getByRole('textbox')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '채팅방 메뉴' })).toBeInTheDocument();
  });
});
