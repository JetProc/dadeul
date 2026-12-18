import { fireEvent, screen, waitFor } from '@testing-library/react';
import { mockApi } from '../test/fetch-mock';
import { renderAt } from '../test/render';

const me = { id: 'u1', displayName: '민지', email: null };
const options = {
  assistants: [],
  mcp_url: 'https://dadeul.app/mcp',
  connect_url: 'https://dadeul.app/connect.md',
};
const claudeConnection = {
  id: 'g1',
  provider: 'claude',
  provider_name: 'Claude',
  transport: 'mcp_oauth',
  provider_verified: true,
  scopes: [],
  created_at: '2026-12-16T00:00:00.000Z',
  last_used_at: null,
};

it('shows the existing connection above the link prompt and disconnects it', async () => {
  const fetch = mockApi({
    'GET /auth/me': () => ({ status: 200, body: me }),
    'GET /agent-connections': () => ({ status: 200, body: [claudeConnection] }),
    'GET /pair/options': () => ({ status: 200, body: options }),
    'GET /pair/links/current': () => ({ status: 200, body: null }),
    'GET /rooms': () => ({ status: 200, body: [{ id: 'r1', name: '가족 모임' }] }),
    'DELETE /agent-connections/g1': () => ({ status: 204 }),
  });
  renderAt('/settings/agents');
  expect(await screen.findByRole('heading', { name: 'Claude와 연동됨' })).toBeVisible();
  expect(screen.getByText('사용 기록 없음')).toBeVisible();
  fireEvent.click(screen.getByRole('button', { name: 'Claude 연결 해제' }));
  await waitFor(() =>
    expect(
      fetch.mock.calls.some(
        ([url, init]) => String(url).endsWith('/agent-connections/g1') && init?.method === 'DELETE',
      ),
    ).toBe(true),
  );
});

it('saves a three-step profile on the existing connection only', async () => {
  const save = vi.fn(() => ({ status: 204 }));
  mockApi({
    'GET /auth/me': () => ({ status: 200, body: me }),
    'GET /agent-connections': () => ({ status: 200, body: [claudeConnection] }),
    'GET /pair/options': () => ({ status: 200, body: options }),
    'GET /pair/links/current': () => ({ status: 200, body: null }),
    'GET /rooms': () => ({ status: 200, body: [{ id: 'r1', name: '가족 모임' }] }),
    'PUT /agent-connections/g1/profile': save,
  });
  renderAt('/settings/agents');
  fireEvent.click(await screen.findByRole('button', { name: '민트' }));
  fireEvent.click(screen.getByRole('button', { name: '윙크' }));
  fireEvent.click(screen.getByRole('button', { name: '이름 정하기' }));
  fireEvent.change(screen.getByRole('textbox', { name: /다들에서 쓸 이름/ }), {
    target: { value: '보리' },
  });
  fireEvent.click(screen.getByRole('button', { name: '미리 보기' }));
  fireEvent.click(screen.getByRole('button', { name: '프로필 저장' }));
  await screen.findByRole('button', { name: '프로필 수정' });
  expect(save).toHaveBeenCalledWith({ name: '보리', color: 4, face: 1 });
});
