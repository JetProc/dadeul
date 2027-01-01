import { type AiInboxItem, MentionAllHandoffEvent } from '@dadeul/room-protocol';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { createMemoryRouter, RouterProvider } from 'react-router';
import { notifyAiConnectionChanged } from '../api/ai-events';
import { acquireChatSocket } from '../api/chat-socket';
import { appRoutes } from '../router';
import { heldOf, ok, questionOf, reviewServer } from '../test/review-server';

const PATH = '/settings/agents/review';
const GIVE = /^내 AI에게 맡기기/;
const at = (ms: number) => new Date(Date.now() + ms).toISOString();
const clock = (iso: string) =>
  new Intl.DateTimeFormat('ko-KR', { hour: 'numeric', minute: '2-digit' }).format(new Date(iso));
const original = Object.getOwnPropertyDescriptor(navigator, 'clipboard');
const writeText = vi.fn(async (_: string) => {});

beforeEach(() => {
  writeText.mockClear();
  Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText } });
  // The app shell opens the chat socket; no test here needs a real connection.
  vi.stubGlobal('WebSocket', class {});
  vi.useFakeTimers({ shouldAdvanceTime: true });
});
afterEach(() => {
  vi.useRealTimers();
  if (original) Object.defineProperty(navigator, 'clipboard', original);
  else Reflect.deleteProperty(navigator, 'clipboard');
});

function open(path = PATH) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const router = createMemoryRouter(appRoutes, { initialEntries: [path] });
  const view = render(
    <QueryClientProvider client={client}>
      <RouterProvider router={router} />
    </QueryClientProvider>,
  );
  return { ...view, client, router };
}
const all = (over: Partial<AiInboxItem> = {}) =>
  questionOf({
    kind: 'mention_all',
    message_id: 'm1',
    text: '다음 주 캠핑 갈 사람?',
    room_id: 'r2',
    room_name: '캠핑 친구들',
    sent_at: at(-60_000),
    expires_at: at(240_000),
    ...over,
  });
const list = () => screen.findByRole('list', { name: '맡길 질문' });
const section = () => screen.getByRole('region', { name: '맡길 질문' });
const status = () => within(section()).getAllByRole('status')[0] as HTMLElement;
const reads = (fetch: ReturnType<typeof reviewServer>['fetch']) =>
  fetch.mock.calls.filter(([url]) => String(url).endsWith('/ai-inbox')).length;
const poll = () => act(() => vi.advanceTimersByTimeAsync(10_000));

