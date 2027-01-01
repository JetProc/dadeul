import {
  filterForScope,
  isClosedQuestion,
  type MessageKind,
  type VisibilityScope,
} from '@dadeul/privacy-guard';
import type { AiInbox, AiInboxItem, AiInboxState } from '@dadeul/room-protocol';
import {
  Inject,
  Injectable,
  NotFoundException,
  type OnModuleDestroy,
  type OnModuleInit,
} from '@nestjs/common';
import { CLOCK, type Clock } from '../common/clock.js';
import { Prisma } from '../generated/prisma/client.js';
import { PersonalAiGateService } from '../personal-ai-gate/personal-ai-gate.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { lockRoomAccess, startOf } from '../privacy/question-start.js';
import { MentionAllService } from './mention-all.service.js';
import { isCurrentTarget, memberScope } from './mention-all-scope.js';

const MINUTE = 60_000;
/** A personal mention stays listed this long (spec 063 FR-014). */
const MENTION_WINDOW_MS = 24 * 60 * MINUTE;
/** An answered personal mention stays listed this long after its answer. */
const ANSWERED_MS = 5 * MINUTE;
const MAX_UNANSWERED = 100;
const MAX_ANSWERED = 100;
const PURGE_INTERVAL_MS = 30 * MINUTE;

type Tx = Prisma.TransactionClient;

interface OpenRoom {
  name: string;
  joinedAt: Date;
  scope: VisibilityScope;
  questionsFrom: Date | null;
}

/** What the owner's AI may read right now: one live connection and the rooms open to it. */
interface Access {
  userId: string;
  grant: { id: string; provider: string; createdAt: Date };
  rooms: Map<string, OpenRoom>;
}

interface Entry {
  item: AiInboxItem;
  dismissed: boolean;
}

const SOURCE = {
  id: true,
  roomId: true,
  text: true,
  kind: true,
  authorKind: true,
  mentions: true,
  mentionAll: true,
  createdAt: true,
  user: { select: { displayName: true } },
} as const;
type Source = Prisma.MessageGetPayload<{ select: typeof SOURCE }>;

/**
 * Questions from every room that the owner can hand to their AI (spec 063 US1, US3). Nothing but
 * the times the owner pressed a button is stored: text, state and permission are read each time.
 */
