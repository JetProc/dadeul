import { fireEvent, screen, within } from '@testing-library/react';
import { applyAppStyles, buildAppCss, removeAppStyles } from '../test/app-styles';
import { renderAt } from '../test/render';
import { approvalOf, heldOf, questionOf, reviewServer } from '../test/review-server';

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

it('grows every text with the browser text size (US4.2)', async () => {
  const rest = { items: [questionOf({ message_id: 'q2', text: '둘째' })], has_more: false };
  const server = reviewServer(
    { inbox: { items: [questionOf(), ...rest.items], has_more: false }, held: { r1: [heldOf()] } },
    {
      'POST /ai-inbox/q1/dismiss': () => {
        server.state.inbox = rest;
        return { status: 204 };
      },
    },
  );
  renderAt('/settings/agents/review');
  const list = await screen.findByRole('list', { name: '맡길 질문' });
  fireEvent.click(within(list).getByRole('button', { name: /^목록에서 치우기.*토요일/ }));
  await screen.findByText(/목록에서 치웠어요/);
  await screen.findByRole('list', { name: '확인할 것' });
  const page = screen.getByRole('main').parentElement as HTMLElement;
  await applyAppStyles(page);

  const texts = [...page.querySelectorAll<HTMLElement>('header *, main *')].filter((e) =>
    [...e.childNodes].some((n) => n.nodeType === 3 && n.textContent?.trim()),
  );
  const sizes = () => texts.map((e) => Number.parseFloat(getComputedStyle(e).fontSize));
  const before = sizes();
  document.documentElement.style.fontSize = '32px';
  try {
    const after = sizes();
    const fixed = texts.filter((_, i) => after[i] !== (before[i] ?? 0) * 2);
    expect(fixed.map((e) => e.textContent)).toEqual([]);
  } finally {
    document.documentElement.style.fontSize = '';
  }
});

it('grows the edit field with the browser text size, never below 16px (US4.2)', async () => {
  reviewServer({ held: { r1: [heldOf()] } });
  renderAt('/settings/agents/review');
  fireEvent.click(await screen.findByRole('button', { name: '수정' }));
  const field = screen.getByRole('textbox', { name: '보낼 글' });
  const page = screen.getByRole('main').parentElement as HTMLElement;
  await applyAppStyles(page);
  expect(getComputedStyle(field).fontSize).toMatch(/^(16px|max\(16px, 1rem\))$/);
  const css = (await buildAppCss(page)).replace(/\s+/g, ' ');
  // iOS zooms the page when a focused field is smaller than 16px.
  expect(css).toMatch(/\.inbox-screen textarea \{ font-size: max\(16px, 1rem\);/);
});

it('scrolls a button into view only for a Tab pressed on this page (US4.1)', async () => {
  const scrolled: [Element, unknown][] = [];
  const original = Element.prototype.scrollIntoView;
  Element.prototype.scrollIntoView = function (options) {
    scrolled.push([this, options]);
  };
  const tabTo = (target: HTMLElement, init = {}) => {
    fireEvent.keyDown(document.activeElement ?? document.body, { key: 'Tab', ...init });
    target.focus();
    fireEvent.keyUp(target, { key: 'Tab', ...init });
  };
  try {
    reviewServer({ held: { r1: [heldOf()] } });
    renderAt('/settings/agents/review');
    const edit = await screen.findByRole('button', { name: '수정' });
    const approve = screen.getByRole('button', { name: '승인' });

    // Firefox leaves a partly visible button under the bottom tabs unless it is asked.
    tabTo(edit);
    tabTo(approve, { shiftKey: true });
    const shown = [
      [edit, { block: 'nearest' }],
      [approve, { block: 'nearest' }],
    ];
    expect(scrolled).toEqual(shown);

    // Back from another browser tab: the focus event repeats, and Ctrl+Tab ends here with the
    // release of a Tab pressed elsewhere. The owner may have scrolled away, so stay there.
    fireEvent.focusIn(approve);
    fireEvent.keyUp(approve, { key: 'Tab', ctrlKey: true });
    fireEvent.keyUp(approve, { key: 'Control' });
    fireEvent.keyUp(approve, { key: 'Tab' });
    tabTo(approve, { ctrlKey: true });
    // A press by pointer, or focus moved by code.
    edit.focus();
    fireEvent.click(edit);
    expect(screen.getByRole('textbox', { name: '보낼 글' })).toHaveFocus();
    expect(scrolled).toEqual(shown);
  } finally {
    Element.prototype.scrollIntoView = original;
  }
});

it('limits a long question to three lines only where they hold enough text (US4.2)', async () => {
  reviewServer({ inbox: { items: [questionOf()], has_more: false } });
  renderAt('/settings/agents/review');
  const text = await screen.findByText('토요일 저녁에 시간 돼?');
  const box = text.parentElement as HTMLElement;
  const css = (await buildAppCss(box)).replace(/\s+/g, ' ');
  // The width is in rem: larger text, or a 320px screen, shows the whole question.
  expect(box).toHaveClass('@container');
  expect(css).toMatch(/@container \(width >= 17rem\) \{[^}]*-webkit-line-clamp: 3/);
  expect(text.className).not.toMatch(/(^|\s)(line-clamp|truncate)/);
});

it('stacks the decision buttons when enlarged labels do not fit side by side (US4.2)', async () => {
  reviewServer({ held: { r1: [heldOf()] }, approvals: [approvalOf()] });
  renderAt('/settings/agents/review');
  const stacks = async (name: string) => {
    const row = (await screen.findByRole('button', { name })).parentElement as HTMLElement;
    const css = await buildAppCss(row);
    expect(css, name).toMatch(/grid-template-columns: repeat\(auto-fit,\s*minmax\([^;]*[\d.]+rem/);
  };
  await stacks('승인');
  await stacks('허용');
  fireEvent.click(screen.getByRole('button', { name: '수정' }));
  await stacks('고쳐서 보내기');
});
