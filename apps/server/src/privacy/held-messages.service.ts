import { checkOutput, type OutputDecision } from '@dadeul/privacy-guard';
import {
  ConflictException,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
  type OnModuleDestroy,
  type OnModuleInit,
} from '@nestjs/common';
import type { AuditFinding } from '../audit/audit-redaction.js';
import { type BotOutgoing, MessagesService } from '../chat/messages.service.js';
import { RoomsService } from '../chat/rooms.service.js';
import { CLOCK, type Clock } from '../common/clock.js';
import { type HeldMessage, Prisma } from '../generated/prisma/client.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { OutputContextBuilder } from './output-context.js';
import { OutputGate, OutputGateFailedError } from './output-gate.js';

const SWEEP_INTERVAL_MS = 60 * 1000;
/** Shown to the owner in place of text copied from another room. */
export const OTHER_ROOM_PLACEHOLDER = '[다른 방 내용]';

/** What the owner sees of one of their held messages. */
export interface HeldMessageView {
  id: string;
  room_id: string;
  author_kind: 'proxy' | 'agent';
  text: string;
  /** Kind, label and card field name only. */
  findings: AuditFinding[];
  created_at: string;
  expires_at: string;
}

/** Why the owner's request could not be carried out. Fixed strings, no values. */
export type HoldRefusal =
  /** Approved as is, but the text still reveals a private card value (D-11). */
  | 'disclosure_remains'
  /** The revised text was held again (US2.6). */
  | 'still_held'
  /** The proxy's card has expired (D-16). */
  | 'card_expired'
  /** Nothing left to post after the check. */
  | 'empty'
  /** Already approved, rejected or expired (US2.7, double approval). */
  | 'not_pending';

/**
 * The owner's review of held proxy and agent messages (spec 011 US2). Every query is scoped to
 * the signed-in owner, so another member's holds, and unknown ids, get the same 404 with no
 * content. Status moves one way, pending → approved | rejected | expired, by conditional update,
 * and the held text and findings are cleared in the same update (FR-007).
 */
