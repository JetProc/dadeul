import { JOIN_MESSAGES, JOIN_SERVICE_NAMES, joinSentence } from '@dadeul/room-protocol';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { currentLinkKey } from '../../api/agents';
import { mockApi } from '../../test/fetch-mock';
import { renderAt } from '../../test/render';
import { ConnectLink } from './ConnectLink';

const me = { id: 'u1', displayName: '민지', email: null, csrf_token: 'synthetic-a' };
const room = { id: 'r1', name: '가족 모임' };
const linkA = {
  request_id: 'req-a',
  room_id: 'r1',
  link: 'https://dadeul.app/join?token=aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',
  sentence: joinSentence('https://dadeul.app/join?token=aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa'),
  expires_at: new Date(Date.now() + 10 * 60 * 1000).toISOString(),
};
const linkB = {
  ...linkA,
  request_id: 'req-b',
  link: 'https://dadeul.app/join?token=bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb',
  sentence: joinSentence('https://dadeul.app/join?token=bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb'),
};
const issuedCurrent = {
  request_id: 'req-a',
  room_id: 'r1',
  room_name: '가족 모임',
  status: 'issued',
  expires_at: linkA.expires_at,
  user_code: '0042',
  existing_connection: null,
};
const pending = {
  request_id: 'req-a',
  room_id: 'r1',
  room_name: '가족 모임',
  status: 'full_pending',
  expires_at: linkA.expires_at,
  user_code: '0042',
  provider: 'dots',
  provider_name: '닷츠',
  provider_verified: false,
  confirmation: '닷츠 연결 요청이에요. 비서 종류는 직접 확인해 주세요.',
  capabilities:
    '허용한 대화를 읽고, 내 정보를 정리하고, 내 이름으로 답을 보낼 수 있어요. 새 소식을 기다렸다가 확인할 수 있어요.',
  existing_connection: { id: 'g1', provider: 'claude', provider_name: 'Claude' },
  warning: JOIN_MESSAGES.existing_warning,
};
const options = {
  assistants: [],
  mcp_url: 'https://dadeul.app/mcp',
  connect_url: 'https://dadeul.app/connect.md',
};

let clipboard: ReturnType<typeof vi.fn>;
afterEach(() => vi.restoreAllMocks());
beforeEach(() => {
  vi.spyOn(document, 'cookie', 'get').mockReturnValue('dadeul_csrf=synthetic-a');
  clipboard = vi.fn(async () => {});
  Object.defineProperty(navigator, 'clipboard', {
    value: { writeText: clipboard },
    configurable: true,
  });
});

function setup(extra: Record<string, (body: unknown) => { status: number; body?: unknown }> = {}) {
  return mockApi({
    'GET /auth/me': () => ({ status: 200, body: me }),
    'GET /auth/csrf': () => ({ status: 200, body: { csrf_token: me.csrf_token } }),
    'GET /agent-connections': () => ({ status: 200, body: [] }),
    'GET /pair/options': () => ({ status: 200, body: options }),
    'GET /pair/links/current': () => ({ status: 200, body: null }),
    'GET /rooms': () => ({ status: 200, body: [room] }),
    ...extra,
  });
}