describe('questions to hand over (spec 063 US1)', () => {
  it('US1.1 lists rooms in the server order with who, what, when and the state', async () => {
    const items = [all(), questionOf()];
    reviewServer({ inbox: { items, has_more: true } });
    open();
    const cards = within(await list()).getAllByRole('article');
    expect(cards).toHaveLength(2);
    const [first, second] = cards as [HTMLElement, HTMLElement];
    for (const text of ['캠핑 친구들', '가온의 질문', '다음 주 캠핑 갈 사람?', '맡길 수 있음'])
      expect(within(first).getByText(text)).toBeVisible();
    expect(first).toHaveTextContent(`${clock(items[0]?.sent_at ?? '')}에 모두에게 물었어요`);
    expect(first).toHaveTextContent(`${clock(items[0]?.expires_at ?? '')}까지 맡길 수 있어요`);
    expect(second).toHaveTextContent(`${clock(items[1]?.sent_at ?? '')}에 나를 불렀어요`);
    expect(within(first).queryByRole('button', { name: /치우기/ })).toBeNull();
    expect(within(second).getByRole('button', { name: /^목록에서 치우기/ })).toBeVisible();
    expect(screen.getByText('더 오래된 질문은 방에서 볼 수 있어요.')).toBeVisible();
    expect(screen.getAllByRole('heading', { level: 2 }).map((h) => h.textContent)).toEqual([
      '맡길 질문',
      '확인할 것',
      '지난 기록',
    ]);
  });

  it('US1.1 dates a question from yesterday and names a member without a name', async () => {
    vi.setSystemTime(new Date(2027, 0, 2, 9, 0));
    const item = questionOf({
      sent_at: new Date(2027, 0, 1, 15, 5).toISOString(),
      expires_at: new Date(2027, 0, 2, 15, 5).toISOString(),
      sender_name: null,
    });
    reviewServer({ inbox: { items: [item], has_more: false } });
    open();
    expect(await screen.findByText('어제 오후 3:05에 나를 불렀어요')).toBeVisible();
    expect(screen.getByText('탈퇴한 이용자의 질문')).toBeVisible();
  });

  it.each([
    ['answered', '답변 게시됨', '답이 방에 올라갔어요.', []],
    ['needs_review', '내 확인 필요', '답을 보내기 전에 확인해 주세요.', ['확인하기']],
    ['waiting_proxy', '결과 확인 중', '다들의 바로 답변을 기다리고 있어요.', []],
    [
      'handed_off',
      '결과 확인 중',
      '맡기기를 눌렀어요. 아직 올라온 답이 없어요.',
      ['다시 맡기기', '목록에서 치우기'],
    ],
    ['available', '맡길 수 있음', '', ['내 AI에게 맡기기', '목록에서 치우기']],
  ] as const)('FR-007 %s says only what the server knows', async (state, label, guide, actions) => {
    reviewServer({ inbox: { items: [questionOf({ state })], has_more: false } });
    open();
    const card = within(await list()).getByRole('article');
    expect(within(card).getByText(label)).toBeVisible();
    expect(card.textContent).toContain(guide);
    const controls = [
      ...within(card).queryAllByRole('link'),
      ...within(card).queryAllByRole('button'),
    ].map((c) => c.textContent);
    expect(controls.sort()).toEqual([...actions, '방에서 보기'].sort());
    expect(card.textContent).not.toMatch(/읽음|읽었|쓰는 중|작성 중/);
    expect(within(card).getByRole('link', { name: /^방에서 보기/ })).toHaveAttribute(
      'href',
      '/rooms/r1',
    );
  });

  it('US1.2, US1.3 copies and records one press, and shows the server state after reopening', async () => {
    const inbox = { items: [questionOf()], has_more: false };
    const server = reviewServer(
      { inbox },
      {
        'POST /ai-inbox/q1/handoff': () => {
          server.state.inbox = { items: [questionOf({ state: 'handed_off' })], has_more: false };
          return { status: 204 };
        },
      },
    );
    const { unmount } = open();
    const link = await screen.findByRole('link', { name: GIVE });
    expect(link).toHaveAttribute('href', 'https://claude.ai/');
    expect(writeText).not.toHaveBeenCalled();
    fireEvent.click(link);
    expect(writeText).toHaveBeenCalledOnce();
    expect(writeText.mock.calls[0]?.[0]).toContain('room_id: "r1"\nmessage_id: "q1"');
    expect(writeText.mock.calls[0]?.[0]).not.toContain('토요일');
    expect(await screen.findByText(/맡기기를 눌렀어요/)).toBeVisible();
    expect(screen.getByText(/요청을 복사했어요/)).toBeVisible();
    expect(server.writes()).toEqual(['POST /ai-inbox/q1/handoff']);
    // This press already said so: the section does not repeat it.
    expect(status()).toBeEmptyDOMElement();
    unmount();
    open();
    expect(await screen.findByRole('link', { name: /^다시 맡기기/ })).toBeVisible();
    expect(screen.getByText(/맡기기를 눌렀어요/)).toBeVisible();
  });

  it('US1.4 follows answers and holds without a reload, announcing each change once', async () => {
    const server = reviewServer({
      inbox: { items: [all({ state: 'waiting_proxy' }), questionOf()], has_more: false },
    });
    open();
    await list();
    expect(status()).toBeEmptyDOMElement();
    server.state.held = { r1: [heldOf()] };
    server.state.inbox = {
      items: [all(), questionOf({ state: 'needs_review' })],
      has_more: false,
    };
    await poll();
    expect(status().textContent?.match(/맡길 수 있음/g)).toHaveLength(1);
    expect(status().textContent?.match(/내 확인 필요/g)).toHaveLength(1);
    // The hold is in the part below at once, where '확인하기' goes.
    expect(await screen.findByText('돗자리는 내가 챙길게요')).toBeVisible();
    fireEvent.click(screen.getByRole('link', { name: /^확인하기/ }));
    expect(screen.getByRole('heading', { name: '확인할 것' })).toHaveFocus();
    const said = status().textContent;
    await poll();
    expect(status().textContent).toBe(said);
  });

  it('US1.5 tells an empty list, a failed read and a lost connection apart', async () => {
    let fail = true;
    reviewServer(
      { held: { r1: [heldOf()] } },
      { 'GET /ai-inbox': () => (fail ? { status: 500 } : ok({ items: [], has_more: false })) },
    );
    const { unmount } = open();
    expect(await screen.findByText('맡길 질문을 불러오지 못했어요')).toBeVisible();
    expect(screen.queryByText(/지금 맡길 질문이 없어요/)).toBeNull();
    expect(await screen.findByText('돗자리는 내가 챙길게요')).toBeVisible();
    fail = false;
    fireEvent.click(within(section()).getByRole('button', { name: '다시 시도' }));
    expect(await screen.findByText(/지금 맡길 질문이 없어요/)).toBeVisible();
    unmount();

    reviewServer({ connected: false, held: { r1: [heldOf()] } });
    open();
    expect(await screen.findByText(/다시 연결하면 보여요/)).toBeVisible();
    expect(screen.queryByText(/지금 맡길 질문이 없어요/)).toBeNull();
    expect(await screen.findByText('돗자리는 내가 챙길게요')).toBeVisible();
    expect(await screen.findByText('이 방에 남은 기록이 없어요.')).toBeVisible();
  });

  it('US1.5 keeps the list but says so when a later read fails, and when only the rest fails', async () => {
    let fail = false;
    const inbox = { items: [questionOf()], has_more: false };
    reviewServer(
      {},
      {
        'GET /ai-inbox': () => (fail ? { status: 500 } : ok(inbox)),
        'GET /rooms': () => ({ status: 500 }),
      },
    );
    open();
    expect(await screen.findByText('확인할 것을 불러오지 못했어요')).toBeVisible();
    await list();
    fail = true;
    await poll();
    expect(await screen.findByText(/새로 확인하지 못했어요/)).toBeVisible();
    expect(screen.getByText('토요일 저녁에 시간 돼?')).toBeVisible();
  });

  it('US1.6 opens at 확인할 것 even when the questions arrive later', async () => {
    let arrive = () => {};
    const late = new Promise<void>((resolve) => {
      arrive = resolve;
    });
    const { fetch } = reviewServer({
      inbox: { items: [questionOf()], has_more: false },
      held: { r1: [heldOf()] },
    });
    const answer = fetch.getMockImplementation();
    fetch.mockImplementation(async (url, init) => {
      if (String(url).endsWith('/ai-inbox')) await late;
      return (answer as NonNullable<typeof answer>)(url, init);
    });
    const { router } = open('/settings/agents/review');
    await screen.findByText('돗자리는 내가 챙길게요');
    await act(() => router.navigate('/settings/agents'));
    await act(() => router.navigate(`${PATH}#pending`));
    const heading = await screen.findByRole('heading', { name: '확인할 것' });
    await waitFor(() => expect(heading).toHaveFocus());
    await act(async () => arrive());
    await list();
    await act(() => vi.advanceTimersByTimeAsync(1_500));
    expect(heading).toHaveFocus();
  });

  it('US1.8 removes only after the server agrees, and keeps the item when it fails', async () => {
    let fail = true;
    const server = reviewServer(
      { inbox: { items: [questionOf(), all()], has_more: false } },
      {
        'POST /ai-inbox/q1/dismiss': () => {
          if (fail) return { status: 500 };
          server.state.inbox = { items: [all()], has_more: false };
          return { status: 204 };
        },
      },
    );
    open();
    const button = await screen.findByRole('button', { name: /^목록에서 치우기/ });
    fireEvent.click(button);
    expect(await screen.findByText(/목록에서 치우지 못했어요/)).toBeVisible();
    expect(screen.getByText('토요일 저녁에 시간 돼?')).toBeVisible();
    fail = false;
    fireEvent.click(screen.getByRole('button', { name: /^목록에서 치우기/ }));
    await waitFor(() => expect(screen.queryByText('토요일 저녁에 시간 돼?')).toBeNull());
    expect(status()).toHaveTextContent('목록에서 치웠어요. 방에서는 계속 맡길 수 있어요.');
    expect(status()).toHaveFocus();
    expect(screen.queryByText(/더는 맡길 수 없어요/)).toBeNull();
    expect(screen.getByText('다음 주 캠핑 갈 사람?')).toBeVisible();
  });

  it('FR-012 reads on its own events, on return, at the deadline and every 10 seconds, then stops', async () => {
    const { fetch } = reviewServer({
      inbox: { items: [all({ expires_at: at(4_000) })], has_more: false },
    });
    const { unmount } = open();
    await list();
    const more = async (change: () => unknown) => {
      const before = reads(fetch);
      await act(async () => {
        await change();
      });
      await waitFor(() => expect(reads(fetch)).toBe(before + 1));
    };
    const chat = acquireChatSocket();
    await more(() => {
      for (const listener of chat.socket.listeners(MentionAllHandoffEvent)) listener({});
    });
    await more(() => document.dispatchEvent(new Event('visibilitychange', { bubbles: true })));
    await more(() => vi.advanceTimersByTimeAsync(4_600));
    await more(() => vi.advanceTimersByTimeAsync(10_000));
    unmount();
    expect(chat.socket.listeners(MentionAllHandoffEvent)).toHaveLength(0);
    chat.release();
    const last = reads(fetch);
    await act(() => vi.advanceTimersByTimeAsync(60_000));
    expect(reads(fetch)).toBe(last);
  });
});

