import { randomUUID } from 'node:crypto';
import { isClosedQuestion } from '@dadeul/privacy-guard';
import { type RoomPostInput, RoomPostOutput } from '@dadeul/room-protocol';
import { Inject, Injectable, type OnModuleDestroy, type OnModuleInit } from '@nestjs/common';
import { AiGuardService } from '../ai-guard/ai-guard.service.js';
import { sha256 } from '../auth/crypto.js';
import { type BotOutgoing, MessagesService, type PostResult } from '../chat/messages.service.js';
import { CLOCK, type Clock } from '../common/clock.js';
import type { Prisma } from '../generated/prisma/client.js';
import { Scope } from '../oauth/scopes.js';
import type { AgentPrincipal } from '../oauth/tokens.service.js';
import { PersonalAiGateService } from '../personal-ai-gate/personal-ai-gate.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { lockRoom } from '../privacy/privacy-settings.service.js';
import { questionStart } from '../privacy/question-start.js';
import type { ToolOutcome } from './mcp-tools.js';
import { matchesReply, type ReplyInput, replyDigest, replyHeader } from './mention-reply-retry.js';

type Tx = Prisma.TransactionClient;
type Caller = { principal: AgentPrincipal; tokenHash: string };
type Attempt = Caller & { id: string; roomId: string; input: ReplyInput };
const HOUR = 3600000;
class ReplyError extends Error {
  constructor(readonly code: 'not_found' | 'invalid_arguments' | 'unavailable') {
    super(code);
  }
}
async function outcome(run: () => Promise<unknown>): Promise<ToolOutcome> {
  try {
    return { ok: true, output: await run() };
  } catch (error) {
    return { ok: false, code: error instanceof ReplyError ? error.code : 'unavailable' };
  }
}

function denied(refusal: Extract<PostResult, { status: 'denied' }>): RoomPostOutput {
  if (refusal.reason === 'rate_limit' && 'retryAfter' in refusal)
    return { status: 'denied', rule: 'rate_limit', retry_after: refusal.retryAfter.toISOString() };
  if (refusal.reason === 'consecutive_bot') return { status: 'denied', rule: 'consecutive_bot' };
  throw new ReplyError('not_found');
}

/** Spec 062. Only the preparation route inserts. Both posting transports consume existing rows. */
@Injectable()
export class MentionReplyService implements OnModuleInit, OnModuleDestroy {
  private timer?: NodeJS.Timeout;
  constructor(
    @Inject(PrismaService) private readonly db: PrismaService,
    @Inject(PersonalAiGateService) private readonly gate: PersonalAiGateService,
    @Inject(MessagesService) private readonly messages: MessagesService,
    @Inject(AiGuardService) private readonly guard: AiGuardService,
    @Inject(CLOCK) private readonly clock: Clock,
  ) {}
  onModuleInit() {
    const purge = () => void this.purge().catch(() => undefined);
    purge();
    this.timer = setInterval(purge, HOUR / 2);
    this.timer.unref();
  }
  onModuleDestroy() {
    clearInterval(this.timer);
  }
  purge() {
    return this.db.mentionReplyIntent.deleteMany({
      where: { expiresAt: { lte: this.clock.now() } },
    });
  }

  prepare(caller: Caller, roomId: string, input: ReplyInput) {
    return outcome(() =>
      this.db.$transaction(async (tx) => {
        const { binding, source } = await this.access(tx, caller, roomId, input.reply_to);
        const id = randomUUID();
        const expiresAt = new Date(this.clock.now().getTime() + HOUR);
        await tx.mentionReplyIntent.create({
          data: {
            idHash: sha256(id),
            bindingId: binding.id,
            sourceId: source.id,
            sourceVersion: source.version,
            inputDigest: replyDigest(id, roomId, input),
            expiresAt,
          },
        });
        return { reply_id: id, expires_at: expiresAt.toISOString() };
      }),
    );
  }

  /** Per HTTP request, never shared by clients or stored on the singleton. */
  handler(raw: string | string[] | undefined, caller: Caller) {
    const id = replyHeader(raw);
    if (id === undefined) return undefined;
    return (args: RoomPostInput) =>
      outcome(async () => {
        if (!id || !args.reply_to) throw new ReplyError('invalid_arguments');
        const req = {
          ...caller,
          id,
          roomId: args.room_id,
          input: { reply_to: args.reply_to, text: args.text },
        };
        await this.execute(req);
        // A lost response and a normal response use the same current-permission check.
        return this.db.$transaction(async (tx) => {
          const { row } = await this.authorize(tx, req);
          if (row.state !== 'completed') throw new ReplyError('unavailable');
          return RoomPostOutput.parse(row.result);
        });
      });
  }

  private async access(tx: Tx, caller: Caller, roomId: string, sourceId: string) {
    const { userId, grantId } = caller.principal;
    await lockRoom(tx, roomId);
    if (!(await this.gate.canAccessAgentRoom(tx, userId, roomId, this.clock.now(), { grantId })))
      throw new ReplyError('not_found');
    // The gate locks the grant and token rows. Require this access credential, not just
    // another valid credential for the same account. A normal refresh keeps the binding.
    const access = await tx.oAuthToken.findUnique({
      where: { tokenHash: caller.tokenHash, grantId, kind: 'access', revokedAt: null },
      select: {
        expiresAt: true,
        pairingState: true,
        grant: { select: { scopes: true, poppy: true } },
      },
    });
    if (
      !access ||
      access.pairingState === 'superseded' ||
      access.grant.poppy ||
      !access.grant.scopes.includes(Scope.RoomsWrite)
    )
      throw new ReplyError('not_found');
    const binding = await tx.agentRoomBinding.findFirst({
      where: { roomId, userId, grantId, revokedAt: null },
      select: {
        id: true,
        room: { select: { name: true } },
        user: { select: { displayName: true } },
      },
    });
    await tx.$queryRaw`SELECT id FROM messages WHERE room_id=${roomId} AND id=${sourceId} FOR SHARE`;
    const source = await tx.message.findFirst({
      where: {
        roomId,
        id: sourceId,
        authorKind: 'human',
        ownerConfirmed: false,
        mentionAll: false,
        mentions: { has: userId },
      },
      select: {
        id: true,
        version: true,
        text: true,
        authorKind: true,
        mentions: true,
        createdAt: true,
      },
    });
    const owner = { userId, agentId: userId };
    if (source && isClosedQuestion(source, owner, await questionStart(tx, roomId, userId)))
      throw new ReplyError('not_found');
    // All three read scopes admit an explicit personal mention.
    if (!binding || !source || access.expiresAt <= this.clock.now())
      throw new ReplyError('not_found');
    return { binding, source, accessUntil: access.expiresAt };
  }

