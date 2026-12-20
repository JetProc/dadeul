import { JOIN_MESSAGES, joinSentence } from '@dadeul/room-protocol';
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
  renderAt('/settings/agents/connect');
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
  renderAt('/settings/agents/connect');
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

const pickleConnection = {
  ...claudeConnection,
  id: 'g2',
  provider: 'pickle',
  provider_name: '피클',
  transport: 'pairing_code',
  provider_verified: false,
};
const dotsConnection = {
  ...claudeConnection,
  id: 'g3',
  provider: 'dots',
  provider_name: '닷츠',
  transport: 'connection_link',
  provider_verified: false,
};

it('T-18 keeps the connection-code title and detailed guide on the single-prompt screen', async () => {
  mockApi({
    'GET /auth/me': () => ({ status: 200, body: me }),
    'GET /agent-connections': () => ({ status: 200, body: [pickleConnection, dotsConnection] }),
    'GET /pair/options': () => ({ status: 200, body: options }),
    'GET /pair/links/current': () => ({ status: 200, body: null }),
    'GET /rooms': () => ({ status: 200, body: [{ id: 'r1', name: '가족 모임' }] }),
  });
  renderAt('/settings/agents/connect');
  expect(await screen.findByRole('heading', { name: '피클 · 연결 코드로 연결됨' })).toBeVisible();
  expect(screen.getByRole('heading', { name: '닷츠' })).toBeVisible();
  const notes = screen.getAllByText('다들이 비서 종류를 직접 확인하지는 못해요.');
  expect(notes).toHaveLength(2);
  const note = notes[0] as HTMLElement;
  expect(note.closest('details')?.open).toBe(false);
  expect(note.closest('details')?.querySelector('summary')).toHaveTextContent('자세히 보기');
  fireEvent.click(note.closest('details')?.querySelector('summary') as HTMLElement);
  expect(note.closest('details')?.open).toBe(true);
  expect(screen.getAllByText(/의심되면 연결을 해제하세요/)).toHaveLength(2);
  expect(document.body.textContent).not.toMatch(/확인 안 됨|검증|미인증/);
});

it('T-16 single-prompt screen has no developer words or typing fields and copies a clean sentence', async () => {
  const clipboard: ReturnType<typeof vi.fn> = vi.fn(async () => {});
  Object.defineProperty(navigator, 'clipboard', {
    value: { writeText: clipboard },
    configurable: true,
  });
  const link = 'https://dadeul.app/join?token=aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa';
  const sentence = joinSentence(link);
  mockApi({
    'GET /auth/me': () => ({ status: 200, body: me }),
    'GET /agent-connections': () => ({ status: 200, body: [pickleConnection] }),
    'GET /pair/options': () => ({ status: 200, body: options }),
    'GET /pair/links/current': () => ({ status: 200, body: null }),
    'GET /rooms': () => ({ status: 200, body: [{ id: 'r1', name: '가족 모임' }] }),
    'POST /pair/links': () => ({
      status: 201,
      body: {
        request_id: 'req-a',
        room_id: 'r1',
        link,
        sentence,
        expires_at: new Date(Date.now() + 600_000).toISOString(),
      },
    }),
    'DELETE /pair/links/current': () => ({ status: 204 }),
  });
  renderAt('/settings/agents/connect');
  await screen.findByRole('heading', { name: '피클 · 연결 코드로 연결됨' });
  expect(document.querySelectorAll('input, textarea, select, [contenteditable]')).toHaveLength(0);
  fireEvent.click(await screen.findByRole('button', { name: JOIN_MESSAGES.bring_ai }));
  fireEvent.click(await screen.findByRole('button', { name: JOIN_MESSAGES.copy_sentence }));
  await waitFor(() => expect(clipboard).toHaveBeenCalledWith(sentence));
  for (const details of document.querySelectorAll('details')) details.open = true;
  const visible = (document.body.textContent ?? '')
    .replace(/https?:\/\/\S+/g, '')
    .replace(/‘[^’]*’/g, '');
  for (const word of [
    'MCP',
    'OAuth',
    'API',
    '토큰',
    '엔드포인트',
    'URL',
    '커넥터',
    'POST',
    'JSON',
    'HTTP',
    '서버',
    '인증',
    '대리인',
  ])
    expect(visible, word).not.toContain(word);
  const copied = String(clipboard.mock.calls[0]?.[0] ?? '')
    .replace(/https?:\/\/\S+/g, '')
    .replace(/‘[^’]*’/g, '');
  for (const word of ['MCP', 'OAuth', 'API', '토큰', 'URL', 'POST', 'JSON', '서버', '대리인'])
    expect(copied, word).not.toContain(word);
});
