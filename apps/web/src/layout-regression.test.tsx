import { fireEvent, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { removeAppStyles } from './test/app-styles';
import { renderAt } from './test/render-chat';

afterEach(removeAppStyles);

describe('overlay and sticky layout regressions (verify-167 r2 #1, #2)', () => {
  it('keeps the room header and composer clear of the WebView safe areas', async () => {
    const { container } = renderAt('/rooms/r_classmates');
    await screen.findByRole('heading', { name: '대학 동기' });
    expect(container.querySelector('.room-header')).toHaveClass(
      'pt-[max(env(safe-area-inset-top),4px)]',
    );
    expect(container.querySelector('.room-composer')).toHaveClass(
      'pb-[max(env(safe-area-inset-bottom),8px)]',
    );
  });

  it('renders the room menu outside the scrolling layout', async () => {
    renderAt('/rooms/r_classmates');
    await screen.findByRole('heading', { name: '대학 동기' });
    fireEvent.pointerDown(screen.getByRole('button', { name: '채팅방 메뉴' }), {
      button: 0,
      ctrlKey: false,
    });
    const menu = screen.getByRole('menu', { name: '채팅방 메뉴' });
    expect(menu).toHaveClass('felt-menu');
    expect(menu.closest('[data-radix-popper-content-wrapper]')).toHaveStyle({ position: 'fixed' });
  });

  it('opens the participant list as a sheet instead of an inline popover', async () => {
    renderAt('/rooms/r_classmates');
    await screen.findByRole('heading', { name: '대학 동기' });
    fireEvent.click(screen.getByRole('button', { name: /참가자 목록 열기/ }));
    const sheet = await screen.findByRole('dialog', { name: '참가자' });
    expect(sheet).toHaveClass('action-sheet');
  });
});
