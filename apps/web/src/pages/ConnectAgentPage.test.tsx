import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { mockApi } from '../test/fetch-mock';
import { renderAt } from '../test/render';
import { navigation } from './ConnectAgentPage';

const me = { id: 'u1', displayName: '민지', email: null };
const query =
  'response_type=code&client_id=dcr_abc&redirect_uri=https%3A%2F%2Fagent.example%2Fcb&code_challenge=x&code_challenge_method=S256&resource=http%3A%2F%2Flocalhost%3A3000%2Fmcp&state=s1';
const details = {
  title: '민지 계정에 Claude를 연결합니다',
  provider: 'claude',
  provider_name: 'Claude',
  account: { display_name: '민지', masked_email: 'mi***@example.test' },
  replace_notice: null,
  blocked: null,
  scopes: [
    { scope: 'rooms:read', label: '내가 속한 방 목록과 방 내용 읽기' },
    { scope: 'cards:write', label: '위임 카드 보내기' },
  ],
};

describe('connect agent consent (spec 013 US1.3)', () => {
  let go: ReturnType<typeof vi.spyOn>;
  beforeEach(() => {
    go = vi.spyOn(navigation, 'go').mockImplementation(() => {});
  });
  afterEach(() => go.mockRestore());

  it('sends signed-out visitors to sign-in and back here afterwards', async () => {
    mockApi({
      'GET /auth/me': () => ({ status: 401 }),
      'GET /auth/public-options': () => ({
        status: 200,
        body: { providers: ['kakao', 'google'], migration: false },
      }),
    });
    const router = renderAt(`/connect-agent?${query}`);
    await screen.findByRole('button', { name: '카카오 로그인' });
    expect(router.state.location.pathname).toBe('/sign-in');
    expect(new URLSearchParams(router.state.location.search).get('next')).toBe(
      `/connect-agent?${query}`,
    );
  });

  it('022 US4.1 the largest heading names the account and Claude; masked email and account switch stay', async () => {
    const fetch = mockApi({
      'GET /auth/me': () => ({ status: 200, body: me }),
      'GET /oauth/authorize/request': () => ({ status: 200, body: details }),
    });
    renderAt(`/connect-agent?${query}`);
    const title = await screen.findByRole('heading', { level: 1 });
    expect(title).toHaveTextContent('민지 계정에 Claude를 연결합니다');
    expect(screen.getAllByRole('heading')).toHaveLength(1);
    expect(screen.getByText(/mi\*\*\*@example\.test/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '다른 계정으로 연결' })).toBeInTheDocument();
    expect(screen.getByText('위임 카드 보내기')).toBeInTheDocument();
    expect(screen.getByText(/방마다 내가 직접 허용한 방만/)).toBeInTheDocument();
    // FR-011: no client, product or access-path names anywhere.
    expect(document.body.textContent).not.toMatch(
      /시험 에이전트|Claude Code|Claude 웹|데스크톱|agent\.example|dcr_abc/,
    );
    expect(screen.queryByText(/기존 Claude 연결은/)).not.toBeInTheDocument();
    const call = fetch.mock.calls.find(([url]) => String(url).includes('/oauth/authorize/request'));
    expect(new URL(String(call?.[0])).search).toBe(`?${query}`);
    expect(go).not.toHaveBeenCalled();
  });

  it('022 US4.2 tells the owner the existing Claude connection will be replaced', async () => {
    mockApi({
      'GET /auth/me': () => ({ status: 200, body: me }),
      'GET /oauth/authorize/request': () => ({
        status: 200,
        body: { ...details, replace_notice: '기존 Claude 연결은 해제되고 새 연결로 바뀝니다' },
      }),
    });
    renderAt(`/connect-agent?${query}`);
    expect(
      await screen.findByText('기존 Claude 연결은 해제되고 새 연결로 바뀝니다'),
    ).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '허용' })).toBeEnabled();
  });

  it('asks before switching providers and submits the displayed connection id', async () => {
    const message = '지금 연결된 Claude를 끊고 ChatGPT로 바꿀까요?';
    let decision: unknown;
    mockApi({
      'GET /auth/me': () => ({ status: 200, body: me }),
      'GET /oauth/authorize/request': () => ({
        status: 200,
        body: { ...details, replace_id: 'current', replace_notice: message },
      }),
      'POST /oauth/authorize/decision': (body) => {
        decision = body;
        return { status: 200, body: { redirect_to: '/' } };
      },
    });
    renderAt(`/connect-agent?${query}`);
    expect(await screen.findByText(message)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: '바꾸기' }));
    await waitFor(() => expect(decision).toMatchObject({ approve: true, replace_id: 'current' }));
  });

  it('022 US1.3, US2.1 shows the server refusal from the decision and stays on the page', async () => {
    const message =
      '이 외부 계정은 이미 다른 다들 계정에 연결되어 있습니다. 그 계정에서 먼저 해제하세요';
    mockApi({
      'GET /auth/me': () => ({ status: 200, body: me }),
      'GET /oauth/authorize/request': () => ({ status: 200, body: details }),
      'POST /oauth/authorize/decision': () => ({
        status: 409,
        body: { error: 'external_account_connected', message },
      }),
    });
    renderAt(`/connect-agent?${query}`);
    fireEvent.click(await screen.findByRole('button', { name: '허용' }));
    expect(await screen.findByRole('alert')).toHaveTextContent(message);
    expect(go).not.toHaveBeenCalled();
  });

  it('013 FR-004a 다른 계정으로 연결 signs out and returns to the same request after sign-in', async () => {
    const fetch = mockApi({
      'GET /auth/me': () => ({ status: 200, body: me }),
      'GET /oauth/authorize/request': () => ({ status: 200, body: details }),
      'POST /auth/sign-out': () => ({ status: 204 }),
    });
    const router = renderAt(`/connect-agent?${query}`);
    fireEvent.click(await screen.findByRole('button', { name: '다른 계정으로 연결' }));
    await waitFor(() => expect(router.state.location.pathname).toBe('/sign-in'));
    expect(new URLSearchParams(router.state.location.search).get('next')).toBe(
      `/connect-agent?${query}`,
    );
    expect(fetch.mock.calls.some(([url]) => String(url).endsWith('/auth/sign-out'))).toBe(true);
  });

  it('can be answered with the keyboard: both choices are native buttons in reading order', async () => {
    mockApi({
      'GET /auth/me': () => ({ status: 200, body: me }),
      'GET /oauth/authorize/request': () => ({ status: 200, body: details }),
      'POST /oauth/authorize/decision': () => ({
        status: 200,
        body: { redirect_to: 'https://agent.example/cb?code=c1&state=s1' },
      }),
    });
    renderAt(`/connect-agent?${query}`);
    const deny = await screen.findByRole('button', { name: '거절' });
    const allow = screen.getByRole('button', { name: '허용' });
    for (const b of [deny, allow]) {
      expect(b.tagName).toBe('BUTTON');
      expect(b).toHaveAttribute('type', 'button');
      b.focus();
      expect(b).toHaveFocus();
    }
    expect(deny.compareDocumentPosition(allow) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    fireEvent.click(allow);
    await waitFor(() =>
      expect(go).toHaveBeenCalledWith('https://agent.example/cb?code=c1&state=s1'),
    );
  });

  it('sends the denial and follows the redirect without a code', async () => {
    const fetch = mockApi({
      'GET /auth/me': () => ({ status: 200, body: me }),
      'GET /oauth/authorize/request': () => ({ status: 200, body: details }),
      'POST /oauth/authorize/decision': (body) => ({
        status: 200,
        body: {
          redirect_to: (body as { approve: boolean }).approve
            ? 'https://agent.example/cb?code=c1'
            : 'https://agent.example/cb?error=access_denied&state=s1',
        },
      }),
    });
    renderAt(`/connect-agent?${query}`);
    fireEvent.click(await screen.findByRole('button', { name: '거절' }));
    await waitFor(() =>
      expect(go).toHaveBeenCalledWith('https://agent.example/cb?error=access_denied&state=s1'),
    );
    const decision = fetch.mock.calls.find(([url]) =>
      String(url).endsWith('/oauth/authorize/decision'),
    );
    expect(JSON.parse(String(decision?.[1]?.body))).toEqual({ request: query, approve: false });
  });

  it('explains an invalid request instead of showing buttons', async () => {
    mockApi({
      'GET /auth/me': () => ({ status: 200, body: me }),
      'GET /oauth/authorize/request': () => ({ status: 400, body: { error: 'invalid_request' } }),
    });
    renderAt(`/connect-agent?${query}`);
    expect(await screen.findByRole('alert')).toHaveTextContent('연결 요청을 확인하지 못했어요');
    expect(screen.queryByRole('button', { name: '허용' })).not.toBeInTheDocument();
  });
});

