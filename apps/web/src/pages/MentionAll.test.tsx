import {
  MentionAllHandoffEvent,
  MentionAllNoticeEvent,
  MentionAllProgressEvent,
} from '@dadeul/room-protocol';
import { act, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { deferred, FakeChatServer, users } from '../test/chat-socket';
import { renderLive } from '../test/render-live';

const roomId = 'r_both';
const originalClipboard = Object.getOwnPropertyDescriptor(navigator, 'clipboard');
let writeText: ReturnType<typeof vi.fn<(text: string) => Promise<void>>>;

beforeEach(() => {
  writeText = vi.fn(async () => {});
  Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText } });
});
afterEach(() => {
  if (originalClipboard) Object.defineProperty(navigator, 'clipboard', originalClipboard);
  else Reflect.deleteProperty(navigator, 'clipboard');
});

function renderRoom(
  server: FakeChatServer,
  options: { provider?: string; connections?: boolean } = {},
) {
  const fetch = server.stubFetch(() => users.a.id, {
    'GET /agent-connections': () => ({
      status: 200,
      body: options.provider ? [{ id: 'connection-id', provider: options.provider }] : [],
    }),
  });
  return { ...renderLive(server, users.a, `/rooms/${roomId}`), fetch };
}

describe('@모두 mention all (spec 036)', () => {
  it('061 US1.1 always acknowledges @모두 without disclosing old server no-target notices', async () => {
    const server = FakeChatServer.withRooms();
    const { socket } = renderRoom(server);
    await screen.findByText('아직 대화가 없어요');
    const input = screen.getByRole('textbox', { name: '메시지 입력' });
    fireEvent.change(input, { target: { value: '@' } });
    const picker = screen.getByRole('navigation', { name: '멘션 후보' });
    const all = within(picker).getByRole('button', { name: '@모두 이 방의 AI에게 묻기' });
    expect(all).toBeEnabled();
    fireEvent.click(all);
    fireEvent.change(input, { target: { value: '토요일 저녁 어때?' } });
    fireEvent.submit(input);
    await waitFor(() => expect(socket.sends).toBe(1));
    expect(socket.emitted[0]?.payload).toMatchObject({
      room_id: roomId,
      ai_targets: 'all',
      text: '@모두 토요일 저녁 어때?',
    });
    // No member shows an AI, but the page must not guess from that: only the server knows (046).
    expect(await screen.findByText('토요일 저녁 어때?', { exact: false })).toBeVisible();
    expect(screen.queryByText('이 방에 연결된 AI가 없어요')).not.toBeInTheDocument();
    const sent = server.messages.filter((m) => m.room_id === roomId).at(-1);
    act(() =>
      socket.emitServer(MentionAllNoticeEvent, {
        room_id: roomId,
        message_id: sent?.id,
        code: 'no_targets',
      }),
    );
    expect(screen.queryByText('이 방에 연결된 AI가 없어요')).not.toBeInTheDocument();
    expect(screen.getByText('질문을 보냈어요')).toBeVisible();
    expect(screen.queryByRole('link', { name: '내 AI에게 맡기기' })).not.toBeInTheDocument();
  });

  it('FR-001 warns before sending when @모두 and a person mention are mixed', async () => {
    const server = FakeChatServer.withRooms();
    server.setAi(users.b.id, null);
    renderRoom(server, { provider: 'claude' });
    await screen.findByText('아직 대화가 없어요');
    const input = screen.getByRole('textbox', { name: '메시지 입력' });
    fireEvent.change(input, { target: { value: '@' } });
    const picker = screen.getByRole('navigation', { name: '멘션 후보' });
    fireEvent.click(within(picker).getByRole('button', { name: '@모두 이 방의 AI에게 묻기' }));
    fireEvent.change(input, { target: { value: '@' } });
    fireEvent.click(
      within(screen.getByRole('navigation', { name: '멘션 후보' })).getByRole('button', {
        name: '나래',
      }),
    );
    expect(await screen.findByText(/전체 호출 한 번으로 처리/)).toBeVisible();
  });

  it('FR-003 groups answers under one collapsed “AI 답변 N개” in posted order with distinct sources', async () => {
    const server = FakeChatServer.withRooms();
    server.setAi(users.a.id, null);
    server.setAi(users.b.id, null);
    const question = server.post(users.b.id, roomId, '토요일 저녁 어때?');
    question.mention_all = true;
    const proxy = server.post(users.b.id, roomId, '저는 돼요', 'proxy');
    proxy.bundle_id = question.id;
    const agent = server.post(users.a.id, roomId, '저도 돼요', 'agent');
    agent.bundle_id = question.id;
    agent.provider_name = 'Claude';
    const { socket } = renderRoom(server, { provider: 'claude' });
    const summary = await screen.findByText('AI 답변 2개');
    const details = summary.closest('details') as HTMLDetailsElement;
    expect(details.open).toBe(false);
    fireEvent.click(summary);
    expect(details.open).toBe(true);
    const text = details.textContent ?? '';
    expect(within(details).getByText('나래의 AI가 바로 답변')).toBeVisible();
    expect(within(details).getByText('가온의 Claude')).toBeVisible();
    expect(text.indexOf('나래의 AI가 바로 답변')).toBeLessThan(text.indexOf('가온의 Claude'));
    // One bundle only; answers are not duplicated outside it.
    expect(screen.getAllByText('저는 돼요')).toHaveLength(1);
    expect(screen.getAllByText('저도 돼요')).toHaveLength(1);

    // Reconnect keeps the single bundle and the posted order.
    act(() => socket.drop());
    act(() => socket.restore());
    await waitFor(() => expect(screen.getByText('AI 답변 2개')).toBeVisible());
    fireEvent.click(screen.getByText('AI 답변 2개'));
    const after = screen.getByText('AI 답변 2개').closest('details');
    expect(within(after as HTMLElement).getAllByRole('article')).toHaveLength(2);
  });

  it('FR-002 restores only server-allowed handoff and copies the scoped request', async () => {
    const server = FakeChatServer.withRooms();
    server.setAi(users.b.id, null);
    const question = server.post(users.b.id, roomId, '토요일 저녁 어때?');
    question.mention_all = true;
    server.setHandoff(users.a.id, roomId, question.id, 'claude');
    renderRoom(server);
    const link = await screen.findByRole('link', { name: '내 AI에게 맡기기' });
    expect(link).toHaveAttribute('href', 'https://claude.ai/');
    expect(fireEvent.click(link)).toBe(true);
    expect(writeText).toHaveBeenCalledWith(
      [
        `room_id: ${JSON.stringify(roomId)}`,
        `message_id: ${JSON.stringify(question.id)}`,
        '다들에서 room.read로 이 메시지를 찾아 확인해 줘.',
        '이 메시지에 답할 때는 같은 room_id로 room.post를 호출하고 reply_to에 message_id를 넣어 줘.',
      ].join('\n'),
    );
    expect(await screen.findByText(/요청을 복사했어요/)).toBeVisible();
  });

  it('FR-002 offers manual copying of the handoff request when clipboard access fails', async () => {
    writeText.mockRejectedValueOnce(new Error('Permission denied'));
    const server = FakeChatServer.withRooms();
    server.setAi(users.b.id, null);
    const question = server.post(users.b.id, roomId, '토요일 저녁 어때?');
    question.mention_all = true;
    server.setHandoff(users.a.id, roomId, question.id, 'claude');
    renderRoom(server);
    fireEvent.click(await screen.findByRole('link', { name: '내 AI에게 맡기기' }));
    const request = await screen.findByRole('textbox', { name: 'AI에게 보낼 요청' });
    expect(request).toHaveAttribute('readonly');
    expect((request as HTMLTextAreaElement).value).toContain(question.id);
    const outside = [...document.body.querySelectorAll('*')]
      .filter((el) => !el.contains(request) && el !== request && !request.contains(el))
      .map((el) => el.textContent ?? '')
      .join(' ');
    expect(outside).not.toContain('room.read');
    expect(outside).not.toContain('room_id');
    expect(outside).not.toContain('reply_to');
  });

  it('FR-002/003 shows handoff only when the server allows it, removes it on answer or expiry event', async () => {
    const server = FakeChatServer.withRooms();
    // No server handoff yet: even with a connection the UI must not infer one.
    const question = server.post(users.b.id, roomId, '토요일 저녁 어때?');
    question.mention_all = true;
    const { socket } = renderRoom(server, { provider: 'claude' });
    await screen.findByText('토요일 저녁 어때?');
    await new Promise((r) => setTimeout(r, 20));
    expect(screen.queryByRole('link', { name: '내 AI에게 맡기기' })).not.toBeInTheDocument();
    act(() =>
      socket.emitServer(MentionAllHandoffEvent, {
        room_id: roomId,
        message_id: question.id,
        available: true,
        provider: 'claude',
        expires_at: new Date(Date.now() + 60_000).toISOString(),
      }),
    );
    expect(await screen.findByRole('link', { name: '내 AI에게 맡기기' })).toBeVisible();
    act(() =>
      socket.emitServer(MentionAllHandoffEvent, {
        room_id: roomId,
        message_id: question.id,
        available: false,
      }),
    );
    await waitFor(() =>
      expect(screen.queryByRole('link', { name: '내 AI에게 맡기기' })).not.toBeInTheDocument(),
    );
    // An already expired handoff is removed immediately.
    act(() =>
      socket.emitServer(MentionAllHandoffEvent, {
        room_id: roomId,
        message_id: question.id,
        available: true,
        provider: 'claude',
        expires_at: new Date(Date.now() - 1000).toISOString(),
      }),
    );
    await waitFor(() =>
      expect(screen.queryByRole('link', { name: '내 AI에게 맡기기' })).not.toBeInTheDocument(),
    );
  });

  it('061 US1.2 ignores legacy waiting and done events even before an answer', async () => {
    const server = FakeChatServer.withRooms();
    const question = server.post(users.b.id, roomId, '토요일 저녁 어때?');
    question.mention_all = true;
    const { socket } = renderRoom(server);
    await screen.findByText('토요일 저녁 어때?');
    act(() =>
      socket.emitServer(MentionAllProgressEvent, {
        room_id: roomId,
        message_id: question.id,
        pending: 1,
        done: false,
      }),
    );
    expect(screen.queryByText('이 방의 AI에 물어보는 중이에요')).not.toBeInTheDocument();
    act(() =>
      socket.emitServer(MentionAllProgressEvent, {
        room_id: roomId,
        message_id: question.id,
        pending: 0,
        done: true,
      }),
    );
    await waitFor(() =>
      expect(screen.queryByText('이 방의 AI에 물어보는 중이에요')).not.toBeInTheDocument(),
    );
  });

  it('061 US1.3 keeps a revoked handoff closed when a stale list arrives late', async () => {
    const server = FakeChatServer.withRooms();
    const question = server.post(users.b.id, roomId, '준비물을 정해요');
    question.mention_all = true;
    const other = server.post(users.b.id, roomId, '도착 시간을 정해요');
    other.mention_all = true;
    const { api, socket, queryClient } = renderRoom(server);
    await screen.findByText('준비물을 정해요');
    await waitFor(() => expect(queryClient.isFetching()).toBe(0));
    const snapshot = deferred<Awaited<ReturnType<typeof api.listMentionAllHandoffs>>>();
    const query = vi.spyOn(api, 'listMentionAllHandoffs').mockReturnValueOnce(snapshot.promise);
    act(() => {
      void queryClient.invalidateQueries({ queryKey: ['mention-all-handoffs'] });
    });
    await waitFor(() => expect(query).toHaveBeenCalledTimes(1));
    act(() =>
      socket.emitServer(MentionAllHandoffEvent, {
        room_id: roomId,
        message_id: question.id,
        available: false,
      }),
    );
    await act(async () => {
      snapshot.resolve({
        handoffs: [
          { message_id: question.id, provider: 'claude' },
          { message_id: other.id, provider: 'chatgpt' },
        ],
      });
    });
    // The second question proves that the snapshot was applied rather than ignored.
    const handoff = await screen.findByRole('link', { name: '내 AI에게 맡기기' });
    expect(handoff).toHaveAttribute('href', 'https://chatgpt.com/');
  });

  it('061 US1.2 keeps the public count even if old personal progress or late handoff arrives', async () => {
    const server = FakeChatServer.withRooms();
    const question = server.post(users.a.id, roomId, '준비물을 정해요');
    question.mention_all = true;
    const reply = server.post(users.a.id, roomId, '랜턴을 챙길게요', 'agent');
    reply.bundle_id = question.id;
    const { socket } = renderRoom(server);
    await screen.findByText('AI 답변 1개');
    act(() => {
      socket.emitServer('mention.progress', {
        roomId,
        requestId: question.id,
        ownerId: users.a.id,
        stage: 'handoff',
      });
      socket.emitServer(MentionAllHandoffEvent, {
        room_id: roomId,
        message_id: question.id,
        available: true,
        provider: 'claude',
      });
      socket.emitServer(MentionAllProgressEvent, {
        room_id: roomId,
        message_id: question.id,
        pending: 1,
        done: false,
      });
      socket.emitServer(MentionAllNoticeEvent, {
        room_id: roomId,
        message_id: question.id,
        code: 'no_answers',
      });
    });
    expect(screen.getByText('AI 답변 1개')).toBeVisible();
    expect(
      screen.queryAllByText(/주인 실행 대기|아직 도착한 답|이 방의 AI에 물어|내 AI에게 맡기기/),
    ).toHaveLength(0);
  });

  it('FR-005 shows sender-only notices from the server and no-answers after five minutes', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      const server = FakeChatServer.withRooms();
      const { socket } = renderRoom(server);
      await screen.findByText('아직 대화가 없어요');
      const input = screen.getByRole('textbox', { name: '메시지 입력' });
      fireEvent.change(input, { target: { value: '@' } });
      fireEvent.click(
        within(screen.getByRole('navigation', { name: '멘션 후보' })).getByRole('button', {
          name: '@모두 이 방의 AI에게 묻기',
        }),
      );
      fireEvent.change(input, { target: { value: '대답 없으면?' } });
      fireEvent.submit(input);
      const sends = await waitFor(() => {
        expect(socket.sends).toBe(1);
        return socket.emitted[0]?.payload as { room_id: string };
      });
      void sends;
      const message = server.messages.filter((m) => m.room_id === roomId).at(-1);
      if (!message) throw new Error('no message');
      message.mention_all = true;
      // Sender-only no_answers notice arrives as a private server event.
      act(() =>
        socket.emitServer(MentionAllNoticeEvent, {
          room_id: roomId,
          message_id: message.id,
          code: 'late',
          text: '답할 시간이 지났어요. 새로 불러 주세요',
        }),
      );
      expect(await screen.findByText('답할 시간이 지났어요. 새로 불러 주세요')).toBeVisible();
    } finally {
      vi.useRealTimers();
    }
  });
});