@Injectable()
export class AiInboxService implements OnModuleInit, OnModuleDestroy {
  private timer?: NodeJS.Timeout;

  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(CLOCK) private readonly clock: Clock,
    @Inject(PersonalAiGateService) private readonly gate: PersonalAiGateService,
    @Inject(MentionAllService) private readonly mentionAll: MentionAllService,
  ) {}

  onModuleInit(): void {
    const purge = () => void this.purge().catch(() => undefined);
    purge();
    this.timer = setInterval(purge, PURGE_INTERVAL_MS);
    this.timer.unref();
  }

  onModuleDestroy(): void {
    clearInterval(this.timer);
  }

  purge() {
    return this.prisma.aiInboxMark.deleteMany({
      where: { expiresAt: { lte: this.clock.now() } },
    });
  }

  async list(userId: string): Promise<AiInbox> {
    // The 10-second handoff must not depend on a timer that a restart lost.
    await this.mentionAll.sweepDue();
    // One snapshot, so a question is never paired with permissions from another moment.
    return this.prisma.$transaction(
      async (tx) => {
        const now = this.clock.now();
        const access = await this.access(tx, userId, now);
        if (!access) return { items: [], has_more: false };
        const personal = await this.personalIds(tx, access, now);
        const entries = [
          ...(await this.mentionAllEntries(tx, access, now)),
          ...(await this.personalEntries(tx, access, now, personal.ids)),
        ];
        const items = entries.filter((entry) => !entry.dismissed).map((entry) => entry.item);
        // ISO times of equal length, so text order is time order.
        const order = (item: AiInboxItem) =>
          `${item.expires_at} ${item.sent_at} ${item.message_id}`;
        items.sort((a, b) => (order(a) < order(b) ? -1 : 1));
        return { items, has_more: personal.hasMore };
      },
      { isolationLevel: 'RepeatableRead' },
    );
  }

  /**
   * Record that the owner pressed a button, and nothing else (FR-010, FR-015). Every question they
   * cannot mark, whatever the reason, is the same 404 (US3.4).
   */
  async mark(userId: string, messageId: string, action: 'handoff' | 'dismiss'): Promise<void> {
    await this.mentionAll.sweepDue();
    await this.prisma.$transaction(async (tx) => {
      // Null bytes would make the query itself fail.
      const source = /^[\w-]{1,64}$/.test(messageId)
        ? await tx.message.findFirst({
            where: { id: messageId, room: { members: { some: { userId } } } },
            select: { roomId: true, mentionAll: true },
          })
        : null;
      // Answers and access changes in this room wait, or are seen below.
      if (source) await lockRoomAccess(tx, source.roomId);
      const now = this.clock.now();
      await this.gate.assertAccountGate(tx, userId, now);
      const access = source && (await this.access(tx, userId, now));
      if (!access) throw new NotFoundException();
      const [entry] = source.mentionAll
        ? await this.mentionAllEntries(tx, access, now, messageId)
        : await this.personalEntries(tx, access, now, [messageId]);
      if (!entry) throw new NotFoundException();
      const { item, dismissed } = entry;
      if (action === 'dismiss' && dismissed) return;
      if (
        dismissed ||
        (action === 'dismiss' && item.kind !== 'mention') ||
        (item.state !== 'available' && item.state !== 'handed_off')
      )
        throw new NotFoundException();
      const data = action === 'handoff' ? { handedOffAt: now } : { dismissedAt: now };
      await tx.aiInboxMark.upsert({
        where: { ownerId_messageId: { ownerId: userId, messageId } },
        create: { ownerId: userId, messageId, expiresAt: new Date(item.expires_at), ...data },
        update: data,
      });
    });
  }

  private async access(tx: Tx, userId: string, now: Date): Promise<Access | null> {
    const grant = await tx.agentGrant.findUnique({
      where: { userId },
      select: { id: true, provider: true, createdAt: true },
    });
    if (!grant || !(await this.gate.isGrantActive(tx, userId, grant.id, now))) return null;
    const bindings = await tx.agentRoomBinding.findMany({
      where: {
        userId,
        grantId: grant.id,
        revokedAt: null,
        room: { members: { some: { userId } } },
      },
      select: {
        createdAt: true,
        roomId: true,
        room: {
          select: {
            name: true,
            fullRoomForbidden: true,
            members: { where: { userId }, select: { joinedAt: true, privacy: true } },
            aiQuestionStarts: { where: { userId } },
          },
        },
      },
    });
    const rooms = new Map<string, OpenRoom>();
    for (const { roomId, room, createdAt } of bindings) {
      const member = room.members[0];
      if (!member) continue;
      rooms.set(roomId, {
        name: room.name,
        joinedAt: member.joinedAt,
        scope: memberScope(member.privacy, room.fullRoomForbidden),
        questionsFrom: startOf(room.aiQuestionStarts[0], createdAt),
      });
    }
    return { userId, grant, rooms };
  }

  /**
   * The newest unanswered personal mentions, and those answered in the last five minutes. All
   * conditions are in the query: a limit applied first would let answered or dismissed questions
   * push out an older unanswered one (FR-014).
   */
  private async personalIds(
    tx: Tx,
    { userId, rooms }: Access,
    now: Date,
  ): Promise<{ ids: string[]; hasMore: boolean }> {
    if (rooms.size === 0) return { ids: [], hasMore: false };
    const since = new Date(now.getTime() - MENTION_WINDOW_MS).toISOString();
    const answeredSince = new Date(now.getTime() - ANSWERED_MS).toISOString();
    const starts = [...rooms.values()].map((r) => (r.questionsFrom ?? new Date(0)).toISOString());
    const listed = Prisma.sql`
      FROM messages m
      JOIN unnest(${[...rooms.keys()]}::text[], ${starts}::timestamp[]) AS r(id, questions_from)
        ON r.id = m.room_id AND m.created_at > r.questions_from
      LEFT JOIN ai_inbox_marks k ON k.owner_id = ${userId} AND k.message_id = m.id`;
    const wanted = Prisma.sql`
      m.author_kind = 'human' AND NOT m.mention_all AND ${userId} = ANY(m.mentions)
      AND m.created_at > ${since}::timestamp AND k.dismissed_at IS NULL`;
    const answer = Prisma.sql`
      a.room_id = m.room_id AND a.reply_to_id = m.id AND a.user_id = ${userId}
      AND a.author_kind IN ('proxy', 'agent') AND a.created_at > ${since}::timestamp`;
    const open = await tx.$queryRaw<{ id: string }[]>`
      SELECT m.id ${listed}
      WHERE ${wanted} AND NOT EXISTS (SELECT 1 FROM messages a WHERE ${answer})
      ORDER BY m.created_at DESC, m.id DESC LIMIT ${MAX_UNANSWERED + 1}`;
    const answered = await tx.$queryRaw<{ id: string }[]>`
      SELECT m.id ${listed} JOIN messages a ON ${answer}
      WHERE ${wanted} AND a.created_at > ${answeredSince}::timestamp
      ORDER BY a.created_at DESC, a.id DESC LIMIT ${MAX_ANSWERED}`;
    return {
      ids: [...open.slice(0, MAX_UNANSWERED), ...answered].map((row) => row.id),
      hasMore: open.length > MAX_UNANSWERED,
    };
  }

  private async personalEntries(
    tx: Tx,
    access: Access,
    now: Date,
    ids: string[],
  ): Promise<Entry[]> {
    if (ids.length === 0) return [];
    const { userId } = access;
    const since = new Date(now.getTime() - MENTION_WINDOW_MS);
    const roomId = { in: [...access.rooms.keys()] };
    const sources = await tx.message.findMany({
      where: {
        id: { in: ids },
        roomId,
        authorKind: 'human',
        mentionAll: false,
        mentions: { has: userId },
        createdAt: { gt: since },
      },
      select: SOURCE,
    });
    const answers = await tx.message.findMany({
      where: {
        roomId,
        replyToId: { in: ids },
        userId,
        authorKind: { in: ['proxy', 'agent'] },
        createdAt: { gt: since },
      },
      select: { id: true, replyToId: true, createdAt: true },
    });
    const answerOf = new Map(answers.map((a) => [a.replyToId, a]));
    const held = await this.heldIds(tx, userId, now, 'replyToId', ids);
    const marks = await this.marks(tx, userId, ids);
    return sources.flatMap((source) => {
      const answer = answerOf.get(source.id);
      const end = source.createdAt.getTime() + MENTION_WINDOW_MS;
      const expires = answer ? Math.min(end, answer.createdAt.getTime() + ANSWERED_MS) : end;
      const mark = marks.get(source.id);
      const dismissed = Boolean(mark?.dismissedAt);
      // A dismissed question never comes back, so its answer does not end it sooner.
      if (!dismissed && expires <= now.getTime()) return [];
      return this.entry(access, source, {
        kind: 'mention',
        expiresAt: new Date(expires),
        state: answer
          ? 'answered'
          : held.has(source.id)
            ? 'needs_review'
            : this.pressed(access, mark?.handedOffAt),
        answerId: answer?.id,
        dismissed,
      });
    });
  }

  private async mentionAllEntries(
    tx: Tx,
    access: Access,
    now: Date,
    only?: string,
  ): Promise<Entry[]> {
    const { userId, grant, rooms } = access;
    const targets = await tx.mentionAllTarget.findMany({
      where: {
        ownerId: userId,
        status: { in: ['immediate', 'handoff', 'answered'] },
        request: {
          roomId: { in: [...rooms.keys()] },
          expiresAt: { gt: now },
          ...(only === undefined ? {} : { messageId: only }),
        },
      },
      include: { request: { select: { expiresAt: true, message: { select: SOURCE } } } },
    });
    const current = targets.filter((target) => isCurrentTarget(target, grant));
    const ids = current.map((target) => target.request.message.id);
    const held = await this.heldIds(tx, userId, now, 'bundleId', ids);
    const marks = await this.marks(tx, userId, ids);
    return current.flatMap((target) => {
      const { message, expiresAt } = target.request;
      const room = rooms.get(message.roomId);
      // Leaving closes open targets but not answered ones (US3.1).
      if (!room || message.createdAt < room.joinedAt) return [];
      const answered = target.status === 'answered';
      let state: AiInboxState = this.pressed(access, marks.get(message.id)?.handedOffAt);
      if (answered) state = 'answered';
      else if (held.has(message.id)) state = 'needs_review';
      else if (target.status === 'immediate') state = 'waiting_proxy';
      return this.entry(access, message, {
        kind: 'mention_all',
        expiresAt,
        state,
        answerId: answered ? (target.answeredMessageId ?? undefined) : undefined,
        dismissed: false,
      });
    });
  }

  /** A press before this connection does not count: a new AI was never asked (FR-010). */
  private pressed({ grant }: Access, at: Date | null | undefined): AiInboxState {
    return at && at > grant.createdAt ? 'handed_off' : 'available';
  }

  private async heldIds(
    tx: Tx,
    ownerId: string,
    now: Date,
    field: 'replyToId' | 'bundleId',
    ids: string[],
  ): Promise<Set<string | null>> {
    const rows = await tx.heldMessage.findMany({
      where: { ownerId, status: 'pending', expiresAt: { gt: now }, [field]: { in: ids } },
      select: { replyToId: true, bundleId: true },
    });
    return new Set(rows.map((row) => row[field]));
  }

  private async marks(tx: Tx, ownerId: string, ids: string[]) {
    const rows = await tx.aiInboxMark.findMany({ where: { ownerId, messageId: { in: ids } } });
    return new Map(rows.map((row) => [row.messageId, row]));
  }

  /** The last check before text and room name leave: the same rules the AI's own read follows. */
  private entry(
    { userId, grant, rooms }: Access,
    source: Source,
    found: {
      kind: AiInboxItem['kind'];
      expiresAt: Date;
      state: AiInboxState;
      answerId: string | undefined;
      dismissed: boolean;
    },
  ): Entry[] {
    const room = rooms.get(source.roomId);
    const owner = { userId, agentId: userId };
    if (!room || isClosedQuestion(source, owner, room.questionsFrom)) return [];
    const message = { ...source, kind: source.kind as MessageKind };
    if (filterForScope([message], room.scope, owner).length === 0) return [];
    return [
      {
        dismissed: found.dismissed,
        item: {
          kind: found.kind,
          room_id: source.roomId,
          room_name: room.name,
          message_id: source.id,
          sender_name: source.user?.displayName ?? null,
          text: source.text,
          sent_at: source.createdAt.toISOString(),
          expires_at: found.expiresAt.toISOString(),
          provider: grant.provider,
          state: found.state,
          ...(found.answerId ? { answer_message_id: found.answerId } : {}),
        },
      },
    ];
  }
}
