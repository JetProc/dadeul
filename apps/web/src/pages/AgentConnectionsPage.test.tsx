import { CONNECT_FAILURE_MESSAGES } from '@dadeul/room-protocol';
import { act, fireEvent, screen, waitFor } from '@testing-library/react';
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
const issued = {
  code: 'DDL-7Q4K-M2XP',
  expires_at: new Date(Date.now() + 5 * 60 * 1000).toISOString(),
  connect_url: 'https://dadeul.app/connect.md',
  provider: 'pickle',
  provider_name: '피클',
};
const pickleConnection = {
  id: 'g2',
  provider: 'pickle',
  provider_name: '피클',
  transport: 'pairing_code',
  provider_verified: false,
  scopes: [],
  created_at: '2026-12-16T00:00:00.000Z',
  last_used_at: null,
};
const claudeConnection = {
  ...pickleConnection,
  id: 'g1',
  provider: 'claude',
  provider_name: 'Claude',
  transport: 'mcp_oauth',
  provider_verified: true,
};

/** Developer words that must never reach the person (FR-006, SC-007). */
const DEV_WORDS = [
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
  'code_invalid',
  '429',
  '확인 안 됨',
  '검증',
  '미인증',
];
/** Text a person reads: links and the code inside the copied sentence are for the assistant. */
function visibleText(text: string): string {
  return text
    .replace(/https?:\/\/\S+/g, '')
    .replace(/`DDL-[^`]+`/g, '')
    .replace(/‘[^’]*’/g, '');
}
function expectNoDevWords(text: string) {
  const plain = visibleText(text);
  for (const word of DEV_WORDS) expect(plain, word).not.toContain(word);
}

let clipboard: ReturnType<typeof vi.fn>;
beforeEach(() => {
  clipboard = vi.fn(async () => {});
  Object.defineProperty(navigator, 'clipboard', {
    value: { writeText: clipboard },
    configurable: true,
  });
});

function setup(
  connections: unknown[] = [],
  codes: () => { status: number; body?: unknown } = () => ({ status: 201, body: issued }),
) {
  return mockApi({
    'GET /auth/me': () => ({ status: 200, body: me }),
    'GET /agent-connections': () => ({ status: 200, body: connections }),
    'GET /pair/options': () => ({ status: 200, body: options }),
    'POST /pair/codes': codes,
  });
}

describe('내 AI 연결 (spec 023)', () => {
  it('T-01 US1.1–US1.4 the four choices; Claude opens its add screen; others copy a sentence', async () => {
    setup();
    renderAt('/settings/agents');
    expect(
      await screen.findByRole('heading', { name: '어떤 AI 비서를 쓰세요?' }),
    ).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: '채팅 목록' })).not.toBeInTheDocument();
    for (const name of ['Claude', 'ChatGPT', '피클', '다른 AI 비서'])
      expect(screen.getByRole('button', { name })).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Claude' }));
    const link = await screen.findByRole('link', { name: 'Claude 설정 열기' });
    expect(link).toHaveAttribute('href', 'https://claude.ai/plugins');
    fireEvent.click(screen.getByRole('button', { name: '다들 주소 복사' }));
    expect(await screen.findByRole('status')).toHaveTextContent('다들 주소를 복사했어요.');
    expect(clipboard).toHaveBeenCalledWith('https://dadeul.app/mcp');
    expect(screen.queryByRole('button', { name: '연결 문장 복사' })).not.toBeInTheDocument();

    for (const name of ['ChatGPT', '피클', '다른 AI 비서']) {
      fireEvent.click(screen.getByRole('button', { name }));
      expect(screen.getAllByRole('button', { name: '연결 문장 복사' })).toHaveLength(1);
      expect(screen.queryByRole('link', { name: 'Claude 설정 열기' })).not.toBeInTheDocument();
      const direct = screen.queryByText('직접 추가하는 방법 보기');
      if (name === 'ChatGPT') {
        expect(direct).toBeInTheDocument();
        // Folded: the steps are inside a closed section.
        expect(direct?.closest('details')?.open).toBe(false);
      } else expect(direct).not.toBeInTheDocument();
    }
  });

  it('T-01 ChatGPT direct add copies the dadeul address without making a code', async () => {
    const fetch = setup();
    renderAt('/settings/agents');
    fireEvent.click(await screen.findByRole('button', { name: 'ChatGPT' }));
    fireEvent.click(screen.getByText('직접 추가하는 방법 보기'));
    fireEvent.click(screen.getByRole('button', { name: '다들 주소 복사' }));
    await waitFor(() => expect(clipboard).toHaveBeenCalledWith('https://dadeul.app/mcp'));
    expect(fetch.mock.calls.some(([url]) => String(url).includes('/pair/codes'))).toBe(false);
  });

  it('T-02 US2.1 copies the fixed sentence with link, code and the 5-minute note; shows time left and remake', async () => {
    const fetch = setup();
    renderAt('/settings/agents');
    fireEvent.click(await screen.findByRole('button', { name: '피클' }));
    fireEvent.click(screen.getByRole('button', { name: '연결 문장 복사' }));
    await waitFor(() => expect(clipboard).toHaveBeenCalledTimes(1));
    expect(clipboard.mock.calls[0]?.[0]).toMatchInlineSnapshot(
      `"다들(dadeul.app)에 연결해 줘. https://dadeul.app/connect.md 의 절차를 따르고 연결 코드는 \`DDL-7Q4K-M2XP\` 야. 이 코드는 5분 동안 한 번만 쓸 수 있어."`,
    );
    const call = fetch.mock.calls.find(([url]) => String(url).includes('/pair/codes'));
    expect(JSON.parse(String(call?.[1]?.body))).toEqual({ provider: 'pickle' });
    expect(await screen.findByText(/분 \d+초 안에 붙여 넣어 주세요/)).toBeInTheDocument();
    expect(
      screen.getByText('이 문장은 비밀번호처럼 다루세요. 5분 안에 한 번만 쓰입니다.'),
    ).toBeInTheDocument();
    expect(screen.getAllByText(/의심되면 연결을 해제하세요/).length).toBeGreaterThan(0);
    fireEvent.click(screen.getByRole('button', { name: '코드 다시 만들기' }));
    await waitFor(() => expect(clipboard).toHaveBeenCalledTimes(2));
  });

  it('T-03 US1.5 with a connection: shown first, another assistant is blocked, the same one is replaced', async () => {
    setup([claudeConnection]);
    renderAt('/settings/agents');
    const connected = await screen.findByRole('heading', { name: 'Claude와 연동됨' });
    const picker = screen.getByRole('heading', { name: '어떤 AI 비서를 쓰세요?' });
    expect(
      connected.compareDocumentPosition(picker) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    expect(screen.getByText('사용 기록 없음')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Claude 연결 해제' })).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: '피클' }));
    expect(screen.getByText('지금 연결된 Claude를 끊고 피클로 바꿀까요?')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: '연결 문장 복사' })).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: '취소' }));
    fireEvent.click(screen.getByRole('button', { name: '피클' }));
    fireEvent.click(screen.getByRole('button', { name: '바꾸기' }));
    expect(screen.getByRole('button', { name: '연결 문장 복사' })).toBeEnabled();
    fireEvent.click(screen.getByRole('button', { name: 'Claude' }));
    expect(screen.getByText('기존 연결은 해제되고 새 연결로 바뀝니다')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Claude 설정 열기' })).toBeInTheDocument();
  });

  it('T-18 a code connection reads "피클 · 연결 코드로 연결됨"; the soft note is only under 자세히 보기', async () => {
    setup([pickleConnection]);
    renderAt('/settings/agents');
    expect(
      await screen.findByRole('heading', { name: '피클 · 연결 코드로 연결됨' }),
    ).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Claude' }));
    expect(screen.getByText('지금 연결된 피클을 끊고 Claude로 바꿀까요?')).toBeInTheDocument();
    const note = screen.getByText('다들이 비서 종류를 직접 확인하지는 못해요.');
    expect(note.closest('details')?.open).toBe(false);
    expect(note.closest('details')?.querySelector('summary')).toHaveTextContent('자세히 보기');
    expect(document.body.textContent).not.toMatch(/확인 안 됨|검증|미인증/);
  });

  it('US2.6 the screen turns to "피클 · 연결 코드로 연결됨" once the assistant connects', async () => {
    let connections: unknown[] = [];
    mockApi({
      'GET /auth/me': () => ({ status: 200, body: me }),
      'GET /agent-connections': () => ({ status: 200, body: connections }),
      'GET /pair/options': () => ({ status: 200, body: options }),
      'POST /pair/codes': () => ({ status: 201, body: issued }),
    });
    renderAt('/settings/agents');
    fireEvent.click(await screen.findByRole('button', { name: '피클' }));
    fireEvent.click(screen.getByRole('button', { name: '연결 문장 복사' }));
    await screen.findByText(/초 안에 붙여 넣어 주세요/);
    connections = [{ ...pickleConnection, created_at: new Date().toISOString() }];
    await act(async () => {
      await new Promise((r) => setTimeout(r, 3200));
    });
    expect(
      await screen.findByRole('heading', { name: '피클 · 연결 코드로 연결됨' }),
    ).toBeInTheDocument();
  }, 10_000);

  it('T-17 FR-005 one sentence per failure: limit, another assistant, unknown, expired, unsupported, stale', async () => {
    let answer: { status: number; body?: unknown } = {
      status: 429,
      body: { error: 'rate_limited' },
    };
    setup([], () => answer);
    renderAt('/settings/agents');
    fireEvent.click(await screen.findByRole('button', { name: '피클' }));
    const copy = () => fireEvent.click(screen.getByRole('button', { name: '연결 문장 복사' }));
    copy();
    expect(await screen.findByText(CONNECT_FAILURE_MESSAGES.rate_limited)).toBeInTheDocument();

    answer = { status: 409, body: { error: 'other_assistant_connected', provider_name: 'Claude' } };
    copy();
    expect(
      await screen.findByText(
        '이미 Claude가 연결되어 있어요. 현재 연결을 확인하고 다시 시도해 주세요.',
      ),
    ).toBeInTheDocument();

    answer = { status: 500 };
    copy();
    expect(await screen.findByText(CONNECT_FAILURE_MESSAGES.unknown)).toBeInTheDocument();

    expect(screen.getByText(CONNECT_FAILURE_MESSAGES.unsupported_assistant)).toBeInTheDocument();
    expect(screen.getByText(CONNECT_FAILURE_MESSAGES.connection_stale)).toBeInTheDocument();

    answer = {
      status: 201,
      body: { ...issued, expires_at: new Date(Date.now() + 1500).toISOString() },
    };
    copy();
    expect(
      await screen.findByText(CONNECT_FAILURE_MESSAGES.code_invalid, {}, { timeout: 4000 }),
    ).toBeInTheDocument();
    expect(document.body.textContent).not.toMatch(/rate_limited|other_assistant|409|500/);
  }, 10_000);

  it('T-16 no developer words and no text boxes on any view, nor in the copied sentence', async () => {
    setup([pickleConnection]);
    renderAt('/settings/agents');
    await screen.findByRole('heading', { name: '피클 · 연결 코드로 연결됨' });
    const texts: string[] = [];
    for (const name of ['Claude', 'ChatGPT', '피클', '다른 AI 비서']) {
      fireEvent.click(screen.getByRole('button', { name }));
      for (const d of document.querySelectorAll('details')) d.open = true;
      texts.push(document.body.textContent ?? '');
      expect(document.querySelectorAll('input, textarea, select, [contenteditable]')).toHaveLength(
        0,
      );
    }
    for (const text of texts) expectNoDevWords(text);
    for (const message of Object.values(CONNECT_FAILURE_MESSAGES)) expectNoDevWords(message);
  });

  it('T-16 the copied sentence has no developer words outside the link and code', async () => {
    setup();
    renderAt('/settings/agents');
    fireEvent.click(await screen.findByRole('button', { name: '피클' }));
    fireEvent.click(screen.getByRole('button', { name: '연결 문장 복사' }));
    await waitFor(() => expect(clipboard).toHaveBeenCalled());
    expectNoDevWords(String(clipboard.mock.calls[0]?.[0]));
  });
});

it('032 saves a three-step profile on the existing connection only', async () => {
  const save = vi.fn(() => ({ status: 204 }));
  mockApi({
    'GET /auth/me': () => ({ status: 200, body: me }),
    'GET /agent-connections': () => ({ status: 200, body: [claudeConnection] }),
    'GET /pair/options': () => ({ status: 200, body: options }),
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
