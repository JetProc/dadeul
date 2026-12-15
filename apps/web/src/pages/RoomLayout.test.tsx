import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor } from '@testing-library/react';
import { createMemoryRouter, RouterProvider } from 'react-router';
import { appRoutes } from '../router';
import { FakeChatServer, users } from '../test/chat-socket';

const env = vi.hoisted(() => ({
  server: null as FakeChatServer | null,
  user: null as string | null,
  native: false,
  token: null as string | null,
  io: [] as { url: string; options: Record<string, unknown> }[],
}));

vi.mock('socket.io-client', () => ({
  io: (url: string, options: Record<string, unknown>) => {
    env.io.push({ url, options });
    return env.server?.socket(env.user ?? 'nobody').asSocket;
  },
}));

vi.mock('../lib/bridge', () => ({
  bridge: {
    get isNative() {
      return env.native;
    },
    call: async (method: string) =>
      method === 'secureStorage.get' ? { value: env.token } : undefined,
  },
}));

function renderApp(path: string) {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const router = createMemoryRouter(appRoutes, { initialEntries: [path] });
  render(
    <QueryClientProvider client={queryClient}>
      <RouterProvider router={router} />
    </QueryClientProvider>,
  );
  return { router, queryClient };
}

const roomCalls = (fetch: ReturnType<FakeChatServer['stubFetch']>) =>
  fetch.mock.calls.filter(([url]) => new URL(String(url)).pathname.startsWith('/rooms'));

beforeEach(() => {
  env.server = FakeChatServer.withRooms();
  env.user = null;
  env.native = false;
  env.token = null;
  env.io = [];
});

describe('RoomLayout session gate (US1.1)', () => {
  it('reads no rooms and opens no socket before sign-in, even from a direct room link', async () => {
    const fetch = env.server?.stubFetch(() => env.user) as ReturnType<FakeChatServer['stubFetch']>;
    const { router } = renderApp('/rooms/r_both');
    await waitFor(() => expect(router.state.location.pathname).toBe('/sign-in'));
    expect(router.state.location.search).toBe(`?next=${encodeURIComponent('/rooms/r_both')}`);
    expect(roomCalls(fetch)).toHaveLength(0);
    expect(env.io).toHaveLength(0);
  });

  it('waits for a display name', async () => {
    env.user = users.a.id;
    env.server?.names.set(users.a.id, null);
    const fetch = env.server?.stubFetch(() => env.user) as ReturnType<FakeChatServer['stubFetch']>;
    renderApp('/');
    expect(await screen.findByLabelText('친구들에게 보일 이름을 정해 주세요')).toBeInTheDocument();
    expect(roomCalls(fetch)).toHaveLength(0);
    expect(env.io).toHaveLength(0);
  });

  it('in a browser, uses the cookie for REST and the socket, and reads only my rooms', async () => {
    env.user = users.a.id;
    const fetch = env.server?.stubFetch(() => env.user) as ReturnType<FakeChatServer['stubFetch']>;
    renderApp('/');
    expect(await screen.findByRole('link', { name: /같이 쓰는 방/ })).toBeInTheDocument();
    expect(screen.queryByText('나래 혼자')).not.toBeInTheDocument();
    const [, init] = roomCalls(fetch)[0] ?? [];
    expect(init).toMatchObject({ credentials: 'include' });
    expect(init?.headers).not.toHaveProperty('Authorization');
    expect(env.io).toHaveLength(1);
    expect(env.io[0]?.options).toMatchObject({ withCredentials: true, autoConnect: false });
    await waitFor(() => expect(env.server?.socketsOf(users.a.id)[0]?.connected).toBe(true));
  });

  it('in the native shell, sends the stored token as a bearer and as the socket auth token', async () => {
    env.native = true;
    env.token = 'synthetic-token';
    env.user = users.a.id;
    const fetch = env.server?.stubFetch(() => env.user) as ReturnType<FakeChatServer['stubFetch']>;
    renderApp('/');
    expect(await screen.findByRole('link', { name: /같이 쓰는 방/ })).toBeInTheDocument();
    const [, init] = roomCalls(fetch)[0] ?? [];
    expect(init?.headers).toMatchObject({ Authorization: 'Bearer synthetic-token' });
    const auth = env.io[0]?.options.auth as (cb: (data: unknown) => void) => void;
    await expect(new Promise((resolve) => auth(resolve))).resolves.toEqual({
      token: 'synthetic-token',
    });
  });

  it('shows a retry, not sign-in, when the session check itself fails', async () => {
    let fail = true;
    env.user = users.a.id;
    env.server?.stubFetch(() => env.user, {
      'GET /auth/me': () =>
        fail
          ? { status: 503 }
          : { status: 200, body: { id: users.a.id, displayName: '가온', email: null } },
    });
    const { router } = renderApp('/');
    expect(await screen.findByText('로그인 상태를 확인하지 못했어요')).toBeInTheDocument();
    expect(router.state.location.pathname).toBe('/');
    fail = false;
    screen.getByRole('button', { name: '다시 시도' }).click();
    expect(await screen.findByRole('link', { name: /같이 쓰는 방/ })).toBeInTheDocument();
  });
});
