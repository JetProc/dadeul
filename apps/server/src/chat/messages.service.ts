import type {
  AuthorKind,
  ChatMessage,
  MessageHistoryPage,
  MessageKind,
} from '@dadeul/room-protocol';
import { Inject, Injectable } from '@nestjs/common';
import type { Prisma } from '../generated/prisma/client.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { toChatMessage } from './chat-room.js';
import { RealtimeService } from './realtime.service.js';

/** A message about to be said in a room, by anyone: a person, a proxy, an agent or the server. */
export interface OutgoingMessage {
  roomId: string;
  /** Human owner the message is attributed to; null for system messages. */
  userId: string | null;
  authorKind: AuthorKind;
  /** Defaults to `chat`. */
  kind?: MessageKind;
  text: string;
  /** Mentioned ids, already checked by the caller. */
  mentions?: string[];
  /** Sender's optimistic-update id, echoed back on the broadcast. */
  clientId?: string;
}

@Injectable()
export class MessagesService {
  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(RealtimeService) private readonly realtime: RealtimeService,
  ) {}

  /**
   * The single path every message takes into a room: persist, then deliver to members.
   * Callers check permissions first. The output filter (#9) hooks in here, before persisting, so
   * nothing it blocks is stored or delivered.
   */
  async post(outgoing: OutgoingMessage): Promise<ChatMessage> {
    const stored = await this.prisma.message.create({
      data: {
        roomId: outgoing.roomId,
        userId: outgoing.userId,
        authorKind: outgoing.authorKind,
        kind: outgoing.kind ?? 'chat',
        text: outgoing.text,
        mentions: outgoing.mentions ?? [],
      },
    });
    const message = toChatMessage(stored, outgoing.clientId);
    this.realtime.broadcast(message);
    return message;
  }

  /** A page of history, newest page first, returned oldest first. Callers check membership. */
  async history(
    roomId: string,
    limit: number,
    before?: string,
    db: Prisma.TransactionClient = this.prisma,
  ): Promise<MessageHistoryPage> {
    const rows = await db.message.findMany({
      where: { roomId },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: limit + 1,
      ...(before ? { cursor: { id: before }, skip: 1 } : {}),
    });
    const hasMore = rows.length > limit;
    return {
      messages: rows
        .slice(0, limit)
        .reverse()
        .map((m) => toChatMessage(m)),
      has_more: hasMore,
    };
  }
}