describe('agent connections (spec 013 US3.1, 022 US4.3)', () => {
  it('names the provider and disconnects from the change page', async () => {
    let connections = [
      {
        id: 'g1',
        provider: 'claude',
        provider_name: 'Claude',
        scopes: details.scopes,
        created_at: '2026-12-16T00:00:00.000Z',
        last_used_at: null as string | null,
      },
    ];
    const fetch = mockApi({
      'GET /auth/me': () => ({ status: 200, body: me }),
      'GET /agent-connections': () => ({ status: 200, body: connections }),
      'DELETE /agent-connections/g1': () => {
        connections = [];
        return { status: 204 };
      },
    });
    renderAt('/settings/agents/change');
    expect(await screen.findByRole('heading', { name: 'Claude와 연결됨' })).toBeInTheDocument();
    expect(document.body.textContent).not.toMatch(/시험 에이전트|Claude Code|agent\.example/);
    fireEvent.click(screen.getByRole('button', { name: 'Claude 연결 해제' }));
    fireEvent.click(
      within(await screen.findByRole('alertdialog')).getByRole('button', { name: '연결 해제' }),
    );
    await waitFor(() =>
      expect(screen.queryByRole('heading', { name: 'Claude와 연결됨' })).not.toBeInTheDocument(),
    );
    expect(fetch.mock.calls.some(([, init]) => init?.method === 'DELETE')).toBe(true);
  });

  it('keeps connection and last-use times off the card', async () => {
    mockApi({
      'GET /auth/me': () => ({ status: 200, body: me }),
      'GET /agent-connections': () => ({
        status: 200,
        body: [
          {
            id: 'g1',
            provider: 'claude',
            provider_name: 'Claude',
            scopes: [],
            created_at: '2026-12-16T00:00:00.000Z',
            last_used_at: '2026-12-16T03:04:00.000Z',
          },
        ],
      }),
    });
    renderAt('/settings/agents/connect');
    expect(await screen.findByRole('heading', { name: 'Claude와 연결됨' })).toBeInTheDocument();
    expect(screen.queryByText('마지막 사용')).not.toBeInTheDocument();
    expect(screen.queryByText('사용 기록 없음')).not.toBeInTheDocument();
  });
});

