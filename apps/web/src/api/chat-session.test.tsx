import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { createMemoryRouter, RouterProvider } from 'react-router';
import { appRoutes } from '../router';
import { deferred, FakeChatServer, type FakeSocket, users } from '../test/chat-socket';
import { ApiError } from './http';

const env = vi.hoisted(() => ({
  server: null as FakeChatServer | null,
  user: null as string | null,
}));

vi.mock('socket.io-client', () => ({
  io: () => env.server?.socket(env.user ?? 'nobody').asSocket,
}));

const server = () => env.server as FakeChatServer;
const nameOf = (id: string) => Object.values(users).find((u) => u.id === id)?.displayName;

function renderApp(path: string, signOutStatus: () => number = () => 204) {
  const fetch = server().stubFetch(() => env.user, {
    'POST /auth/sign-out': () => {
      const status = signOutStatus();
      if (status === 204) env.user = null;
      return { status };
    },
    'POST /auth/email/start': () => ({ status: 204 }),
    'POST /auth/email/verify': () => {
      env.user = users.b.id;
      return {
        status: 200,
        body: {
          user: { id: users.b.id, displayName: nameOf(users.b.id), email: null },
          created: false,
        },
      };
    },
  });
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const router = createMemoryRouter(appRoutes, { initialEntries: [path] });
  render(
    <QueryClientProvider client={queryClient}>
      <RouterProvider router={router} />
    </QueryClientProvider>,
  );
  const chatQueries = () => queryClient.getQueryCache().findAll({ queryKey: ['chat'] });
  const meReads = () =>
    fetch.mock.calls.filter(([url]) => new URL(String(url)).pathname === '/auth/me').length;
  return { router, queryClient, chatQueries, meReads };
}

async function signedInAsA() {
  env.user = users.a.id;
  const app = renderApp('/');
  await screen.findByRole('link', { name: /같이 쓰는 방/ });
  const socket = server().socketsOf(users.a.id)[0] as FakeSocket;
  await waitFor(() => expect(socket.joined.size).toBe(2));
  return { ...app, socket };
}

async function signInAsB() {
  fireEvent.change(await screen.findByLabelText('이메일로 로그인하거나 가입해요'), {
    target: { value: 'b@example.com' },
  });
  fireEvent.click(screen.getByRole('button', { name: '코드 받기' }));
  fireEvent.change(await screen.findByLabelText(/6자리 코드/), { target: { value: '123456' } });
  fireEvent.click(screen.getByRole('button', { name: '로그인' }));
}

beforeEach(() => {
  env.server = FakeChatServer.withRooms();
  env.user = null;
});

describe('signing out and switching accounts (US3.4)', () => {
  it.each([
    ['succeeds', 204],
    ['finds the session already gone (401)', 401],
  ])('sign-out that %s closes the socket and drops every chat cache', async (_name, status) => {
    const { router, socket, chatQueries } = await signedInAsA();
    if (status === 401) env.user = null;
    await act(() => router.navigate('/sign-out'));
    await waitFor(() => expect(router.state.location.pathname).toBe('/sign-in'));
    expect(socket.connected).toBe(false);
    expect(server().sockets.size).toBe(0);
    expect(chatQueries()).toHaveLength(0);
    expect(screen.queryByText('같이 쓰는 방')).not.toBeInTheDocument();
  });

  it('keeps the session after a failed sign-out (503) and lets the user retry', async () => {
    let status = 503;
    env.user = users.a.id;
    const { router } = renderApp('/', () => status);
    await screen.findByRole('link', { name: /같이 쓰는 방/ });
    await act(() => router.navigate('/sign-out'));
    expect(await screen.findByText('로그아웃하지 못했어요.')).toBeInTheDocument();
    expect(env.user).toBe(users.a.id);
    status = 204;
    fireEvent.click(screen.getByRole('button', { name: '다시 시도' }));
    await waitFor(() => expect(router.state.location.pathname).toBe('/sign-in'));
  });

  it('after the server closes the socket, an expired session returns to sign-in and clears all', async () => {
    const { router, socket, chatQueries } = await signedInAsA();
    await act(() => router.navigate('/rooms/r_both'));
    await screen.findByRole('heading', { name: '같이 쓰는 방' });
    env.user = null;
    act(() => socket.kick());
    await waitFor(() => expect(router.state.location.pathname).toBe('/sign-in'));
    expect(chatQueries()).toHaveLength(0);
    expect(server().sockets.size).toBe(0);
  });

  it('after the server closes the socket of a valid session, offers to reconnect', async () => {
    const { socket } = await signedInAsA();
    act(() => socket.kick());
    fireEvent.click(await screen.findByRole('button', { name: '다시 연결' }));
    await waitFor(() => expect(socket.connected).toBe(true));
    await waitFor(() =>
      expect(screen.queryByRole('button', { name: '다시 연결' })).not.toBeInTheDocument(),
    );
  });

  it('shows the next account nothing of the previous one, even late replies and 401s', async () => {
    const { router, socket, chatQueries, meReads } = await signedInAsA();
    // A list read and a room read of account a are still in flight when its session ends.
    const late = deferred();
    const late401 = deferred();
    server().intercept = (call) => {
      if (call.userId !== users.a.id) return;
      if (call.op === 'listRooms') return late.promise;
      if (call.op === 'getRoom') return late401.promise;
    };
    await act(() => router.navigate('/rooms/r_a'));
    await act(() => router.navigate('/'));
    env.user = null;
    act(() => socket.kick());
    await waitFor(() => expect(router.state.location.pathname).toBe('/sign-in'));

    await signInAsB();
    await screen.findByRole('link', { name: /나래 혼자/ });
    const reads = meReads();
    // a's late reply and a late 401 for a arrive now.
    late.resolve();
    late401.reject(new ApiError(401, 'Unauthorized'));
    await new Promise((r) => setTimeout(r, 20));
    expect(router.state.location.pathname).toBe('/');
    expect(meReads()).toBe(reads);
    expect(screen.queryByText('가온 혼자')).not.toBeInTheDocument();
    expect(chatQueries().every((q) => q.queryKey[1] === users.b.id)).toBe(true);
    expect(server().socketsOf(users.a.id)).toHaveLength(0);
  });
});
