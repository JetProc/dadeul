import { createMockMessages, createMockRooms, mockCurrentUser } from './mock-data';
import { InviteCodeNotFoundError, RoomAccessError, type RoomApi } from './room-api';
import type { ConnectionState, Message, Room, RoomSummary } from './types';

/** Made-up code of a room the mock user is not in yet; joining it adds the room. */
export const MOCK_JOINABLE_CODE = 'JOIN-FRIENDS';

/**
 * In-memory RoomApi with made-up data, for tests and the 008 screen fixtures. The app itself
 * talks to the room server (`live-room-api.ts`). Each call to this function gets its own copy.
 */
export interface MockRoomApi extends RoomApi {
  /** Simulates a message arriving from the server, e.g. another member or an AI. */
  deliver(roomId: string, message: Message): void;
}

export function createMockRoomApi(): MockRoomApi {
  const rooms = createMockRooms();
  const messages = createMockMessages();
  const listeners = new Map<string, Set<(message: Message) => void>>();
  const allListeners = new Set<(roomId: string, message: Message) => void>();
  const connection: ConnectionState = { status: 'ready', readyCount: 1 };
  let nextId = 1;
  const me = { id: mockCurrentUser.id, name: mockCurrentUser.name, tone: 1 as const };
  const joinable: Room = {
    id: 'r_friends',
    name: '동네 친구',
    members: [{ id: 'u_jisu', name: '지수', tone: 2 }],
  };
  const codeOf = (roomId: string) => `code-${roomId}`;

  const deliver = (roomId: string, message: Message) => {
    const list = messages[roomId] ?? [];
    list.push(message);
    messages[roomId] = list;
    for (const listener of listeners.get(roomId) ?? []) listener(structuredClone(message));
    for (const listener of allListeners) listener(roomId, structuredClone(message));
  };

  const findRoom = (roomId: string) => {
    const room = rooms.find((r) => r.id === roomId);
    if (!room) throw new RoomAccessError(roomId);
    return room;
  };

  const preview = (message: Message | undefined): string | undefined => {
    if (!message) return undefined;
    switch (message.kind) {
      case 'text':
      case 'agent':
        return message.text;
      case 'candidates':
        return message.title;
      case 'confirmation':
        return `약속 확정: ${message.when}`;
      case 'system':
        return undefined;
    }
  };

  return {
    scope: ['mock'],

    async getCurrentUser() {
      return { ...mockCurrentUser };
    },

    async listRooms() {
      return rooms.map((room): RoomSummary => {
        const last = messages[room.id]?.at(-1);
        return {
          id: room.id,
          name: room.name,
          memberCount: room.members.length,
          agentCount: room.members.filter((m) => m.service).length,
          lastMessage: preview(last),
          lastMessageAt: last?.sentAt,
        };
      });
    },

    async getRoom(roomId) {
      const room = findRoom(roomId);
      return structuredClone({
        ...room,
        agentCount: room.members.filter((m) => m.service).length,
      });
    },

    async listMessages(roomId, page = {}) {
      findRoom(roomId);
      const all = messages[roomId] ?? [];
      const end = page.before ? all.findIndex((m) => m.id === page.before) : all.length;
      const stop = end < 0 ? all.length : end;
      const start = Math.max(0, stop - (page.limit ?? 50));
      return { messages: structuredClone(all.slice(start, stop)), hasMore: start > 0 };
    },

    async sendMessage({ roomId, text }) {
      findRoom(roomId);
      const message: Message = {
        kind: 'text',
        id: `local_${nextId++}`,
        senderId: mockCurrentUser.id,
        text,
        sentAt: new Date().toISOString(),
      };
      deliver(roomId, message);
      return structuredClone(message);
    },

    async createRoom(name) {
      const room: Room = { id: `r_new${nextId++}`, name, members: [me] };
      rooms.unshift(room);
      return structuredClone(room);
    },

    async joinRoom(inviteCode) {
      const existing = rooms.find((r) => codeOf(r.id) === inviteCode);
      if (existing) return structuredClone(existing);
      if (inviteCode !== MOCK_JOINABLE_CODE) throw new InviteCodeNotFoundError();
      const joined = rooms.find((r) => r.id === joinable.id);
      if (joined) return structuredClone(joined);
      const room: Room = { ...joinable, members: [...joinable.members, me] };
      rooms.unshift(room);
      return structuredClone(room);
    },

    async getInviteCode(roomId) {
      return codeOf(findRoom(roomId).id);
    },

    async leaveRoom(roomId) {
      findRoom(roomId);
      rooms.splice(
        rooms.findIndex((r) => r.id === roomId),
        1,
      );
    },

    deliver,

    subscribeToRoom(roomId, onMessage) {
      const set = listeners.get(roomId) ?? new Set();
      set.add(onMessage);
      listeners.set(roomId, set);
      return () => {
        set.delete(onMessage);
      };
    },

    subscribeToAll(onMessage) {
      allListeners.add(onMessage);
      return () => {
        allListeners.delete(onMessage);
      };
    },

    connection: {
      getState: () => connection,
      subscribe: () => () => {},
      reconnect: () => {},
    },
  };
}
