import { checkOneTimeText, privateSituationDraft, type WithheldName } from '@dadeul/privacy-guard';
import { OneTimeShareChangedEvent } from '@dadeul/room-protocol';
import {
  ConflictException,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
  type OnModuleDestroy,
  type OnModuleInit,
} from '@nestjs/common';
import { AuditService } from '../audit/audit.service.js';
import type { AuthUser } from '../auth/auth.types.js';
import { type BotOutgoing, MessagesService } from '../chat/messages.service.js';
import { RealtimeService } from '../chat/realtime.service.js';
import { RoomsService } from '../chat/rooms.service.js';
import { CLOCK, type Clock } from '../common/clock.js';
import type { OneTimeShare, Prisma } from '../generated/prisma/client.js';
import { AiConnectionRequiredException } from '../personal-ai-gate/personal-ai-gate.errors.js';
import { PersonalAiGateService } from '../personal-ai-gate/personal-ai-gate.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { lockRoom } from '../privacy/privacy-settings.service.js';
import {
  type DirectSituationReplyInput,
  fixedQuestionContext,
  fixedQuestionRoute,
  publicCardState,
  wholeCard,
} from '../situation-card/direct-situation-reply.js';

/** A sentence waits at most this long (spec 055 US3.2). */
export const ONE_TIME_SHARE_TTL_MS = 60 * 60 * 1000;
/** Sentences one owner can have waiting in one room (spec 055 edge cases). */
export const ONE_TIME_SHARE_LIMIT = 10;
/** Longest delay a timer accepts. */
const MAX_TIMER_MS = 2 ** 31 - 1;

export interface OneTimeShareView {
  id: string;
  source_message_id: string;
  text: string;
  withheld: WithheldName[];
  /** Room members other than the owner. */
  audience: number;
  membership_version: number;
  expires_at: string;
}

/** Why the owner's request could not be carried out. Fixed strings, no values. */
export type OneTimeShareRefusal = 'not_sendable' | 'text_changed' | 'members_changed' | 'order';

/**
 * Sentences computed from private card values that only their owner can see and send, once
 * (spec 055). A row means "waiting": sending, declining, expiry, a card change and leaving the
 * room all delete it. Nothing here tells the room that a row exists or existed.
 */
