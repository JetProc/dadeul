import { type OnGatewayConnection, SubscribeMessage, WebSocketGateway } from '@nestjs/websockets';
import type { Socket } from 'socket.io';
import { webOrigins } from '../env.js';

/**
 * Real-time chat gateway (socket.io). Skeleton only: rooms, messages and auth come in the
 * "server rooms + chat over WebSocket" M1 issue.
 */
@WebSocketGateway({ cors: { origin: webOrigins() } })
export class ChatGateway implements OnGatewayConnection {
  handleConnection(_client: Socket): void {
    // TODO(M1): authenticate the socket and join the user's rooms.
  }

  /** Liveness check. The return value is sent back as the socket.io acknowledgement. */
  @SubscribeMessage('ping')
  ping(): { at: string } {
    return { at: new Date().toISOString() };
  }
}
