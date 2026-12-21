import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { useState } from 'react';
import { createMemoryRouter, Link, RouterProvider } from 'react-router';
import { describe, expect, it } from 'vitest';
import { BackLink } from '../components/BackLink';
import { NotFoundPage, RootLayout } from '../pages/RootLayout';
import { fromState, useCloseOnBack } from './navigation';

function Parent() {
  return (
    <main>
      <h1>목록</h1>
      <Link to="/child" state={fromState('/')}>
        들어가기
      </Link>
    </main>
  );
}

function Child() {
  return (
    <main>
      <BackLink to="/" label="목록으로" />
      <h1>상세</h1>
    </main>
  );
}

function setup(initialEntries: string[]) {
  const router = createMemoryRouter(
    [
      {
        element: <RootLayout />,
        children: [
          { path: '/', element: <Parent /> },
          { path: '/child', element: <Child /> },
          { path: '*', element: <NotFoundPage /> },
        ],
      },
    ],
    { initialEntries },
  );
  render(<RouterProvider router={router} />);
  return router;
}

describe('BackLink', () => {
  it('steps back through history when the page was opened in the app', async () => {
    const router = setup(['/']);
    fireEvent.click(screen.getByRole('link', { name: '들어가기' }));
    await screen.findByRole('heading', { name: '상세' });
    fireEvent.click(screen.getByRole('link', { name: '목록으로' }));
    await screen.findByRole('heading', { name: '목록' });
    // Went back rather than stacking another "/" entry, so system back cannot loop.
    expect(router.state.historyAction).toBe('POP');
  });

  it('replaces the entry with the parent when the page was opened directly', async () => {
    const router = setup(['/child']);
    fireEvent.click(await screen.findByRole('link', { name: '목록으로' }));
    await screen.findByRole('heading', { name: '목록' });
    expect(router.state.historyAction).toBe('REPLACE');
  });

  it('moves focus to the new page heading after navigation', async () => {
    setup(['/']);
    fireEvent.click(screen.getByRole('link', { name: '들어가기' }));
    await waitFor(() => expect(screen.getByRole('heading', { name: '상세' })).toHaveFocus());
  });
});

it('shows a recoverable not-found page for unknown paths', async () => {
  setup(['/nope']);
  expect(await screen.findByRole('heading', { name: '페이지를 찾을 수 없어요' })).toBeVisible();
  expect(screen.getByRole('link', { name: '처음 화면으로' })).toHaveAttribute('href', '/');
});

function Overlay() {
  const [open, setOpen] = useState(true);
  return open ? <Sheet onClose={() => setOpen(false)} /> : <p>닫힘</p>;
}
function Sheet({ onClose }: { onClose: () => void }) {
  useCloseOnBack(onClose);
  return <p>열림</p>;
}

it('closes an overlay on system back instead of leaving the page', async () => {
  const before = window.history.length;
  render(<Overlay />);
  expect(window.history.length).toBe(before + 1);
  await act(async () => {
    window.history.back();
    await new Promise((resolve) => window.addEventListener('popstate', resolve, { once: true }));
  });
  expect(screen.getByText('닫힘')).toBeInTheDocument();
});
