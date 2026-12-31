import {
  type ChatAck,
  ChatEvent,
  type ChatMessage,
  MessageHistoryInput,
  type MessageHistoryPage,
  type ReplyProgress,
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
import { z } from 'zod';
import { SessionService } from '../auth/session.service.js';
import { installSocketAuth, type SocketData } from '../auth/socket-auth.js';
import { CLOCK, type Clock } from '../common/clock.js';
import { webOrigins } from '../env.js';
import {
  AiConnectionRequiredException,
  socketAiConnectionRequired,
} from '../personal-ai-gate/personal-ai-gate.errors.js';
import { PersonalAiGateService } from '../personal-ai-gate/personal-ai-gate.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { lockRoom } from '../privacy/privacy-settings.service.js';
import { ProxyRuntime, type ReplyAuthContext } from '../proxy/proxy-runtime.js';
import { chatErrorLog } from './chat-error-log.js';
import { MentionAllService } from './mention-all.service.js';
import { MessagesService } from './messages.service.js';
import type { MultiMention } from './multi-mention-retries.js';
import { RealtimeService } from './realtime.service.js';
import { RoomsService } from './rooms.service.js';

const forbidden = {
  ok: false,
  error: { code: 'forbidden', message: 'Not a member of this room' },
} as const;

/**
 * A failed answer is reported no sooner than this after it was asked for. An AI that is not
 * connected or not allowed fails at once, and one that is takes a few checks longer; without the
 * wait the difference would show which it was (spec 046).
 */
const FAILED_NOT_BEFORE_MS = 500;

/**
 * Real-time chat (socket.io). Every connection is authenticated in the handshake and joins the
 * socket.io rooms of the user's chat rooms. Client events reply through the ack callback with a
 * `ChatAck`; new messages arrive as `message.new`.
 */
@WebSocketGateway({ cors: { origin: webOrigins(), credentials: true } })
export class ChatGateway implements OnGatewayInit, OnGatewayConnection {
  // Only retry a failed call on its originating socket. Keep IDs, never the message text.
  private readonly failures = new WeakMap<Socket, Set<string>>();
  private readonly logger = new Logger(ChatGateway.name);

  constructor(
    @Inject(SessionService) private readonly sessions: SessionService,
    @Inject(RealtimeService) private readonly realtime: RealtimeService,
    @Inject(RoomsService) private readonly rooms: RoomsService,
    @Inject(MessagesService) private readonly messages: MessagesService,
    @Inject(ProxyRuntime) private readonly proxies: ProxyRuntime,
    @Inject(MentionAllService) private readonly mentionAll: MentionAllService,
    @Inject(PersonalAiGateService) private readonly gate: PersonalAiGateService,
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(CLOCK) private readonly clock: Clock,
  ) {}

  afterInit(server: Server): void {
    installSocketAuth(server, this.sessions);
    this.realtime.attach(server);
  }

  async handleConnection(socket: Socket): Promise<void> {
    try {
      const { user } = socket.data as SocketData;
      socket.once('disconnect', () => this.realtime.multiRetries.disconnect(socket.id));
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
    const auth = (socket.data as SocketData).user;
    return this.handle(socket, SendMessageInput, body, async (userId, input) => {
      if (!(await this.rooms.isMember(userId, input.room_id))) return forbidden;
      const people = await this.rooms.filterMembers(input.room_id, input.mentions);
      if (input.strict_mentions && people.length !== new Set(input.mentions).size)
        return { ok: false, error: { code: 'invalid_input', message: 'Invalid member' } } as const;
      let targets: string[] = [];
      if (input.ai_targets && input.ai_targets !== 'all') {
        const room = await this.rooms.detail(userId, input.room_id);
        const connected = room.members
          .filter((m) => m.ai_profile !== undefined)
          .map((m) => m.user_id);
        targets = input.ai_targets;
        if (
          !targets.length ||
          targets.some((id) => !connected.includes(id)) ||
          people.length !== new Set(input.mentions).size
        )
          return {
            ok: false,
            error: { code: 'invalid_input', message: 'Invalid mention target' },
          } as const;
      }
      if (input.ai_targets === 'all') {
        // Original message, target snapshot and send time commit together; repeated client_id
        // retries return the original message without calling any model again.
        const created = await this.mentionAll.createQuestion(
          input.room_id,
          userId,
          input.text,
          people,
          input.client_id,
          auth,
        );
        if (!created) return forbidden;
        if (created.created && created.representativeOwnerId) {
          void this.proxies.onMentionAll(created.message, created.representativeOwnerId);
        }
        return { ok: true, data: created.message };
      }
      const result = await this.messages.post({
        roomId: input.room_id,
        userId,
        authorKind: 'human',
        kind: 'chat',
        text: input.text,
        mentions: [...new Set([...people, ...targets])],
        clientId: input.client_id,
        auth,
      });
      // People's messages are not filtered (spec 011 US1.3), so they are always posted.
      if (result.status !== 'posted') throw new Error('Human message was not posted');
      if (targets.length) {
        // Proxies answer mentions after the person's message is out (spec 015); not awaited.
        const multiple =
          targets.length > 1
            ? this.realtime.multiRetries.open(
                socket.id,
                { id: result.message.id, roomId: input.room_id, userId },
                targets,
                this.clock.now(),
              )
            : undefined;
        if (multiple && !socket.connected) this.realtime.multiRetries.close(result.message.id);
        void this.startReply(socket, result.message, targets, multiple);
      } else void this.proxies.onHumanMessage(result.message);
      return { ok: true, data: result.message };
    });
  }

  private async startReply(
    socket: Socket,
    message: ChatMessage,
    targets: string[],
    multiple?: MultiMention,
    retry?: { callerUserId: string; targetGrantId: string | null },
  ) {
    const failures = this.failures.get(socket) ?? new Set<string>();
    this.failures.set(socket, failures);
    const startedAt = Date.now();
    const emit = (ownerId: string, stage: ReplyProgress['stage']) => {
      if (stage === 'failed') {
        failures.add(`${message.id}:${ownerId}`);
        if (failures.size > 100) failures.delete([...failures][0] as string);
      }
      socket.emit('mention.progress', {
        roomId: message.room_id,
        requestId: message.id,
        ownerId,
        stage,
      });
    };
    // The asker sees only that an AI was asked and how it ended. The steps in between happen only
    // for an AI that is connected and allowed here, which other members must not learn (046).
    const progress = (ownerId: string, stage: ReplyProgress['stage']) => {
      if (multiple || stage === 'reading' || stage === 'writing') return;
      const wait = stage === 'failed' ? startedAt + FAILED_NOT_BEFORE_MS - Date.now() : 0;
      if (wait > 0) setTimeout(() => emit(ownerId, stage), wait).unref();
      else emit(ownerId, stage);
    };
    // 012 and 028 allow one proxy, with other owners explicitly running their own assistants.
    let owner: string | null = null;
    try {
      owner = await this.proxies.chooseRepresentative(message.room_id, targets, message.user_id);
    } catch {
      owner = targets.filter((id) => id !== message.user_id).sort()[0] ?? null;
    }
    if (!owner) return;
    if (!multiple) progress(owner, 'thinking');
    let targetGrantId: string | null = null;
    try {
      targetGrantId = retry
        ? retry.targetGrantId
        : await this.gate.activeGrantIdForRoom(
            this.prisma,
            owner,
            message.room_id,
            this.clock.now(),
          );
    } catch (error) {
      this.logger.error(chatErrorLog('chat.reply_target_failed', error));
    }
    if (!targetGrantId) {
      if (multiple) multiple.canStartRetry = true;
      progress(owner, 'failed');
      return;
    }
    const context: ReplyAuthContext = {
      ...((retry?.callerUserId ?? message.user_id)
        ? { callerUserId: retry?.callerUserId ?? (message.user_id as string) }
        : {}),
      targetGrantId,
    };
    if (multiple) {
      context.onMultiFailure = () => {
        multiple.canStartRetry = true;
      };
    }
    void this.proxies.onHumanMessage({ ...message, mentions: [owner] }, progress, 'proxy', context);
  }

  @SubscribeMessage('mention.retry')
  async retry(@ConnectedSocket() socket: Socket, @MessageBody() body: unknown) {
    return this.handle(
      socket,
      z.object({ roomId: z.string(), requestId: z.string(), ownerId: z.string() }),
      body,
      async (userId, input) => {
        const { roomId, requestId, ownerId } = input;
        if (!(await this.rooms.isMember(userId, roomId))) return forbidden;
        const group = this.realtime.multiRetries.get(socket.id, requestId);
        if (
          group &&
          (group.roomId !== roomId || group.userId !== userId || !group.targets.includes(ownerId))
        )
          return forbidden;
        // The target's state is never part of the answer: a retry of an AI that is not available
        // is accepted and then fails like any other (046).
        const targetGrantId = await this.prisma.$transaction(async (tx) => {
          await lockRoom(tx, roomId);
          const now = this.clock.now();
          await this.gate.assertAccountGate(tx, userId, now, {
            auth: (socket.data as SocketData).user,
            roomId,
          });
          // For multi-mentions grant checks are deferred to execution, never needed for the ACK.
          if (!group) return this.gate.activeGrantIdForRoom(tx, ownerId, roomId, now);
          // The stored mentions also contain people. Only an explicitly selected AI can
          // settle this retry, even when its broadcast never reached this socket.
          const answer = await tx.message.findFirst({
            where: {
              roomId,
              replyToId: requestId,
              userId: { in: [...group.targets] },
              authorKind: { in: ['proxy', 'agent'] },
            },
            select: { id: true },
          });
          if (answer) this.realtime.multiRetries.close(requestId);
          return null;
        });
        if (group) {
          const original = await this.rooms.retrySource(roomId, userId, requestId, ownerId);
          if (!original || !this.realtime.multiRetries.take(requestId, group, this.clock.now()))
            return forbidden;
          if (group.canStartRetry) void this.runMultiRetry(socket, original, ownerId, group);
          return { ok: true, data: true } as const;
        }
        const key = `${requestId}:${ownerId}`;
        if (!this.failures.get(socket)?.delete(key)) return forbidden;
        const original = await this.rooms.retrySource(roomId, userId, requestId, ownerId);
        if (!original) return forbidden;
        void this.startReply(socket, original, [ownerId], undefined, {
          callerUserId: userId,
          targetGrantId,
        });
        return { ok: true, data: true } as const;
      },
    );
  }

  private async runMultiRetry(
    socket: Socket,
    message: ChatMessage,
    ownerId: string,
    group: MultiMention,
  ) {
    const roomId = message.room_id;
    try {
      const blocked = await this.prisma.$transaction(async (tx) => {
        await lockRoom(tx, roomId);
        const replied = await tx.message.findFirst({
          where: {
            roomId,
            OR: [
              {
                replyToId: message.id,
                userId: { in: [...group.targets] },
                authorKind: { in: ['proxy', 'agent'] },
              },
              { guardNoticeFor: message.id },
            ],
          },
          select: { id: true },
        });
        if (replied) return true;
        return !!(await tx.heldMessage.findFirst({
          where: {
            roomId,
            replyToId: message.id,
            ownerId: { in: [...group.targets] },
            status: 'pending',
            expiresAt: { gt: this.clock.now() },
          },
          select: { id: true },
        }));
      });
      if (!blocked && socket.connected) await this.startReply(socket, message, [ownerId], group);
    } catch (error) {
      this.logger.error(chatErrorLog('chat.reply_target_failed', error));
    }
  }

  @SubscribeMessage(ChatEvent.MessageHistory)
  async history(
    @ConnectedSocket() socket: Socket,
    @MessageBody() body: unknown,
  ): Promise<ChatAck<MessageHistoryPage>> {
    return this.handle(socket, MessageHistoryInput, body, async (userId, input) => {
      if (!(await this.rooms.isMember(userId, input.room_id))) return forbidden;
      await this.mentionAll.sweepDue();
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
      if (error instanceof AiConnectionRequiredException) return socketAiConnectionRequired();
      this.logger.error(chatErrorLog('chat.event_failed', error));
      return { ok: false, error: { code: 'internal', message: 'Something went wrong' } };
    }
  }
}
