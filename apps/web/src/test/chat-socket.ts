import {
  type ChatAck,
  ChatEvent,
  type ChatMessage,
  MESSAGE_MAX_LENGTH,
  type MessageHistoryPage,
  type RoomDetail,
  type RoomSummary,
} from '@dadeul/room-protocol';
import type { Socket } from 'socket.io-client';
import { vi } from 'vitest';
import { ApiError } from '../api/http';
import type { RoomServerClient } from '../api/room-server';

/**
 * In-memory stand-in for the room server (REST + socket.io) with made-up accounts and rooms.
 * It follows apps/server: members only, newest-first history pages with an exclusive `before`
 * cursor, `ready` once per connection after joining the user's rooms, and a leave that removes
 * every device of the user from the room.
 */

/** Synthetic accounts. No real data. */
export const users = {
  a: { id: 'u_a', displayName: '가온' },
  b: { id: 'u_b', displayName: '나래' },
} as const;

export type Call =
  | { op: 'listRooms'; userId: string }
  | { op: 'getRoom' | 'leaveRoom'; userId: string; roomId: string }
  | { op: 'listMessages'; userId: string; roomId: string; before?: string; limit?: number };

type Listener = (...args: unknown[]) => void;

interface Room {
  id: string;
  name: string;
  members: string[];
  createdAt: string;
}

const BASE = Date.parse('2026-12-16T00:00:00.000Z');

export class FakeChatServer {
  readonly rooms = new Map<string, Room>();
  readonly names = new Map<string, string | null>();
  readonly aiProfiles = new Map<string, import('@dadeul/room-protocol').AiProfile | null>();
  readonly handoffs = new Map<
    string,
    { message_id: string; provider: string; expires_at?: string }
  >();
  readonly messages: ChatMessage[] = [];
  readonly sockets = new Set<FakeSocket>();
  /** Every REST call, in order. */
  readonly calls: Call[] = [];
  /** Return a promise to hold a REST call, or throw to fail it. */
  intercept: (call: Call) => Promise<void> | void = () => {};
  /** Users whose socket handshake is refused ("unauthorized"). */
  readonly refused = new Set<string>();
  /** When false, sockets connect but `ready` waits for `sendReady()`. */
  autoReady = true;
  private seq = 0;

  constructor() {
    for (const user of Object.values(users)) this.names.set(user.id, user.displayName);
  }

  /** Shared room of both users, a room for user a only, and one for user b only. */
  static withRooms(): FakeChatServer {
    const server = new FakeChatServer();
    server.addRoom('r_both', '같이 쓰는 방', [users.a.id, users.b.id]);
    server.addRoom('r_a', '가온 혼자', [users.a.id]);
    server.addRoom('r_b', '나래 혼자', [users.b.id]);
    return server;
  }

  addRoom(id: string, name: string, members: string[]): void {
    this.rooms.set(id, { id, name, members: [...members], createdAt: this.nextTime() });
  }

  private nextTime(): string {
    return new Date(BASE + ++this.seq * 1000).toISOString();
  }

  /** Store and broadcast a message, like MessagesService.post. */
  post(
    userId: string | null,
    roomId: string,
    text: string,
    authorKind: ChatMessage['author_kind'] = 'human',
  ): ChatMessage {
    const created = this.nextTime();
    const message: ChatMessage = {
      id: `m${String(this.seq).padStart(5, '0')}`,
      room_id: roomId,
      author_kind: authorKind,
      kind: authorKind === 'system' ? 'system' : 'chat',
      user_id: userId,
      text,
      mentions: [],
      created_at: created,
    };
    this.messages.push(message);
    for (const socket of this.sockets) socket.deliver(message);
    return message;
  }

  isMember(userId: string, roomId: string): boolean {
    return this.rooms.get(roomId)?.members.includes(userId) ?? false;
  }

  /** Mark a member as having a connected AI (ai_profile is present on room detail). */
  setAi(userId: string, profile: import('@dadeul/room-protocol').AiProfile | null = null): void {
    this.aiProfiles.set(userId, profile);
  }

  /** Record an owner-only @모두 handoff for restore through the REST endpoint. */
  setHandoff(
    userId: string,
    roomId: string,
    messageId: string,
    provider: string,
    expiresAt?: string,
  ): void {
    this.handoffs.set(`${userId}:${roomId}:${messageId}`, {
      message_id: messageId,
      provider,
      ...(expiresAt ? { expires_at: expiresAt } : {}),
    });
  }

  clearHandoff(userId: string, roomId: string, messageId: string): void {
    this.handoffs.delete(`${userId}:${roomId}:${messageId}`);
  }

  handoffsFor(userId: string, roomId: string) {
    return [...this.handoffs.entries()]
      .filter(([key]) => key.startsWith(`${userId}:${roomId}:`))
      .map(([, value]) => structuredClone(value));
  }

  /** Leave on the server: every device of the user stops receiving the room. */
  leave(userId: string, roomId: string): void {
    const room = this.rooms.get(roomId);
    if (room) room.members = room.members.filter((id) => id !== userId);
    for (const socket of this.sockets) if (socket.userId === userId) socket.joined.delete(roomId);
  }

