import { LINK_MESSAGES, linkSentence } from '@dadeul/room-protocol';
import { fireEvent, screen, waitFor } from '@testing-library/react';
import { mockApi } from '../test/fetch-mock';
import { renderAt } from '../test/render';

const me = { id: 'u1', displayName: '민지', email: null };
const options = {
  assistants: [
    { id: 'claude', name: 'Claude' },
    { id: 'chatgpt', name: 'ChatGPT' },
    { id: 'pickle', name: '피클' },
    { id: 'other', name: '다른 AI 비서' },
  ],
  mcp_url: 'https://dadeul.app/mcp',
  connect_url: 'https://dadeul.app/connect.md',
};
const linkA = {
  request_id: 'req-a',
  link: 'https://dadeul.app/j/secret-aaaa',
  sentence: linkSentence('https://dadeul.app/j/secret-aaaa'),
  expires_at: new Date(Date.now() + 5 * 60 * 1000).toISOString(),
};
const linkB = {
  ...linkA,
  request_id: 'req-b',
  link: 'https://dadeul.app/j/secret-bbbb',
  sentence: linkSentence('https://dadeul.app/j/secret-bbbb'),
};
const pending = {
  request_id: 'req-a',
  status: 'pending',
  expires_at: linkA.expires_at,
  phrase: '노란 우산',
  provider: 'claude',
  provider_name: 'Claude',
  provider_verified: false,
  confirmation:
    'Claude 연결 요청 · 비서 종류는 직접 확인해 주세요. 두 곳에 ‘노란 우산’이 보이나요? 허용한 대화를 읽고, 내 정보를 정리하고, 내 이름으로 답할 수 있어요.',
  capabilities: '허용한 대화를 읽고, 내 정보를 정리하고, 내 이름으로 답할 수 있어요.',
  existing_connection: { id: 'g1', provider: 'claude', provider_name: 'Claude' },
  warning: LINK_MESSAGES.existing_warning,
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

let clipboard: ReturnType<typeof vi.fn>;
beforeEach(() => {
  clipboard = vi.fn(async () => {});
  Object.defineProperty(navigator, 'clipboard', {
    value: { writeText: clipboard },
    configurable: true,
  });
});

function setup(extra: Record<string, (body: unknown) => { status: number; body?: unknown }> = {}) {
  return mockApi({
    'GET /auth/me': () => ({ status: 200, body: me }),
    'GET /agent-connections': () => ({ status: 200, body: [] }),
    'GET /pair/options': () => ({ status: 200, body: options }),
    'GET /pair/links/current': () => ({ status: 200, body: null }),
    ...extra,
  });
}

describe('link prompt connection (spec 035 FR-001–FR-005)', () => {
  it('FR-001 pressing 내 AI 데려오기 shows one sentence, copies it, counts down, cancels and remakes', async () => {
    let issued = linkA;
    const fetch = setup({
      'POST /pair/links': () => ({ status: 201, body: issued }),
      'DELETE /pair/links/current': () => ({ status: 204 }),
    });
    renderAt('/settings/agents');
    const start = await screen.findByRole('button', { name: '내 AI 데려오기' });
    fireEvent.click(start);
    expect(await screen.findByText(linkA.sentence)).toBeVisible();
    expect(screen.getByRole('button', { name: '문장 복사' })).toBeVisible();
    expect(screen.getByRole('button', { name: '취소' })).toBeVisible();
    expect(screen.getByRole('button', { name: '다시 만들기' })).toBeVisible();
    expect(screen.getByText(/남은 시간 \d+분 \d+초/)).toBeVisible();
    expect(screen.getByText(LINK_MESSAGES.only_my_ai_chat)).toBeVisible();

    fireEvent.click(screen.getByRole('button', { name: '문장 복사' }));
    await waitFor(() => expect(clipboard).toHaveBeenCalledWith(linkA.sentence));
    expect(await screen.findByText('문장을 복사했어요.')).toBeVisible();

    issued = linkB;
    fireEvent.click(screen.getByRole('button', { name: '다시 만들기' }));
    expect(await screen.findByText(linkB.sentence)).toBeVisible();
    expect(screen.queryByText(linkA.sentence)).not.toBeInTheDocument();
    expect(fetch.mock.calls.filter(([url]) => String(url).endsWith('/pair/links'))).toHaveLength(2);

    fireEvent.click(screen.getByRole('button', { name: '취소' }));
    expect(await screen.findByText(LINK_MESSAGES.link_invalid)).toBeVisible();
    await waitFor(() =>
      expect(fetch.mock.calls.some(([url]) => String(url).endsWith('/pair/links/current'))).toBe(
        true,
      ),
    );
  });

  it('FR-001 copy failure tells the person to long-press the sentence', async () => {
    clipboard.mockRejectedValueOnce(new Error('Permission denied'));
    setup({ 'POST /pair/links': () => ({ status: 201, body: linkA }) });
    renderAt('/settings/agents');
    fireEvent.click(await screen.findByRole('button', { name: '내 AI 데려오기' }));
    fireEvent.click(await screen.findByRole('button', { name: '문장 복사' }));
    expect(await screen.findByText(LINK_MESSAGES.copy_failed)).toBeVisible();
    expect(screen.getByText(linkA.sentence)).toBeVisible();
  });

  it('FR-002/003 compares the phrase, shows the existing connection and warning, and approves once', async () => {
    let current: unknown = pending;
    const decisions: unknown[] = [];
    const fetch = setup({
      'GET /pair/links/current': () => ({ status: 200, body: current }),
      'POST /pair/links/req-a/decision': (body) => {
        decisions.push(body);
        current = { ...pending, status: 'approved' };
        return { status: 200, body: current };
      },
    });
    renderAt('/settings/agents');
    expect(await screen.findByText(pending.confirmation)).toBeVisible();
    expect(screen.getByText('노란 우산')).toBeVisible();
    expect(screen.getByText('지금 연결된 비서: Claude')).toBeVisible();
    expect(screen.getByText(LINK_MESSAGES.existing_warning)).toBeVisible();
    expect(screen.getByText(/거절하고 새 문장을 만들어 주세요/)).toBeVisible();
    fireEvent.click(screen.getByRole('button', { name: '내 AI 맞아요' }));
    await waitFor(() => expect(decisions).toEqual([{ approve: true }]));
    expect(await screen.findByText(/승인했어요/)).toBeVisible();
    const call = fetch.mock.calls.find(([url]) => String(url).includes('/decision'));
    expect(JSON.parse(String(call?.[1]?.body))).toEqual({ approve: true });
  });

  it('FR-002/003 rejecting ends the request and shows the dead-link message', async () => {
    let current: unknown = pending;
    setup({
      'GET /pair/links/current': () => ({ status: 200, body: current }),
      'POST /pair/links/req-a/decision': () => {
        current = null;
        return { status: 200, body: { status: 'rejected' } };
      },
    });
    renderAt('/settings/agents');
    fireEvent.click(await screen.findByRole('button', { name: '거절' }));
    expect(await screen.findByText(LINK_MESSAGES.link_invalid)).toBeVisible();
    await waitFor(() => expect(screen.queryByText(pending.confirmation)).not.toBeInTheDocument());
  });

  it('FR-002 an unknown request (404 on approval) asks for a new sentence', async () => {
    setup({
      'GET /pair/links/current': () => ({ status: 200, body: pending }),
      'POST /pair/links/req-a/decision': () => ({ status: 404, body: {} }),
    });
    renderAt('/settings/agents');
    fireEvent.click(await screen.findByRole('button', { name: '내 AI 맞아요' }));
    expect(await screen.findByText(LINK_MESSAGES.mismatch)).toBeVisible();
  });

  it('FR-003 cancel and disconnect end pending requests, and the current connection is shown first', async () => {
    const fetch = setup({
      'GET /agent-connections': () => ({ status: 200, body: [claudeConnection] }),
      'DELETE /agent-connections/g1': () => ({ status: 204, body: undefined }),
      'POST /pair/links': () => ({ status: 201, body: linkA }),
      'DELETE /pair/links/current': () => ({ status: 204 }),
    });
    renderAt('/settings/agents');
    expect(await screen.findByRole('heading', { name: 'Claude와 연동됨' })).toBeVisible();
    expect(screen.getByText('사용 기록 없음')).toBeVisible();
    fireEvent.click(screen.getByRole('button', { name: 'Claude 연결 해제' }));
    await waitFor(() =>
      expect(
        fetch.mock.calls.some(
          ([url, init]) =>
            String(url).endsWith('/agent-connections/g1') && init?.method === 'DELETE',
        ),
      ).toBe(true),
    );
    expect(screen.queryByRole('heading', { name: 'Claude와 연동됨' })).toBeInTheDocument();
  });

  it('FR-004 link-open fallback has settings, address copy, steps, sign-in and unsupported guidance', async () => {
    setup();
    renderAt('/settings/agents');
    const summary = await screen.findByText(LINK_MESSAGES.link_not_open);
    fireEvent.click(summary);
    expect(screen.getByRole('link', { name: '비서 설정 열기' })).toHaveAttribute(
      'href',
      'https://claude.ai/plugins',
    );
    fireEvent.click(screen.getByRole('button', { name: '다들 주소 복사' }));
    expect(await screen.findByText('다들 주소를 복사했어요.')).toBeVisible();
    expect(clipboard).toHaveBeenCalledWith('https://dadeul.app/mcp');
    expect(screen.getByText('비서에서 연결 추가를 누르고 주소를 붙여 넣으세요')).toBeVisible();
    expect(screen.getByRole('link', { name: '다들로 로그인' })).toHaveAttribute('href', '/sign-in');
    expect(screen.getByText(LINK_MESSAGES.unsupported)).toBeVisible();
  });

  it('uses no developer words in visible product copy', async () => {
    setup({ 'POST /pair/links': () => ({ status: 201, body: linkA }) });
    renderAt('/settings/agents');
    fireEvent.click(await screen.findByRole('button', { name: '내 AI 데려오기' }));
    await screen.findByText(linkA.sentence);
    for (const d of document.querySelectorAll('details')) d.open = true;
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
      'provider',
      'pairing',
      'check_invalid',
      '대리인',
    ])
      expect(visible, word).not.toContain(word);
  });
});

it('032 saves a three-step profile on the existing connection only', async () => {
  const save = vi.fn(() => ({ status: 204 }));
  mockApi({
    'GET /auth/me': () => ({ status: 200, body: me }),
    'GET /agent-connections': () => ({ status: 200, body: [claudeConnection] }),
    'GET /pair/options': () => ({ status: 200, body: options }),
    'GET /pair/links/current': () => ({ status: 200, body: null }),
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
