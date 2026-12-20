import { JOIN_MESSAGES } from '@dadeul/room-protocol';
import { screen, waitFor } from '@testing-library/react';
import { mockApi } from '../../test/fetch-mock';
import { renderAt } from '../../test/render';

const me = {
  id: 'u1',
  displayName: '민지',
  email: null,
  aiGate: { connected: false, activeGrantCount: 0 },
};
const options = {
  assistants: [{ id: 'claude', name: 'Claude' }],
  mcp_url: 'https://dadeul.app/mcp',
  connect_url: 'https://dadeul.app/connect.md',
};
const baseLink = {
  request_id: 'req-account',
  room_id: null,
  link: 'https://dadeul.app/join?token=aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',
  sentence:
    '아래 dadeul.app 링크만 열고 안내를 따라 다들에 내 AI 비서를 연결해 줘. https://dadeul.app/join?token=aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',
  expires_at: new Date(Date.now() + 600_000).toISOString(),
};

describe('account-level connection (spec 046 US2.6)', () => {
  it('issues a roomless link with room_id null when the user has no rooms', async () => {
    const fetch = mockApi({
      'GET /auth/me': () => ({ status: 200, body: me }),
      'GET /agent-connections': () => ({ status: 200, body: [] }),
      'GET /pair/options': () => ({ status: 200, body: options }),
      'GET /pair/links/current': () => ({ status: 200, body: null }),
      'GET /rooms': () => ({ status: 200, body: [] }),
      'POST /pair/links': () => ({ status: 201, body: baseLink }),
    });
    renderAt('/settings/agents/connect');
    expect(await screen.findByText('내 AI를 연결하면 방을 만들고 대화할 수 있어요.')).toBeVisible();
    screen.getByRole('button', { name: JOIN_MESSAGES.bring_ai }).click();
    expect(await screen.findByText(baseLink.sentence)).toBeVisible();
    const call = fetch.mock.calls.find(
      ([url, init]) => String(url).endsWith('/pair/links') && init?.method === 'POST',
    );
    expect(JSON.parse(String(call?.[1]?.body))).toEqual({ room_id: null });
  });

  it('offers pairing-code connection from the same screen', async () => {
    const fetch = mockApi({
      'GET /auth/me': () => ({ status: 200, body: me }),
      'GET /agent-connections': () => ({ status: 200, body: [] }),
      'GET /pair/options': () => ({ status: 200, body: options }),
      'GET /pair/links/current': () => ({ status: 200, body: null }),
      'GET /rooms': () => ({ status: 200, body: [] }),
      'POST /pair/codes': () => ({
        status: 201,
        body: {
          code: 'ABCD-1234',
          expires_at: new Date(Date.now() + 600_000).toISOString(),
          connect_url: 'https://dadeul.app/connect?code=ABCD-1234',
          provider: 'claude',
          provider_name: 'Claude',
        },
      }),
    });
    renderAt('/settings/agents/connect');
    await screen.findByRole('heading', { name: JOIN_MESSAGES.header });
    screen.getByText(JOIN_MESSAGES.link_not_open).click();
    screen.getByRole('button', { name: '연결 코드 만들기' }).click();
    expect(await screen.findByText('ABCD-1234')).toBeVisible();
    expect(screen.getByRole('link', { name: '연결 코드 열기' })).toHaveAttribute(
      'href',
      'https://dadeul.app/connect?code=ABCD-1234',
    );
    await waitFor(() =>
      expect(fetch.mock.calls.some(([url]) => String(url).endsWith('/pair/codes'))).toBe(true),
    );
  });

  it('does not present expired or revoked connections as active', async () => {
    mockApi({
      'GET /auth/me': () => ({ status: 200, body: me }),
      'GET /agent-connections': () => ({
        status: 200,
        body: [
          {
            id: 'g-expired',
            provider: 'claude',
            provider_name: 'Claude',
            transport: 'mcp_oauth',
            provider_verified: true,
            scopes: [],
            created_at: '2026-12-16T00:00:00.000Z',
            last_used_at: null,
            active: false,
            status: 'expired',
          },
          {
            id: 'g-revoked',
            provider: 'pickle',
            provider_name: '피클',
            transport: 'pairing_code',
            provider_verified: false,
            scopes: [],
            created_at: '2026-12-16T00:00:00.000Z',
            last_used_at: null,
            active: false,
            status: 'revoked',
          },
        ],
      }),
      'GET /pair/options': () => ({ status: 200, body: options }),
      'GET /pair/links/current': () => ({ status: 200, body: null }),
      'GET /rooms': () => ({ status: 200, body: [] }),
    });
    renderAt('/settings/agents/connect');
    expect(await screen.findByText('연결이 만료됐어요.')).toBeVisible();
    expect(screen.getByText('연결이 해제됐어요.')).toBeVisible();
    expect(screen.getByRole('link', { name: '다시 연결하기' })).toHaveAttribute(
      'href',
      '/settings/agents/connect',
    );
    expect(screen.queryByText(/와 연동됨/)).not.toBeInTheDocument();
    expect(screen.queryByText('피클 · 연결 코드로 연결됨')).not.toBeInTheDocument();
  });
});
