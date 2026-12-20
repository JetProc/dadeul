import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { createMemoryRouter, RouterProvider } from 'react-router';
import { appRoutes } from '../router';
import type { FakeSocket } from '../test/chat-socket';
import { FakeChatServer, users } from '../test/chat-socket';

const env = vi.hoisted(() => ({
  server: null as FakeChatServer | null,
  user: null as string | null,
}));

vi.mock('socket.io-client', () => ({
  io: () => env.server?.socket(env.user ?? 'nobody').asSocket,
}));

describe('onboarding invite-code regression (actual appRoutes, review fix)', () => {
  it('takes a 0-room unconnected user from onboarding code entry through connection back to the preview', async () => {
    const server = new FakeChatServer();
    env.server = server;
    env.user = users.a.id;
    let connected = false;
    let intentPosts = 0;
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
      'GET /agent-connections': () => ({ status: 200, body: [] }),
      'GET /pair/options': () => ({
        status: 200,
        body: {
          assistants: [],
          mcp_url: 'https://dadeul.app/mcp',
          connect_url: 'https://dadeul.app/connect.md',
        },
      }),
      'GET /pair/links/current': () => ({ status: 200, body: null }),
      'POST /invite/intents': () => {
        intentPosts += 1;
        return { status: 202, body: { status: 'received' } };
      },
      'POST /invite/intents/resolve': () => ({
        status: 200,
        body: {
          status: 'ready',
          room_name: '초대 방',
          expires_at: new Date(Date.now() + 1_800_000).toISOString(),
        },
      }),
    });
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const router = createMemoryRouter(appRoutes, {
      initialEntries: ['/settings/agents/connect'],
    });
    render(
      <QueryClientProvider client={queryClient}>
        <RouterProvider router={router} />
      </QueryClientProvider>,
    );
    const input = await screen.findByLabelText('초대 코드');
    fireEvent.change(input, { target: { value: 'INVITE-42' } });
    fireEvent.click(screen.getByRole('button', { name: '초대 코드로 참여' }));
    await waitFor(() => expect(router.state.location.pathname).toBe('/invite/INVITE-42'));
    expect(await screen.findByRole('heading', { name: '초대받은 방에 참여하기' })).toBeVisible();
    const connect = await screen.findByRole('link', { name: '내 AI 연결하기' });
    expect(intentPosts).toBe(1);
    fireEvent.click(connect);
    await waitFor(() => expect(router.state.location.pathname).toBe('/settings/agents/connect'));
    expect(new URLSearchParams(router.state.location.search).get('next')).toBe(
      '/invite/INVITE-42?resume=1',
    );
    await waitFor(() =>
      expect(server.socketsOf(users.a.id).some((socket) => socket.connected)).toBe(true),
    );
    const socket = server.socketsOf(users.a.id).find((s) => s.connected) as FakeSocket;
    connected = true;
    act(() => {
      socket.emitServer('ai.connection.changed', {
        aiGate: { connected: true, activeGrantCount: 1 },
        changedAt: new Date().toISOString(),
      });
    });
    await waitFor(() => expect(router.state.location.pathname).toBe('/invite/INVITE-42'));
    expect(new URLSearchParams(router.state.location.search).get('resume')).toBe('1');
    expect(await screen.findByRole('heading', { name: '초대 방' })).toBeVisible();
    expect(intentPosts).toBe(1);
    expect(fetch.mock.calls.some(([url]) => String(url).endsWith('/rooms/join'))).toBe(false);
  });
});