describe('connect agent onboarding fallback and OAuth callback (review fix)', () => {
  let go: ReturnType<typeof vi.spyOn>;
  beforeEach(() => {
    go = vi.spyOn(navigation, 'go').mockImplementation(() => {});
  });
  afterEach(() => go.mockRestore());

  it('does not call the OAuth endpoint without OAuth params and preserves a safe next on onboarding redirect', async () => {
    const next = '/invite/CODE?resume=1';
    const fetch = mockApi({
      'GET /auth/me': () => ({ status: 200, body: me }),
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
    const router = renderAt(`/connect-agent?next=${encodeURIComponent(next)}`);
    await waitFor(() => expect(router.state.location.pathname).toBe('/settings/agents/connect'));
    expect(new URLSearchParams(router.state.location.search).get('next')).toBe(next);
    expect(fetch.mock.calls.some(([url]) => String(url).includes('/oauth/authorize/request'))).toBe(
      false,
    );
    expect(await screen.findByRole('heading', { name: '내 AI 연결' })).toBeVisible();
  });

  it('redirects to onboarding without an external next when only next is present', async () => {
    const fetch = mockApi({
      'GET /auth/me': () => ({ status: 200, body: me }),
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
    const router = renderAt(
      `/connect-agent?next=${encodeURIComponent('https://evil.example/steal')}`,
    );
    await waitFor(() => expect(router.state.location.pathname).toBe('/settings/agents/connect'));
    expect(router.state.location.search).toBe('');
    expect(fetch.mock.calls.some(([url]) => String(url).includes('/oauth/authorize/request'))).toBe(
      false,
    );
  });

  it('preserves the OAuth callback and does not wait in-page for invite return after approval', async () => {
    const fetch = mockApi({
      'GET /auth/me': () => ({
        status: 200,
        body: { ...me, aiGate: { connected: true, activeGrantCount: 1 } },
      }),
      'GET /agent-connections': () => ({ status: 200, body: [] }),
      'GET /oauth/authorize/request': () => ({ status: 200, body: details }),
      'POST /oauth/authorize/decision': () => ({
        status: 200,
        body: { redirect_to: 'https://agent.example/cb?code=c1&state=s1' },
      }),
    });
    const router = renderAt(
      `/connect-agent?${query}&next=${encodeURIComponent('/invite/CODE?resume=1')}`,
    );
    fireEvent.click(await screen.findByRole('button', { name: '허용' }));
    await waitFor(() =>
      expect(go).toHaveBeenCalledWith('https://agent.example/cb?code=c1&state=s1'),
    );
    const consentCall = fetch.mock.calls.find(([url]) =>
      String(url).includes('/oauth/authorize/request'),
    );
    expect(new URL(String(consentCall?.[0])).search).toBe(`?${query}`);
    const decision = fetch.mock.calls.find(([url]) =>
      String(url).endsWith('/oauth/authorize/decision'),
    );
    expect(JSON.parse(String(decision?.[1]?.body))).toEqual({
      request: query,
      approve: true,
    });
    await new Promise((resolve) => setTimeout(resolve, 30));
    expect(router.state.location.pathname).toBe('/connect-agent');
  });
});
