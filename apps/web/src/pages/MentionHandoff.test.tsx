import { act, cleanup, fireEvent, screen, waitFor } from '@testing-library/react';
import { FakeChatServer, users } from '../test/chat-socket';
import { renderAt } from '../test/render';
import { renderLive } from '../test/render-live';
import { questionOf, reviewServer } from '../test/review-server';

const roomId = 'r_both';
const handoffLabel = '내 AI에게 맡기기';
const originalClipboard = Object.getOwnPropertyDescriptor(navigator, 'clipboard');
let writeText: ReturnType<typeof vi.fn<(text: string) => Promise<void>>>;

beforeEach(() => {
  writeText = vi.fn(async () => {});
  Object.defineProperty(navigator, 'clipboard', {
    configurable: true,
    value: { writeText },
  });
});

afterEach(() => {
  if (originalClipboard) Object.defineProperty(navigator, 'clipboard', originalClipboard);
  else Reflect.deleteProperty(navigator, 'clipboard');
});

function renderRoom(server: FakeChatServer, provider?: string) {
  const fetch = server.stubFetch(() => users.a.id, {
    'GET /agent-connections': () => ({
      status: 200,
      body: provider ? [{ id: 'connection-id', provider }] : [],
    }),
  });
  return { ...renderLive(server, users.a, `/rooms/${roomId}`), fetch };
}

function addTarget(server: FakeChatServer) {
  const message = server.post(users.b.id, roomId, '비공개 대화 원문');
  message.mentions = [users.a.id];
  return message;
}

describe('assistant mention handoff (spec 028)', () => {
  it('uses server-confirmed mentions in history and realtime, for human senders only', async () => {
    const server = FakeChatServer.withRooms();
    const target = addTarget(server);
    server.post(users.b.id, roomId, '@가온 이름이 있어도 서버 멘션 없음');
    server.post(users.b.id, roomId, '다른 사람을 멘션').mentions = [users.b.id];
    server.post(users.b.id, roomId, '실제 AI 메시지', 'agent').mentions = [users.a.id];
    server.post(users.b.id, roomId, '대리 AI 메시지', 'proxy').mentions = [users.a.id];
    server.post(null, roomId, '방 알림', 'system').mentions = [users.a.id];
    const { socket } = renderRoom(server, 'claude');
    await screen.findByRole('link', { name: handoffLabel });
    expect(screen.getAllByText('나를 멘션한 메시지예요.')).toHaveLength(1);
    expect(screen.getAllByRole('link', { name: handoffLabel })).toHaveLength(1);

    act(() => socket.deliver({ ...target, id: 'live-mention' }));
    expect(await screen.findAllByRole('link', { name: handoffLabel })).toHaveLength(2);
  });

  it.each([
    ['claude', 'https://claude.ai/'],
    ['chatgpt', 'https://chatgpt.com/'],
  ])('opens %s and copies only the scoped request in the same click', async (provider, url) => {
    const server = FakeChatServer.withRooms();
    const message = addTarget(server);
    const { socket, fetch } = renderRoom(server, provider);
    const link = await screen.findByRole('link', { name: handoffLabel });
    expect(link).toHaveAttribute('href', url);
    expect(link).toHaveAttribute('target', '_blank');
    expect(link).toHaveAttribute('rel', 'noreferrer');
    expect(fireEvent.click(link)).toBe(true);
    expect(writeText).toHaveBeenCalledExactlyOnceWith(
      [
        `room_id: "${roomId}"`,
        `message_id: "${message.id}"`,
        '다들에서 room.read로 이 메시지를 찾아 확인해 줘.',
        '이 메시지에 답할 때는 같은 room_id로 room.post를 호출하고 reply_to에 message_id를 넣어 줘.',
      ].join('\n'),
    );
    expect(await screen.findByText(/요청을 복사했어요/)).toBeVisible();
    expect(screen.queryByRole('textbox', { name: 'AI에게 보낼 요청' })).not.toBeInTheDocument();
    expect(socket.sends).toBe(0);
    const writes = fetch.mock.calls.filter(([, options]) => (options?.method ?? 'GET') !== 'GET');
    expect(writes.map(([path]) => new URL(String(path)).pathname)).toEqual([
      `/ai-inbox/${message.id}/handoff`,
    ]);
  });

  it('routes a user without a connection to the connection screen', async () => {
    const server = FakeChatServer.withRooms();
    addTarget(server);
    renderRoom(server);
    expect(await screen.findByRole('link', { name: handoffLabel })).toHaveAttribute(
      'href',
      '/settings/agents/connect',
    );
    expect(writeText).not.toHaveBeenCalled();
  });

  it('provides copy and manual opening guidance for an unsupported provider', async () => {
    const server = FakeChatServer.withRooms();
    addTarget(server);
    renderRoom(server, 'pickle');
    const ready = await waitFor(() => {
      const button = screen.getByRole('button', { name: handoffLabel });
      expect(button).toBeEnabled();
      return button;
    });
    fireEvent.click(ready);
    expect(await screen.findByText(/요청을 복사했어요/)).toBeVisible();
    expect(screen.getByText('이 AI는 직접 열어 주세요.')).toBeVisible();
    expect(screen.queryByRole('link', { name: /열기/ })).not.toBeInTheDocument();
  });

  it('makes the request selectable after copy fails, and clears the handoff when room access is lost', async () => {
    const server = FakeChatServer.withRooms();
    addTarget(server);
    writeText.mockRejectedValueOnce(new Error('Permission denied'));
    const { socket } = renderRoom(server, 'claude');
    fireEvent.click(await screen.findByRole('link', { name: handoffLabel }));
    const request = await screen.findByRole('textbox', { name: 'AI에게 보낼 요청' });
    expect(request).toHaveAttribute('readonly');
    expect(request).toHaveValue(writeText.mock.calls[0]?.[0]);
    expect(screen.getByRole('link', { name: 'Claude 열기' })).toHaveAttribute(
      'href',
      'https://claude.ai/',
    );

    act(() => socket.drop());
    server.leave(users.a.id, roomId);
    act(() => socket.restore());
    expect(await screen.findByText('채팅방을 찾을 수 없어요')).toBeVisible();
    expect(request).not.toBeInTheDocument();
    expect(screen.queryByText('나를 멘션한 메시지예요.')).not.toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'Claude 열기' })).not.toBeInTheDocument();
  });

  it('keeps the request hidden from a user without room access', async () => {
    const server = FakeChatServer.withRooms();
    addTarget(server);
    server.leave(users.a.id, roomId);
    const { fetch } = renderRoom(server, 'claude');
    expect(await screen.findByText('채팅방을 찾을 수 없어요')).toBeVisible();
    expect(screen.queryByText('나를 멘션한 메시지예요.')).not.toBeInTheDocument();
    expect(fetch).not.toHaveBeenCalled();
  });
});

