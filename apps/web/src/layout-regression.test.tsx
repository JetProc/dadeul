import { fireEvent, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { applyAppStyles, removeAppStyles } from './test/app-styles';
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
      'pb-[max(env(safe-area-inset-bottom),10px)]',
    );
  });

  it('keeps the room menu absolutely positioned below its trigger', async () => {
    renderAt('/rooms/r_classmates');
    await screen.findByRole('heading', { name: '대학 동기' });
    fireEvent.click(screen.getByRole('button', { name: '채팅방 메뉴' }));
    const menu = screen.getByRole('menu', { name: '채팅방 메뉴' });
    expect(menu).toHaveClass('absolute', 'felt-menu');
    await applyAppStyles(menu);
    expect(getComputedStyle(menu).position).toBe('absolute');
  });

  it('keeps the participant list absolutely positioned from the summary', async () => {
    renderAt('/rooms/r_classmates');
    await screen.findByRole('heading', { name: '대학 동기' });
    const details = screen.getByRole('heading', { name: '대학 동기' }).closest('details');
    fireEvent.click(details?.querySelector('summary') as HTMLElement);
    const panel = screen.getByText('참가자').closest('.room-members-panel') as HTMLElement;
    expect(panel).toHaveClass('absolute', 'room-members-panel');
    await applyAppStyles(panel);
    expect(getComputedStyle(panel).position).toBe('absolute');
  });
});
