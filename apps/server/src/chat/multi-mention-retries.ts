import type { Prisma } from '../generated/prisma/client.js';

const RETRY_AFTER_MS = 30_000;
const RETRY_WINDOW_MS = 5 * 60_000;
const MAX_QUESTIONS = 100;

export interface MultiMention {
  socketId: string;
  roomId: string;
  userId: string;
  targets: readonly string[];
  startedAt: number;
  timer: NodeJS.Timeout;
  canStartRetry: boolean;
}

// Retain the original AI selection only while handling the sender's manual multi-mention retry.
// A stored message also mentions people, so it cannot reconstruct this list.
export interface MultiRetry {
  targets: readonly string[];
  expiresAt: number;
}

export function multiRetryFor(question: MultiMention): MultiRetry {
  return { targets: question.targets, expiresAt: question.startedAt + RETRY_WINDOW_MS };
}

export function selectedAnswer(
  roomId: string,
  replyToId: string,
  targets: readonly string[],
): Prisma.MessageWhereInput {
  return {
    roomId,
    replyToId,
    userId: { in: [...targets] },
    authorKind: { in: ['proxy', 'agent'] },
  };
}

/** Called under the room lock. The five-minute cutoff gates execution, never a running answer. */
export async function retryStillNeeded(
  tx: Prisma.TransactionClient,
  bot: { roomId: string; userId: string; replyToId?: string; callerUserId?: string },
  retry: MultiRetry,
  now: Date,
): Promise<boolean> {
  const { roomId, replyToId, userId, callerUserId } = bot;
  if (!replyToId || !callerUserId || !retry.targets.includes(userId)) return false;
  const source = await tx.message.findFirst({
    where: {
      id: replyToId,
      roomId,
      userId: callerUserId,
      authorKind: 'human',
      kind: 'chat',
      mentionAll: false,
      mentions: { has: userId },
    },
    select: { id: true },
  });
  if (!source) return false;
  const settled = await tx.message.findFirst({
    where: {
      roomId,
      OR: [selectedAnswer(roomId, replyToId, retry.targets), { guardNoticeFor: replyToId }],
    },
    select: { id: true },
  });
  if (settled) return false;
  const held = await tx.heldMessage.findFirst({
    where: {
      roomId,
      replyToId,
      ownerId: { in: [...retry.targets] },
      status: 'pending',
      expiresAt: { gt: now },
    },
    select: { id: true },
  });
  return !held;
}

/** Spec 061: a public retry choice is distinct from permission to run another proxy. */
export class MultiMentionRetries {
  private readonly questions = new Map<string, MultiMention>();
  private readonly bySocket = new Map<string, Set<string>>();

  open(
    socketId: string,
    { id, roomId, userId }: { id: string; roomId: string; userId: string },
    targets: readonly string[],
    now: Date,
  ) {
    const ids = this.bySocket.get(socketId) ?? new Set<string>();
    ids.add(id);
    this.bySocket.set(socketId, ids);
    const oldest = ids.values().next().value;
    if (ids.size > MAX_QUESTIONS && oldest) this.close(oldest);
    const question: MultiMention = {
      socketId,
      roomId,
      userId,
      targets,
      startedAt: now.getTime(),
      timer: setTimeout(() => this.close(id), RETRY_WINDOW_MS).unref(),
      canStartRetry: false,
    };
    this.questions.set(id, question);
    return question;
  }

  get(socketId: string, id: string) {
    const question = this.questions.get(id);
    return question?.socketId === socketId ? question : undefined;
  }

  /** Recheck identity and time after all asynchronous checks, then consume without yielding. */
  take(id: string, question: MultiMention, now: Date): boolean {
    if (this.questions.get(id) !== question) return false;
    const age = now.getTime() - question.startedAt;
    if (age < RETRY_AFTER_MS) return false;
    this.close(id);
    return age < RETRY_WINDOW_MS;
  }

  answered(id: string, roomId: string, ownerId: string) {
    const question = this.questions.get(id);
    if (question?.roomId === roomId && question.targets.includes(ownerId)) this.close(id);
  }

  close(id: string) {
    const question = this.questions.get(id);
    if (!question) return;
    this.questions.delete(id);
    clearTimeout(question.timer);
    const ids = this.bySocket.get(question.socketId);
    ids?.delete(id);
    if (ids?.size === 0) this.bySocket.delete(question.socketId);
  }

  disconnect(socketId: string) {
    for (const id of this.bySocket.get(socketId) ?? []) this.close(id);
  }

  leave(userId: string, roomId: string) {
    for (const [id, question] of this.questions) {
      if (question.userId === userId && question.roomId === roomId) this.close(id);
    }
  }
}