describe('내 AI 데려오기 connect screen (spec 035 US1)', () => {
  it('US1.1/US1.2 shows six service chips, header, pre-copy warning, copy box and exact sentence', async () => {
    setup({
      'POST /pair/links': () => ({ status: 201, body: linkA }),
    });
    renderAt('/settings/agents/connect');
    expect(
      await screen.findByRole('heading', {
        name: JOIN_MESSAGES.header,
      }),
    ).toBeVisible();
    expect(screen.getByText(JOIN_MESSAGES.header_note)).toBeVisible();
    const chips = screen.getByRole('list', { name: '연결할 수 있는 AI 비서' });
    for (const name of JOIN_SERVICE_NAMES) expect(chips).toHaveTextContent(name);
    for (const name of JOIN_SERVICE_NAMES)
      expect(screen.queryByRole('button', { name })).not.toBeInTheDocument();
    fireEvent.click(await screen.findByRole('button', { name: JOIN_MESSAGES.bring_ai }));
    expect(await screen.findByText(linkA.sentence)).toBeVisible();
    expect(linkA.sentence).toMatch(
      /^아래 dadeul\.app 링크만 열고 안내를 따라 다들에 내 AI 비서를 연결해 줘\. https:\/\/dadeul\.app\/join\?token=[A-Za-z0-9_-]{32,}$/,
    );
    const warning = screen.getByText(JOIN_MESSAGES.pre_copy_warning);
    const copy = screen.getByRole('button', { name: JOIN_MESSAGES.copy_sentence });
    expect(warning.compareDocumentPosition(copy) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(screen.getByRole('button', { name: JOIN_MESSAGES.cancel_link })).toBeVisible();
    expect(screen.getByRole('button', { name: JOIN_MESSAGES.remake })).toBeVisible();
    expect(screen.getByText(/남은 시간 \d+분 \d+초/)).toBeVisible();
    // No extra code/token block, no text boxes.
    expect(screen.getAllByText(/https:\/\/dadeul\.app\/join\?token=/).length).toBeGreaterThan(0);
    expect(screen.queryByRole('textbox')).not.toBeInTheDocument();
  });

  it('keeps one flat connect card: numbered steps, plain service icons and one full-width copy action', async () => {
    setup({ 'POST /pair/links': () => ({ status: 201, body: linkA }) });
    renderAt('/settings/agents/connect');
    const heading = await screen.findByRole('heading', { name: JOIN_MESSAGES.header });
    expect(heading.closest('.felt-surface')).toBeTruthy();
    const chips = screen.getByRole('list', { name: '연결할 수 있는 AI 비서' });
    const items = [...chips.querySelectorAll('li')];
    expect(items.map((item) => item.textContent)).toEqual([...JOIN_SERVICE_NAMES]);
    // Not selectable, so the services must not look like buttons.
    for (const item of items) expect(item).not.toHaveClass('felt-chip');
    expect(chips.querySelectorAll('img[data-service]')).toHaveLength(JOIN_SERVICE_NAMES.length);
    const steps = screen.getByRole('list', { name: '연결 순서' });
    expect([...steps.querySelectorAll('li')].map((li) => li.textContent)).toEqual([
      `1${JOIN_MESSAGES.step_copy}`,
      `2${JOIN_MESSAGES.step_paste}`,
      `3${JOIN_MESSAGES.step_approve}`,
    ]);
    expect(chips.querySelectorAll('button, a, [role="button"]')).toHaveLength(0);
    const bring = screen.getByRole('button', { name: JOIN_MESSAGES.bring_ai });
    expect(bring).toHaveClass('felt-brand');
    expect(document.querySelector('section[aria-labelledby="bring-ai"]')?.className).not.toMatch(
      /dashed/,
    );
    fireEvent.click(bring);
    expect(await screen.findByText(linkA.sentence)).toBeVisible();
    const copy = screen.getByRole('button', { name: JOIN_MESSAGES.copy_sentence });
    expect(copy).toHaveClass('felt-brand', 'w-full');
    // Link steps are stitched sections of the same card, never nested felt cards.
    expect(copy.closest('.felt-card')).toBeNull();
    expect(copy.closest('.felt-step')).toBeTruthy();
    for (const name of [JOIN_MESSAGES.remake, JOIN_MESSAGES.cancel_link])
      expect(screen.getByRole('button', { name })).toHaveClass('felt-compact');
    expect(screen.getAllByRole('button', { name: JOIN_MESSAGES.copy_sentence })).toHaveLength(1);
    for (const name of JOIN_SERVICE_NAMES)
      expect(screen.queryByRole('button', { name })).not.toBeInTheDocument();
  });

  it('US1.3 copies the whole sentence and shows the long-press message on refusal', async () => {
    setup({ 'POST /pair/links': () => ({ status: 201, body: linkA }) });
    renderAt('/settings/agents/connect');
    fireEvent.click(await screen.findByRole('button', { name: JOIN_MESSAGES.bring_ai }));
    fireEvent.click(await screen.findByRole('button', { name: JOIN_MESSAGES.copy_sentence }));
    await waitFor(() => expect(clipboard).toHaveBeenCalledWith(linkA.sentence));
    expect(await screen.findByText('문장을 복사했어요.')).toBeVisible();
    clipboard.mockRejectedValueOnce(new Error('denied'));
    fireEvent.click(screen.getByRole('button', { name: JOIN_MESSAGES.copy_sentence }));
    expect(await screen.findByText(JOIN_MESSAGES.copy_failed)).toBeVisible();
  });

  it('US1.4 remaking creates a new token and cancelling ends the active link', async () => {
    let issued = linkA;
    const fetch = setup({
      'POST /pair/links': () => ({ status: 201, body: issued }),
      'POST /pair/links/req-b/cancel': () => ({ status: 204 }),
    });
    renderAt('/settings/agents/connect');
    fireEvent.click(await screen.findByRole('button', { name: JOIN_MESSAGES.bring_ai }));
    await screen.findByText(linkA.sentence);
    issued = linkB;
    fireEvent.click(screen.getByRole('button', { name: JOIN_MESSAGES.remake }));
    expect(await screen.findByText(linkB.sentence)).toBeVisible();
    expect(screen.queryByText(linkA.sentence)).not.toBeInTheDocument();
    expect(fetch.mock.calls.filter(([url]) => String(url).endsWith('/pair/links'))).toHaveLength(2);
    fireEvent.click(screen.getByRole('button', { name: JOIN_MESSAGES.cancel_link }));
    expect(await screen.findByText(JOIN_MESSAGES.link_invalid)).toBeVisible();
    expect(fetch).toHaveBeenCalledWith(
      expect.stringMatching(/\/pair\/links\/req-b\/cancel$/),
      expect.objectContaining({
        method: 'POST',
        body: JSON.stringify({ expected_owner_id: me.id }),
        headers: expect.objectContaining({ 'X-CSRF-Token': me.csrf_token }),
      }),
    );
  });

  it('US1.5 shows the same 4-digit number and exact prompt, approving with the number and rejecting without it', async () => {
    let current: unknown = pending;
    const decisions: unknown[] = [];
    setup({
      'GET /pair/links/current': () => ({ status: 200, body: current }),
      'POST /pair/links/req-a/decision': (body) => {
        decisions.push(body);
        current = { ...pending, status: 'full_approved' };
        return { status: 200, body: { status: 'approved' } };
      },
    });
    renderAt('/settings/agents/connect');
    expect(await screen.findByText(pending.confirmation)).toBeVisible();
    expect(screen.getByText(JOIN_MESSAGES.number_guide)).toBeVisible();
    expect(screen.getByLabelText('4자리 숫자')).toHaveTextContent('0042');
    expect(screen.getByText(JOIN_MESSAGES.approve_prompt_a)).toBeVisible();
    expect(screen.getByText(JOIN_MESSAGES.existing_warning)).toBeVisible();
    expect(screen.getByText(pending.capabilities)).toBeVisible();
    fireEvent.click(screen.getByRole('button', { name: JOIN_MESSAGES.approve }));
    await waitFor(() => expect(decisions).toEqual([{ approve: true, user_code: '0042' }]));
    expect(await screen.findByText(/승인했어요/)).toBeVisible();
  });

  it('US1.5 rejecting sends no number and ends the request', async () => {
    let current: unknown = pending;
    const decisions: unknown[] = [];
    setup({
      'GET /pair/links/current': () => ({ status: 200, body: current }),
      'POST /pair/links/req-a/decision': (body) => {
        decisions.push(body);
        current = null;
        return { status: 200, body: { status: 'rejected' } };
      },
    });
    renderAt('/settings/agents/connect');
    fireEvent.click(await screen.findByRole('button', { name: JOIN_MESSAGES.reject }));
    await waitFor(() => expect(decisions).toEqual([{ approve: false }]));
    expect(await screen.findByText(JOIN_MESSAGES.link_invalid)).toBeVisible();
  });

  it('drops the previous owner’s summary link and rooms when focus detects an account change', async () => {
    let switched = false;
    let approved = false;
    const summaryLink = 'https://dadeul.app/join/summary?pass=synthetic-owner-a';
    setup({
      'GET /auth/me': () => ({
        status: 200,
        body: switched
          ? { ...me, id: 'u2', aiGate: { connected: false, activeGrantCount: 0 } }
          : me,
      }),
      'GET /rooms': () => ({
        status: 200,
        body: switched ? [{ id: 'r2', name: '둘째 모임' }] : [room],
      }),
      'GET /pair/links/current': () => ({
        status: 200,
        body: switched
          ? null
          : { ...issuedCurrent, status: approved ? 'read_only_approved' : 'issued' },
      }),
      'POST /pair/links/req-a/read-only': () => {
        approved = true;
        return {
          status: 200,
          body: { status: 'approved', room_name: room.name, summary_link: summaryLink },
        };
      },
    });
    renderAt('/settings/agents/connect');
    fireEvent.click(await screen.findByRole('button', { name: JOIN_MESSAGES.read_only_approve }));
    expect(await screen.findByText(summaryLink)).toBeVisible();
    switched = true;
    fireEvent.focus(window);
    await screen.findByRole('textbox', { name: '초대 코드' });
    expect(screen.queryByText(summaryLink)).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: JOIN_MESSAGES.copy_summary_link })).toBeNull();
    expect(screen.queryAllByText(room.name)).toHaveLength(0);
    expect(await screen.findByRole('button', { name: '둘째 모임' })).toBeVisible();
  });

  it('US4.2 read-only approval selects include items and shows summary link once with warning before copy', async () => {
    const bodies: unknown[] = [];
    const summaryLink = 'https://dadeul.app/join/summary?pass=secret-pass';
    setup({
      'GET /pair/links/current': () => ({ status: 200, body: issuedCurrent }),
      'POST /pair/links/req-a/read-only': (body) => {
        bodies.push(body);
        return {
          status: 200,
          body: {
            status: 'approved',
            room_name: '가족 모임',
            user_code: '0042',
            summary_link: summaryLink,
            expires_at: new Date(Date.now() + 5 * 60 * 1000).toISOString(),
          },
        };
      },
      'DELETE /pair/links/req-a/read-only': () => ({ status: 204 }),
    });
    renderAt('/settings/agents/connect');
    expect(await screen.findByText(JOIN_MESSAGES.approve_prompt_b)).toBeVisible();
    expect(screen.getAllByText('가족 모임').length).toBeGreaterThan(0);
    // Only one way to end the link: no second 취소/거절 beside the read-only approval.
    expect(screen.getAllByRole('button', { name: JOIN_MESSAGES.cancel_link })).toHaveLength(1);
    expect(screen.queryByRole('button', { name: JOIN_MESSAGES.reject })).not.toBeInTheDocument();
    expect(screen.getByLabelText('4자리 숫자')).toHaveTextContent('0042');
    expect(screen.getByLabelText(JOIN_MESSAGES.include_plan)).toBeChecked();
    expect(screen.getByLabelText(JOIN_MESSAGES.include_messages)).toBeChecked();
    fireEvent.click(screen.getByRole('button', { name: JOIN_MESSAGES.read_only_approve }));
    await waitFor(() =>
      expect(bodies).toEqual([{ approve: true, include: ['plan', 'messages'], user_code: '0042' }]),
    );
    expect(await screen.findByText(JOIN_MESSAGES.read_only_complete)).toBeVisible();
    // A stale issued snapshot must not offer a second, unscoped cancellation path.
    expect(screen.queryByRole('button', { name: JOIN_MESSAGES.cancel_link }) === null).toBe(true);
    const warning = screen.getByText(JOIN_MESSAGES.summary_link_warning);
    const copy = screen.getByRole('button', { name: JOIN_MESSAGES.copy_summary_link });
    expect(warning.compareDocumentPosition(copy) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    fireEvent.click(copy);
    await waitFor(() => expect(clipboard).toHaveBeenCalledWith(summaryLink));
    fireEvent.click(screen.getByRole('button', { name: JOIN_MESSAGES.read_only_stop }));
    expect(await screen.findByText(JOIN_MESSAGES.read_only_ended)).toBeVisible();
  });

  it('US1.6 advanced connection is collapsed by default, has no assistant picker, and expands on request', async () => {
    setup({
      'POST /pair/links': () => ({ status: 201, body: linkA }),
    });
    renderAt('/settings/agents/connect');
    const title = await screen.findByText(JOIN_MESSAGES.advanced_title);
    const details = title.closest('details');
    expect(details?.open).toBe(false);
    // The summary is a short label; the explanation lives inside.
    expect(details?.querySelector('summary')).toHaveTextContent(
      `${JOIN_MESSAGES.advanced_title}${JOIN_MESSAGES.advanced_hint}`,
    );
    fireEvent.click(screen.getByText(JOIN_MESSAGES.advanced_hint));
    expect(details?.open).toBe(true);
    expect(screen.getByText(JOIN_MESSAGES.link_not_open)).toBeVisible();
    expect(screen.getByRole('link', { name: JOIN_MESSAGES.advanced_direct })).toHaveAttribute(
      'href',
      'https://claude.ai/plugins',
    );
    expect(screen.getByText(JOIN_MESSAGES.advanced_steps)).toBeVisible();
    expect(screen.getByText(JOIN_MESSAGES.link_fallback)).toBeVisible();
    // No self-referring "고급 연결을 확인해 주세요" inside 고급 연결.
    expect(details?.textContent).not.toContain('고급 연결을 확인');
    expect(
      screen.queryByRole('link', { name: JOIN_MESSAGES.advanced_sign_in }),
    ).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: JOIN_MESSAGES.advanced_copy_address }));
    await waitFor(() => expect(clipboard).toHaveBeenCalledWith('https://dadeul.app/mcp'));
    // No assistant selection buttons or tabs.
    for (const name of JOIN_SERVICE_NAMES)
      expect(screen.queryByRole('button', { name })).not.toBeInTheDocument();
  });
});

