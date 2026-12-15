import { Inject } from '@nestjs/common';
import { type OnGatewayInit, SubscribeMessage, WebSocketGateway } from '@nestjs/websockets';
import type { Server } from 'socket.io';
import { SessionService } from '../auth/session.service.js';
import { installSocketAuth } from '../auth/socket-auth.js';
import { webOrigins } from '../env.js';

/**
 * Real-time chat gateway (socket.io). Every connection is authenticated in the handshake.
 * Rooms and messages come in the "rooms and real-time chat" M1 issue.
 */
@WebSocketGateway({ cors: { origin: webOrigins(), credentials: true } })
export class ChatGateway implements OnGatewayInit {
  constructor(@Inject(SessionService) private readonly sessions: SessionService) {}

  afterInit(server: Server): void {
    installSocketAuth(server, this.sessions);
  }

  /** Liveness check. The return value is sent back as the socket.io acknowledgement. */
  @SubscribeMessage('ping')
  ping(): { at: string } {
    return { at: new Date().toISOString() };
  }
}
