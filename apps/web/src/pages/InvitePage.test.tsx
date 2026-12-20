import { screen, waitFor } from '@testing-library/react';
import { mockApi } from '../test/fetch-mock';
import { renderAt } from '../test/render';
import { INVITE_MESSAGES } from './InvitePage';

const baseMe = { id: 'u1', displayName: '민지', email: null };
const connectedMe = { ...baseMe, aiGate: { connected: true, activeGrantCount: 1 } };
const disconnectedMe = { ...baseMe, aiGate: { connected: false, activeGrantCount: 0 } };

function inviteSetup(meHandler: () => { status: number; body?: unknown }, extra = {}) {
  return mockApi({
    'GET /auth/me': meHandler,
    'POST /invite/intents': () => ({ status: 202, body: { status: 'received' } }),
    'POST /invite/intents/resolve': () => ({
      status: 200,
      body: {
        status: 'ready',
        room_name: '주말 모임',
        expires_at: new Date(Date.now() + 1_800_000).toISOString(),
      },
    }),
    'POST /rooms/join': () => ({ status: 200, body: { id: 'r_joined', name: '주말 모임' } }),
    ...extra,
  });
}

describe('InvitePage (spec 046 US3.2–US3.5)', () => {
  it('stores every invite code without revealing room existence and asks signed-out users to sign in', async () => {
    const fetch = inviteSetup(() => ({ status: 401 }));
    const router = renderAt('/invite/SECRET-CODE');
    expect(await screen.findByRole('link', { name: '로그인하기' })).toBeVisible();
    await waitFor(() =>
      expect(fetch.mock.calls.some(([url]) => String(url).endsWith('/invite/intents'))).toBe(true),
    );
    const intentCall = fetch.mock.calls.find(([url]) => String(url).endsWith('/invite/intents'));
    expect(JSON.parse(String(intentCall?.[1]?.body))).toEqual({ code: 'SECRET-CODE' });
    expect(fetch.mock.calls.some(([url]) => String(url).includes('/resolve'))).toBe(false);
    expect(screen.queryByText('주말 모임')).not.toBeInTheDocument();
    expect(router.state.location.pathname).toBe('/invite/SECRET-CODE');
  });

  it('shows the exact connect guidance and never resolves before an active AI connection', async () => {
    const fetch = inviteSetup(() => ({ status: 200, body: disconnectedMe }));
    const router = renderAt('/invite/ANY');
    expect(await screen.findByText('방에 참여하려면 먼저 내 AI를 연결해야 해요')).toBeVisible();
    expect(screen.getByRole('link', { name: INVITE_MESSAGES.connect_action })).toHaveAttribute(
      'href',
      '/settings/agents/connect?next=%2Finvite%2FANY%3Fresume%3D1',
    );
    await waitFor(() =>
      expect(
        fetch.mock.calls.filter(([url]) => String(url).endsWith('/invite/intents')),
      ).toHaveLength(1),
    );
    expect(fetch.mock.calls.some(([url]) => String(url).includes('/resolve'))).toBe(false);
    expect(fetch.mock.calls.some(([url]) => String(url).endsWith('/rooms/join'))).toBe(false);
    expect(router.state.location.pathname).toBe('/invite/ANY');
  });

  it('shows the minimal preview after resolving and joins only after an explicit click', async () => {
    const fetch = inviteSetup(() => ({ status: 200, body: connectedMe }));
    const router = renderAt('/invite/CODE');
    expect(await screen.findByRole('heading', { name: '주말 모임' })).toBeVisible();
    expect(screen.getByRole('button', { name: '참여하기' })).toBeEnabled();
    expect(fetch.mock.calls.some(([url]) => String(url).endsWith('/rooms/join'))).toBe(false);

    screen.getByRole('button', { name: '참여하기' }).click();
    await waitFor(() =>
      expect(
        fetch.mock.calls.some(
          ([url, init]) =>
            String(url).endsWith('/rooms/join') &&
            init?.method === 'POST' &&
            JSON.parse(String(init.body)).invite_code === 'CODE',
        ),
      ).toBe(true),
    );
    await waitFor(() => expect(router.state.location.pathname).toBe('/rooms/r_joined'));
  });

  it('shows the same fixed unavailable error with no room information for a stale intent', async () => {
    const fetch = inviteSetup(() => ({ status: 200, body: connectedMe }), {
      'POST /invite/intents/resolve': () => ({
        status: 404,
        body: { error: 'invite_intent_unavailable' },
      }),
    });
    renderAt('/invite/STALE');
    expect(await screen.findByRole('alert')).toHaveTextContent(INVITE_MESSAGES.unavailable);
    expect(screen.queryByText('주말 모임')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: '참여하기' })).not.toBeInTheDocument();
    expect(fetch.mock.calls.some(([url]) => String(url).endsWith('/rooms/join'))).toBe(false);
  });
});

