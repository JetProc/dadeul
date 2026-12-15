import { createMockMessages, createMockRooms, mockCurrentUser } from './mock-data';
import { type RoomApi, RoomNotFoundError } from './room-api';
import type { Message, RoomSummary } from './types';

/**
 * In-memory RoomApi with made-up data, used until the room server client
 * exists. Each call to this function gets its own copy of the data.
 */
export interface MockRoomApi extends RoomApi {
  /** Simulates a message arriving from the server, e.g. another member or an AI. */
  deliver(roomId: string, message: Message): void;
}

export function createMockRoomApi(): MockRoomApi {
  const rooms = createMockRooms();
  const messages = createMockMessages();
  const listeners = new Map<string, Set<(message: Message) => void>>();
  let nextId = 1;

  const deliver = (roomId: string, message: Message) => {
    const list = messages[roomId] ?? [];
    list.push(message);
    messages[roomId] = list;
    for (const listener of listeners.get(roomId) ?? []) listener(structuredClone(message));
  };

  const findRoom = (roomId: string) => {
    const room = rooms.find((r) => r.id === roomId);
    if (!room) throw new RoomNotFoundError(roomId);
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
      return structuredClone(findRoom(roomId));
    },

    async listMessages(roomId) {
      findRoom(roomId);
      return structuredClone(messages[roomId] ?? []);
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

    deliver,

    subscribeToRoom(roomId, onMessage) {
      const set = listeners.get(roomId) ?? new Set();
      set.add(onMessage);
      listeners.set(roomId, set);
      return () => {
        set.delete(onMessage);
      };
    },
  };
}