@Injectable()
export class HeldMessagesService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger('HeldMessagesService');
  private timer: NodeJS.Timeout | undefined;

  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(MessagesService) private readonly messages: MessagesService,
    @Inject(RoomsService) private readonly rooms: RoomsService,
    @Inject(OutputGate) private readonly gate: OutputGate,
    @Inject(OutputContextBuilder) private readonly contexts: OutputContextBuilder,
    @Inject(CLOCK) private readonly clock: Clock,
  ) {}

  onModuleInit(): void {
    clearInterval(this.timer);
    const sweep = () => {
      this.expireDue().catch(() =>
        this.logger.error(JSON.stringify({ event: 'held.expire_failed' })),
      );
    };
    sweep();
    this.timer = setInterval(sweep, SWEEP_INTERVAL_MS);
    this.timer.unref();
  }

  onModuleDestroy(): void {
    clearInterval(this.timer);
  }

  /** Expire and clear every pending hold past its deadline (D-14). Returns how many. */
  async expireDue(): Promise<number> {
    const now = this.clock.now();
    const { count } = await this.prisma.heldMessage.updateMany({
      where: { status: 'pending', expiresAt: { lte: now } },
      data: { status: 'expired', text: null, findings: Prisma.DbNull, resolvedAt: now },
    });
    if (count > 0) this.logger.log(JSON.stringify({ event: 'held.expired', count }));
    return count;
  }

  /** The owner's pending holds in one room, oldest first (the in-app badge, D-18 b). */
  async listPending(ownerId: string, roomId: string): Promise<HeldMessageView[]> {
    await this.rooms.assertMember(ownerId, roomId);
    await this.expireDue();
    const rows = await this.prisma.heldMessage.findMany({
      where: { ownerId, roomId, status: 'pending', expiresAt: { gt: this.clock.now() } },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    });
    const views: HeldMessageView[] = [];
    for (const r of rows) {
      if (r.text !== null) views.push(viewOf(r, await this.reviewText(ownerId, roomId, r.text)));
    }
    return views;
  }

  /**
   * The held text as the owner may see it: runs copied from another room are hidden even from
   * the owner (spec 018 privacy impact). Checked against the latest context; fails closed.
   */
  private async reviewText(ownerId: string, roomId: string, text: string): Promise<string> {
    try {
      const { context } = await this.contexts.build({ roomId, ownerId });
      const copied = checkOutput(text, context).findings.filter((f) => f.kind === 'other_room');
      let out = '';
      let at = 0;
      for (const f of copied) {
        if (f.end <= at) continue;
        out += text.slice(at, Math.max(at, f.start)) + OTHER_ROOM_PLACEHOLDER;
        at = f.end;
      }
      return out + text.slice(at);
    } catch {
      this.logger.error(JSON.stringify({ event: 'held.review_failed', room_id: roomId }));
      throw new OutputGateFailedError();
    }
  }

  async reject(ownerId: string, roomId: string, holdId: string): Promise<void> {
    await this.rooms.assertMember(ownerId, roomId);
    await this.pendingHold(ownerId, roomId, holdId);
    const now = this.clock.now();
    const { count } = await this.prisma.heldMessage.updateMany({
      where: { ...this.pendingWhere(ownerId, roomId, holdId), expiresAt: { gt: now } },
      data: { status: 'rejected', text: null, findings: Prisma.DbNull, resolvedAt: now },
    });
    if (count === 0) throw refused('not_pending');
    this.log('held.rejected', roomId, holdId);
  }

  /**
   * Approve as is. The held text is checked again with the latest context; if it still reveals
   * a private card value it cannot be posted as is (D-11). Text copied from another room may be
   * posted with the owner's approval (D-12 a). Phone numbers, addresses and account numbers stay
   * replaced.
   */
  approve(ownerId: string, roomId: string, holdId: string) {
    return this.publish(ownerId, roomId, holdId, null);
  }

  /** Post a revised text instead. It is checked again and posted only if it is not held (US2.6). */
  revise(ownerId: string, roomId: string, holdId: string, text: string) {
    return this.publish(ownerId, roomId, holdId, text);
  }

  private async publish(ownerId: string, roomId: string, holdId: string, revised: string | null) {
    await this.rooms.assertMember(ownerId, roomId);
    const hold = await this.pendingHold(ownerId, roomId, holdId);
    if (hold.text === null) throw refused('not_pending');
    const bot: BotOutgoing = {
      roomId,
      userId: ownerId,
      authorKind: hold.authorKind as 'proxy' | 'agent',
      kind: hold.kind,
      mentions: await this.rooms.filterMembers(roomId, hold.mentions),
      text: revised ?? hold.text,
    };
    const result = await this.gate.check({ roomId, ownerId, authorKind: bot.authorKind }, bot.text);
    if (result.outcome === 'card_expired') throw refused('card_expired');
    const decision = result.decision;
    if (decision.action === 'needs_approval') {
      if (revised !== null) throw refused('still_held');
      if (decision.findings.some((f) => f.kind === 'disclosure')) {
        throw refused('disclosure_remains');
      }
    }
    const now = this.clock.now();
    const stored = await this.prisma.$transaction(async (tx) => {
      const { count } = await tx.heldMessage.updateMany({
        where: { ...this.pendingWhere(ownerId, roomId, holdId), expiresAt: { gt: now } },
        data: { status: 'approved', text: null, findings: Prisma.DbNull, resolvedAt: now },
      });
      if (count === 0) throw refused('not_pending');
      const row = await this.messages.persistChecked(tx, bot, decision satisfies OutputDecision);
      if (!row) throw refused('empty');
      return row;
    });
    this.log(revised === null ? 'held.approved' : 'held.revised', roomId, holdId);
    return this.messages.deliver(stored);
  }

  private pendingWhere(ownerId: string, roomId: string, holdId: string) {
    return { id: holdId, ownerId, roomId, status: 'pending' as const };
  }

  /** 404 for unknown ids and other people's holds alike; 409 once it is no longer pending. */
  private async pendingHold(ownerId: string, roomId: string, holdId: string): Promise<HeldMessage> {
    await this.expireDue();
    const hold = await this.prisma.heldMessage.findFirst({
      where: { id: holdId, ownerId, roomId },
    });
    if (!hold) throw new NotFoundException('Held message not found');
    if (hold.status !== 'pending') throw refused('not_pending');
    return hold;
  }

  private log(event: string, roomId: string, holdId: string): void {
    this.logger.log(JSON.stringify({ event, room_id: roomId, hold_id: holdId }));
  }
}

function refused(reason: HoldRefusal): ConflictException {
  return new ConflictException({ statusCode: 409, error: 'Conflict', reason });
}

function viewOf(row: HeldMessage, text: string): HeldMessageView {
  return {
    id: row.id,
    room_id: row.roomId,
    author_kind: row.authorKind as 'proxy' | 'agent',
    text,
    findings: (row.findings as unknown as AuditFinding[] | null) ?? [],
    created_at: row.createdAt.toISOString(),
    expires_at: row.expiresAt.toISOString(),
  };
}
