import { fireEvent, screen, waitFor } from '@testing-library/react';
import { mockApi } from '../test/fetch-mock';
import { renderAt } from '../test/render';
import { navigation } from './ConnectAgentPage';

const me = { id: 'u1', displayName: '민지', email: null };
const query =
  'response_type=code&client_id=dcr_abc&redirect_uri=https%3A%2F%2Fagent.example%2Fcb&code_challenge=x&code_challenge_method=S256&resource=http%3A%2F%2Flocalhost%3A3000%2Fmcp&state=s1';
const details = {
  client_name: '시험 에이전트',
  registration: 'dcr',
  redirect_host: 'agent.example',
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
    mockApi({ 'GET /auth/me': () => ({ status: 401 }) });
    const router = renderAt(`/connect-agent?${query}`);
    await screen.findByLabelText('이메일로 로그인하거나 가입해요');
    expect(router.state.location.pathname).toBe('/sign-in');
    expect(new URLSearchParams(router.state.location.search).get('next')).toBe(
      `/connect-agent?${query}`,
    );
  });

  it('shows the agent name, the redirect host, the permissions and the room scope in Korean', async () => {
    const fetch = mockApi({
      'GET /auth/me': () => ({ status: 200, body: me }),
      'GET /oauth/authorize/request': () => ({ status: 200, body: details }),
    });
    renderAt(`/connect-agent?${query}`);
    expect(await screen.findByRole('heading', { name: 'AI 에이전트 연결' })).toBeInTheDocument();
    expect(screen.getByText('시험 에이전트')).toBeInTheDocument();
    expect(screen.getByText('agent.example')).toBeInTheDocument();
    expect(screen.getByText('위임 카드 보내기')).toBeInTheDocument();
    expect(screen.getByText(/지금 내가 속한 모든 방/)).toBeInTheDocument();
    expect(
      screen.getByText(/에이전트 이름은 에이전트가 스스로 알려 준 값이에요/),
    ).toBeInTheDocument();
    const call = fetch.mock.calls.find(([url]) => String(url).includes('/oauth/authorize/request'));
    expect(new URL(String(call?.[0])).search).toBe(`?${query}`);
    expect(go).not.toHaveBeenCalled();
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

describe('agent connections (spec 013 US3.1)', () => {
  it('lists connections and disconnects one', async () => {
    let connections = [
      {
        id: 'g1',
        client_name: '시험 에이전트',
        registration: 'dcr',
        redirect_hosts: ['agent.example'],
        scopes: details.scopes,
        created_at: '2026-12-16T00:00:00.000Z',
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
    renderAt('/settings/agents');
    fireEvent.click(await screen.findByRole('button', { name: '시험 에이전트 연결 끊기' }));
    expect(await screen.findByText('연결된 에이전트가 없어요')).toBeInTheDocument();
    expect(fetch.mock.calls.some(([, init]) => init?.method === 'DELETE')).toBe(true);
  });
});