describe('InvitePage return path and retries (review fix)', () => {
  it('resolves an existing intent on resume without issuing a new one and returns to it from connect CTA', async () => {
    const fetch = inviteSetup(() => ({ status: 200, body: connectedMe }));
    renderAt('/invite/CODE?resume=1');
    expect(await screen.findByRole('heading', { name: '주말 모임' })).toBeVisible();
    expect(fetch.mock.calls.some(([url]) => String(url).endsWith('/invite/intents'))).toBe(false);
    expect(
      fetch.mock.calls.filter(([url]) => String(url).endsWith('/invite/intents/resolve')),
    ).toHaveLength(1);
  });

  it('does not overwrite the intent when returning from the connect CTA', async () => {
    const fetch = inviteSetup(() => ({ status: 200, body: disconnectedMe }));
    const router = renderAt('/invite/CODE');
    const connect = await screen.findByRole('link', { name: INVITE_MESSAGES.connect_action });
    const href = connect.getAttribute('href') ?? '';
    expect(href).toBe('/settings/agents/connect?next=%2Finvite%2FCODE%3Fresume%3D1');
    expect(new URL(href, 'https://dadeul.app').searchParams.get('next')).toBe(
      '/invite/CODE?resume=1',
    );
    expect(
      fetch.mock.calls.filter(([url]) => String(url).endsWith('/invite/intents')),
    ).toHaveLength(1);
    expect(router.state.location.pathname).toBe('/invite/CODE');
  });

  it('renders resolve errors before loading and retries the actual resolve request', async () => {
    let attempts = 0;
    const fetch = inviteSetup(() => ({ status: 200, body: connectedMe }), {
      'POST /invite/intents/resolve': () => {
        attempts += 1;
        if (attempts === 1) return { status: 503 };
        return {
          status: 200,
          body: {
            status: 'ready',
            room_name: '주말 모임',
            expires_at: new Date(Date.now() + 1_800_000).toISOString(),
          },
        };
      },
    });
    renderAt('/invite/CODE?resume=1');
    expect(await screen.findByRole('alert')).toHaveTextContent(INVITE_MESSAGES.unavailable);
    expect(screen.queryByText('초대 정보를 확인하는 중이에요')).not.toBeInTheDocument();
    screen.getByRole('button', { name: '다시 시도' }).click();
    expect(await screen.findByRole('heading', { name: '주말 모임' })).toBeVisible();
    expect(
      fetch.mock.calls.filter(([url]) => String(url).endsWith('/invite/intents/resolve')),
    ).toHaveLength(2);
  });

  it('renders intent-save errors before loading and retries the actual save request', async () => {
    let attempts = 0;
    const fetch = inviteSetup(() => ({ status: 401 }), {
      'POST /invite/intents': () => {
        attempts += 1;
        return attempts === 1 ? { status: 503 } : { status: 202, body: { status: 'received' } };
      },
    });
    renderAt('/invite/CODE');
    expect(await screen.findByRole('alert')).toHaveTextContent(INVITE_MESSAGES.unavailable);
    expect(screen.queryByText('초대를 준비하는 중이에요')).not.toBeInTheDocument();
    screen.getByRole('button', { name: '다시 시도' }).click();
    expect(await screen.findByRole('link', { name: '로그인하기' })).toBeVisible();
    expect(
      fetch.mock.calls.filter(([url]) => String(url).endsWith('/invite/intents')),
    ).toHaveLength(2);
  });
});