  listRooms(userId: string): RoomSummary[] {
    return [...this.rooms.values()]
      .filter((room) => room.members.includes(userId))
      .map((room) => {
        const last = this.messages.filter((m) => m.room_id === room.id).at(-1) ?? null;
        return {
          summary: {
            id: room.id,
            name: room.name,
            member_count: room.members.length,
            last_message: last,
          },
          at: last?.created_at ?? room.createdAt,
        };
      })
      .sort((x, y) => (x.at < y.at ? 1 : -1))
      .map((x) => x.summary);
  }

  detail(roomId: string): RoomDetail {
    const room = this.rooms.get(roomId) as Room;
    return {
      id: room.id,
      name: room.name,
      invite_code: 'INVITE-SECRET',
      created_at: room.createdAt,
      members: room.members.map((id) => ({
        user_id: id,
        display_name: this.names.get(id) ?? null,
        ...(this.aiProfiles.has(id) ? { ai_profile: this.aiProfiles.get(id) ?? null } : {}),
      })),
    };
  }

  history(roomId: string, limit = 50, before?: string): MessageHistoryPage {
    const all = this.messages.filter((m) => m.room_id === roomId);
    const end = before ? all.findIndex((m) => m.id === before) : all.length;
    const stop = Math.max(end, 0);
    const start = Math.max(0, stop - limit);
    return { messages: all.slice(start, stop), has_more: start > 0 };
  }

  /** The REST side for one user, as a RoomServerClient (no HTTP). */
  client(userId: string): RoomServerClient {
    const run = async <T>(call: Call, result: () => T): Promise<T> => {
      this.calls.push(call);
      await this.intercept(call);
      if ('roomId' in call && !this.isMember(userId, call.roomId)) {
        throw new ApiError(403, 'Not a member of this room');
      }
      return structuredClone(result());
    };
    return {
      listRooms: () => run({ op: 'listRooms', userId }, () => this.listRooms(userId)),
      getRoom: (roomId) => run({ op: 'getRoom', userId, roomId }, () => this.detail(roomId)),
      leaveRoom: (roomId) =>
        run({ op: 'leaveRoom', userId, roomId }, () => this.leave(userId, roomId)),
      listMessages: (roomId, page = {}) =>
        run({ op: 'listMessages', userId, roomId, ...page }, () =>
          this.history(roomId, page.limit, page.before),
        ),
      createRoom: () => Promise.reject(new Error('not used')),
      joinRoom: () => Promise.reject(new Error('not used')),
      sendMessage: () => Promise.reject(new Error('use the socket')),
      subscribeToRoom: () => () => {},
      listMentionAllHandoffs: (roomId) =>
        run({ op: 'getRoom', userId, roomId }, () => ({
          handoffs: this.handoffsFor(userId, roomId),
        })),
    };
  }

  /** Stub global fetch with this server's REST API, acting as `currentUser()` (cookie or token). */
  stubFetch(
    currentUser: () => string | null,
    extra: Record<string, (body: unknown) => { status: number; body?: unknown }> = {},
  ) {
    const mock = vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
      const url = new URL(String(input));
      const method = init?.method ?? 'GET';
      const json = (status: number, body?: unknown) =>
        new Response(body === undefined ? null : JSON.stringify(body), {
          status,
          headers: { 'Content-Type': 'application/json' },
        });
      const handler = extra[`${method} ${url.pathname}`];
      if (handler) {
        const result = handler(init?.body ? JSON.parse(String(init.body)) : undefined);
        return json(result.status, result.body);
      }
      const userId = currentUser();
      if (url.pathname === '/auth/me') {
        if (!userId) return json(401);
        return json(200, { id: userId, displayName: this.names.get(userId) ?? null, email: null });
      }
      if (!userId) return json(401);
      const client = this.client(userId);
      const parts = url.pathname.split('/').filter(Boolean).map(decodeURIComponent);
      const roomId = parts[1] ?? '';
      try {
        if (method === 'GET' && parts.length === 1) return json(200, await client.listRooms());
        if (method === 'GET' && parts.length === 2) return json(200, await client.getRoom(roomId));
        if (method === 'POST' && parts[2] === 'leave') {
          await client.leaveRoom(roomId);
          return json(204);
        }
        if (method === 'GET' && parts[2] === 'messages') {
          const before = url.searchParams.get('before') ?? undefined;
          const limit = Number(url.searchParams.get('limit') ?? 50);
          return json(200, await client.listMessages(roomId, { before, limit }));
        }
        if (method === 'GET' && parts[2] === 'mention-all' && parts[3] === 'handoffs') {
          return json(200, await client.listMentionAllHandoffs(roomId));
        }
      } catch (error) {
        if (error instanceof ApiError) return json(error.status, { message: error.message });
        throw error;
      }
      return json(404, { message: 'Not Found' });
    });
    vi.stubGlobal('fetch', mock);
    return mock;
  }

  /** A new socket for `userId`, not connected yet (like `io(..., { autoConnect: false })`). */
  socket(userId: string): FakeSocket {
    const socket = new FakeSocket(this, userId);
    this.sockets.add(socket);
    return socket;
  }

  socketsOf(userId: string): FakeSocket[] {
    return [...this.sockets].filter((s) => s.userId === userId);
  }
}

