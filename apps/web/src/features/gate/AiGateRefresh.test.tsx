import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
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

describe('account gate live refresh (spec 046 US1.6)', () => {
  it('re-reads me and connections on ai.connection.changed, focus and socket reconnect, and closes writes on failure', async () => {
    const server = FakeChatServer.withRooms();
    env.server = server;
    env.user = users.a.id;
    let connected = false;
    let fail = false;
    const fetch = server.stubFetch(() => env.user, {
      'GET /auth/me': () => {
        if (fail) return { status: 503 };
        return {
          status: 200,
          body: {
            id: users.a.id,
            displayName: '가온',
            email: null,
            aiGate: { connected, activeGrantCount: connected ? 1 : 0 },
          },
        };
      },
      'GET /agent-connections': () => ({ status: 200, body: [] }),
    });
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const router = createMemoryRouter(appRoutes, { initialEntries: ['/'] });
    render(
      <QueryClientProvider client={queryClient}>
        <RouterProvider router={router} />
      </QueryClientProvider>,
    );
    expect(await screen.findByRole('link', { name: /같이 쓰는 방/ })).toBeInTheDocument();
    expect(screen.getByText('AI 연결이 끊겨 지금은 읽기만 할 수 있어요.')).toBeVisible();
    const socket = server.socketsOf(users.a.id)[0] as FakeSocket;
    await waitFor(() => expect(socket.joined.size).toBe(2));
    const calls = (path: string) =>
      fetch.mock.calls.filter(([url]) => new URL(String(url)).pathname === path).length;
    const initialMe = calls('/auth/me');
    const initialConnections = calls('/agent-connections');
    expect(initialConnections).toBeGreaterThan(0);

    connected = true;
    act(() => {
      socket.emitServer('ai.connection.changed', {
        aiGate: { connected: true, activeGrantCount: 1 },
        changedAt: new Date().toISOString(),
      });
    });
    await waitFor(() =>
      expect(
        screen.queryByText('AI 연결이 끊겨 지금은 읽기만 할 수 있어요.'),
      ).not.toBeInTheDocument(),
    );
    expect(calls('/auth/me')).toBeGreaterThan(initialMe);
    expect(calls('/agent-connections')).toBeGreaterThan(initialConnections);
    expect(screen.getByRole('button', { name: '방 만들기' })).toBeEnabled();

    fail = true;
    const beforeFocus = calls('/auth/me');
    fireEvent(window, new Event('focus'));
    await waitFor(() => expect(calls('/auth/me')).toBeGreaterThan(beforeFocus));
    expect(await screen.findByText('AI 연결이 끊겨 지금은 읽기만 할 수 있어요.')).toBeVisible();
    expect(screen.getByRole('button', { name: '방 만들기' })).toBeDisabled();

    fail = false;
    const beforeReconnect = calls('/auth/me');
    act(() => socket.drop());
    act(() => socket.restore());
    await waitFor(() => expect(calls('/auth/me')).toBeGreaterThan(beforeReconnect));
    await waitFor(() =>
      expect(
        screen.queryByText('AI 연결이 끊겨 지금은 읽기만 할 수 있어요.'),
      ).not.toBeInTheDocument(),
    );
  });
});

it('keeps the authenticated socket subscription on connection screens without RoomLayout', async () => {
  const server = FakeChatServer.withRooms();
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
    'GET /rooms': () => ({ status: 200, body: [] }),
  });
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const router = createMemoryRouter(appRoutes, {
    initialEntries: ['/settings/agents/connect'],
  });
  const view = render(
    <QueryClientProvider client={queryClient}>
      <RouterProvider router={router} />
    </QueryClientProvider>,
  );
  expect(await screen.findByText('내 AI를 연결하면 방을 만들고 대화할 수 있어요.')).toBeVisible();
  await waitFor(() => expect(server.sockets.size).toBe(1));
  const socket = server.socketsOf(users.a.id)[0] as FakeSocket;
  await waitFor(() => expect(socket.connected).toBe(true));
  const meCalls = () =>
    fetch.mock.calls.filter(([url]) => new URL(String(url)).pathname === '/auth/me').length;
  const before = meCalls();
  connected = true;
  act(() => {
    socket.emitServer('ai.connection.changed', {
      aiGate: { connected: true, activeGrantCount: 1 },
      changedAt: new Date().toISOString(),
    });
  });
  await waitFor(() => expect(meCalls()).toBeGreaterThan(before));
  view.unmount();
  expect(server.sockets.size).toBe(0);
  cleanup();
});