it('US1.6 shows the sign-in link in advanced connection only for signed-out visitors', async () => {
  mockApi({
    'GET /auth/me': () => ({ status: 401, body: { error: 'unauthorized' } }),
    'GET /agent-connections': () => ({ status: 200, body: [] }),
    'GET /pair/options': () => ({ status: 200, body: options }),
    'GET /pair/links/current': () => ({ status: 200, body: null }),
    'GET /rooms': () => ({ status: 200, body: [room] }),
  });
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={queryClient}>
      <ConnectLink />
    </QueryClientProvider>,
  );
  fireEvent.click(await screen.findByText(JOIN_MESSAGES.link_not_open));
  expect(await screen.findByRole('link', { name: JOIN_MESSAGES.advanced_sign_in })).toHaveAttribute(
    'href',
    '/sign-in',
  );
});

it('US3.3/US3.9 shows the lock/anomaly owner alert even after the link is no longer active', async () => {
  setup({
    'GET /pair/links/current': () => ({
      status: 200,
      body: {
        ...issuedCurrent,
        status: 'locked',
        alert: JOIN_MESSAGES.link_locked,
        alert_kind: 'link_locked',
      },
    }),
  });
  renderAt('/settings/agents/connect');
  expect(await screen.findByText(JOIN_MESSAGES.link_locked)).toBeVisible();
});

