import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MyMessageRow } from '../components/MessageRow';
import {
  applyAppStyles,
  buildAppCss,
  contrast,
  removeAppStyles,
  themeColor,
} from '../test/app-styles';
import { renderAt } from '../test/render-chat';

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
