import { screen } from '@testing-library/react';
import { applyAppStyles, removeAppStyles } from '../test/app-styles';
import { renderAt } from '../test/render';
import { questionOf, reviewServer } from '../test/review-server';

// Spec 063 US4.1, US4.2. Real layout is measured in a browser (T025); this keeps the rules.
afterEach(removeAppStyles);

it('has 44px targets, wraps long text, and cuts nothing with a fixed size', async () => {
  const long = '가나다라마바사'.repeat(40);
  const items = (['available', 'handed_off', 'needs_review', 'answered'] as const).map((state) =>
    questionOf({ state, message_id: state, room_name: long, text: `${long} ${state}` }),
  );
  reviewServer({ inbox: { items, has_more: true } });
  renderAt('/settings/agents/review');
  await screen.findByRole('list', { name: '맡길 질문' });
  const section = screen.getByRole('region', { name: '맡길 질문' });
  const main = screen.getByRole('main');
  await applyAppStyles(main);

  // `calc(var(--spacing) * 12)` is 48px at the default root size and grows with the text size.
  const rem = (value: string) =>
    value.includes('* ') ? Number(value.match(/\* ([\d.]+)/)?.[1]) * 4 : Number.parseFloat(value);
  const targets = section.querySelectorAll<HTMLElement>('a, button');
  expect(targets.length).toBeGreaterThan(8);
  for (const target of targets)
    expect(
      rem(getComputedStyle(target).minHeight),
      target.textContent ?? '',
    ).toBeGreaterThanOrEqual(44);
  for (const element of section.querySelectorAll<HTMLElement>('*')) {
    const classes = element.getAttribute('class') ?? '';
    // Screen-reader-only text is the one intended fixed size.
    if (classes.includes('sr-only')) continue;
    expect(classes, classes).not.toMatch(/(^|\s)(h|w|max-h)-(\d|\[)/);
    expect(classes, classes).not.toMatch(/whitespace-nowrap/);
  }
  expect(getComputedStyle(main).paddingBottom).not.toBe('0px');
});

it('scrolls above the bottom tabs, which take their own space', async () => {
  const { readFileSync } = await import('node:fs');
  const css = readFileSync(`${import.meta.dirname}/../app-shell.css`, 'utf8');
  expect(css).toMatch(/\.settings-shell \{\s*@apply [^;]*\bh-full\b[^;]*\bflex-col\b/);
  expect(css).toMatch(/\.settings-shell > main \{\s*@apply min-h-0 flex-1 overflow-y-auto/);
  expect(css).toMatch(/\.settings-shell section,[^}]*overflow-wrap: anywhere/);
});
