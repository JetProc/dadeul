import { act, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { createMockRoomApi, type MessagePage } from '../api';
import { deferred, FakeChatServer, users } from '../test/chat-socket';
import { mockApi } from '../test/fetch-mock';
import { renderAt } from '../test/render-chat';
import { renderLive } from '../test/render-live';

const room = '/rooms/r_classmates';

describe('ChatRoomPage', () => {
  it('shows the room title, status and the AIs watching the room', async () => {
    renderAt(room);
    expect(await screen.findByRole('heading', { name: '대학 동기' })).toBeInTheDocument();
    expect(screen.getByText('약속 잡기 진행 중')).toBeInTheDocument();
    const watch = screen.getByRole('region', { name: '이 방을 보는 AI' });
    expect(within(watch).getAllByRole('img')).toHaveLength(4);
    expect(within(watch).getByRole('img', { name: '준호의 AI (Dots)' })).toBeInTheDocument();
    expect(within(watch).getByRole('link', { name: '보호 규칙' })).toHaveAttribute(
      'href',
      'https://github.com/JetProc/dadeul/tree/c00bd1cf2a3cb3d0c04afa765e243fd025233c46/packages/privacy-guard',
    );
    expect(screen.getByRole('link', { name: '채팅 목록으로' })).toHaveAttribute('href', '/');
  });

  it('keeps a single-row header with participant list and room menu', async () => {
    const { container } = renderAt(room);
    await screen.findByRole('heading', { name: '대학 동기' });
    const header = container.querySelector('header') as HTMLElement;
    expect(header).toBeInTheDocument();
    expect(within(header).getByRole('link', { name: '채팅 목록으로' })).toBeInTheDocument();
    expect(
      within(header).queryByRole('button', { name: '모인 톡 건드리기' }),
    ).not.toBeInTheDocument();
    const menu = within(header).getByRole('button', { name: '채팅방 메뉴' });
    fireEvent.pointerDown(menu, { button: 0, ctrlKey: false });
    expect(screen.getByRole('menu', { name: '채팅방 메뉴' })).toBeInTheDocument();
    expect(screen.getByRole('menuitem', { name: '초대하기' })).toBeInTheDocument();
    expect(screen.getByRole('menuitem', { name: '공개 설정' })).toHaveAttribute(
      'href',
      '/rooms/r_classmates/privacy',
    );
    expect(screen.getByRole('menuitem', { name: '나가기' })).toBeInTheDocument();
    // Radix registers the outside listener after the opening pointer event.
    await act(() => new Promise<void>((resolve) => setTimeout(resolve, 0)));
    fireEvent.pointerDown(document.body, { pointerType: 'mouse', button: 0 });
    expect(screen.queryByRole('menu', { name: '채팅방 메뉴' })).not.toBeInTheDocument();
    fireEvent.pointerDown(menu, { button: 0, ctrlKey: false });
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(screen.queryByRole('menu', { name: '채팅방 메뉴' })).not.toBeInTheDocument();
    await waitFor(() => expect(menu).toHaveFocus());

    expect(header.querySelector('details')).toBeNull();
    const trigger = within(header).getByRole('button', { name: /참가자 목록 열기/ });
    expect(trigger).toHaveAttribute('aria-haspopup', 'dialog');
    fireEvent.click(trigger);
    const sheet = await screen.findByRole('dialog', { name: '참가자' });
    const panel = within(sheet).getByRole('list', { name: '참가자' });
    expect(within(panel).getAllByRole('listitem').length).toBeGreaterThan(0);
    expect(within(panel).getByText('민지의 AI')).toBeVisible();
    expect(
      within(sheet).queryByRole('link', { name: /방 정보·공개 설정/ }),
    ).not.toBeInTheDocument();
    fireEvent.keyDown(sheet, { key: 'Escape' });
    await waitFor(() =>
      expect(screen.queryByRole('dialog', { name: '참가자' })).not.toBeInTheDocument(),
    );
  });

  it('uses a clean room surface without felt texture and keeps the input bar at the bottom', async () => {
    const { container } = renderAt(room);
    await screen.findByRole('heading', { name: '대학 동기' });
    expect(container.querySelector('.chat-room')).toBeInTheDocument();
    expect(screen.queryByRole('navigation', { name: '주 메뉴' })).not.toBeInTheDocument();
    const composer = container.querySelector('.room-composer') as HTMLElement;
    expect(composer).toBeInTheDocument();
    const textbox = screen.getByRole('textbox', { name: '메시지 입력' });
    expect(composer).toContainElement(textbox);
  });

  it('moves through the room menu with arrow keys, Home/End, Escape and Tab', async () => {
    renderAt(room);
    await screen.findByRole('heading', { name: '대학 동기' });
    const menuButton = screen.getByRole('button', { name: '채팅방 메뉴' });
    fireEvent.pointerDown(menuButton, { button: 0, ctrlKey: false });
    const invite = screen.getByRole('menuitem', { name: '초대하기' });
    const settings = screen.getByRole('menuitem', { name: '공개 설정' });
    const leave = screen.getByRole('menuitem', { name: '나가기' });
    await waitFor(() => expect(invite).toHaveFocus());

    fireEvent.keyDown(invite, { key: 'ArrowDown' });
    await waitFor(() => expect(settings).toHaveFocus());
    fireEvent.keyDown(settings, { key: 'ArrowDown' });
    await waitFor(() => expect(leave).toHaveFocus());
    fireEvent.keyDown(leave, { key: 'ArrowDown' });
    await waitFor(() => expect(invite).toHaveFocus());
    fireEvent.keyDown(invite, { key: 'ArrowUp' });
    await waitFor(() => expect(leave).toHaveFocus());
    fireEvent.keyDown(leave, { key: 'Home' });
    await waitFor(() => expect(invite).toHaveFocus());
    fireEvent.keyDown(invite, { key: 'End' });
    await waitFor(() => expect(leave).toHaveFocus());

    fireEvent.keyDown(leave, { key: 'Tab' });
    expect(screen.queryByRole('menu', { name: '채팅방 메뉴' })).not.toBeInTheDocument();
    await waitFor(() => expect(menuButton).toHaveFocus());

    fireEvent.pointerDown(menuButton, { button: 0, ctrlKey: false });
    expect(screen.getByRole('menuitem', { name: '초대하기' })).toHaveFocus();
    fireEvent.keyDown(screen.getByRole('menuitem', { name: '초대하기' }), { key: 'Escape' });
    expect(screen.queryByRole('menu', { name: '채팅방 메뉴' })).not.toBeInTheDocument();
    await waitFor(() => expect(menuButton).toHaveFocus());
  });

  it('renders people, my own messages and AI messages differently', async () => {
    renderAt(room);
    const person = await screen.findByRole('article', { name: '준호의 메시지' });
    expect(person).toHaveTextContent('연말에 한 번 보자');
    expect(within(person).queryByText('AI')).toBeNull();
    expect(within(person).getByText('연말에 한 번 보자').closest('p')).toHaveClass('bg-surface');

    const mine = screen.getByRole('article', { name: '내 메시지' });
    expect(mine).toHaveClass('justify-end');
    expect(within(mine).getByText('@모두').tagName).toBe('STRONG');

    const agent = screen.getByRole('article', { name: '준호의 AI의 메시지' });
    expect(agent).toHaveTextContent('준호의 AI');
    expect(within(agent).getByText('AI')).toHaveClass('text-meta');
    expect(agent.querySelector('.bg-ai-surface')).not.toBeNull();
    expect(within(agent).queryByText('실제 에이전트')).toBeNull();
    const chips = within(agent).getByRole('group', { name: '근거와 보호' });
    expect(within(chips).getByText('준호 캘린더 기준')).toHaveClass('text-fact');
    expect(within(chips).getByText('일정 이름 비공개')).toHaveClass('text-guard');
    expect(agent.querySelector('svg')).not.toBeNull();

    const proxy = screen.getByRole('article', { name: '하은의 AI의 메시지' });
    expect(within(proxy).getByText('AI')).toBeVisible();
    expect(proxy.querySelector('.bg-ai-surface')).not.toBeNull();
    expect(within(proxy).getByText(/허용한 정보로/)).toBeVisible();
    expect(proxy).toHaveAttribute('data-answered-by', 'proxy');
    expect(within(proxy).getByText('즉시 응답')).toHaveClass('text-sub');
    expect(proxy).toHaveTextContent('회사 일정은 Duet이 다음 확인 때 다시 볼게요');
  });

  it('places one date divider per local day and preserves the exact send times', async () => {
    const api = createMockRoomApi();
    const moments = [
      new Date(2026, 11, 15, 23, 58),
      new Date(2026, 11, 15, 23, 59),
      new Date(2026, 11, 16, 0, 1),
    ];
    api.listMessages = async () => ({
      messages: moments.map((at, index) => ({
        id: String(index),
        kind: 'text',
        senderId: index ? 'u_minji' : 'u_junho',
        text: String(index),
        sentAt: at.toISOString(),
      })),
      hasMore: false,
    });
    renderAt(room, api);
    await screen.findByRole('article', { name: '준호의 메시지' });
    const log = screen.getByRole('log');
    expect(log.querySelectorAll('p > time')).toHaveLength(2);
    expect(
      [...log.querySelectorAll('article time')].map((time) => time.getAttribute('datetime')),
    ).toEqual(moments.map((at) => at.toISOString()));
  });

  it('inserts an owner-scoped AI mention without sending it', async () => {
    const { api } = renderAt(room);
    const send = vi.spyOn(api, 'sendMessage');
    const input = await screen.findByRole('textbox', { name: '메시지 입력' });
    fireEvent.change(input, { target: { value: '@준' } });
    fireEvent.click(await screen.findByRole('button', { name: '준호의 AI' }));
    expect(screen.getByRole('button', { name: 'AI 준호의 AI 멘션 삭제' })).toBeVisible();
    expect(send).not.toHaveBeenCalled();
    fireEvent.submit(input);
    expect(send).toHaveBeenCalledWith({
      roomId: 'r_classmates',
      text: '@준호의 AI',
      mentions: [],
      aiTargets: ['u_junho'],
    });
  });

  it('shows the candidate vote card with the best option first', async () => {
    renderAt(room);
    const card = await screen.findByRole('region', { name: '다음 주 저녁 후보' });
    expect(within(card).getByText('전원 가능')).toBeInTheDocument();
    expect(within(card).getByRole('button', { name: '토요일 오후 6시로 정하기' })).toBeVisible();
  });

  it('sends a message and shows it as mine', async () => {
    renderAt(room);
    const input = await screen.findByRole('textbox', { name: '메시지 입력' });
    fireEvent.change(input, { target: { value: '  좋아  ' } });
    fireEvent.submit(input);
    const sent = await screen.findByText('좋아');
    expect(sent.closest('article')).toHaveAccessibleName('내 메시지');
    expect(input).toHaveValue('');
  });

  it('does not send blank messages', async () => {
    const { api } = renderAt(room);
    const spy = vi.spyOn(api, 'sendMessage');
    const input = await screen.findByRole('textbox', { name: '메시지 입력' });
    fireEvent.change(input, { target: { value: '   ' } });
    fireEvent.submit(input);
    expect(spy).not.toHaveBeenCalled();
  });

  it('reviews and approves a personal suggestion without editing or sending the draft', async () => {
    const { api } = renderAt(room);
    const send = vi.spyOn(api, 'sendMessage');
    const bar = await screen.findByRole('complementary', { name: '제안' });
    const draft = screen.getByRole('textbox', { name: '메시지 입력' });
    fireEvent.change(draft, { target: { value: '쓰고 있던 대화' } });
    const review = within(bar).getByRole('button', { name: /알림/ });
    fireEvent.click(review);
    const sheet = within(screen.getByRole('dialog', { name: '알림 확인' }));
    fireEvent.change(sheet.getByLabelText('할 일'), { target: { value: '간식 챙기기' } });
    fireEvent.click(sheet.getByRole('button', { name: '닫기' }));
    expect(bar).toBeVisible();
    expect(draft).toHaveValue('쓰고 있던 대화');
    fireEvent.click(review);
    expect(screen.getByLabelText('할 일')).toHaveValue('간식 챙기기');
    fireEvent.click(screen.getByRole('button', { name: '승인하기' }));
    expect(screen.getByText(/승인했어요/)).toBeVisible();
    expect(send).not.toHaveBeenCalled();
    expect(draft).toHaveValue('쓰고 있던 대화');
    expect(screen.queryByRole('complementary', { name: '제안' })).not.toBeInTheDocument();
  });

  it('closes the suggestion bar', async () => {
    renderAt(room);
    const bar = await screen.findByRole('complementary', { name: '제안' });
    fireEvent.click(within(bar).getByRole('button', { name: '닫기' }));
    expect(screen.queryByRole('complementary', { name: '제안' })).not.toBeInTheDocument();
  });

  it('merges early deliveries with the first snapshot once per message ID', async () => {
    const api = createMockRoomApi();
    let resolve!: (page: MessagePage) => void;
    const snapshot = new Promise<MessagePage>((done) => {
      resolve = done;
    });
    api.listMessages = () => snapshot;
    renderAt(room, api);
    const early = {
      kind: 'system',
      id: 'early',
      text: '먼저 수신',
      sentAt: '2026-12-15T19:01:00+09:00',
    } as const;
    const overlap = { ...early, id: 'overlap', text: '중복 수신' };
    act(() => {
      api.deliver('r_classmates', overlap);
      api.deliver('r_classmates', early);
      api.deliver('r_classmates', early);
    });
    resolve({
      messages: [{ ...early, id: 'history', text: '이전 기록' }, overlap],
      hasMore: false,
    });
    await screen.findByText('이전 기록');
    expect(screen.getAllByText('먼저 수신')).toHaveLength(1);
    expect(screen.getAllByText('중복 수신')).toHaveLength(1);
  });

  it('does not carry a draft or dismissed suggestion into another room', async () => {
    const api = createMockRoomApi();
    const getRoom = api.getRoom;
    api.getRoom = async (id) => ({
      ...(await getRoom(id)),
      suggestion: { id: 'sample', question: '새 제안', task: '준비물 챙기기' },
    });
    const { router } = renderAt(room, api);
    fireEvent.click(await screen.findByRole('button', { name: '닫기' }));
    fireEvent.change(screen.getByRole('textbox'), { target: { value: '첫 방의 초안' } });
    await act(() => router.navigate('/rooms/r_club'));
    await screen.findByRole('heading', { name: '등산 모임' });
    expect(screen.getByRole('textbox')).toHaveValue('');
    expect(await screen.findByText(/새 제안/)).toBeVisible();
  });

  it('shows messages that arrive from others in real time', async () => {
    const { api } = renderAt(room);
    await screen.findByRole('article', { name: '준호의 메시지' });
    act(() => {
      api.deliver('r_classmates', {
        kind: 'text',
        id: 'live_1',
        senderId: 'u_seoyeon',
        text: '나도 토요일 좋아',
        sentAt: '2026-12-15T19:10:00+09:00',
      });
    });
    const live = await screen.findByText('나도 토요일 좋아');
    expect(live.closest('article')).toHaveAccessibleName('서연의 메시지');
  });

  it('shows the confirmation card in a confirmed room', async () => {
    renderAt('/rooms/r_club');
    const card = await screen.findByRole('region', { name: '약속이 확정됐어요' });
    expect(card).toHaveTextContent('12월 20일 (일) 오전 9시');
    expect(within(card).getByText('3/3')).toBeInTheDocument();
    expect(screen.getByText('약속 확정됨')).toBeInTheDocument();
  });

  it('says so when the room does not exist', async () => {
    renderAt('/rooms/nope');
    expect(await screen.findByText('채팅방을 찾을 수 없어요')).toBeInTheDocument();
  });
});

it('guides a solo member to the menu and rechecks permission on returning (058)', async () => {
  const api = createMockRoomApi();
  const solo = await api.createRoom('첫 방');
  let allowed = false;
  const requests = mockApi({
    'GET /auth/me': () => ({ status: 200, body: { id: 'u_minji', aiGate: { connected: true } } }),
    [`GET /rooms/${solo.id}/ai-access`]: () => ({
      status: 200,
      body: { room_id: solo.id, allowed },
    }),
  });
  const path = `/rooms/${solo.id}`;
  const { router } = renderAt(path, api);
  const off = /이 방에서 내 AI 허용이 꺼져 있어요/;
  await screen.findByText(off);
  expect(screen.getByRole('log')).toHaveTextContent(/채팅방 메뉴에서 ‘초대하기’.*공개 설정/);
  expect(requests.mock.calls.some(([, init]) => (init?.method ?? 'GET') !== 'GET')).toBe(false);
  fireEvent.pointerDown(screen.getByRole('button', { name: '채팅방 메뉴' }), {
    button: 0,
    ctrlKey: false,
  });
  expect(screen.getByRole('menuitem', { name: '초대하기' })).toBeEnabled();
  expect(screen.getByRole('menuitem', { name: '공개 설정' })).toHaveAttribute(
    'href',
    `${path}/privacy`,
  );
  for (const next of [true, false]) {
    await act(() => router.navigate('/'));
    allowed = next;
    await act(() => router.navigate(path));
    await screen.findByText(/채팅방 메뉴에서 ‘초대하기’/);
    await waitFor(() => expect(Boolean(screen.queryByText(off))).toBe(!next));
  }
});

it('still explains invitations when the permission check fails (058)', async () => {
  const api = createMockRoomApi();
  const solo = await api.createRoom('새 방');
  mockApi({
    'GET /auth/me': () => ({ status: 200, body: { id: 'u_minji', aiGate: { connected: true } } }),
    [`GET /rooms/${solo.id}/ai-access`]: () => ({ status: 503 }),
  });
  renderAt(`/rooms/${solo.id}`, api);
  await screen.findByText(/채팅방 메뉴에서 ‘초대하기’/);
  expect(screen.queryByText(/꺼져 있어요/)).toBeNull();
});

describe('061 US2 explicit group mentions', () => {
  const roomId = 'r_both';
  afterEach(() => vi.useRealTimers());

  async function group(names = ['다온의 AI', '나래의 AI']) {
    const server = FakeChatServer.withRooms();
    server.names.set('u_c', '다온');
    server.addRoom(roomId, '같이 쓰는 방', [users.a.id, users.b.id, 'u_c']);
    server.setAi(users.b.id);
    server.setAi('u_c');
    server.stubFetch(() => users.a.id);
    const view = renderLive(server, users.a, `/rooms/${roomId}`);
    await screen.findByText('아직 대화가 없어요');
    const input = screen.getByRole('textbox', { name: '메시지 입력' });
    for (const name of names) {
      fireEvent.change(input, { target: { value: '@' } });
      fireEvent.click(
        within(screen.getByRole('navigation', { name: '멘션 후보' })).getByRole('button', { name }),
      );
    }
    vi.useFakeTimers();
    const send = async () => {
      await act(async () => {
        fireEvent.submit(input);
      });
      const message = server.messages.at(-1);
      if (!message) throw new Error('missing question');
      return message.id;
    };
    return { ...view, server, send };
  }

  it('displays one receipt, ignores legacy progress and offers the original order after 30 seconds', async () => {
    const { socket, api, send } = await group();
    const retry = vi.spyOn(api, 'retryMention').mockResolvedValue(true);
    const requestId = await send();
    act(() => {
      socket.emitServer('mention.progress', {
        roomId,
        requestId,
        ownerId: users.b.id,
        stage: 'thinking',
      });
      socket.emitServer('mention.progress', {
        roomId,
        requestId,
        ownerId: 'u_c',
        stage: 'handoff',
      });
    });
    expect(screen.queryAllByText(/생각 중|주인 실행 대기/)).toHaveLength(0);
    expect(screen.getAllByText('질문을 보냈어요')).toHaveLength(1);
    act(() => vi.advanceTimersByTime(29_999));
    expect(screen.queryByText('다시 요청')).not.toBeInTheDocument();
    act(() => vi.advanceTimersByTime(1));
    expect(screen.getByText('아직 도착한 답이 없어요')).toBeVisible();
    fireEvent.click(screen.getByRole('button', { name: '다시 요청' }));
    const sheet = within(screen.getByRole('dialog'));
    const choices = sheet.getAllByRole('button').filter((b) => b.textContent?.includes('AI'));
    expect(choices.map((b) => b.textContent)).toEqual(['다온의 AI', '나래의 AI']);
    expect(retry).not.toHaveBeenCalled();
    await act(async () => {
      fireEvent.click(choices[1] as HTMLElement);
    });
    expect(retry).toHaveBeenCalledExactlyOnceWith({ roomId, requestId, ownerId: users.b.id });
    expect(screen.getByText('질문을 보냈어요')).toBeVisible();
    act(() => vi.advanceTimersByTime(30_000));
    expect(screen.getByText('아직 도착한 답이 없어요')).toBeVisible();
    expect(screen.queryByText('다시 요청')).not.toBeInTheDocument();
  });

  it.each([
    [320, 680],
    [360, 844],
    [390, 844],
  ])(
    'keeps retry choices in the visible half of a %d×%d screen at 200% pinch zoom',
    async (width, height) => {
      const { send, api } = await group();
      const retry = vi.spyOn(api, 'retryMention').mockResolvedValue(true);
      const requestId = await send();
      act(() => vi.advanceTimersByTime(30_000));
      const viewport = Object.assign(new EventTarget(), {
        scale: 2,
        width: width / 2,
        height: height / 2,
        offsetLeft: width / 2,
        offsetTop: 0,
      });
      vi.stubGlobal('innerWidth', width);
      vi.stubGlobal('innerHeight', height);
      vi.stubGlobal('visualViewport', viewport);
      const open = () => {
        fireEvent.click(screen.getByRole('button', { name: '다시 요청' }));
        return screen.getByRole('dialog', { name: '다시 요청할 AI 선택' });
      };
      const sheet = open();
      const choices = within(sheet);
      expect(sheet).toHaveStyle({
        left: `${width / 2}px`,
        width: `${width / 2}px`,
        bottom: `${height / 2}px`,
        maxHeight: `${height / 2}px`,
      });
      expect(choices.getByRole('button', { name: '다온의 AI' })).toHaveFocus();
      Object.assign(viewport, { offsetLeft: 3, offsetTop: 69 });
      act(() => viewport.dispatchEvent(new Event('scroll')));
      expect(sheet).toHaveStyle({ left: '3px', bottom: `${height / 2 - 69}px` });
      viewport.height = 250;
      act(() => viewport.dispatchEvent(new Event('resize')));
      expect(sheet).toHaveStyle({ maxHeight: '250px', bottom: `${height - 319}px` });
      fireEvent.click(choices.getByRole('button', { name: '닫기' }));
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
      expect(retry).not.toHaveBeenCalled();
      const reopened = open();
      Object.assign(viewport, { scale: 1, width, height, offsetLeft: 0, offsetTop: 0 });
      act(() => viewport.dispatchEvent(new Event('resize')));
      expect(reopened.style.maxHeight).toBe('');
      Object.assign(viewport, { scale: 2, width: width / 2, height: height / 2 });
      act(() => viewport.dispatchEvent(new Event('resize')));
      expect(reopened).toHaveStyle({ width: `${width / 2}px` });
      await act(async () => {
        fireEvent.click(within(reopened).getByRole('button', { name: '나래의 AI' }));
      });
      expect(retry).toHaveBeenCalledExactlyOnceWith({ roomId, requestId, ownerId: users.b.id });
    },
  );

  it('closes the picker at five minutes and does not restore it on reconnect', async () => {
    const { socket, send, api } = await group();
    const retry = vi.spyOn(api, 'retryMention');
    await send();
    act(() => vi.advanceTimersByTime(299_999));
    fireEvent.click(screen.getByRole('button', { name: '다시 요청' }));
    expect(screen.getByRole('dialog')).toBeVisible();
    act(() => vi.advanceTimersByTime(1));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(screen.queryByText('다시 요청')).not.toBeInTheDocument();
    await act(async () => {
      socket.drop();
      socket.restore();
    });
    expect(retry).not.toHaveBeenCalled();
    expect(screen.queryByText('다시 요청')).not.toBeInTheDocument();
  });

  it('keeps a single selected AI progress and retry separate from group receipts', async () => {
    const { socket, send, api } = await group(['나래의 AI']);
    const retry = vi.spyOn(api, 'retryMention').mockResolvedValue(true);
    const requestId = await send();
    act(() =>
      socket.emitServer('mention.progress', {
        roomId,
        requestId,
        ownerId: users.b.id,
        stage: 'failed',
      }),
    );
    expect(screen.getByText('답을 받지 못했어요')).toBeVisible();
    expect(screen.queryByText('질문을 보냈어요')).not.toBeInTheDocument();
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: '다시 요청' }));
    });
    expect(retry).toHaveBeenCalledWith(expect.objectContaining({ ownerId: users.b.id, requestId }));
  });

  it('never retries a lost ACK automatically or revives an old picker', async () => {
    const { socket, send, api } = await group();
    const retry = vi.spyOn(api, 'retryMention').mockResolvedValue(false);
    await send();
    act(() => vi.advanceTimersByTime(30_000));
    fireEvent.click(screen.getByRole('button', { name: '다시 요청' }));
    await act(async () => {
      fireEvent.click(
        within(screen.getByRole('dialog')).getByRole('button', { name: '나래의 AI' }),
      );
    });
    expect(screen.getByText('다시 요청했는지 확인할 수 없어요')).toBeVisible();
    await act(async () => {
      socket.drop();
      socket.restore();
    });
    act(() => vi.advanceTimersByTime(30_000));
    expect(screen.queryByText('다시 요청')).not.toBeInTheDocument();
    expect(retry).toHaveBeenCalledTimes(1);
  });

  it('drops open choices on reconnect and ignores late progress for the same request', async () => {
    const { socket, send, api } = await group();
    const retry = vi.spyOn(api, 'retryMention');
    const requestId = await send();
    act(() => vi.advanceTimersByTime(30_000));
    fireEvent.click(screen.getByRole('button', { name: '다시 요청' }));
    await act(async () => {
      socket.drop();
      socket.restore();
    });
    act(() =>
      socket.emitServer('mention.progress', {
        roomId,
        requestId,
        ownerId: users.b.id,
        stage: 'failed',
      }),
    );
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(screen.queryByText('다시 요청')).not.toBeInTheDocument();
    expect(retry).not.toHaveBeenCalled();
  });

  it.each([['나래의 AI'], ['나래의 AI', '다온의 AI']].map((names) => ({ names })))(
    'only closes selected AI operations on a matching answer for $names',
    async ({ names }) => {
      const { socket, send } = await group(names);
      const requestId = await send();
      act(() => {
        socket.emitServer('mention.progress', {
          roomId,
          requestId,
          ownerId: users.b.id,
          stage: 'failed',
        });
        socket.deliver({
          id: 'other',
          room_id: roomId,
          user_id: users.a.id,
          kind: 'chat',
          author_kind: 'agent',
          text: '다른 답',
          mentions: [],
          reply_to: requestId,
          created_at: new Date().toISOString(),
        });
      });
      act(() => vi.advanceTimersByTime(30_000));
      expect(screen.getByText('다시 요청')).toBeVisible();
      act(() =>
        socket.deliver({
          id: 'chosen',
          room_id: roomId,
          user_id: users.b.id,
          kind: 'chat',
          author_kind: 'agent',
          text: '선택한 답',
          mentions: [],
          reply_to: requestId,
          created_at: new Date().toISOString(),
        }),
      );
      expect(screen.queryByText('다시 요청')).not.toBeInTheDocument();
    },
  );

  it('does not advertise a retry when a public answer precedes the send ACK', async () => {
    const { api, send, socket } = await group();
    const ack = deferred();
    const original = api.sendMessage;
    vi.spyOn(api, 'sendMessage').mockImplementation(async (input) => {
      const sent = await original(input);
      await ack.promise;
      return sent;
    });
    const requestId = await send();
    await act(async () => {
      socket.deliver({
        id: 'answer',
        room_id: roomId,
        user_id: users.b.id,
        kind: 'chat',
        author_kind: 'agent',
        text: '답변입니다',
        mentions: [],
        reply_to: requestId,
        created_at: new Date().toISOString(),
      });
      ack.resolve();
    });
    expect(screen.getByText('답변입니다')).toBeVisible();
    expect(screen.queryByText('질문을 보냈어요')).not.toBeInTheDocument();
    act(() => vi.advanceTimersByTime(30_000));
    expect(screen.queryByText('다시 요청')).not.toBeInTheDocument();
  });
});
