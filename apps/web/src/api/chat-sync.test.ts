import { waitFor } from '@testing-library/react';
import { deferred, FakeChatServer, users } from '../test/chat-socket';
import { mergeMessages, RoomTimeline } from './chat-sync';
import { createLiveRoomApi } from './live-room-api';
import type { Message } from './types';

const text = (id: string, sentAt: string, body = id): Message => ({
  kind: 'text',
  id,
  senderId: 'u_a',
  text: body,
  sentAt,
});

/** A live session of user a with a timeline for the shared room. */
function setup(server = FakeChatServer.withRooms(), roomId = 'r_both') {
  const socket = server.socket(users.a.id);
  const api = createLiveRoomApi({
    user: { id: users.a.id, name: users.a.displayName },
    serial: 1,
    socket: socket.asSocket,
    rest: server.client(users.a.id),
  });
  const timeline = new RoomTimeline({
    subscribe: (fn) => api.subscribeToRoom(roomId, fn),
    connection: api.connection,
    verify: async () => {
      await api.getRoom(roomId);
    },
    loadPage: (page) => api.listMessages(roomId, page),
  });
  const ids = () => timeline.getState().messages.map((m) => m.id);
  const expected = () => server.messages.filter((m) => m.room_id === roomId).map((m) => m.id);
  return { server, socket, api, timeline, ids, expected };
}

const ready = (api: { connection: { getState(): { status: string } } }) =>
  waitFor(() => expect(api.connection.getState().status).toBe('ready'));

describe('merging by stored id (US2.2)', () => {
  it('keeps one entry per id, sorted by time then id, and keeps equal texts with other ids', () => {
    const a = text('b', '2026-12-16T00:00:01.000Z', '같은 말');
    const b = text('a', '2026-12-16T00:00:01.000Z', '같은 말');
    const c = text('c', '2026-12-16T00:00:00.000Z');
    expect(mergeMessages([a, c], [b, a], [c]).map((m) => m.id)).toEqual(['c', 'a', 'b']);
  });
});