describe('the list follows permissions (spec 063 US3)', () => {
  it.each([
    ['access ended', all(), '더는 맡길 수 없어요.'],
    ['five minutes passed', all({ expires_at: at(5_000) }), '답할 시간이 지났어요.'],
    ['a day passed', questionOf({ expires_at: at(5_000) }), '하루가 지나 목록에서 뺐어요.'],
  ])('US3.1 when %s, only a short note stays and reopening has none', async (_, item, text) => {
    // Times are relative to this test, not to when the table was built.
    const fresh =
      text === '더는 맡길 수 없어요.'
        ? { ...item, expires_at: at(240_000) }
        : { ...item, expires_at: at(5_000) };
    const server = reviewServer({
      inbox: {
        items: [fresh, questionOf({ message_id: 'q2', room_name: '동아리', text: '회비 냈어?' })],
        has_more: false,
      },
    });
    const { unmount, container } = open();
    await list();
    server.state.inbox = { items: server.state.inbox.items.slice(1), has_more: false };
    await poll();
    expect(within(await list()).getByText(text)).toBeVisible();
    expect(status()).toHaveTextContent(text);
    expect(section()).not.toHaveTextContent(fresh.text);
    expect(section()).not.toHaveTextContent(fresh.room_name);
    expect(container.innerHTML).not.toContain(fresh.text);
    expect(screen.getByText('회비 냈어?')).toBeVisible();
    await act(() => vi.advanceTimersByTimeAsync(30_000));
    expect(within(await list()).queryByText(text)).toBeNull();
    unmount();
    open();
    await list();
    expect(within(section()).queryByText(text)).toBeNull();
  });

  it('US3.1 an answered question, or one past the newest 100, leaves without a note', async () => {
    const server = reviewServer({
      inbox: {
        items: [questionOf({ state: 'answered' }), questionOf({ message_id: 'q2', text: '둘째' })],
        has_more: false,
      },
    });
    open();
    await list();
    server.state.inbox = {
      items: [questionOf({ message_id: 'q3', text: '셋째' })],
      has_more: true,
    };
    await poll();
    expect(await screen.findByText('셋째')).toBeVisible();
    expect(screen.queryByText(/더는 맡길 수 없어요/)).toBeNull();
    expect(status()).toBeEmptyDOMElement();
  });

  it.each([
    ['access to the room ends', false],
    ['the AI connection ends', true],
  ])('US3.1 when %s, the announcement about that room is emptied too', async (_, disconnect) => {
    const other = questionOf({ message_id: 'q2', room_name: '동아리', text: '회비 냈어?' });
    const server = reviewServer({
      inbox: { items: [all({ state: 'handed_off' }), other], has_more: false },
    });
    open();
    await list();
    server.state.inbox = { items: [all({ state: 'answered' }), other], has_more: false };
    await poll();
    expect(status()).toHaveTextContent('캠핑 친구들 질문, 답변 게시됨.');
    if (disconnect) {
      // The list still has the question here: the screen alone must drop the name.
      server.state.connected = false;
      await act(async () => notifyAiConnectionChanged());
      expect(await screen.findByText(/다시 연결하면 보여요/)).toBeVisible();
    } else {
      server.state.inbox = { items: [other], has_more: false };
      await poll();
      expect(screen.getByText('회비 냈어?')).toBeVisible();
    }
    expect(status()).toBeEmptyDOMElement();
    expect(section().innerHTML).not.toContain('캠핑 친구들');
  });

  it('US3.1 keeps an announcement while its question is still listed', async () => {
    const other = questionOf({ message_id: 'q2', room_name: '동아리', state: 'answered' });
    const server = reviewServer({
      inbox: { items: [all({ state: 'handed_off' }), other], has_more: false },
    });
    open();
    await list();
    server.state.inbox = { items: [all({ state: 'answered' }), other], has_more: false };
    await poll();
    server.state.inbox = { items: [all({ state: 'answered' })], has_more: false };
    await poll();
    expect(status()).toHaveTextContent('캠핑 친구들 질문, 답변 게시됨.');
  });

  it('FR-007 a personal mention gone early says only that it left, not why', async () => {
    const server = reviewServer({
      inbox: {
        items: [questionOf(), questionOf({ message_id: 'q2', room_name: '동아리', text: '둘째' })],
        has_more: false,
      },
    });
    const { container } = open();
    await list();
    // Taken off the list on another device, or access ended: the server answers the same.
    server.state.inbox = { items: server.state.inbox.items.slice(1), has_more: false };
    await poll();
    expect(within(await list()).getByText('목록에서 빠졌어요.')).toBeVisible();
    expect(status()).toHaveTextContent('보고 있던 질문이 목록에서 빠졌어요.');
    expect(section()).not.toHaveTextContent(/맡길 수 없어요|끝났어요/);
    expect(container.innerHTML).not.toContain('토요일 저녁에 시간 돼?');
  });

  it('US3.2 another account sees nothing of the last one, on screen or in the cache', async () => {
    const server = reviewServer({ inbox: { items: [questionOf()], has_more: false } });
    const { client } = open();
    await list();
    server.state.inbox = { items: [], has_more: false };
    await act(async () => {
      client.setQueryData(['auth', 'me'], {
        id: 'u2',
        displayName: '하람',
        email: null,
        aiGate: { connected: true, activeGrantCount: 1 },
      });
    });
    expect(await screen.findByText(/지금 맡길 질문이 없어요/)).toBeVisible();
    await act(() => vi.advanceTimersByTimeAsync(10));
    expect(document.body.textContent).not.toContain('토요일 저녁');
    expect(screen.queryByText(/더는 맡길 수 없어요/)).toBeNull();
    const cached = JSON.stringify(
      client
        .getQueryCache()
        .getAll()
        .map((q) => q.state.data),
    );
    expect(cached).not.toContain('토요일 저녁');
    expect(JSON.stringify({ ...localStorage, ...sessionStorage })).not.toContain('토요일 저녁');
  });
});