describe('account revalidation on the AI change page', () => {
  const change = '/settings/agents/change';
  const delay = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

  function session() {
    const state = { owner: 'a', authDelay: 0, failed: false, delayLink: 0, polls: 0, writes: 0 };
    const api = setup({
      'GET /auth/me': () => ({
        status: state.failed ? 503 : 200,
        body: { ...me, id: state.owner, aiGate: { connected: true, activeGrantCount: 1 } },
      }),
      'GET /agent-connections': () => ({
        status: 200,
        body: [{ id: state.owner, provider_name: state.owner === 'a' ? '피클' : '닷츠' }],
      }),
      'GET /pair/links/current': () => {
        state.polls++;
        return {
          status: 200,
          body:
            state.owner === 'a'
              ? issuedCurrent
              : {
                  ...issuedCurrent,
                  request_id: 'req-b',
                  room_name: '둘째 모임',
                  user_code: '1234',
                },
        };
      },
      'POST /pair/links/req-a/read-only': () => ({
        status: 200,
        body: { status: 'approved', room_name: room.name, summary_link: 'synthetic-summary' },
      }),
    });
    vi.stubGlobal('fetch', async (input: string, init?: RequestInit) => {
      if (init?.method !== 'GET') state.writes++;
      const response = api(input, init);
      if (input.endsWith('/auth/me') && state.authDelay) await delay(state.authDelay);
      if (input.endsWith('/links/current') && state.delayLink) await delay(state.delayLink);
      return response;
    });
    renderAt(change);
    return state;
  }

  it('blocks the old clipboard action and DOM during a 250ms owner check', async () => {
    const state = session();
    fireEvent.click(await screen.findByRole('button', { name: JOIN_MESSAGES.read_only_approve }));
    const copy = await screen.findByRole('button', { name: JOIN_MESSAGES.copy_summary_link });
    state.owner = 'b';
    state.authDelay = 250;
    fireEvent.focus(window);
    fireEvent.click(copy);
    await delay(40);
    expect.soft(clipboard.mock.calls.length).toBe(0);
    expect.soft(screen.queryByText('synthetic-summary') === null).toBe(true);
    expect.soft(screen.queryByRole('button', { name: '피클 연결 해제' }) === null).toBe(true);
    await screen.findByText('둘째 모임');
  });

  it('keeps approval and cancellation unavailable on 503 and while retrying', async () => {
    const state = session();
    await screen.findByLabelText('4자리 숫자');
    const cancel = screen.getByRole('button', { name: JOIN_MESSAGES.cancel_link });
    state.failed = true;
    fireEvent.focus(window);
    fireEvent.click(cancel);
    await delay(50);
    expect.soft(state.writes).toBe(0);
    expect.soft(screen.queryByLabelText('4자리 숫자') === null).toBe(true);
    expect
      .soft(screen.queryByRole('button', { name: JOIN_MESSAGES.cancel_link }) === null)
      .toBe(true);
    const retry = screen.queryByRole('button', { name: '다시 시도' });
    if (!retry) throw new Error('Missing revalidation retry');
    state.failed = false;
    state.owner = 'b';
    state.authDelay = 250;
    fireEvent.click(retry);
    await delay(40);
    expect(screen.queryByLabelText('4자리 숫자') === null).toBe(true);
    await screen.findByText('둘째 모임');
  });

  it('does not poll under A while checking B for 1.8s or replay B’s data when A returns', async () => {
    const state = session();
    await screen.findByLabelText('4자리 숫자');
    const before = state.polls;
    state.owner = 'b';
    state.authDelay = 1800;
    fireEvent.focus(window);
    await delay(1650);
    expect.soft(state.polls - before).toBe(0);
    await delay(200);
    await waitFor(() =>
      expect(screen.queryByRole('button', { name: '닷츠 연결 해제' }) !== null).toBe(true),
    );
    await screen.findByText('둘째 모임');
    state.owner = 'a';
    state.authDelay = 0;
    state.delayLink = 250;
    fireEvent.focus(window);
    await screen.findByRole('button', { name: '피클 연결 해제' });
    await delay(40);
    expect.soft(screen.queryAllByText('둘째 모임').length).toBe(0);
    expect.soft(screen.queryByLabelText('4자리 숫자')?.textContent === '1234').toBe(false);
    await waitFor(() =>
      expect(screen.queryByLabelText('4자리 숫자')?.textContent === '0042').toBe(true),
    );
  });

  it('drops a late poll after the original owner has been verified again', async () => {
    const state = session();
    await screen.findByLabelText('4자리 숫자');
    const initial = state.polls;
    // A tab's cookie changes before the focus event, then changes back while that poll is in flight.
    state.owner = 'b';
    state.delayLink = 400;
    await waitFor(() => expect(state.polls).toBeGreaterThan(initial), { timeout: 2500 });
    state.owner = 'a';
    state.delayLink = 0;
    fireEvent.focus(window);
    await delay(500);
    expect(screen.queryAllByText('둘째 모임').length).toBe(0);
    expect(screen.queryByLabelText('4자리 숫자')?.textContent === '0042').toBe(true);
  });
});

