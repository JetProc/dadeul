import { JOIN_MESSAGES } from '@dadeul/room-protocol';
import { cleanup, screen, waitFor } from '@testing-library/react';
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
    screen.getByText(JOIN_MESSAGES.advanced_title).click();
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
    // Reconnecting happens right below with a new connect sentence.
    expect(await screen.findByRole('button', { name: JOIN_MESSAGES.bring_ai })).toBeVisible();
    expect(screen.queryByText(/와 연동됨/)).not.toBeInTheDocument();
    expect(screen.queryByText('피클 · 연결 코드로 연결됨')).not.toBeInTheDocument();
  });
});

it('hides read-only approval for an account-level (room_id null) link and keeps full approval', async () => {
  const issued = {
    ...baseLink,
    request_id: 'req-account-issued',
    room_id: null,
    room_name: '',
    status: 'issued',
    user_code: '0042',
    existing_connection: null,
  };
  mockApi({
    'GET /auth/me': () => ({ status: 200, body: me }),
    'GET /agent-connections': () => ({ status: 200, body: [] }),
    'GET /pair/options': () => ({ status: 200, body: options }),
    'GET /pair/links/current': () => ({ status: 200, body: issued }),
    'GET /rooms': () => ({ status: 200, body: [] }),
  });
  renderAt('/settings/agents/connect');
  expect(await screen.findByText('내 계정')).toBeVisible();
  expect(
    screen.queryByRole('button', { name: JOIN_MESSAGES.read_only_approve }),
  ).not.toBeInTheDocument();
  expect(screen.queryByText(JOIN_MESSAGES.approve_prompt_b)).not.toBeInTheDocument();

  cleanup();
  mockApi({
    'GET /auth/me': () => ({ status: 200, body: me }),
    'GET /agent-connections': () => ({ status: 200, body: [] }),
    'GET /pair/options': () => ({ status: 200, body: options }),
    'GET /pair/links/current': () => ({
      status: 200,
      body: {
        ...issued,
        status: 'full_pending',
        provider: 'claude',
        provider_name: 'Claude',
        confirmation: 'Claude 연결 요청이에요. 비서 종류는 직접 확인해 주세요.',
      },
    }),
    'GET /rooms': () => ({ status: 200, body: [] }),
  });
  renderAt('/settings/agents/connect');
  expect(await screen.findByRole('button', { name: JOIN_MESSAGES.approve })).toBeVisible();
  expect(
    screen.queryByRole('button', { name: JOIN_MESSAGES.read_only_approve }),
  ).not.toBeInTheDocument();
});

it('refetches the auth gate after owner link approval and after disconnect', async () => {
  const pending = {
    request_id: 'req-link',
    room_id: 'r1',
    room_name: '가족 모임',
    status: 'full_pending',
    expires_at: new Date(Date.now() + 600_000).toISOString(),
    user_code: '0042',
    provider: 'claude',
    provider_name: 'Claude',
    provider_verified: true,
    confirmation: 'Claude 연결 요청이에요. 비서 종류는 직접 확인해 주세요.',
    capabilities: '허용한 대화를 읽고 답할 수 있어요.',
    existing_connection: null,
  };
  let current: unknown = pending;
  const fetch = mockApi({
    'GET /auth/me': () => ({
      status: 200,
      body: { ...me, aiGate: { connected: true, activeGrantCount: 1 } },
    }),
    'GET /agent-connections': () => ({ status: 200, body: [] }),
    'GET /pair/options': () => ({ status: 200, body: options }),
    'GET /pair/links/current': () => ({ status: 200, body: current }),
    'GET /rooms': () => ({ status: 200, body: [{ id: 'r1', name: '가족 모임' }] }),
    'POST /pair/links/req-link/decision': () => {
      current = { ...pending, status: 'revoked' };
      return { status: 200, body: { status: 'approved' } };
    },
  });
  renderAt('/settings/agents/connect');
  expect(await screen.findByText(pending.confirmation)).toBeVisible();
  const meReads = () =>
    fetch.mock.calls.filter(([url]) => new URL(String(url)).pathname === '/auth/me').length;
  const before = meReads();
  screen.getByRole('button', { name: JOIN_MESSAGES.approve }).click();
  await waitFor(() => expect(meReads()).toBeGreaterThan(before));
  cleanup();

  const connection = {
    id: 'g1',
    provider: 'claude',
    provider_name: 'Claude',
    transport: 'mcp_oauth',
    provider_verified: true,
    scopes: [],
    created_at: '2026-12-16T00:00:00.000Z',
    last_used_at: null,
    active: true,
    status: 'active',
  };
  const fetch2 = mockApi({
    'GET /auth/me': () => ({
      status: 200,
      body: { ...me, aiGate: { connected: true, activeGrantCount: 1 } },
    }),
    'GET /agent-connections': () => ({ status: 200, body: [connection] }),
    'GET /pair/options': () => ({ status: 200, body: options }),
    'GET /pair/links/current': () => ({ status: 200, body: null }),
    'GET /rooms': () => ({ status: 200, body: [{ id: 'r1', name: '가족 모임' }] }),
    'DELETE /agent-connections/g1': () => ({ status: 204 }),
  });
  // Disconnecting lives on the change page behind a confirmation dialog.
  renderAt('/settings/agents/change');
  expect(await screen.findByRole('button', { name: 'Claude 연결 해제' })).toBeVisible();
  const meReads2 = () =>
    fetch2.mock.calls.filter(([url]) => new URL(String(url)).pathname === '/auth/me').length;
  const before2 = meReads2();
  screen.getByRole('button', { name: 'Claude 연결 해제' }).click();
  (await screen.findByRole('button', { name: '연결 해제' })).click();
  await waitFor(() => expect(meReads2()).toBeGreaterThan(before2));
});