  private async authorize(tx: Tx, req: Attempt) {
    const { principal, id, roomId, input } = req;
    const ctx = await this.access(tx, req, roomId, input.reply_to);
    const row = await tx.mentionReplyIntent.findFirst({
      where: {
        idHash: sha256(id),
        binding: { userId: principal.userId, grantId: principal.grantId, revokedAt: null },
      },
    });
    if (!row || row.expiresAt <= this.clock.now()) throw new ReplyError('not_found');
    if (row.bindingId !== ctx.binding.id || row.sourceId !== input.reply_to)
      throw new ReplyError('invalid_arguments');
    if (row.sourceVersion !== ctx.source.version) throw new ReplyError('not_found');
    if (!matchesReply(row.inputDigest, id, roomId, input))
      throw new ReplyError('invalid_arguments');
    return { ...ctx, row };
  }

  private async complete(tx: Tx, idHash: string, accessUntil: Date, result: RoomPostOutput) {
    const now = this.clock.now();
    if (accessUntil <= now) throw new ReplyError('not_found');
    const saved = await tx.mentionReplyIntent.updateMany({
      where: { idHash, state: 'processing', expiresAt: { gt: now } },
      data: { state: 'completed', result },
    });
    if (saved.count !== 1) throw new ReplyError('not_found');
  }

  private async execute(req: Attempt) {
    const { principal, roomId, input } = req;
    const sourceId = input.reply_to;
    const bot: BotOutgoing = {
      authorKind: 'agent',
      roomId,
      userId: principal.userId,
      agentProvider: principal.provider,
      grantId: principal.grantId,
      replyToId: sourceId,
      text: input.text,
    };
    // Before the first paid check, a failed transaction rolls back to prepared.
    // After that point an uncertain failure stays processing until expiry.
    const claim = await this.db.$transaction(async (tx) => {
      const { binding, source, row, accessUntil } = await this.authorize(tx, req);
      if (row.state === 'completed') return null;
      const taken = await tx.mentionReplyIntent.updateMany({
        where: { idHash: row.idHash, state: 'prepared', expiresAt: { gt: this.clock.now() } },
        data: { state: 'processing' },
      });
      if (!taken.count) throw new ReplyError('unavailable');
      const refusal = await this.messages.refuseByOrder(bot, tx);
      if (refusal) {
        await this.complete(tx, row.idHash, accessUntil, denied(refusal));
        return null;
      }
      return { binding, source };
    });
    if (!claim) return;
    const check = await this.guard.checkInput({
      path: 'mcp_room_post',
      roomId,
      ownerId: principal.userId,
      sourceId,
      allowMemberNames: true,
      fields: [
        { source: 'room_name', text: claim.binding.room.name },
        { source: 'owner_name', text: claim.binding.user.displayName ?? '' },
        { source: 'quoted_message', text: claim.source.text },
        { source: 'candidate_message', text: input.text },
      ],
    });
    const assessment =
      check.verdict === 'allow'
        ? await this.messages.assessBotOutput(bot, { path: 'mcp_room_post', sourceId })
        : { status: 'guard_refused' as const, verdict: check };
    const deliver = await this.db.$transaction(async (tx) => {
      const { row, accessUntil } = await this.authorize(tx, req);
      if (row.state !== 'processing') throw new ReplyError('unavailable');
      const finish = (result: RoomPostOutput) => this.complete(tx, row.idHash, accessUntil, result);
      const verdict =
        assessment.status === 'guard_refused'
          ? assessment.verdict
          : await this.guard.assertBudgetAvailable();
      if (verdict) {
        const message = await this.messages.persistGuardRefusal(tx, bot, verdict, sourceId);
        await finish({
          status: 'denied',
          rule:
            verdict.verdict === 'block'
              ? 'blocked'
              : verdict.verdict === 'limit'
                ? 'limit'
                : 'unavailable',
        });
        return message ? () => this.messages.deliver(message) : undefined;
      }
      if (assessment.status !== 'assessed') throw new ReplyError('unavailable');
      const refusal = await this.messages.refuseByOrder(bot, tx);
      if (refusal) {
        await finish(denied(refusal));
        return;
      }
      const { decision } = assessment;
      if (decision.action === 'needs_approval') {
        const hold = await this.messages.persistHold(tx, bot, decision, this.clock.now());
        await finish({ status: 'held' });
        return () => this.messages.scheduleHold(bot, decision, hold);
      }
      const message = await this.messages.persistChecked(tx, bot, decision);
      await finish(
        message
          ? { status: 'posted', message_id: message.id }
          : { status: 'denied', rule: 'empty' },
      );
      return message ? () => this.messages.deliver(message) : undefined;
    });
    deliver?.();
  }
}