describe('US4.9 read-only revocation', () => {
  const stop = () => screen.getByRole('button', { name: JOIN_MESSAGES.read_only_stop });
  const ended = () => screen.queryByText(JOIN_MESSAGES.read_only_ended) !== null;

  async function approved() {
    const state = {
      owner: me.id,
      id: 'req-a',
      pending: false,
      unavailable: false,
      polls: 0,
      deleted: [] as string[],
      failDelete: false,
      delayAuth: false,
      revoked: false,
    };
    let allowed = false;
    const api = setup({
      'GET /auth/me': () => ({ status: 200, body: { ...me, id: state.owner } }),
      'GET /pair/links/current': () => {
        state.polls++;
        if (state.unavailable) return { status: 503 };
        return {
          status: 200,
          body:
            state.revoked || state.owner !== me.id
              ? null
              : {
                  ...issuedCurrent,
                  request_id: state.id,
                  room_name: state.id === 'req-a' ? room.name : '새 요청 방',
                  status: allowed ? 'read_only_approved' : 'issued',
                },
        };
      },
      'POST /pair/links/req-a/read-only': () => {
        allowed = true;
        return {
          status: 200,
          body: {
            status: 'approved',
            room_name: room.name,
            summary_link: 'synthetic-only',
            expires_at: issuedCurrent.expires_at,
          },
        };
      },
      'DELETE /pair/links/req-a/read-only': () => {
        state.deleted.push('original');
        if (state.failDelete) return { status: 503 };
        state.revoked = true;
        return { status: 204 };
      },
      'DELETE /pair/links/req-b/read-only': () => {
        state.deleted.push('replacement');
        return { status: 204 };
      },
    });
    vi.stubGlobal('fetch', (input: string, init?: RequestInit) => {
      if (state.delayAuth && input.endsWith('/auth/me')) {
        return new Promise((resolve) => setTimeout(resolve, 250)).then(() => api(input, init));
      }
      if (state.pending && input.endsWith('/links/current')) {
        state.polls++;
        return new Promise<Response>((_, reject) =>
          init?.signal?.addEventListener('abort', () => reject(new Error('aborted'))),
        );
      }
      return api(input, init);
    });
    renderAt('/settings/agents/change');
    fireEvent.click(await screen.findByRole('button', { name: JOIN_MESSAGES.read_only_approve }));
    await screen.findByText('synthetic-only');
    // Drain the account refresh that follows the approval before switching sessions.
    await new Promise((resolve) => setTimeout(resolve, 30));
    await waitFor(() => expect(stop()).toBeEnabled());
    const refresh = async () => {
      const before = state.polls;
      fireEvent.focus(window);
      await waitFor(() => expect(state.polls).toBeGreaterThan(before));
    };
    return { state, refresh };
  }

  it.each(['pending', 'unavailable'] as const)(
    'revokes exactly the approved request when current is %s after focus',
    async (mode) => {
      const { state, refresh } = await approved();
      state[mode] = true;
      await refresh();
      fireEvent.click(stop());
      await waitFor(() => expect(ended()).toBe(true));
      expect(state.deleted).toEqual(['original']);
      expect(screen.queryByText('synthetic-only')).toBeNull();
    },
  );

  it('keeps the original target after a failed DELETE and only announces success on retry', async () => {
    const { state, refresh } = await approved();
    state.unavailable = true;
    state.failDelete = true;
    await refresh();
    fireEvent.click(stop());
    await waitFor(() => expect(state.deleted).toEqual(['original']));
    await waitFor(() => expect(stop()).toBeEnabled());
    expect(ended()).toBe(false);
    state.failDelete = false;
    fireEvent.click(stop());
    await waitFor(() => expect(ended()).toBe(true));
    expect(state.deleted).toEqual(['original', 'original']);
  });

  it('discards the old summary instead of targeting a replacement request', async () => {
    const { state, refresh } = await approved();
    state.id = 'req-b';
    await refresh();
    await waitFor(() => expect(screen.queryAllByText('새 요청 방').length).toBeGreaterThan(0));
    expect(screen.queryByText('synthetic-only')).toBeNull();
    expect(state.deleted).toEqual([]);
    expect(ended()).toBe(false);
  });

  it.each(['copy', 'revoke'] as const)(
    'checks for an account switch before %s without a focus event',
    async (action) => {
      const { state } = await approved();
      state.owner = 'other';
      state.delayAuth = true;
      fireEvent.click(
        action === 'copy'
          ? screen.getByRole('button', { name: JOIN_MESSAGES.copy_summary_link })
          : stop(),
      );
      await new Promise((resolve) => setTimeout(resolve, 50));
      expect.soft(screen.queryByText('synthetic-only') === null).toBe(true);
      await screen.findByRole('button', { name: JOIN_MESSAGES.bring_ai });
      expect(clipboard.mock.calls.length).toBe(0);
      expect(state.deleted).toEqual([]);
      expect(ended()).toBe(false);
    },
  );
  it('removes the summary if the active link disappears without focus', async () => {
    const { state } = await approved();
    state.revoked = true;
    await waitFor(() => expect(screen.queryByText('synthetic-only') === null).toBe(true), {
      timeout: 2500,
    });
    expect(ended()).toBe(false);
  });

  it('does not cancel a new account’s current link before focus', async () => {
    let owner = me.id;
    const api = setup({
      'GET /auth/me': () => ({ status: 200, body: { ...me, id: owner } }),
      'GET /pair/links/current': () => ({
        status: 200,
        body: owner === me.id ? issuedCurrent : null,
      }),
    });
    renderAt('/settings/agents/change');
    const cancel = await screen.findByRole('button', { name: JOIN_MESSAGES.cancel_link });
    owner = 'other';
    fireEvent.click(cancel);
    await waitFor(() => expect(screen.queryByLabelText('4자리 숫자') === null).toBe(true));
    expect(api.mock.calls.filter(([, init]) => init?.method !== 'GET')).toHaveLength(0);
  });
});

