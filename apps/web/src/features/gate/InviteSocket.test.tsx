import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, render, screen, waitFor } from '@testing-library/react';
import { createMemoryRouter, RouterProvider } from 'react-router';
import { appRoutes } from '../../router';
import type { FakeSocket } from '../../test/chat-socket';
import { FakeChatServer, users } from '../../test/chat-socket';

const env = vi.hoisted(() => ({
  server: null as FakeChatServer | null,
  user: null as string | null,
}));

vi.mock('socket.io-client', () => ({
  io: () => env.server?.socket(env.user ?? 'nobody').asSocket,
}));

function renderInvite(path: string) {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const router = createMemoryRouter(appRoutes, { initialEntries: [path] });
  const view = render(
    <QueryClientProvider client={queryClient}>
      <RouterProvider router={router} />
    </QueryClientProvider>,
  );
  return { ...view, router };
}

describe('InvitePage authenticated shared socket (review fix)', () => {
  it('updates the preview immediately when another device completes the connection', async () => {
    const server = new FakeChatServer();
    env.server = server;
    env.user = users.a.id;
    let connected = false;
    const fetch = server.stubFetch(() => env.user, {
      'GET /auth/me': () => ({
        status: 200,
        body: {
          id: users.a.id,
          displayName: '가온',
          email: null,
          aiGate: { connected, activeGrantCount: connected ? 1 : 0 },
        },
      }),
      'POST /invite/intents': () => ({ status: 202, body: { status: 'received' } }),
      'POST /invite/intents/resolve': () => ({
        status: 200,
        body: {
          status: 'ready',
          room_name: '초대 방',
          expires_at: new Date(Date.now() + 1_800_000).toISOString(),
        },
      }),
    });
    const { unmount } = renderInvite('/invite/INVITE-1');
    expect(await screen.findByText('방에 참여하려면 먼저 내 AI를 연결해야 해요')).toBeVisible();
    await waitFor(() => expect(server.sockets.size).toBe(1));
    const socket = server.socketsOf(users.a.id)[0] as FakeSocket;
    await waitFor(() => expect(socket.connected).toBe(true));
    const resolveCalls = () =>
      fetch.mock.calls.filter(([url]) => String(url).endsWith('/invite/intents/resolve')).length;
    expect(resolveCalls()).toBe(0);

    connected = true;
    act(() => {
      socket.emitServer('ai.connection.changed', {
        aiGate: { connected: true, activeGrantCount: 1 },
        changedAt: new Date().toISOString(),
      });
    });
    expect(await screen.findByRole('heading', { name: '초대 방' })).toBeVisible();
    expect(resolveCalls()).toBeGreaterThan(0);
    unmount();
    expect(server.sockets.size).toBe(0);
  });

  it('does not open a socket for a signed-out invite visitor', async () => {
    const server = new FakeChatServer();
    env.server = server;
    env.user = null;
    server.stubFetch(() => env.user, {
      'POST /invite/intents': () => ({ status: 202, body: { status: 'received' } }),
    });
    const { unmount } = renderInvite('/invite/INVITE-2');
    expect(await screen.findByRole('link', { name: '로그인하기' })).toBeVisible();
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(server.sockets.size).toBe(0);
    unmount();
  });
});