describe('RoomTimeline', () => {
  it('merges history, early live messages and the ack once per id in any order (US2.2)', async () => {
    const { server, api, timeline, ids, expected } = setup();
    server.post(users.b.id, 'r_both', 'before');
    await ready(api);
    const hold = deferred();
    server.intercept = (call) => (call.op === 'listMessages' ? hold.promise : undefined);
    timeline.start();
    await waitFor(() => expect(server.calls.some((c) => c.op === 'listMessages')).toBe(true));

    // While history is loading: a live message, our own send (event + ack), a same-text message.
    server.post(users.b.id, 'r_both', '같은 말');
    const mine = await api.sendMessage({ roomId: 'r_both', text: '같은 말' });
    timeline.add(mine);
    expect(timeline.getState().status).toBe('loading');
    expect(timeline.getState().messages).toEqual([]);

    hold.resolve();
    await waitFor(() => expect(timeline.getState().status).toBe('ready'));
    timeline.add(mine);
    expect(ids()).toEqual(expected());
    expect(
      timeline.getState().messages.filter((m) => m.kind === 'text' && m.text === '같은 말'),
    ).toHaveLength(2);
  });

  it('reads again after ready when history was read before the connection joined', async () => {
    const server = FakeChatServer.withRooms();
    server.autoReady = false;
    const { socket, api, timeline, ids, expected } = setup(server);
    timeline.start();
    await waitFor(() => expect(timeline.getState().status).toBe('ready'));
    // Sent between the read and the join: never delivered live to this socket.
    server.post(users.b.id, 'r_both', '사이에 온 글');
    expect(ids()).toEqual([]);
    socket.sendReady();
    await waitFor(() => expect(ids()).toEqual(expected()));
    expect(api.connection.getState().readyCount).toBe(1);
  });

  it('blocks sending while offline and recovers more than a page without gaps (US2.3)', async () => {
    const { server, socket, api, timeline, ids, expected } = setup();
    for (let i = 0; i < 3; i++) server.post(users.b.id, 'r_both', `old ${i}`);
    await ready(api);
    timeline.start();
    await waitFor(() => expect(ids()).toEqual(expected()));

    socket.drop();
    expect(timeline.getState().recovery).toBe('waiting');
    await expect(api.sendMessage({ roomId: 'r_both', text: 'x' })).rejects.toThrow(/not ready/);
    expect(socket.sends).toBe(0);

    for (let i = 0; i < 51; i++) server.post(users.b.id, 'r_both', `missed ${i}`);
    const pages = server.calls.length;
    socket.restore();
    // A message arriving while catching up must wait, then appear exactly once.
    server.intercept = (call) => {
      if (call.op === 'listMessages' && call.before) {
        server.post(users.b.id, 'r_both', 'during');
        server.intercept = () => {};
      }
    };
    await waitFor(() => expect(timeline.getState().recovery).toBe('idle'));
    await waitFor(() => expect(ids()).toEqual(expected()));
    expect(new Set(ids()).size).toBe(ids().length);
    expect(expected()).toHaveLength(3 + 51 + 1);
    const recoveryCalls = server.calls.slice(pages).filter((c) => c.op === 'listMessages');
    expect(recoveryCalls.length).toBeGreaterThanOrEqual(2);
    expect(recoveryCalls[1]).toMatchObject({ before: expect.any(String) });
  });

  it('recovers a room that was empty, and an already ready connection needs no reread', async () => {
    const { server, socket, api, timeline, ids, expected } = setup();
    await ready(api);
    timeline.start();
    await waitFor(() => expect(timeline.getState().status).toBe('ready'));
    const reads = server.calls.filter((c) => c.op === 'listMessages').length;
    expect(reads).toBe(1);

    socket.drop();
    for (let i = 0; i < 120; i++) server.post(users.b.id, 'r_both', `n${i}`);
    socket.restore();
    await waitFor(() => expect(ids()).toEqual(expected()));
    expect(ids()).toHaveLength(120);
  });

  it('survives repeated reconnects during recovery', async () => {
    const { server, socket, api, timeline, ids, expected } = setup();
    server.post(users.b.id, 'r_both', 'first');
    await ready(api);
    timeline.start();
    await waitFor(() => expect(ids()).toEqual(expected()));

    socket.drop();
    for (let i = 0; i < 60; i++) server.post(users.b.id, 'r_both', `a${i}`);
    const hold = deferred();
    server.intercept = (call) => (call.op === 'listMessages' ? hold.promise : undefined);
    socket.restore();
    await waitFor(() => expect(timeline.getState().recovery).toBe('recovering'));
    socket.drop();
    expect(timeline.getState().recovery).toBe('waiting');
    for (let i = 0; i < 60; i++) server.post(users.b.id, 'r_both', `b${i}`);
    server.intercept = () => {};
    hold.resolve();
    socket.restore();
    await waitFor(() => expect(ids()).toEqual(expected()));
    expect(timeline.getState().recovery).toBe('idle');
  });

  it('reports a stalled cursor or failure, keeps the anchor and retries (US2.3)', async () => {
    const { server, socket, api, timeline, ids, expected } = setup();
    server.post(users.b.id, 'r_both', 'first');
    await ready(api);
    timeline.start();
    await waitFor(() => expect(ids()).toEqual(expected()));

    socket.drop();
    for (let i = 0; i < 70; i++) server.post(users.b.id, 'r_both', `m${i}`);
    // A server that ignores `before` returns the same page: the cursor does not move.
    const history = server.history.bind(server);
    server.history = (roomId, limit) => history(roomId, limit);
    socket.restore();
    await waitFor(() => expect(timeline.getState().recovery).toBe('failed'));
    expect(ids()).toEqual(['m00004']);

    server.history = history;
    server.intercept = (call) => {
      if (call.op === 'listMessages') throw new Error('503');
    };
    timeline.retry();
    await waitFor(() => expect(timeline.getState().recovery).toBe('failed'));

    server.intercept = () => {};
    timeline.retry();
    await waitFor(() => expect(ids()).toEqual(expected()));
    expect(ids()).toHaveLength(71);
  });

  it('applies nothing after dispose', async () => {
    const { server, api, timeline } = setup();
    await ready(api);
    const hold = deferred();
    server.intercept = (call) => (call.op === 'listMessages' ? hold.promise : undefined);
    timeline.start();
    await waitFor(() => expect(server.calls.some((c) => c.op === 'listMessages')).toBe(true));
    timeline.dispose();
    server.post(users.b.id, 'r_both', 'late');
    hold.resolve();
    await new Promise((r) => setTimeout(r, 0));
    expect(timeline.getState()).toMatchObject({ status: 'loading', messages: [] });
  });
});