describe('private clipboard actions after the owner response has been selected', () => {
  it.each([
    ['summary', 'switched'],
    ['sentence', 'switched'],
    ['summary', 'removed'],
    ['sentence', 'malformed'],
    ['summary', 'overwritten by the old response'],
    ['sentence', 'overwritten by the old response'],
    ['summary', 'unverifiable'],
    ['summary', 'switched during the final check'],
    ['sentence', 'switched during the final check'],
    ['summary', 'duplicated'],
    ['sentence', 'inaccessible'],
  ])('blocks %s when the cookie is %s without notifications', async (kind, change) => {
    vi.stubGlobal('cookieStore', undefined);
    const cookie = vi.spyOn(document, 'cookie', 'get');
    let owner = me;
    const holdPath = change === 'switched during the final check' ? '/auth/csrf' : '/auth/me';
    let proofUnavailable = change === 'unverifiable';
    let checks = 0;
    let hold = false;
    let release: (() => void) | undefined;
    const api = setup({
      'GET /auth/me': () => {
        checks++;
        return { status: 200, body: owner };
      },
      'GET /auth/csrf': () =>
        proofUnavailable
          ? { status: 503 }
          : { status: 200, body: { csrf_token: owner.csrf_token } },
      'GET /pair/links/current': () => ({
        status: 200,
        body: owner.id === me.id ? { ...issuedCurrent, sentence: linkA.sentence } : null,
      }),
      'POST /pair/links/req-a/read-only': () => ({
        status: 200,
        body: { status: 'approved', room_name: room.name, summary_link: 'synthetic-summary' },
      }),
    });
    vi.stubGlobal('fetch', async (input: string, init?: RequestInit) => {
      const selected = await api(input, init);
      if (hold && input.endsWith(holdPath)) {
        hold = false;
        await new Promise<void>((resolve) => {
          release = resolve;
        });
      }
      return selected;
    });
    renderAt('/settings/agents/change');
    if (kind === 'summary') {
      fireEvent.click(await screen.findByRole('button', { name: JOIN_MESSAGES.read_only_approve }));
      await screen.findByText('synthetic-summary');
    }
    const name = kind === 'summary' ? JOIN_MESSAGES.copy_summary_link : JOIN_MESSAGES.copy_sentence;
    const button = await screen.findByRole('button', { name });
    hold = true;
    fireEvent.click(button);
    await waitFor(() => expect(typeof release).toBe('function'));
    const before = checks;
    if (change.startsWith('switched') || change === 'overwritten by the old response') {
      owner = { ...me, id: 'other', csrf_token: 'synthetic-b' };
      // A late /auth/me Set-Cookie can restore A's readable cookie while the session is B.
      if (change.startsWith('switched')) cookie.mockReturnValue('dadeul_csrf=synthetic-b');
    } else if (change === 'duplicated') {
      cookie.mockReturnValue('dadeul_csrf=synthetic-a; dadeul_csrf=synthetic-b');
    } else if (change === 'inaccessible') {
      cookie.mockImplementation(() => {
        throw new Error('Cookies unavailable');
      });
    } else if (change !== 'unverifiable') {
      cookie.mockReturnValue(change === 'removed' ? '' : 'dadeul_csrf=%');
    }
    release?.();
    await waitFor(() => expect(checks > before || clipboard.mock.calls.length > 0).toBe(true));
    expect(clipboard.mock.calls.length).toBe(0);
    expect(checks).toBeGreaterThan(before);
    expect(
      screen.queryByText(kind === 'summary' ? 'synthetic-summary' : linkA.sentence) === null,
    ).toBe(true);
    if (proofUnavailable) {
      const retry = await screen.findByRole('button', { name: '다시 시도' });
      proofUnavailable = false;
      fireEvent.click(retry);
      const restored = await screen.findByRole('button', { name });
      expect(clipboard.mock.calls.length).toBe(0);
      fireEvent.click(restored);
      await waitFor(() => expect(clipboard.mock.calls.length).toBe(1));
    }
  });
});

