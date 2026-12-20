import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { createMemoryRouter, RouterProvider } from 'react-router';
import { mockApi } from '../../test/fetch-mock';
import { renderAt } from '../../test/render';
import { AiGateGuard } from './AiGateGuard';
import { AI_GATE_ONBOARDING_PATH, isAiGateAllowedPath } from './allowlist';

const disconnected = {
  id: 'u1',
  displayName: '민지',
  email: null,
  aiGate: { connected: false, activeGrantCount: 0 },
};
const connected = {
  ...disconnected,
  aiGate: { connected: true, activeGrantCount: 1 },
};

const baseHandlers = {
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
};

describe('AiGateGuard (spec 046 US1.7/US1.8)', () => {
  it('keeps every FR-016 allowlist route reachable without a redirect', () => {
    for (const path of [
      '/hello',
      '/hello/start',
      '/privacy',
      '/terms',
      '/support',
      '/sign-in',
      '/account-migration',
      '/sign-out',
      '/api/auth/me',
      '/settings/account',
      '/settings/agents',
      '/settings/agents/connect',
      '/connect-agent',
      '/api/agent-connections/g1',
      '/oauth/authorize',
      '/.well-known/oauth-authorization-server',
      '/mcp',
      '/agent/tools',
      '/connect.md',
      '/llms.txt',
      '/join',
      '/join/abc',
      '/pair/links',
      '/api/pair/links',
      '/r',
      '/r/reply-1',
      '/api/r/view',
      '/api/socket.io',
      '/invite/code-1',
      '/api/invite/intents',
    ]) {
      expect(isAiGateAllowedPath(path), path).toBe(true);
    }
    expect(isAiGateAllowedPath('/')).toBe(false);
    expect(isAiGateAllowedPath('/settings/account/extra')).toBe(false);
  });

  it('redirects a signed-in disconnected user with no rooms to onboarding', async () => {
    mockApi({
      ...baseHandlers,
      'GET /auth/me': () => ({ status: 200, body: disconnected }),
      'GET /auth/public-options': () => ({
        status: 200,
        body: { providers: ['kakao'], migration: false },
      }),
    });
    const router = renderAt('/');
    await waitFor(() => expect(router.state.location.pathname).toBe(AI_GATE_ONBOARDING_PATH));
    expect(await screen.findByText('내 AI를 연결하면 방을 만들고 대화할 수 있어요.')).toBeVisible();
  });

  it('does not redirect allowlisted settings and consent screens even when disconnected', async () => {
    mockApi({
      ...baseHandlers,
      'GET /auth/me': () => ({ status: 200, body: disconnected }),
    });
    const router = renderAt('/settings/agents/connect');
    await screen.findByText('내 AI를 연결하면 방을 만들고 대화할 수 있어요.');
    expect(router.state.location.pathname).toBe('/settings/agents/connect');

    mockApi({
      ...baseHandlers,
      'GET /auth/me': () => ({ status: 200, body: disconnected }),
      'GET /oauth/authorize/request': () => ({
        status: 200,
        body: {
          title: '민지 계정에 Claude를 연결합니다',
          provider: 'claude',
          provider_name: 'Claude',
          account: { display_name: '민지', masked_email: null },
          replace_notice: null,
          blocked: null,
          scopes: [],
        },
      }),
    });
    const consent = renderAt('/connect-agent?request=x');
    await screen.findByRole('heading', { name: '민지 계정에 Claude를 연결합니다' });
    expect(consent.state.location.pathname).toBe('/connect-agent');
  });

  it('lets a connected user with no rooms proceed to the empty chat list', async () => {
    mockApi({
      ...baseHandlers,
      'GET /auth/me': () => ({ status: 200, body: connected }),
    });
    const router = renderAt('/');
    expect(await screen.findByText('아직 채팅방이 없어요')).toBeInTheDocument();
    expect(router.state.location.pathname).toBe('/');
    expect(screen.getByRole('button', { name: '방 만들기' })).toBeEnabled();
  });

  it('refreshes the gate on window focus and blocks writes when the re-read fails', async () => {
    const fetchMe = () => ({ status: 200, body: connected });
    let fail = false;
    mockApi({
      ...baseHandlers,
      'GET /auth/me': () => (fail ? { status: 503 } : fetchMe()),
      'GET /rooms/r1/privacy': () => ({
        status: 200,
        body: {
          scope: 'schedule_signals',
          levels: { time: 'availability' },
          canChangePolicy: false,
          fullRoomForbidden: false,
        },
      }),
      'GET /rooms/r1/ai-access': () => ({
        status: 200,
        body: { room_id: 'r1', allowed: true },
      }),
    });
    renderAt('/rooms/r1/privacy');
    expect(await screen.findByRole('heading', { name: '이 방의 공개 설정' })).toBeInTheDocument();
    expect(
      screen.queryByText('AI 연결이 끊겨 지금은 읽기만 할 수 있어요.'),
    ).not.toBeInTheDocument();
    fireEvent(window, new Event('focus'));
    await waitFor(() =>
      expect(
        screen.queryByText('AI 연결이 끊겨 지금은 읽기만 할 수 있어요.'),
      ).not.toBeInTheDocument(),
    );
    fail = true;
    fireEvent(window, new Event('focus'));
    expect(await screen.findByText('AI 연결이 끊겨 지금은 읽기만 할 수 있어요.')).toBeVisible();
  });
});

it('keeps only the server-listed designated review room reachable without onboarding redirect', async () => {
  mockApi({
    ...baseHandlers,
    'GET /auth/me': () => ({
      status: 200,
      body: { ...disconnected, reviewExemptRoomIds: ['r_review'] },
    }),
  });
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const router = createMemoryRouter(
    [
      {
        path: '/rooms/:roomId',
        element: (
          <AiGateGuard>
            <p>심사 방 화면</p>
          </AiGateGuard>
        ),
      },
      { path: AI_GATE_ONBOARDING_PATH, element: <p>온보딩 화면</p> },
    ],
    { initialEntries: ['/rooms/r_review'] },
  );
  render(
    <QueryClientProvider client={queryClient}>
      <RouterProvider router={router} />
    </QueryClientProvider>,
  );
  expect(await screen.findByText('심사 방 화면')).toBeVisible();
  expect(router.state.location.pathname).toBe('/rooms/r_review');
  expect(screen.queryByText('온보딩 화면')).not.toBeInTheDocument();
});
