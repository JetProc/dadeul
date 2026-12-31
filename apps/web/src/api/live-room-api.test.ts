import type { RoomSummary } from '@dadeul/room-protocol';
import { waitFor } from '@testing-library/react';
import { hasAi } from '../components/AiAvatar';
import { FakeChatServer, users } from '../test/chat-socket';
import { ApiError } from './http';
import { createLiveRoomApi, toMessage, toneFor, toRoom, toRoomSummary } from './live-room-api';
import {
  InviteCodeNotFoundError,
  NotConnectedError,
  RoomAccessError,
  SendRefusedError,
  SendUncertainError,
  SessionEndedError,
} from './room-api';

it('uses all eight stable defaults and preserves picked avatar colors (053 US3.3)', () => {
  const ids = Array.from({ length: 8 }, (_, i) => `member-${i}`);
  const tones = ids.map((id) => toneFor(id));
  expect(new Set(tones)).toEqual(new Set([1, 2, 3, 4, 5, 6, 7, 8]));
  ids.forEach((id, i) => {
    expect(toneFor(id)).toBe(tones[i]);
    expect(toneFor(id, i + 1)).toBe(i + 1);
  });
});

function live(server: FakeChatServer, onSessionEnded = vi.fn(), readyTimeoutMs?: number) {
  const socket = server.socket(users.a.id);
  const api = createLiveRoomApi({
    user: { id: users.a.id, name: users.a.displayName },
    serial: 7,
    socket: socket.asSocket,
    rest: server.client(users.a.id),
    onSessionEnded,
    readyTimeoutMs,
  });
  return { api, socket, onSessionEnded };
}

describe('mapping server data (US1.3)', () => {
  it('keeps real names and counts, and drops invite codes and made-up AI data', () => {
    const server = FakeChatServer.withRooms();
    server.names.set(users.b.id, null);
    const room = toRoom(server.detail('r_both'));
    expect(room).toEqual({
      id: 'r_both',
      name: '같이 쓰는 방',
      members: [
        { id: users.a.id, name: '가온', tone: expect.any(Number) },
        { id: users.b.id, name: '알 수 없음', tone: expect.any(Number) },
      ],
    });
    expect(JSON.stringify(room)).not.toContain('INVITE');
    expect(room.agentCount).toBeUndefined();

    const summary = toRoomSummary(server.listRooms(users.a.id)[0] as RoomSummary);
    expect(summary).toEqual({ id: 'r_a', name: '가온 혼자', memberCount: 1 });
    expect(summary).not.toHaveProperty('agentCount');
  });

  it('counts my AI allowed in the room even without a customized profile (046)', () => {
    const server = FakeChatServer.withRooms();
    const room = server.detail('r_both');
    const [first, second] = room.members;
    if (!first || !second) throw new Error('Expected two members');
    const mapped = toRoom({ ...room, members: [first, { ...second, ai_profile: null }] });
    expect(mapped.agentCount).toBe(1);
    expect(mapped.members.map(hasAi)).toEqual([false, true]);
  });

  it('keeps the photo version in room list previews and member details', () => {
    const server = FakeChatServer.withRooms();
    const room = server.detail('r_both');
    const member = room.members[1];
    if (!member) throw new Error('Expected a second member');
    const peer = { ...member, photo_id: 'e39310fe-a978-45f4-81ed-41ef6dc56465' };
    const summary = toRoomSummary({
      id: room.id,
      name: room.name,
      member_count: 2,
      preview_members: [peer],
      last_message: null,
    });
    expect(summary.previewMembers?.[0]?.photoId).toBe(peer.photo_id);
    expect(toRoom({ ...room, members: [peer] }).members[0]?.photoId).toBe(peer.photo_id);
  });

  it('keeps who answered and never invents a service, chips or cards', () => {
    const server = FakeChatServer.withRooms();
    const human = toMessage(server.post(users.b.id, 'r_both', '사람'));
    const proxy = toMessage(server.post(users.b.id, 'r_both', '대리', 'proxy'));
    const agent = toMessage(server.post(users.b.id, 'r_both', '에이전트', 'agent'));
    const system = toMessage(server.post(null, 'r_both', '서버 알림', 'system'));
    expect(human).toEqual({
      kind: 'text',
      id: expect.any(String),
      senderId: users.b.id,
      text: '사람',
      sentAt: expect.any(String),
    });
    expect(proxy).toMatchObject({ kind: 'text', answeredBy: 'proxy' });
    expect(agent).toMatchObject({ kind: 'text', answeredBy: 'agent' });
    expect(system).toMatchObject({ kind: 'system', text: '서버 알림' });
    for (const message of [proxy, agent]) {
      expect(message).not.toHaveProperty('service');
      expect(message).not.toHaveProperty('chips');
    }
  });

  it("022 US4.5 keeps only an agent post's provider display name", () => {
    const server = FakeChatServer.withRooms();
    const agent = server.post(users.b.id, 'r_both', '에이전트', 'agent');
    expect(toMessage({ ...agent, provider_name: 'Claude' })).toMatchObject({
      answeredBy: 'agent',
      providerName: 'Claude',
    });
    const proxy = server.post(users.b.id, 'r_both', '대리', 'proxy');
    expect(toMessage({ ...proxy, provider_name: 'Claude' })).not.toHaveProperty('providerName');
  });
});

