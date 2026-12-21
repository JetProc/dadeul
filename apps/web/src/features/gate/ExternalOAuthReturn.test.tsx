import { JOIN_MESSAGES } from '@dadeul/room-protocol';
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

function renderOnboarding(path: string) {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const router = createMemoryRouter(appRoutes, { initialEntries: [path] });
  render(
    <QueryClientProvider client={queryClient}>
      <RouterProvider router={router} />
    </QueryClientProvider>,
  );
  return router;
}

describe('original onboarding tab after external OAuth completes (review fix)', () => {
  it('returns to the validated invite next on ai.connection.changed and shows the onboarding guidance', async () => {
    const server = FakeChatServer.withRooms();
    env.server = server;
    env.user = users.a.id;
    let connected = false;
    let intentPosts = 0;
    server.stubFetch(() => env.user, {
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
    const next = '/invite/CODE?resume=1';
    const router = renderOnboarding(`/settings/agents/connect?next=${encodeURIComponent(next)}`);
    expect(
      await screen.findByText(/연결이 완료되면 이 탭이 초대한 방으로 자동으로 돌아가요/),
    ).toBeVisible();
    expect(screen.getByRole('link', { name: JOIN_MESSAGES.advanced_direct })).toHaveAttribute(
      'href',
      'https://claude.ai/plugins',
    );
    expect(screen.getByRole('button', { name: JOIN_MESSAGES.bring_ai })).toBeVisible();
    await waitFor(() => expect(server.sockets.size).toBe(1));
    const socket = server.socketsOf(users.a.id)[0] as FakeSocket;
    await waitFor(() => expect(socket.connected).toBe(true));
    connected = true;
    act(() => {
      socket.emitServer('ai.connection.changed', {
        aiGate: { connected: true, activeGrantCount: 1 },
        changedAt: new Date().toISOString(),
      });
    });
    await waitFor(() => expect(router.state.location.pathname).toBe('/invite/CODE'));
    expect(new URLSearchParams(router.state.location.search).get('resume')).toBe('1');
    expect(await screen.findByRole('heading', { name: '초대 방' })).toBeVisible();
    expect(intentPosts).toBe(0);
  });

  it('ignores a cross-origin next when external OAuth completes', async () => {
    const server = FakeChatServer.withRooms();
    env.server = server;
    env.user = users.a.id;
    let connected = false;
    server.stubFetch(() => env.user, {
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
    });
    const router = renderOnboarding(
      `/settings/agents/connect?next=${encodeURIComponent('https://evil.example/steal')}`,
    );
    expect(await screen.findByRole('heading', { name: '내 AI 연결' })).toBeVisible();
    await waitFor(() => expect(server.sockets.size).toBe(1));
    const socket = server.socketsOf(users.a.id)[0] as FakeSocket;
    await waitFor(() => expect(socket.connected).toBe(true));
    connected = true;
    act(() => {
      socket.emitServer('ai.connection.changed', {
        aiGate: { connected: true, activeGrantCount: 1 },
        changedAt: new Date().toISOString(),
      });
    });
    await new Promise((resolve) => setTimeout(resolve, 30));
    expect(router.state.location.pathname).toBe('/settings/agents/connect');
  });
});
