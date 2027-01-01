import { checkOutput, type OutputDecision } from '@dadeul/privacy-guard';
import { ConflictException, Inject, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { AiGuardService } from '../ai-guard/ai-guard.service.js';
import type { GuardVerdict } from '../ai-guard/ai-guard.types.js';
import { AuditService } from '../audit/audit.service.js';
import type { AuditFinding } from '../audit/audit-redaction.js';
import type { AuthUser } from '../auth/auth.types.js';
import { type BotOutgoing, MessagesService } from '../chat/messages.service.js';
import { RoomsService } from '../chat/rooms.service.js';
import { CLOCK, type Clock } from '../common/clock.js';
import { type HeldMessage, Prisma } from '../generated/prisma/client.js';
import { PersonalAiGateService } from '../personal-ai-gate/personal-ai-gate.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { HoldExpiry } from './hold-expiry.js';
import { OutputContextBuilder } from './output-context.js';
import { OutputGate, OutputGateFailedError } from './output-gate.js';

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
  /** Conversation order refuses the post right now (spec 012). */
  | 'consecutive_bot'
  | 'rate_limit'
  | 'unmentioned_silent'
  /** Nothing left to post after the check. */
  | 'empty'
  /** Already approved, rejected or expired (US2.7, double approval). */
  | 'not_pending'
  /** An @모두 answer's target/connection/window no longer allows posting (spec 036). */
  | 'not_eligible'
  /** The original question/message the hold answered is gone (spec 039). */
  | 'source_missing'
  /** Spec 039 AI guard refused the input or output; nothing was posted. */
  | 'blocked'
  | 'unavailable'
  | 'limit'
  /** An @모두 bundle changed while the answer waited for approval (spec 039). */
  | 'bundle_changed';

/**
 * The owner's review of held proxy and agent messages (spec 011 US2). Every query is scoped to
 * the signed-in owner, so another member's holds, and unknown ids, get the same 404 with no
 * content. Status moves one way, pending → approved | rejected | expired, by conditional update,
 * and the held text and findings are cleared in the same update (FR-007).
 */
@Injectable()
export class HeldMessagesService {
  private readonly logger = new Logger('HeldMessagesService');

  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(AuditService) private readonly audit: AuditService,
    @Inject(MessagesService) private readonly messages: MessagesService,
    @Inject(RoomsService) private readonly rooms: RoomsService,
    @Inject(OutputGate) private readonly gate: OutputGate,
    @Inject(OutputContextBuilder) private readonly contexts: OutputContextBuilder,
    @Inject(HoldExpiry) private readonly expiry: HoldExpiry,
    @Inject(CLOCK) private readonly clock: Clock,
    @Inject(AiGuardService) private readonly guard: AiGuardService,
    @Inject(PersonalAiGateService) private readonly aiGate: PersonalAiGateService,
  ) {}

  /** The owner's pending holds in one room, oldest first (the in-app badge, D-18 b). */
  async listPending(ownerId: string, roomId: string): Promise<HeldMessageView[]> {
    await this.rooms.assertMember(ownerId, roomId);
    await this.expiry.expireDue();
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
    const hold = await this.pendingHold(ownerId, roomId, holdId);
    await this.prisma.$transaction(async (tx) => {
      const now = this.clock.now();
      const { count } = await tx.heldMessage.updateMany({
        where: { ...this.pendingWhere(ownerId, roomId, holdId), expiresAt: { gt: now } },
        data: { status: 'rejected', text: null, findings: Prisma.DbNull, resolvedAt: now },
      });
      if (count === 0) throw refused('not_pending');
      await this.audit.record(
        {
          kind: 'owner_rejected',
          ownerId,
          roomId,
          holdId,
          answerer: hold.authorKind as 'proxy' | 'agent',
        },
        tx,
      );
    });
    this.log('held.rejected', roomId, holdId);
  }

  /**
   * Approve as is. The held text is checked again with the latest context; if it still reveals
   * a private card value it cannot be posted as is (D-11). Text copied from another room may be
   * posted with the owner's approval (D-12 a). Phone numbers, addresses and account numbers stay
   * replaced.
   */
  approve(ownerId: string, roomId: string, holdId: string, auth?: AuthUser) {
    return this.publish(ownerId, roomId, holdId, null, auth);
  }

  /** Post a revised text instead. It is checked again and posted only if it is not held (US2.6). */
  revise(ownerId: string, roomId: string, holdId: string, text: string, auth?: AuthUser) {
    return this.publish(ownerId, roomId, holdId, text, auth);
  }

  private async publish(
    ownerId: string,
    roomId: string,
    holdId: string,
    revised: string | null,
    auth?: AuthUser,
  ) {
    await this.rooms.assertMember(ownerId, roomId);
    await this.prisma.$transaction((tx) =>
      this.aiGate.assertAccountGate(tx, ownerId, this.clock.now(), {
        ...(auth ? { auth } : {}),
        roomId,
      }),
    );
    const hold = await this.pendingHold(ownerId, roomId, holdId);
    if (hold.text === null) throw refused('not_pending');
    const bot: BotOutgoing = {
      roomId,
      userId: ownerId,
      authorKind: hold.authorKind as 'proxy' | 'agent',
      kind: hold.kind,
      mentions: await this.rooms.filterMembers(roomId, hold.mentions),
      ...(hold.replyToId ? { replyToId: hold.replyToId } : {}),
      ...(hold.requestId ? { requestId: hold.requestId } : {}),
      ...(hold.bundleId ? { bundleId: hold.bundleId } : {}),
      ...(hold.agentProvider ? { agentProvider: hold.agentProvider } : {}),
      text: revised ?? hold.text,
      humanApproved: true,
    };
    // Latest raw material input check before re-accepting the held candidate (spec 039).
    const sourceRef = hold.replyToId ?? hold.bundleId ?? null;
    let sourceText = '';
    let sourceAuthor = '';
    if (sourceRef) {
      const source = await this.prisma.message.findFirst({
        where: { id: sourceRef, roomId },
        select: { text: true, userId: true },
      });
      if (!source) throw refused('source_missing');
      sourceText = source.text;
      if (source.userId) {
        const author = await this.prisma.user.findUnique({
          where: { id: source.userId },
          select: { displayName: true },
        });
        sourceAuthor = author?.displayName ?? '';
      }
    }
    const [room, owner, request] = await Promise.all([
      this.prisma.room.findUnique({ where: { id: roomId }, select: { name: true } }),
      this.prisma.user.findUnique({ where: { id: ownerId }, select: { displayName: true } }),
      hold.requestId
        ? this.prisma.schedulingRequest.findUnique({
            where: { id: hold.requestId },
            select: { title: true },
          })
        : Promise.resolve(null),
    ]);
    const inputVerdict = await this.guard.checkInput({
      path: 'held_release',
      roomId,
      ownerId,
      sourceId: sourceRef ?? holdId,
      allowMemberNames: bot.kind !== 'request',
      fields: [
        { source: 'room_name', text: room?.name ?? '' },
        { source: 'owner_name', text: owner?.displayName ?? '' },
        { source: 'author_name', text: sourceAuthor },
        { source: 'request_title', text: request?.title ?? '' },
        { source: 'source_message', text: sourceText },
        { source: 'candidate_message', text: bot.text },
      ],
    });
    if (inputVerdict.verdict !== 'allow') {
      await this.messages.refuseGuard(bot, inputVerdict, sourceRef ?? holdId);
      throw refused(refusalForVerdict(inputVerdict));
    }
    // Conversation order comes before the output filter (012 US5.1, FR-006).
    const refusedFirst = await this.messages.refuseByOrder(bot);
    if (refusedFirst) throw refused(orderRefusal(refusedFirst.reason));
    const assessment = await this.messages.assessBotOutput(bot, {
      path: 'held_release',
      sourceId: sourceRef ?? holdId,
    });
    if (assessment.status === 'guard_refused') {
      await this.messages.refuseGuard(bot, assessment.verdict, sourceRef ?? holdId);
      throw refused(refusalForVerdict(assessment.verdict));
    }
    if (assessment.status === 'card_expired') throw refused('card_expired');
    const decision = assessment.decision;
    if (decision.action === 'needs_approval') {
      if (revised !== null) throw refused('still_held');
      if (decision.findings.some((f) => f.kind === 'disclosure')) {
        throw refused('disclosure_remains');
      }
    }
    let bundleVersion: string | undefined;
    if (bot.bundleId !== undefined) {
      const prepared = await this.messages.prepareBundleCheck(bot, decision.text);
      if (prepared.verdict.verdict !== 'allow') {
        await this.messages.refuseGuard(bot, prepared.verdict, bot.bundleId);
        throw refused(refusalForVerdict(prepared.verdict));
      }
      bundleVersion = prepared.version;
    }
    const preBudget = await this.guard.assertBudgetAvailable();
    if (preBudget) {
      await this.messages.refuseGuard(bot, preBudget, sourceRef ?? holdId);
      throw refused(refusalForVerdict(preBudget));
    }
    const now = this.clock.now();
    const outcome = await this.prisma.$transaction(async (tx) => {
      await this.aiGate.assertAccountGate(tx, ownerId, now, {
        ...(auth ? { auth } : {}),
        roomId,
      });
      // Judge again under the room lock, so concurrent posts and approvals are ordered together.
      const refusedAgain = await this.messages.refuseByOrder(bot, tx);
      if (refusedAgain)
        return { status: 'refused' as const, reason: orderRefusal(refusedAgain.reason) };
      const budget = await this.guard.assertBudgetAvailable();
      if (budget) return { status: 'budget_refused' as const, verdict: budget };
      if (
        bot.bundleId !== undefined &&
        bundleVersion !== undefined &&
        !(await this.messages.bundleVersionMatches(tx, roomId, bot.bundleId, bundleVersion))
      ) {
        return { status: 'refused' as const, reason: 'bundle_changed' as HoldRefusal };
      }
      const { count } = await tx.heldMessage.updateMany({
        where: { ...this.pendingWhere(ownerId, roomId, holdId), expiresAt: { gt: now } },
        data: { status: 'approved', text: null, findings: Prisma.DbNull, resolvedAt: now },
      });
      if (count === 0) throw refused('not_pending');
      const row = await this.messages.persistChecked(tx, bot, decision satisfies OutputDecision);
      if (!row) throw refused('empty');
      return { status: 'stored' as const, row };
    });
    if (outcome.status === 'budget_refused') {
      await this.messages.refuseGuard(bot, outcome.verdict, sourceRef ?? holdId);
      throw refused(refusalForVerdict(outcome.verdict));
    }
    if (outcome.status === 'refused') throw refused(outcome.reason);
    this.log(revised === null ? 'held.approved' : 'held.revised', roomId, holdId);
    return this.messages.deliver(outcome.row);
  }

  private pendingWhere(ownerId: string, roomId: string, holdId: string) {
    return { id: holdId, ownerId, roomId, status: 'pending' as const };
  }

  /** 404 for unknown ids and other people's holds alike; 409 once it is no longer pending. */
  private async pendingHold(ownerId: string, roomId: string, holdId: string): Promise<HeldMessage> {
    await this.expiry.expireDue();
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

function refusalForVerdict(verdict: GuardVerdict): HoldRefusal {
  return verdict.verdict === 'block'
    ? 'blocked'
    : verdict.verdict === 'limit'
      ? 'limit'
      : 'unavailable';
}

function orderRefusal(reason: string): HoldRefusal {
  switch (reason) {
    case 'rate_limit':
      return 'rate_limit';
    case 'unmentioned_silent':
      return 'unmentioned_silent';
    case 'empty':
      return 'empty';
    case 'card_expired':
      return 'card_expired';
    case 'closed':
    case 'duplicate':
    case 'expired':
    case 'late':
    case 'not_targeted':
    case 'connection_changed':
    case 'scope':
      return 'not_eligible';
    default:
      return 'consecutive_bot';
  }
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