@Injectable()
export class OneTimeShareService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger('OneTimeShareService');
  private timer?: NodeJS.Timeout;
  private deadline = Infinity;
  private stopped = false;

  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(MessagesService) private readonly messages: MessagesService,
    @Inject(RoomsService) private readonly rooms: RoomsService,
    @Inject(AuditService) private readonly audit: AuditService,
    @Inject(RealtimeService) private readonly realtime: RealtimeService,
    @Inject(PersonalAiGateService) private readonly gate: PersonalAiGateService,
    @Inject(CLOCK) private readonly clock: Clock,
  ) {}

  onModuleInit() {
    this.stopped = false;
    return this.runExpiry();
  }

  onModuleDestroy() {
    this.stopped = true;
    clearTimeout(this.timer);
    this.deadline = Infinity;
  }

  /**
   * Compute the private answer to a question and keep it for the owner. Call it only after the
   * room has its fixed notice. Does nothing when the server cannot decide an answer.
   */
  async offer(input: DirectSituationReplyInput): Promise<void> {
    const { roomId, ownerId, sourceId } = input;
    const row = await this.prisma.$transaction(async (tx) => {
      await lockRoom(tx, roomId);
      const now = this.clock.now();
      const context = await fixedQuestionContext(tx, input, now);
      if (typeof context === 'string' || !context.card) return null;
      if (fixedQuestionRoute(context) !== 'ask_owner') return null;
      const waiting = await tx.oneTimeShare.count({
        where: { ownerId, roomId, expiresAt: { gt: now } },
      });
      if (waiting >= ONE_TIME_SHARE_LIMIT) return null;
      const card = await wholeCard(tx, roomId, ownerId, context.card.kind);
      const draft = card && privateSituationDraft(card, context.question);
      if (!draft) return null;
      const limit = now.getTime() + ONE_TIME_SHARE_TTL_MS;
      const created = await tx.oneTimeShare.create({
        data: {
          roomId,
          ownerId,
          sourceMessageId: sourceId,
          text: draft.text,
          withheld: draft.withheld,
          cardVersion: context.cardVersion,
          createdAt: now,
          expiresAt: new Date(Math.min(limit, context.card.validUntil?.getTime() ?? limit)),
        },
      });
      await this.audit.record(
        { kind: 'held', roomId, ownerId, answerer: 'proxy', holdId: created.id, findings: [] },
        tx,
      );
      return created;
    });
    if (!row) return;
    this.schedule(row.expiresAt);
    this.log('one_time_share.offered', roomId, row.id);
    this.changed(ownerId, roomId);
  }

  /** The owner's waiting sentences in one room, oldest first. */
  async list(ownerId: string, roomId: string): Promise<OneTimeShareView[]> {
    await this.rooms.assertMember(ownerId, roomId);
    return this.prisma.$transaction(async (tx) => {
      await lockRoom(tx, roomId);
      const now = this.clock.now();
      const { cardVersion } = await publicCardState(tx, roomId, ownerId, now);
      await tx.oneTimeShare.deleteMany({
        where: {
          ownerId,
          roomId,
          OR: [{ expiresAt: { lte: now } }, { cardVersion: { not: cardVersion } }],
        },
      });
      const rows = await tx.oneTimeShare.findMany({
        where: { ownerId, roomId },
        orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
      });
      const audience = await this.audience(tx, roomId);
      return rows.map((row) => viewOf(row, audience));
    });
  }

  /** Replace the sentence. Nothing is sent: the owner confirms the new one separately (US2.3). */
  async edit(auth: AuthUser, roomId: string, id: string, input: string): Promise<OneTimeShareView> {
    const ownerId = auth.userId;
    await this.rooms.assertMember(ownerId, roomId);
    const view = await this.prisma.$transaction(async (tx) => {
      const row = await this.waiting(tx, ownerId, roomId, id, auth);
      if (!row) return null;
      const text = checkOneTimeText(input);
      if (text === null) throw refused('not_sendable');
      // The server cannot tell what a sentence the owner wrote leaves out, so it claims nothing.
      const [edited] = await tx.oneTimeShare.updateManyAndReturn({
        where: { id: row.id },
        data: { text, withheld: [] },
      });
      if (!edited) return null;
      return viewOf(edited, await this.audience(tx, roomId));
    });
    if (!view) throw missing();
    this.log('one_time_share.edited', roomId, id);
    this.changed(ownerId, roomId);
    return view;
  }

  /**
   * Post the stored sentence once. It goes out only when it is the sentence, and the room is the
   * membership, the owner was looking at; the row is deleted in the same transaction, so a
   * second request finds nothing (FR-005).
   */
  async send(auth: AuthUser, roomId: string, id: string, text: string, membershipVersion: number) {
    const ownerId = auth.userId;
    await this.rooms.assertMember(ownerId, roomId);
    const outcome = await this.prisma.$transaction(async (tx) => {
      const row = await this.waiting(tx, ownerId, roomId, id, auth);
      if (!row) return null;
      if (row.text !== text) return 'text_changed' as const;
      if ((await this.audience(tx, roomId)).version !== membershipVersion)
        return 'members_changed' as const;
      const bot: BotOutgoing = {
        roomId,
        userId: ownerId,
        authorKind: 'proxy',
        text: row.text,
        replyToId: row.sourceMessageId,
        ownerConfirmed: true,
      };
      const denied = await this.messages.refuseByOrder(bot, tx);
      if (denied?.reason === 'connection_changed') throw new AiConnectionRequiredException();
      if (denied?.reason === 'empty') {
        // The owner's own AI already answered this question.
        await tx.oneTimeShare.deleteMany({ where: { id: row.id } });
        return null;
      }
      if (denied) return 'order' as const;
      // Expiry does not wait for the room, so the row can be gone by now: then nothing goes out.
      const { count } = await tx.oneTimeShare.deleteMany({ where: { id: row.id } });
      if (count === 0) return null;
      const message = await this.messages.persistChecked(tx, bot, {
        action: 'allow',
        text: row.text,
        findings: [],
      });
      if (!message) throw new Error('A confirmed sentence cannot be empty');
      return { message };
    });
    if (typeof outcome === 'string') throw refused(outcome);
    if (!outcome) throw missing();
    this.log('one_time_share.sent', roomId, id);
    this.changed(ownerId, roomId);
    return this.messages.deliver(outcome.message);
  }

  /** Drop the sentence. Allowed without an AI connection: it only narrows (US3.4). */
  async decline(ownerId: string, roomId: string, id: string): Promise<void> {
    await this.rooms.assertMember(ownerId, roomId);
    const found = await this.prisma.$transaction(async (tx) => {
      // Same order as sending: the room, then the row. The other way round they can deadlock.
      await lockRoom(tx, roomId);
      const { count } = await tx.oneTimeShare.deleteMany({
        where: { id, ownerId, roomId, expiresAt: { gt: this.clock.now() } },
      });
      if (count === 0) return false;
      await this.audit.record(
        { kind: 'owner_rejected', ownerId, roomId, holdId: id, answerer: 'proxy' },
        tx,
      );
      return true;
    });
    if (!found) throw missing();
    this.log('one_time_share.declined', roomId, id);
    this.changed(ownerId, roomId);
  }

  /** Delete every sentence past its deadline. Only the owners' own devices are told. */
  async expireDue(): Promise<number> {
    const rows = await this.prisma.oneTimeShare.findMany({
      where: { expiresAt: { lte: this.clock.now() } },
      select: { id: true, ownerId: true, roomId: true },
    });
    if (rows.length === 0) return 0;
    const { count } = await this.prisma.oneTimeShare.deleteMany({
      where: { id: { in: rows.map(({ id }) => id) } },
    });
    for (const { ownerId, roomId } of rows) this.changed(ownerId, roomId);
    this.logger.log(JSON.stringify({ event: 'one_time_share.expired', count }));
    return count;
  }

  /**
   * Lock the room and read one waiting sentence for a write. Null for unknown ids, other
   * people's rows, expired ones and ones whose card or settings changed; the last two are
   * deleted. Throws the 403 of spec 046 without an AI connection.
   */
  private async waiting(
    tx: Prisma.TransactionClient,
    ownerId: string,
    roomId: string,
    id: string,
    auth: AuthUser,
  ): Promise<OneTimeShare | null> {
    await lockRoom(tx, roomId);
    const now = this.clock.now();
    await this.gate.assertAccountGate(tx, ownerId, now, { auth, roomId });
    const row = await tx.oneTimeShare.findFirst({ where: { id, ownerId, roomId } });
    if (!row) return null;
    const { cardVersion } = await publicCardState(tx, roomId, ownerId, now);
    if (row.expiresAt > now && row.cardVersion === cardVersion) return row;
    await tx.oneTimeShare.deleteMany({ where: { id: row.id } });
    return null;
  }

  private async audience(tx: Prisma.TransactionClient, roomId: string) {
    const room = await tx.room.findUniqueOrThrow({
      where: { id: roomId },
      select: { delegationMembershipVersion: true, _count: { select: { members: true } } },
    });
    return { count: room._count.members - 1, version: room.delegationMembershipVersion };
  }

  private schedule(at: Date) {
    if (this.stopped || at.getTime() >= this.deadline) return;
    clearTimeout(this.timer);
    this.deadline = at.getTime();
    const wait = Math.max(0, this.deadline - this.clock.now().getTime());
    this.timer = setTimeout(
      () => {
        this.deadline = Infinity;
        void this.runExpiry();
      },
      Math.min(wait, MAX_TIMER_MS),
    );
    this.timer.unref();
  }

  private async runExpiry() {
    try {
      await this.expireDue();
      const first = await this.prisma.oneTimeShare.findFirst({
        orderBy: { expiresAt: 'asc' },
        select: { expiresAt: true },
      });
      if (first) this.schedule(first.expiresAt);
    } catch {
      this.logger.error(JSON.stringify({ event: 'one_time_share.expire_failed' }));
      this.schedule(new Date(this.clock.now().getTime() + 1000));
    }
  }

  private changed(ownerId: string, roomId: string): void {
    this.realtime.emitToUser(ownerId, OneTimeShareChangedEvent, { room_id: roomId });
  }

  /** Ids and the action only; never the question, the sentence or a value (constitution X). */
  private log(event: string, roomId: string, shareId: string): void {
    this.logger.log(JSON.stringify({ event, room_id: roomId, share_id: shareId }));
  }
}

const refused = (reason: OneTimeShareRefusal) =>
  new ConflictException({ statusCode: 409, error: 'Conflict', reason });

/** One answer for unknown ids, other people's rows and handled ones. */
const missing = () => new NotFoundException('One-time share not found');

function viewOf(row: OneTimeShare, audience: { count: number; version: number }): OneTimeShareView {
  return {
    id: row.id,
    source_message_id: row.sourceMessageId,
    text: row.text,
    withheld: row.withheld as WithheldName[],
    audience: audience.count,
    membership_version: audience.version,
    expires_at: row.expiresAt.toISOString(),
  };
}
