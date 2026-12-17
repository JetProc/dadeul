import { render, screen } from '@testing-library/react';
import { vi } from 'vitest';
import { Moin } from './Moin';

it('keeps the first ink frame when the user requests reduced motion', () => {
  vi.stubGlobal('matchMedia', () => ({
    matches: true,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
  }));
  const schedule = vi.spyOn(window, 'requestAnimationFrame');
  try {
    const view = render(<Moin />);
    const button = screen.getByRole('button', { name: '모인 톡 건드리기' });
    button.click();
    expect(button.querySelector('.moin-body path')).toHaveAttribute('fill', '#FFF5E7');
    expect(button.querySelector('feDisplacementMap')).toHaveAttribute('scale', '2');
    expect(button.querySelector('feTurbulence')).toHaveAttribute('seed', '3');
    expect(schedule).not.toHaveBeenCalled();
    view.unmount();
  } finally {
    schedule.mockRestore();
    vi.unstubAllGlobals();
  }
});
