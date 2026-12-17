import { isCardExpired, type PrivateCard, type PublicCard } from '@dadeul/privacy-guard';
import type { ChatMessage } from '@dadeul/room-protocol';
import { Inject, Injectable, Logger, Optional } from '@nestjs/common';
import { AuditService } from '../audit/audit.service.js';
import { MessagesService } from '../chat/messages.service.js';
import { CLOCK, type Clock } from '../common/clock.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { PROXY_MODEL, type ProxyModel, ProxyModelError } from './proxy-model.js';

type Progress = (
  ownerId: string,
  stage: import('@dadeul/room-protocol').ReplyProgress['stage'],
) => void;
/** Model calls allowed per room per day (spec 015 P-03). */
export const PROXY_DAILY_LIMIT = 100;
const DAY_MS = 24 * 60 * 60 * 1000;

/** Fixed server notices. Not model output, so not checked by the output filter. */
export const PROXY_NOTICE = {
  noCard: (name: string) => `${name}의 AI가 아직 확인하지 않았어요`,
  noModel: '지금은 AI가 답할 수 없어요',
  later: '잠시 후 다시 확인할게요',
  checking: (name: string) => `${name}의 AI가 확인 중이에요`,
  askOwner: (name: string) => `${name}에게 직접 확인이 필요해요`,
} as const;

/** Words that make an answer about confirming or booking (spec 015 P-01, deterministic). */
const CONFIRM_WORDS = /확정|예약|등록|결제|confirm|book/i;

/**
 * Proxies answer in the room for mentioned members from their public card part only (spec 015).
 * Order: pick one proxy (012 D-29) → conversation order (012) → card → standing rules →
 * daily limit → model → output filter (011) → store and send.
 */
@Injectable()
export class ProxyRuntime {
  private readonly logger = new Logger('ProxyRuntime');

  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(MessagesService) private readonly messages: MessagesService,
    @Inject(AuditService) private readonly audit: AuditService,
    @Inject(CLOCK) private readonly clock: Clock,
    @Optional()
    @Inject(PROXY_MODEL)
    private readonly model: ProxyModel | null = null,
  ) {}

  /** Called after a person's message is stored and sent. Never throws. */
  async onHumanMessage(message: ChatMessage, progress?: Progress): Promise<void> {
    const owner = message.mentions.filter((id) => id !== message.user_id).sort()[0];
    let completed = false;
    const update: Progress = (id, stage) => {
      if (stage === 'done') completed = true;
      progress?.(id, stage);
    };
    try {
      await this.answer(message, update);
    } catch {
      this.logger.error(
        JSON.stringify({
          event: 'proxy.failed',
          room_id: message.room_id,
          message_id: message.id,
        }),
      );
    } finally {
      if (owner && !completed) progress?.(owner, 'failed');
    }
  }

  private async answer(trigger: ChatMessage, progress: Progress): Promise<void> {
    if (trigger.author_kind !== 'human' || trigger.user_id === null) return;
    const roomId = trigger.room_id;
    // Same question, one proxy: the lowest member id among those mentioned (012 D-29 a).
    const [ownerId] = trigger.mentions.filter((id) => id !== trigger.user_id).sort();
    if (!ownerId) return; // No mention: proxies stay silent (012 unmentioned_silent).
    const bot = {
      roomId,
      userId: ownerId,
      authorKind: 'proxy' as const,
      text: '',
      replyToId: trigger.id,
    };
    if (await this.messages.refuseByOrder({ ...bot })) return;

    progress(ownerId, 'reading');
    const [room, owner, author, card] = await Promise.all([
      this.prisma.room.findUnique({
        where: { id: roomId },
        select: { name: true },
      }),
      this.prisma.user.findUnique({
        where: { id: ownerId },
        select: { displayName: true },
      }),
      this.prisma.user.findUnique({
        where: { id: trigger.user_id },
        select: { displayName: true },
      }),
      this.prisma.delegationCard.findUnique({
        where: { roomId_userId: { roomId, userId: ownerId } },
        select: {
          publicPart: true,
          privatePart: true,
          validUntil: true,
          updatedAt: true,
        },
      }),
    ]);
    if (!room) return;
    const ownerName = owner?.displayName ?? '구성원';
    const now = this.clock.now();
    if (!card || isCardExpired({ valid_until: card.validUntil.toISOString() }, now)) {
      return this.notice(roomId, PROXY_NOTICE.noCard(ownerName));
    }
    // Standing rules are never read by the model; with any rule, confirmation talk goes to the
    // owner instead (P-01 a). Approval requests (012) are not wired yet.
    const rules = (card.privatePart as unknown as PrivateCard).standing_rules ?? [];
    if (rules.length > 0 && CONFIRM_WORDS.test(trigger.text)) {
      return this.notice(roomId, PROXY_NOTICE.askOwner(ownerName));
    }
    if (!this.model) return this.notice(roomId, PROXY_NOTICE.noModel);
    if ((await this.callsToday(roomId, now)) >= PROXY_DAILY_LIMIT) {
      return this.notice(roomId, PROXY_NOTICE.later);
    }

    const publicCard = card.publicPart as unknown as PublicCard;
    // What the model sees, by reference (018): the trigger and the card version.
    await this.audit.record({
      kind: 'proxy_input',
      messageIds: [trigger.id],
      cardVersion: card.updatedAt.toISOString(),
      roomId,
      ownerId,
      answerer: 'proxy',
    });
    let text: string;
    try {
      progress(ownerId, 'writing');
      text = await this.model.reply({
        ownerName,
        roomName: room.name,
        publicCard,
        trigger: {
          authorName: author?.displayName ?? '구성원',
          text: trigger.text,
        },
      });
    } catch (err) {
      // Status and provider error code only, so 400/404 setup errors can be diagnosed.
      const reason =
        err instanceof ProxyModelError
          ? { status: err.status, code: err.code }
          : { error: err instanceof Error ? err.name : 'unknown' };
      this.logger.warn(
        JSON.stringify({
          event: 'proxy.model_failed',
          room_id: roomId,
          ...reason,
        }),
      );
      return this.notice(roomId, PROXY_NOTICE.later);
    }
    const result = await this.messages.post({ ...bot, text });
    if (result.status === 'posted' || result.status === 'held') progress(ownerId, 'done');
    if (result.status === 'discarded') return this.notice(roomId, PROXY_NOTICE.checking(ownerName));
  }

  private async callsToday(roomId: string, now: Date): Promise<number> {
    return this.prisma.agentAuditEntry.count({
      where: {
        roomId,
        kind: 'proxy_input',
        createdAt: { gt: new Date(now.getTime() - DAY_MS) },
      },
    });
  }

  private async notice(roomId: string, text: string): Promise<void> {
    await this.messages.post({
      roomId,
      userId: null,
      authorKind: 'system',
      kind: 'system',
      text,
    });
  }
}
