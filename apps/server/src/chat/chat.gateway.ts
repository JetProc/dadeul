import {
  type ChatAck,
  ChatEvent,
  type ChatMessage,
  MessageHistoryInput,
  type MessageHistoryPage,
  SendMessageInput,
} from '@dadeul/room-protocol';
import { Inject, Logger } from '@nestjs/common';
import {
  ConnectedSocket,
  MessageBody,
  type OnGatewayConnection,
  type OnGatewayInit,
  SubscribeMessage,
  WebSocketGateway,
} from '@nestjs/websockets';
import type { Server, Socket } from 'socket.io';
import type { z } from 'zod';
import { SessionService } from '../auth/session.service.js';
import { installSocketAuth, type SocketData } from '../auth/socket-auth.js';
import { webOrigins } from '../env.js';
import { ProxyRuntime } from '../proxy/proxy-runtime.js';
import { chatErrorLog } from './chat-error-log.js';
import { MessagesService } from './messages.service.js';
import { RealtimeService } from './realtime.service.js';
import { RoomsService } from './rooms.service.js';

const forbidden = {
  ok: false,
  error: { code: 'forbidden', message: 'Not a member of this room' },
} as const;

/**
 * Real-time chat (socket.io). Every connection is authenticated in the handshake and joins the
 * socket.io rooms of the user's chat rooms. Client events reply through the ack callback with a
 * `ChatAck`; new messages arrive as `message.new`.
 */
@WebSocketGateway({ cors: { origin: webOrigins(), credentials: true } })
export class ChatGateway implements OnGatewayInit, OnGatewayConnection {
  private readonly logger = new Logger(ChatGateway.name);

  constructor(
    @Inject(SessionService) private readonly sessions: SessionService,
    @Inject(RealtimeService) private readonly realtime: RealtimeService,
    @Inject(RoomsService) private readonly rooms: RoomsService,
    @Inject(MessagesService) private readonly messages: MessagesService,
    @Inject(ProxyRuntime) private readonly proxies: ProxyRuntime,
  ) {}

  afterInit(server: Server): void {
    installSocketAuth(server, this.sessions);
    this.realtime.attach(server);
  }

  async handleConnection(socket: Socket): Promise<void> {
    try {
      const { user } = socket.data as SocketData;
      await this.realtime.subscribe(socket, user.userId, this.rooms.roomIdsForUser(user.userId));
      if (socket.connected) socket.emit(ChatEvent.Ready);
    } catch (error) {
      this.logger.error(chatErrorLog('chat.connect_failed', error));
      socket.disconnect(true);
    }
  }

  /** Liveness check. The return value is sent back as the socket.io acknowledgement. */
  @SubscribeMessage('ping')
  ping(): { at: string } {
    return { at: new Date().toISOString() };
  }

  @SubscribeMessage(ChatEvent.MessageSend)
  async send(
    @ConnectedSocket() socket: Socket,
    @MessageBody() body: unknown,
  ): Promise<ChatAck<ChatMessage>> {
    return this.handle(socket, SendMessageInput, body, async (userId, input) => {
      if (!(await this.rooms.isMember(userId, input.room_id))) return forbidden;
      const result = await this.messages.post({
        roomId: input.room_id,
        userId,
        authorKind: 'human',
        kind: 'chat',
        text: input.text,
        mentions: await this.rooms.filterMembers(input.room_id, input.mentions),
        clientId: input.client_id,
      });
      // People's messages are not filtered (spec 011 US1.3), so they are always posted.
      if (result.status !== 'posted') throw new Error('Human message was not posted');
      // Proxies answer mentions after the person's message is out (spec 015); not awaited.
      void this.proxies.onHumanMessage(result.message);
      return { ok: true, data: result.message };
    });
  }

  @SubscribeMessage(ChatEvent.MessageHistory)
  async history(
    @ConnectedSocket() socket: Socket,
    @MessageBody() body: unknown,
  ): Promise<ChatAck<MessageHistoryPage>> {
    return this.handle(socket, MessageHistoryInput, body, async (userId, input) => {
      if (!(await this.rooms.isMember(userId, input.room_id))) return forbidden;
      return {
        ok: true,
        data: await this.messages.history(input.room_id, input.limit, input.before),
      };
    });
  }

  /** Validate input, run the handler, and turn failures into an error ack. */
  private async handle<S extends z.ZodType, T>(
    socket: Socket,
    schema: S,
    body: unknown,
    run: (userId: string, input: z.infer<S>) => Promise<ChatAck<T>>,
  ): Promise<ChatAck<T>> {
    const parsed = schema.safeParse(body);
    if (!parsed.success) {
      const message = parsed.error.issues
        .map((i) => `${i.path.join('.')}: ${i.message}`)
        .join('; ');
      return { ok: false, error: { code: 'invalid_input', message } };
    }
    try {
      return await run((socket.data as SocketData).user.userId, parsed.data);
    } catch (error) {
      this.logger.error(chatErrorLog('chat.event_failed', error));
      return { ok: false, error: { code: 'internal', message: 'Something went wrong' } };
    }
  }
}