describe('handoff records (spec 063 FR-010)', () => {
  const inboxRequest = async () => {
    const fetch = reviewServer({
      inbox: {
        items: [questionOf({ room_id: roomId, message_id: 'same' })],
        has_more: false,
      },
    });
    renderAt('/settings/agents/review');
    fireEvent.click(await screen.findByRole('link', { name: /^내 AI에게 맡기기/ }));
    return fetch;
  };

  it.each(['mention', 'mention_all'] as const)(
    '%s: the room copies the same request as the inbox and records the press',
    async (kind) => {
      await inboxRequest();
      const expected = String(writeText.mock.calls[0]?.[0]);
      cleanup();
      writeText.mockClear();

      const server = FakeChatServer.withRooms();
      const message = addTarget(server);
      if (kind === 'mention_all') {
        message.mentions = [];
        message.mention_all = true;
        server.setHandoff(users.a.id, roomId, message.id, 'claude');
      }
      const { fetch } = renderRoom(server, 'claude');
      fireEvent.click(await screen.findByRole('link', { name: handoffLabel }));
      expect(writeText.mock.calls[0]?.[0]).toBe(expected.replace('same', message.id));
      const sent = () => fetch.mock.calls.filter(([, init]) => init?.method === 'POST');
      await waitFor(() => expect(sent()).toHaveLength(1));
      const posts = sent();
      expect(posts.map(([url]) => new URL(String(url)).pathname)).toEqual([
        `/ai-inbox/${message.id}/handoff`,
      ]);
      expect(posts[0]?.[1]).toMatchObject({ keepalive: true });
    },
  );

  it.each([
    ['is slow', () => new Promise<Response>(() => {})],
    ['fails', async () => new Response(null, { status: 500 })],
  ])('still opens the app and copies when the record %s', async (_, record) => {
    const server = FakeChatServer.withRooms();
    addTarget(server);
    const { fetch } = renderRoom(server, 'claude');
    const answer = fetch.getMockImplementation();
    fetch.mockImplementation((url, init) =>
      init?.method === 'POST' ? record() : (answer as NonNullable<typeof answer>)(url, init),
    );
    const link = await screen.findByRole('link', { name: handoffLabel });
    // Not prevented: the browser opens the app from this same press.
    expect(fireEvent.click(link)).toBe(true);
    expect(await screen.findByText(/요청을 복사했어요/)).toBeVisible();
    expect(fetch.mock.calls.filter(([, init]) => init?.method === 'POST')).toHaveLength(1);
  });

  it('moves focus to the next step instead of losing it with the pressed link', async () => {
    await inboxRequest();
    cleanup();
    const server = FakeChatServer.withRooms();
    addTarget(server);
    renderRoom(server, 'claude');
    const link = await screen.findByRole('link', { name: handoffLabel });
    link.focus();
    fireEvent.click(link);
    await waitFor(() =>
      expect(screen.getByRole('button', { name: '요청 다시 복사' })).toHaveFocus(),
    );
  });
});
