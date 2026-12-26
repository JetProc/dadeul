import { cleanup, screen, waitFor } from '@testing-library/react';
import { mockApi } from '../../test/fetch-mock';
import { renderAt } from '../../test/render';

const base = {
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
const connected = {
  id: 'u1',
  displayName: '민지',
  email: null,
  aiGate: { connected: true, activeGrantCount: 1 },
};

describe('post-connect same-origin return (review fix)', () => {
  it('redirects from onboarding back to the invite resume path after connecting', async () => {
    const fetch = mockApi({
      ...base,
      'GET /auth/me': () => ({ status: 200, body: connected }),
      'POST /invite/intents': () => ({ status: 202, body: { status: 'received' } }),
      'POST /invite/intents/resolve': () => ({
        status: 200,
        body: {
          status: 'ready',
          room_name: '주말 모임',
          expires_at: new Date(Date.now() + 1_800_000).toISOString(),
        },
      }),
    });
    const next = '/invite/CODE?resume=1';
    const router = renderAt(`/settings/agents/connect?next=${encodeURIComponent(next)}`);
    await screen.findByText('주말 모임');
    expect(screen.getByRole('heading', { name: '주말 모임' })).toBeVisible();
    await waitFor(() => expect(router.state.location.pathname).toBe('/invite/CODE'));
    expect(new URLSearchParams(router.state.location.search).get('resume')).toBe('1');
    expect(fetch.mock.calls.some(([url]) => String(url).endsWith('/invite/intents'))).toBe(false);
  });

  it('ignores cross-origin next values instead of redirecting off-site', async () => {
    for (const next of ['https://evil.example/steal', '//evil.example/steal', '/\\evil.example']) {
      cleanup();
      mockApi({
        ...base,
        'GET /auth/me': () => ({ status: 200, body: connected }),
      });
      const router = renderAt(`/settings/agents/connect?next=${encodeURIComponent(next)}`);
      expect(await screen.findByRole('heading', { name: '내 AI 연결' })).toBeVisible();
      await new Promise((resolve) => setTimeout(resolve, 20));
      expect(router.state.location.pathname).toBe('/settings/agents/connect');
    }
  });
});
