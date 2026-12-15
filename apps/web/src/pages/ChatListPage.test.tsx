import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen } from '@testing-library/react';
import { createMemoryRouter, RouterProvider } from 'react-router';
import { routes } from '../router';

function renderAt(path: string) {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const router = createMemoryRouter(routes, { initialEntries: [path] });
  render(
    <QueryClientProvider client={queryClient}>
      <RouterProvider router={router} />
    </QueryClientProvider>,
  );
}

describe('ChatListPage', () => {
  it('shows the chat list header and an empty state', async () => {
    renderAt('/');
    expect(screen.getByRole('heading', { name: '채팅' })).toBeInTheDocument();
    expect(await screen.findByText('아직 채팅방이 없어요')).toBeInTheDocument();
  });
});
