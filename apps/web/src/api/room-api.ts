import type { CurrentUser, Message, Room, RoomSummary, SendMessageInput } from './types';

/**
 * Everything the screens need from the room server. The app uses the mock in
 * `mock-api.ts` until the real client (HTTP + socket.io) implements this
 * interface; swap it in `RoomLayout.tsx` via `<RoomApiProvider api={...}>`.
 */
export interface RoomApi {
  getCurrentUser(): Promise<CurrentUser>;
  listRooms(): Promise<RoomSummary[]>;
  getRoom(roomId: string): Promise<Room>;
  /** Messages in a room, oldest first. */
  listMessages(roomId: string): Promise<Message[]>;
  sendMessage(input: SendMessageInput): Promise<Message>;
  /**
   * Called for every new message in the room (from anyone, including the
   * current user). Returns an unsubscribe function.
   */
  subscribeToRoom(roomId: string, onMessage: (message: Message) => void): () => void;
}

export class RoomNotFoundError extends Error {
  constructor(roomId: string) {
    super(`room not found: ${roomId}`);
    this.name = 'RoomNotFoundError';
  }
}