describe('060 target-bound cancellation', () => {
  const cancel = () => screen.getByRole('button', { name: JOIN_MESSAGES.cancel_link });
  const next = { ...pending, request_id: 'req-b', user_code: '1234' };

  function mount() {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={client}>
        <ConnectLink />
      </QueryClientProvider>,
    );
    return client;
  }

  it('never combines a newly issued sentence with a different polled request', async () => {
    let issued = false;
    const api = setup({
      'POST /pair/links': () => {
        issued = true;
        return { status: 201, body: linkA };
      },
      'GET /pair/links/current': () => ({ status: 200, body: issued ? next : null }),
    });
    mount();
    fireEvent.click(await screen.findByRole('button', { name: JOIN_MESSAGES.bring_ai }));
    const reload = await screen.findByRole('button', { name: '다시 확인' });
    expect(screen.queryByText(linkA.sentence) === null).toBe(true);
    expect(screen.queryByRole('button', { name: JOIN_MESSAGES.cancel_link })).toBeNull();
    fireEvent.click(reload);
    await screen.findByText(next.user_code);
    expect(cancel()).toBeEnabled();
    expect(api.mock.calls.filter(([, init]) => init?.method !== 'GET')).toHaveLength(1);
  });

  it('blocks a changed cookie even if an old account check succeeds', async () => {
    const api = setup({ 'GET /pair/links/current': () => ({ status: 200, body: pending }) });
    mount();
    await screen.findByText(pending.user_code);
    vi.spyOn(document, 'cookie', 'get').mockReturnValue('dadeul_csrf=synthetic-b');
    fireEvent.click(cancel());
    await waitFor(() => expect(screen.queryByLabelText('4자리 숫자')).toBeNull());
    await screen.findByText('로그인 상태를 확인하지 못했어요');
    expect(api.mock.calls.some(([, init]) => init?.method !== 'GET')).toBe(false);
  });

  it.each([404, 503])(
    'hides stale details until account and request reload after %i',
    async (status) => {
      let failed = false;
      let releaseOwner: (() => void) | undefined;
      let releaseLink: (() => void) | undefined;
      const api = setup({
        'GET /pair/links/current': () => ({
          status: 200,
          body: failed ? next : { ...issuedCurrent, sentence: linkA.sentence },
        }),
        'POST /pair/links/req-a/cancel': () => {
          failed = true;
          return { status };
        },
      });
      vi.stubGlobal('fetch', async (input: string, init?: RequestInit) => {
        if (failed && input.endsWith('/auth/me') && !releaseOwner)
          await new Promise<void>((resolve) => {
            releaseOwner = resolve;
          });
        if (failed && input.endsWith('/links/current') && !releaseLink)
          await new Promise<void>((resolve) => {
            releaseLink = resolve;
          });
        return api(input, init);
      });
      mount();
      await screen.findByText(linkA.sentence);
      fireEvent.click(cancel());
      const hidden = () => {
        expect(screen.queryByText(linkA.sentence) === null).toBe(true);
        expect(screen.queryByLabelText('4자리 숫자')).toBeNull();
        for (const name of [
          JOIN_MESSAGES.cancel_link,
          JOIN_MESSAGES.copy_sentence,
          JOIN_MESSAGES.copy_summary_link,
          JOIN_MESSAGES.read_only_approve,
          JOIN_MESSAGES.bring_ai,
        ])
          expect(screen.queryByRole('button', { name })).toBeNull();
      };
      await waitFor(() => expect(releaseOwner).toBeDefined());
      hidden();
      releaseOwner?.();
      await waitFor(() => expect(releaseLink).toBeDefined());
      hidden();
      releaseLink?.();
      expect(await screen.findByText(next.user_code)).toBeVisible();
      expect(screen.queryByText(linkA.sentence) === null).toBe(true);
      const writes = api.mock.calls.filter(([, init]) => init?.method !== 'GET');
      expect(writes).toHaveLength(1);
      expect(writes[0]?.[1]?.method).toBe('POST');
      expect(JSON.parse(String(writes[0]?.[1]?.body))).toEqual({ expected_owner_id: me.id });
    },
  );

  it('does not restore an outstanding poll after a failed cancellation and reload', async () => {
    let polling = false;
    let failed = false;
    let release: (() => void) | undefined;
    const api = setup({
      'GET /pair/links/current': () => ({ status: 200, body: failed ? next : pending }),
      'POST /pair/links/req-a/cancel': () => {
        failed = true;
        return { status: 403 };
      },
    });
    vi.stubGlobal('fetch', async (input: string, init?: RequestInit) => {
      const response = await api(input, init);
      if (polling && !failed && input.endsWith('/links/current'))
        await new Promise<void>((resolve) => {
          release = resolve;
        });
      return response;
    });
    const client = mount();
    await screen.findByText(pending.user_code);
    polling = true;
    const stale = client.invalidateQueries({ queryKey: currentLinkKey });
    await waitFor(() => expect(release).toBeDefined());
    fireEvent.click(cancel());
    await screen.findByText(next.user_code);
    await act(async () => {
      release?.();
      await stale;
    });
    expect(screen.getByText(next.user_code)).toBeVisible();
    expect(screen.queryByText(pending.user_code)).toBeNull();
  });

  it.each(['cleared', 'replaced', 'unverified'] as const)(
    'discards the issued sentence when cancellation exits during owner verification (%s)',
    async (outcome) => {
      let current: typeof issuedCurrent | typeof next | null = null;
      const api = setup({
        'POST /pair/links': () => {
          current = issuedCurrent;
          return { status: 201, body: linkA };
        },
        'GET /pair/links/current': () => ({ status: 200, body: current }),
      });
      const client = mount();
      fireEvent.click(await screen.findByRole('button', { name: JOIN_MESSAGES.bring_ai }));
      await screen.findByText(issuedCurrent.user_code);
      const copy = screen.getByRole('button', { name: JOIN_MESSAGES.copy_sentence });
      let release: (() => void) | undefined;
      vi.stubGlobal('fetch', async (input: string, init?: RequestInit) => {
        if (!release && input.endsWith('/auth/me')) {
          await new Promise<void>((resolve) => {
            release = resolve;
          });
          if (outcome === 'unverified') {
            current = null;
            return new Response(null, { status: 503 });
          }
        }
        return api(input, init);
      });
      fireEvent.click(cancel());
      await waitFor(() => expect(release).toBeDefined());
      expect(screen.queryByText(linkA.sentence) === null).toBe(true);
      await act(async () => {
        if (outcome !== 'unverified') {
          current = outcome === 'replaced' ? next : null;
          await client.invalidateQueries({ queryKey: currentLinkKey });
        }
        release?.();
      });
      await waitFor(() => expect(screen.queryByText(linkA.sentence) === null).toBe(true));
      if (outcome === 'replaced') {
        expect(await screen.findByText(next.user_code)).toBeVisible();
        expect(cancel()).toBeEnabled();
      } else {
        expect(await screen.findByRole('button', { name: JOIN_MESSAGES.bring_ai })).toBeEnabled();
        expect(screen.queryByRole('button', { name: JOIN_MESSAGES.cancel_link })).toBeNull();
      }
      fireEvent.click(copy);
      expect(clipboard).not.toHaveBeenCalled();
      expect(screen.queryByRole('button', { name: JOIN_MESSAGES.copy_sentence })).toBeNull();
      expect(screen.queryByText(JOIN_MESSAGES.link_invalid)).toBeNull();
      expect(api.mock.calls.filter(([, init]) => init?.method !== 'GET')).toHaveLength(1);
    },
  );

  it.each([
    { status: 204, replacement: false },
    { status: 404, replacement: false },
    { status: 204, replacement: true },
    { status: 404, replacement: true },
  ])(
    'drops the issued sentence when a poll clears the request before a late $status cancellation (replacement: $replacement)',
    async ({ status, replacement }) => {
      let current: typeof issuedCurrent | typeof next | null = null;
      let release: (() => void) | undefined;
      const api = setup({
        'POST /pair/links': () => {
          current = issuedCurrent;
          return { status: 201, body: linkA };
        },
        'GET /pair/links/current': () => ({ status: 200, body: current }),
        'POST /pair/links/req-a/cancel': () => ({ status }),
      });
      vi.stubGlobal('fetch', async (input: string, init?: RequestInit) => {
        const response = await api(input, init);
        if (input.endsWith('/cancel'))
          await new Promise<void>((resolve) => {
            release = resolve;
          });
        return response;
      });
      const client = mount();
      fireEvent.click(await screen.findByRole('button', { name: JOIN_MESSAGES.bring_ai }));
      await screen.findByText(linkA.sentence);
      await screen.findByText(issuedCurrent.user_code);
      const copy = screen.getByRole('button', { name: JOIN_MESSAGES.copy_sentence });
      fireEvent.click(cancel());
      await waitFor(() => expect(release).toBeDefined());
      current = null;
      await act(async () => {
        await client.invalidateQueries({ queryKey: currentLinkKey });
      });
      const empty = () => {
        expect(screen.queryByText(linkA.sentence) === null).toBe(true);
        expect(screen.queryByRole('button', { name: JOIN_MESSAGES.copy_sentence })).toBeNull();
        expect(screen.queryByRole('button', { name: JOIN_MESSAGES.cancel_link })).toBeNull();
      };
      await screen.findByRole('button', { name: JOIN_MESSAGES.bring_ai });
      empty();
      if (replacement) {
        current = next;
        await client.invalidateQueries({ queryKey: currentLinkKey });
        await screen.findByText(next.user_code);
      }
      await act(async () => release?.());
      if (replacement) {
        expect(screen.getByText(next.user_code)).toBeVisible();
        expect(cancel()).toBeEnabled();
      } else {
        expect(screen.getByRole('button', { name: JOIN_MESSAGES.bring_ai })).toBeEnabled();
        empty();
      }
      fireEvent.click(copy);
      expect(screen.queryByText(linkA.sentence) === null).toBe(true);
      expect(screen.queryByRole('button', { name: JOIN_MESSAGES.copy_sentence })).toBeNull();
      expect(clipboard).not.toHaveBeenCalled();
      expect(api.mock.calls.filter(([url]) => String(url).endsWith('/cancel'))).toHaveLength(1);
    },
  );

  it.each([204, 404])(
    'ignores a late %i cancellation after the displayed request changes',
    async (status) => {
      let current = pending;
      let release: (() => void) | undefined;
      const api = setup({
        'GET /pair/links/current': () => ({ status: 200, body: current }),
        'POST /pair/links/req-a/cancel': () => ({ status }),
      });
      vi.stubGlobal('fetch', async (input: string, init?: RequestInit) => {
        const response = await api(input, init);
        if (input.endsWith('/cancel'))
          await new Promise<void>((resolve) => {
            release = resolve;
          });
        return response;
      });
      const client = mount();
      await screen.findByText(pending.user_code);
      fireEvent.click(cancel());
      await waitFor(() => expect(release).toBeDefined());
      current = next;
      await client.invalidateQueries({ queryKey: currentLinkKey });
      await screen.findByText(next.user_code);
      await act(async () => release?.());
      expect(screen.getByText(next.user_code)).toBeVisible();
      expect(cancel()).toBeEnabled();
      expect(screen.queryByRole('alert')).toBeNull();
    },
  );
});
