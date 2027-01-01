import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MyMessageRow } from '../components/MessageRow';
import {
  applyAppStyles,
  buildAppCss,
  contrast,
  removeAppStyles,
  themeColor,
} from '../test/app-styles';
import { renderAt as renderApp } from '../test/render';
import { renderAt } from '../test/render-chat';
import { questionOf, reviewServer } from '../test/review-server';

// Regressions for the T025 accessibility check of spec 009 FR-005.
afterEach(removeAppStyles);

describe('text contrast on brand colors (WCAG AA 4.5:1)', () => {
  it('my message bubble keeps the brand background with white text at 4.5:1 or more', async () => {
    render(
      <MyMessageRow
        message={{ kind: 'text', id: 'm1', senderId: 'me', text: '내 글', sentAt: '' }}
      />,
    );
    const bubble = screen.getByText('내 글').closest('p') as HTMLElement;
    await applyAppStyles(bubble);
    const { color, backgroundColor } = getComputedStyle(bubble);
    expect(color).toMatch(/^rgb\(/);
    expect(backgroundColor).toMatch(/^rgb\(/);
    expect(backgroundColor).toBe('rgb(181, 36, 98)');
    expect(color).toBe('rgb(255, 255, 255)');
    expect(contrast(color, backgroundColor)).toBeGreaterThanOrEqual(4.5);
  });

  it('the room member initial is 4.5:1 or more on its avatar', async () => {
    renderAt('/');
    const link = await screen.findByRole('link', { name: /대학 동기/ });
    const avatar = link.querySelector('.felt-person-avatar') as HTMLElement;
    await applyAppStyles(avatar);
    const { color, backgroundColor } = getComputedStyle(avatar);
    expect(contrast(color, backgroundColor)).toBeGreaterThanOrEqual(4.5);
  });
});

describe('room list keyboard focus', () => {
  it('draws a visible outline (3:1 or more) on a focused room link', async () => {
    renderAt('/');
    const link = await screen.findByRole('link', { name: /대학 동기/ });
    const css = await buildAppCss(link);
    const rule = css.match(/focus-visible[^{]*\{[^}]*\}/g)?.join('\n') ?? '';
    expect(rule).toMatch(/outline-style:\s*var\(--tw-outline-style\)|outline-width:\s*2px/);
    expect(rule).not.toMatch(/outline-style:\s*none/);
    expect(link).toHaveClass('focus-visible:outline-brand-ink');
    expect(contrast(themeColor('brand-ink'), themeColor('bg'))).toBeGreaterThanOrEqual(3);
  });
});

describe('room screen landmarks and leave dialog', () => {
  it('puts the conversation and composer in a main landmark', async () => {
    renderAt('/rooms/r_classmates');
    await screen.findByRole('heading', { name: '대학 동기' });
    const main = screen.getByRole('main');
    expect(within(main).getByRole('log', { name: '메시지' })).toBeInTheDocument();
    expect(within(main).getByRole('textbox')).toBeInTheDocument();
  });

  it('is modal, takes focus, traps Tab and closes on Escape back to its trigger', async () => {
    renderAt('/rooms/r_classmates');
    await screen.findByRole('heading', { name: '대학 동기' });
    const menu = screen.getByRole('button', { name: '채팅방 메뉴' });
    fireEvent.pointerDown(menu, { button: 0, ctrlKey: false });
    const trigger = screen.getByRole('menuitem', { name: '나가기' });
    trigger.focus();
    fireEvent.click(trigger);
    const dialog = screen.getByRole('alertdialog');
    expect(dialog).toHaveAttribute('aria-modal', 'true');
    expect(dialog).toHaveAccessibleName(/이 방에서 나갈까요/);
    const [cancel, confirm] = within(dialog).getAllByRole('button');
    await waitFor(() => expect(cancel).toHaveFocus());

    fireEvent.keyDown(cancel as HTMLElement, { key: 'Tab', shiftKey: true });
    expect(confirm).toHaveFocus();
    fireEvent.keyDown(confirm as HTMLElement, { key: 'Tab' });
    expect(cancel).toHaveFocus();

    fireEvent.keyDown(cancel as HTMLElement, { key: 'Escape' });
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();
    await waitFor(() => expect(menu).toHaveFocus());
  });
});

describe('inbox questions (spec 063 US4.3, US4.4)', () => {
  const two = [
    questionOf({ text: '토요일 저녁에 시간 돼?' }),
    questionOf({ message_id: 'q2', room_name: '캠핑 친구들', text: '텐트 누가 가져와?' }),
  ];
  const controls = (root: HTMLElement) =>
    Array.from(root.querySelectorAll<HTMLElement>('a[href], button, [tabindex="0"]'));
  const questions = () => screen.findByRole('list', { name: '맡길 질문' });

  it('gives every control its own name and keeps Tab in reading order', async () => {
    reviewServer({ inbox: { items: two, has_more: false } });
    renderApp('/settings/agents/review');
    const names = controls(await questions()).map((c) => c.getAttribute('aria-label') ?? '');
    expect(names).toEqual(
      ['가족 모임, 토요일 저녁에 시간 돼?', '캠핑 친구들, 텐트 누가 가져와?'].flatMap((name) => [
        `내 AI에게 맡기기, ${name}`,
        `방에서 보기, ${name}`,
        `목록에서 치우기, ${name}`,
      ]),
    );
    for (const control of controls(await questions())) {
      expect(control.tabIndex).toBe(0);
      // The visible words start the name, so voice control can use them.
      expect(control.getAttribute('aria-label')).toMatch(new RegExp(`^${control.textContent}`));
      expect(control.className).toContain('focus-visible:outline-2');
    }
  });

  it('keeps every text at 4.5:1 or more', async () => {
    reviewServer({ inbox: { items: two, has_more: false } });
    renderApp('/settings/agents/review');
    const list = await questions();
    await applyAppStyles(list);
    const surface = themeColor('surface');
    for (const name of ['ink', 'sub-chip', 'brand-ink'])
      expect(contrast(themeColor(name), surface), name).toBeGreaterThanOrEqual(4.5);
    const give = within(list).getAllByRole('link', { name: /^내 AI에게/ })[0] as HTMLElement;
    const { color, backgroundColor } = getComputedStyle(give);
    expect(contrast(color, backgroundColor)).toBeGreaterThanOrEqual(4.5);
  });

  it('moves focus to the status when the focused question leaves, and says it once', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      const server = reviewServer({ inbox: { items: two, has_more: false } });
      renderApp('/settings/agents/review');
      const [first] = within(await questions()).getAllByRole('link', { name: /^방에서 보기/ });
      first?.focus();
      const spoken: string[] = [];
      const region = screen.getByRole('region', { name: '맡길 질문' });
      const status = within(region).getAllByRole('status')[0] as HTMLElement;
      const watch = new MutationObserver(() => spoken.push(status.textContent ?? ''));
      watch.observe(status, { childList: true, subtree: true, characterData: true });
      server.state.inbox = { items: two.slice(1), has_more: false };
      await act(() => vi.advanceTimersByTimeAsync(20_000));
      expect(status).toHaveFocus();
      expect(spoken).toEqual(['맡길 질문이 끝났어요. 더는 맡길 수 없어요.']);
      // It stays in place when focus moves on, so the next press is not shifted away.
      expect(status).not.toHaveClass('sr-only');
      within(region)
        .getByRole('link', { name: /^방에서 보기/ })
        .focus();
      expect(status).not.toHaveClass('sr-only');
      // No running countdown in any live region.
      expect(region.querySelectorAll('[aria-live], [role="timer"]')).toHaveLength(0);
      watch.disconnect();
    } finally {
      vi.useRealTimers();
    }
  });
});
