import { Inject, Injectable } from '@nestjs/common';
import type { DirectoryReviewPortal } from '../generated/prisma/client.js';
import { PrismaService } from '../prisma/prisma.service.js';
import type { ResolvedSession } from './auth.types.js';
import { randomSecret, sha256 } from './crypto.js';

export const SESSION_TTL_SECONDS = 30 * 24 * 60 * 60;

type RevokedListener = (sessionId: string) => void;

/**
 * Opaque, revocable sessions. The client keeps a random token (HttpOnly cookie on the web,
 * secure storage in the native shell); the database keeps only its SHA-256 hash.
 */
@Injectable()
export class SessionService {
  private readonly revokedListeners = new Set<RevokedListener>();

  constructor(@Inject(PrismaService) private readonly prisma: PrismaService) {}

  /** Start a session and return the raw token. It is not recoverable afterwards. */
  async create(
    userId: string,
    reviewPortal?: DirectoryReviewPortal,
  ): Promise<{ token: string; sessionId: string; expiresAt: Date }> {
    const token = randomSecret();
    const expiresAt = new Date(Date.now() + SESSION_TTL_SECONDS * 1000);
    const session = await this.prisma.session.create({
      data: { userId, tokenHash: sha256(token), expiresAt, reviewPortal },
    });
    return { token, sessionId: session.id, expiresAt };
  }

  /** Resolve a raw token to its user, or null if unknown or expired. */
  async resolve(token: string | undefined): Promise<ResolvedSession | null> {
    if (!token || token.length > 256) return null;
    const session = await this.prisma.session.findUnique({ where: { tokenHash: sha256(token) } });
    if (!session || session.expiresAt <= new Date()) return null;
    return {
      userId: session.userId,
      sessionId: session.id,
      expiresAt: session.expiresAt,
      ...(session.reviewPortal ? { reviewPortal: session.reviewPortal } : {}),
    };
  }

  async revoke(sessionId: string): Promise<void> {
    await this.prisma.session.deleteMany({ where: { id: sessionId } });
    for (const listener of this.revokedListeners) listener(sessionId);
  }

  /** Called after a session is revoked, e.g. so the chat gateway can drop its sockets. */
  onRevoked(listener: RevokedListener): () => void {
    this.revokedListeners.add(listener);
    return () => this.revokedListeners.delete(listener);
  }
}
