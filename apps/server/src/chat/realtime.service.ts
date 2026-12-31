import type { ChatMessage, RoomEvent, RoomMembersChanged } from '@dadeul/room-protocol';
import { ChatEvent, RoomMembersChangedEvent } from '@dadeul/room-protocol';
import { Injectable } from '@nestjs/common';
import type { Server, Socket } from 'socket.io';
import { userRoom } from '../auth/socket-auth.js';
import { chatRoom } from './chat-room.js';
import { MultiMentionRetries } from './multi-mention-retries.js';

/**
 * The socket.io side of rooms, for services that are not the gateway. The gateway hands over its
 * server in `afterInit`; before that (no sockets yet) every call is a no-op.
 */
@Injectable()
export class RealtimeService {
  private server: Server | null = null;
  readonly multiRetries = new MultiMentionRetries();

  private readonly pending = new Set<{ userId: string; left: Set<string> }>();

  attach(server: Server): void {
    this.server = server;
  }

  /** A leave during the initial read supersedes its snapshot. Joins already reach this socket. */
  async subscribe(socket: Socket, userId: string, memberships: Promise<string[]>): Promise<void> {
    const initial = { userId, left: new Set<string>() };
    this.pending.add(initial);
    try {
      const ids = await memberships;
      if (!socket.connected) return;
      await socket.join(ids.filter((id) => !initial.left.has(id)).map(chatRoom));
    } finally {
      this.pending.delete(initial);
    }
  }

  /** Make every connected device of `userId` receive messages from `roomId`. */
  addMember(userId: string, roomId: string): void {
    this.server?.in(userRoom(userId)).socketsJoin(chatRoom(roomId));
  }

  disconnectUser(userId: string): void {
    this.server?.in(userRoom(userId)).disconnectSockets(true);
  }

  removeMember(userId: string, roomId: string): void {
    this.multiRetries.leave(userId, roomId);
    for (const initial of this.pending) {
      if (initial.userId === userId) initial.left.add(roomId);
    }
    this.server?.in(userRoom(userId)).socketsLeave(chatRoom(roomId));
  }

  /** A room event with ids and status only (spec 017 FR-006). */
  emitEvent(roomId: string, event: RoomEvent): void {
    this.server?.to(chatRoom(roomId)).emit(event.type, event);
  }

  /** Ask people in the room to read its members again; the room id only (N11). */
  membersChanged(roomId: string): void {
    this.server
      ?.to(chatRoom(roomId))
      .emit(RoomMembersChangedEvent, { room_id: roomId } satisfies RoomMembersChanged);
  }

  /** A private event to every connected device of one person (spec 036 notices). */
  emitToUser(userId: string, event: string, payload: unknown): void {
    this.server?.in(userRoom(userId)).emit(event, payload);
  }

  broadcast(message: ChatMessage): void {
    if (
      message.reply_to &&
      message.user_id &&
      (message.author_kind === 'agent' || message.author_kind === 'proxy')
    )
      this.multiRetries.answered(message.reply_to, message.room_id, message.user_id);
    this.server?.to(chatRoom(message.room_id)).emit(ChatEvent.MessageNew, message);
  }
}