describe('live room api', () => {
  it('waits for ready, not just connect, before it allows sending', async () => {
    const server = FakeChatServer.withRooms();
    server.autoReady = false;
    const { api, socket } = live(server);
    await waitFor(() => expect(socket.connected).toBe(true));
    expect(api.connection.getState().status).toBe('connecting');
    await expect(api.sendMessage({ roomId: 'r_both', text: 'hi' })).rejects.toBeInstanceOf(
      NotConnectedError,
    );
    expect(socket.sends).toBe(0);
    socket.sendReady();
    expect(api.connection.getState()).toEqual({ status: 'ready', readyCount: 1 });
    await expect(api.sendMessage({ roomId: 'r_both', text: 'hi' })).resolves.toMatchObject({
      text: 'hi',
    });
  });

  it('maps refusals, unknown results and lost access', async () => {
    const server = FakeChatServer.withRooms();
    const { api, socket } = live(server);
    await waitFor(() => expect(api.connection.getState().status).toBe('ready'));
    await expect(api.sendMessage({ roomId: 'r_both', text: ' ' })).rejects.toEqual(
      new SendRefusedError('invalid'),
    );
    await expect(api.sendMessage({ roomId: 'r_b', text: 'x' })).rejects.toEqual(
      new SendRefusedError('access'),
    );
    socket.ackMode = 'timeout';
    await expect(api.sendMessage({ roomId: 'r_both', text: 'x' })).rejects.toBeInstanceOf(
      SendUncertainError,
    );
    await expect(api.getRoom('r_b')).rejects.toBeInstanceOf(RoomAccessError);
    await expect(api.getRoom('nope')).rejects.toBeInstanceOf(RoomAccessError);
  });

  it('stops after the server closes the connection or refuses it, and reconnects on request', async () => {
    const server = FakeChatServer.withRooms();
    const { api, socket } = live(server);
    await waitFor(() => expect(api.connection.getState().status).toBe('ready'));
    socket.drop();
    expect(api.connection.getState().status).toBe('reconnecting');
    socket.restore();
    await waitFor(() =>
      expect(api.connection.getState()).toEqual({ status: 'ready', readyCount: 2 }),
    );

    socket.kick();
    expect(api.connection.getState().status).toBe('stopped');
    server.refused.add(users.a.id);
    api.connection.reconnect();
    await waitFor(() => expect(api.connection.getState().status).toBe('stopped'));
    server.refused.clear();
    api.connection.reconnect();
    await waitFor(() =>
      expect(api.connection.getState()).toEqual({ status: 'ready', readyCount: 3 }),
    );
  });

  it('stops when ready does not come in time', async () => {
    vi.useFakeTimers();
    try {
      const server = FakeChatServer.withRooms();
      server.autoReady = false;
      const { api, socket } = live(server, vi.fn(), 10_000);
      await vi.advanceTimersByTimeAsync(0);
      expect(socket.connected).toBe(true);
      await vi.advanceTimersByTimeAsync(10_000);
      expect(api.connection.getState().status).toBe('stopped');
      expect(socket.connected).toBe(false);
    } finally {
      vi.useRealTimers();
    }
  });

  it('spec 020: joins by code, maps an unknown code, and reads the invite code on request', async () => {
    const server = FakeChatServer.withRooms();
    const base = server.client(users.a.id);
    const detail = await base.getRoom('r_both');
    const api = createLiveRoomApi({
      user: { id: users.a.id, name: users.a.displayName },
      serial: 1,
      socket: server.socket(users.a.id).asSocket,
      rest: {
        ...base,
        joinRoom: async (code) => {
          if (code !== detail.invite_code) throw new ApiError(404, 'Invite code not found');
          return detail;
        },
        createRoom: async (name) => ({ ...detail, id: 'r_new', name }),
      },
    });
    expect((await api.joinRoom(detail.invite_code)).id).toBe('r_both');
    const missing = await api.joinRoom('NOPE-123').catch((e: unknown) => e);
    expect(missing).toBeInstanceOf(InviteCodeNotFoundError);
    expect(String((missing as Error).message)).not.toContain('NOPE-123');
    const created = await api.createRoom('새 방');
    expect(created).toMatchObject({ id: 'r_new', name: '새 방' });
    expect(JSON.stringify(created)).not.toContain(detail.invite_code);
    expect(await api.getInviteCode('r_both')).toBe(detail.invite_code);
    api.dispose();
  });

  it('ends the session on 401 only while it is current', async () => {
    const server = FakeChatServer.withRooms();
    const { api, onSessionEnded } = live(server);
    server.intercept = () => {
      throw new ApiError(401, 'Unauthorized');
    };
    await expect(api.listRooms()).rejects.toBeInstanceOf(SessionEndedError);
    expect(onSessionEnded).toHaveBeenCalledTimes(1);
    api.dispose();
    await expect(api.listRooms()).rejects.toBeInstanceOf(SessionEndedError);
    expect(onSessionEnded).toHaveBeenCalledTimes(1);
  });

  it('removes every listener and closes the socket on dispose', async () => {
    const server = FakeChatServer.withRooms();
    const { api, socket } = live(server);
    await waitFor(() => expect(api.connection.getState().status).toBe('ready'));
    api.subscribeToRoom('r_both', () => {});
    api.subscribeToAll(() => {});
    expect(socket.listenerCount('message.new')).toBe(2);
    api.dispose();
    expect(socket.listenerCount('message.new')).toBe(0);
    expect(socket.listenerCount('ready')).toBe(0);
    expect(socket.connected).toBe(false);
  });
});

it('061 sends a selected owner once and never replays a retry whose ACK was lost', async () => {
  const { api, socket } = live(FakeChatServer.withRooms());
  await waitFor(() => expect(socket.connected).toBe(true));
  socket.ackMode = 'timeout';
  const selected = { roomId: 'r_both', requestId: 'question', ownerId: users.b.id };
  expect(await api.retryMention?.(selected)).toBe(false);
  socket.drop();
  socket.restore();
  expect(socket.emitted).toEqual([{ event: 'mention.retry', payload: selected }]);
});