interface SendPayload {
  room_id: string;
  text: string;
  mentions?: string[];
  ai_targets?: 'all' | string[];
}

/** How a socket answers `message.send`. */
export type AckMode = 'reply' | 'hold' | 'timeout';

export class FakeSocket {
  connected = false;
  active = false;
  readonly joined = new Set<string>();
  readonly emitted: { event: string; payload: unknown }[] = [];
  ackMode: AckMode = 'reply';
  /** Pending acks in `hold` mode: resolve to deliver the server's reply. */
  readonly held: (() => void)[] = [];
  private readonly listeners = new Map<string, Set<Listener>>();

  constructor(
    private readonly server: FakeChatServer,
    readonly userId: string,
  ) {}

  /** Cast for APIs that take a socket.io client socket. */
  get asSocket(): Socket {
    return this as unknown as Socket;
  }

  listenerCount(event: string): number {
    return this.listeners.get(event)?.size ?? 0;
  }

  on(event: string, listener: Listener): this {
    const set = this.listeners.get(event) ?? new Set();
    set.add(listener);
    this.listeners.set(event, set);
    return this;
  }

  off(event: string, listener: Listener): this {
    this.listeners.get(event)?.delete(listener);
    return this;
  }

  private fire(event: string, ...args: unknown[]): void {
    for (const listener of [...(this.listeners.get(event) ?? [])]) listener(...args);
  }

  connect(): this {
    this.active = true;
    queueMicrotask(() => this.handshake());
    return this;
  }

  private handshake(): void {
    if (!this.active || this.connected) return;
    if (this.server.refused.has(this.userId)) {
      this.active = false;
      this.fire('connect_error', new Error('unauthorized'));
      return;
    }
    this.connected = true;
    this.fire('connect');
    if (this.server.autoReady) this.sendReady();
  }

  /** The server joined this connection to the user's rooms. */
  sendReady(): void {
    this.joined.clear();
    for (const room of this.server.rooms.values()) {
      if (room.members.includes(this.userId)) this.joined.add(room.id);
    }
    this.fire(ChatEvent.Ready);
  }

  /** Network drop: socket.io keeps trying (`active` stays true). Call `connect()` to come back. */
  drop(): void {
    this.connected = false;
    this.joined.clear();
    this.fire('disconnect', 'transport close');
  }

  /** Come back after `drop()`, like socket.io's automatic reconnection. */
  restore(): void {
    queueMicrotask(() => this.handshake());
  }

  /** The server closed the connection (sign-out elsewhere, expiry). No automatic reconnection. */
  kick(): void {
    this.connected = false;
    this.active = false;
    this.joined.clear();
    this.fire('disconnect', 'io server disconnect');
  }

  disconnect(): this {
    const was = this.connected;
    this.connected = false;
    this.active = false;
    this.joined.clear();
    if (was) this.fire('disconnect', 'io client disconnect');
    return this;
  }

  close(): this {
    this.disconnect();
    this.server.sockets.delete(this);
    return this;
  }

  deliver(message: ChatMessage): void {
    if (this.connected && this.joined.has(message.room_id)) {
      this.fire(ChatEvent.MessageNew, structuredClone(message));
    }
  }

  /** Simulate a private server event to this socket (e.g. an @모두 notice). */
  emitServer(event: string, payload: unknown): void {
    if (this.connected) this.fire(event, structuredClone(payload));
  }

  timeout(_ms: number) {
    return {
      emitWithAck: (event: string, payload: SendPayload) => this.emitWithAck(event, payload),
    };
  }

  private emitWithAck(event: string, payload: SendPayload): Promise<ChatAck<ChatMessage>> {
    this.emitted.push({ event, payload });
    if (this.ackMode === 'timeout') return Promise.reject(new Error('operation has timed out'));
    const reply = (): ChatAck<ChatMessage> => {
      const text = payload.text.trim();
      if (!text || text.length > MESSAGE_MAX_LENGTH) {
        return { ok: false, error: { code: 'invalid_input', message: 'text: invalid' } };
      }
      if (!this.server.isMember(this.userId, payload.room_id)) {
        return { ok: false, error: { code: 'forbidden', message: 'Not a member of this room' } };
      }
      const posted = this.server.post(this.userId, payload.room_id, text);
      if (payload.ai_targets === 'all') posted.mention_all = true;
      for (const id of payload.mentions ?? []) {
        if (id !== this.userId && !posted.mentions.includes(id)) posted.mentions.push(id);
      }
      return { ok: true, data: structuredClone(posted) };
    };
    if (this.ackMode === 'hold') {
      return new Promise((resolve) => this.held.push(() => resolve(reply())));
    }
    return Promise.resolve(reply());
  }

  /** `message.send` emits so far. */
  get sends(): number {
    return this.emitted.filter((e) => e.event === ChatEvent.MessageSend).length;
  }
}

/** A promise with its resolve/reject, for holding a call until the test lets it go. */
export function deferred<T = void>() {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}
