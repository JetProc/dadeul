import {
  type ChatAck,
  type ChatErrorCode,
  ChatEvent,
  type ChatMessage,
  type MessageHistoryPage,
  type RoomDetail,
  type RoomSummary,
} from '@dadeul/room-protocol';
import type { Socket } from 'socket.io-client';
import { getChatSocket } from './chat-socket';
import { apiFetch } from './http';

/** A `message.send` or `message.history` request the server refused. */
export class ChatError extends Error {
  constructor(
    readonly code: ChatErrorCode,
    message: string,
  ) {
    super(message);
    this.name = 'ChatError';
  }
}

export interface RoomServerClient {
  listRooms(): Promise<RoomSummary[]>;
  createRoom(name: string): Promise<RoomDetail>;
  joinRoom(inviteCode: string): Promise<RoomDetail>;
  getRoom(roomId: string): Promise<RoomDetail>;
  leaveRoom(roomId: string, successorId?: string): Promise<void>;
  /** A page of history, oldest first. Pass the first message's id as `before` for older ones. */
  listMessages(
    roomId: string,
    page?: { before?: string; limit?: number },
  ): Promise<MessageHistoryPage>;
  /** Post over the socket; resolves with the stored message once the server has it. */
  sendMessage(input: {
    roomId: string;
    text: string;
    /** User ids of room members to mention. */
    mentions?: string[];
    aiTargets?: import('@dadeul/room-protocol').AiTargets;
    clientId?: string;
  }): Promise<ChatMessage>;
  /** Every new message in `roomId`, including the caller's own. Returns an unsubscribe function. */
  subscribeToRoom(roomId: string, onMessage: (message: ChatMessage) => void): () => void;
  /** Currently allowed @모두 handoffs for the signed-in owner in a room. */
  listMentionAllHandoffs(roomId: string): Promise<{
    handoffs: { message_id: string; provider: string; expires_at?: string }[];
  }>;
}

/**
 * Typed client for the room server's REST API and chat socket, using the wire types from
 * `@dadeul/room-protocol`. UI code maps these to its own view models.
 */
export function createRoomServerClient(socket: () => Socket = getChatSocket): RoomServerClient {
  return {
    listRooms: () => apiFetch('/rooms'),
    createRoom: (name) => apiFetch('/rooms', { method: 'POST', body: { name } }),
    joinRoom: (inviteCode) =>
      apiFetch('/rooms/join', { method: 'POST', body: { invite_code: inviteCode } }),
    getRoom: (roomId) => apiFetch(`/rooms/${encodeURIComponent(roomId)}`),
    leaveRoom: (roomId, successorId) =>
      apiFetch(`/rooms/${encodeURIComponent(roomId)}/leave`, {
        method: 'POST',
        ...(successorId ? { body: { successorId } } : {}),
      }),
    listMentionAllHandoffs: (roomId) =>
      apiFetch(`/rooms/${encodeURIComponent(roomId)}/mention-all/handoffs`),

    listMessages(roomId, page = {}) {
      const params = new URLSearchParams();
      if (page.before) params.set('before', page.before);
      if (page.limit) params.set('limit', String(page.limit));
      const query = params.size ? `?${params}` : '';
      return apiFetch(`/rooms/${encodeURIComponent(roomId)}/messages${query}`);
    },

    async sendMessage({ roomId, text, mentions, aiTargets, clientId }) {
      const ack: ChatAck<ChatMessage> = await socket()
        .timeout(10_000)
        .emitWithAck(ChatEvent.MessageSend, {
          room_id: roomId,
          text,
          mentions,
          ...(mentions?.length ? { strict_mentions: true } : {}),
          ...(aiTargets ? { ai_targets: aiTargets } : {}),
          client_id: clientId,
        });
      if (!ack.ok) throw new ChatError(ack.error.code, ack.error.message);
      return ack.data;
    },

    subscribeToRoom(roomId, onMessage) {
      const s = socket();
      const listener = (message: ChatMessage) => {
        if (message.room_id === roomId) onMessage(message);
      };
      s.on(ChatEvent.MessageNew, listener);
      return () => {
        s.off(ChatEvent.MessageNew, listener);
      };
    },
  };
}
