import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { createMemoryRouter, RouterProvider } from 'react-router';
import { createMockRoomApi, RoomApiProvider } from '../api';
import { chatRoutes } from '../router';
import { mockApi } from '../test/fetch-mock';

const disconnected = {
  id: 'u_minji',
  displayName: '민지',
  email: null,
  aiGate: { connected: false, activeGrantCount: 0 },
};

it('routes an unconnected invite-code entry to /invite/:code without joining immediately', async () => {
  mockApi({ 'GET /auth/me': () => ({ status: 200, body: disconnected }) });
  const api = createMockRoomApi();
  const join = vi.spyOn(api, 'joinRoom');
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const router = createMemoryRouter(
    [...chatRoutes, { path: '/invite/:code', element: <p>초대 화면</p> }],
    { initialEntries: ['/'] },
  );
  render(
    <RoomApiProvider api={api}>
      <QueryClientProvider client={queryClient}>
        <RouterProvider router={router} />
      </QueryClientProvider>
    </RoomApiProvider>,
  );
  expect(await screen.findByRole('link', { name: /대학 동기/ })).toBeInTheDocument();
  expect(await screen.findByText('AI 연결이 끊겨 지금은 읽기만 할 수 있어요.')).toBeVisible();
  const joinButton = screen.getByRole('button', { name: '초대 코드로 참여' });
  expect(joinButton).toBeEnabled();
  fireEvent.click(joinButton);
  fireEvent.change(screen.getByLabelText('초대 코드'), { target: { value: 'INVITE CODE/1' } });
  fireEvent.click(screen.getByRole('button', { name: '참여하기' }));
  await waitFor(() => expect(router.state.location.pathname).toBe('/invite/INVITE%20CODE%2F1'));
  expect(await screen.findByText('초대 화면')).toBeVisible();
  expect(join).not.toHaveBeenCalled();
});
