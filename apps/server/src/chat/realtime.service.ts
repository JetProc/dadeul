import type { ChatMessage } from '@dadeul/room-protocol';
import { ChatEvent } from '@dadeul/room-protocol';
import { Injectable } from '@nestjs/common';
import type { Server } from 'socket.io';
import { userRoom } from '../auth/socket-auth.js';
import { chatRoom } from './chat-room.js';

/**
 * The socket.io side of rooms, for services that are not the gateway. The gateway hands over its
 * server in `afterInit`; before that (no sockets yet) every call is a no-op.
 */
@Injectable()
export class RealtimeService {
  private server: Server | null = null;

  attach(server: Server): void {
    this.server = server;
  }

  /** Make every connected device of `userId` receive messages from `roomId`. */
  addMember(userId: string, roomId: string): void {
    this.server?.in(userRoom(userId)).socketsJoin(chatRoom(roomId));
  }

  removeMember(userId: string, roomId: string): void {
    this.server?.in(userRoom(userId)).socketsLeave(chatRoom(roomId));
  }

  broadcast(message: ChatMessage): void {
    this.server?.to(chatRoom(message.room_id)).emit(ChatEvent.MessageNew, message);
  }
}
