import { Inject, Injectable } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service.js';

/**
 * Sign-in providers ("email" today, OAuth providers such as Kakao later) all end here: they prove
 * that the caller owns `subject` at `provider`, and this finds or creates the matching user.
 */
export type IdentityProvider = 'email';

@Injectable()
export class IdentityService {
  constructor(@Inject(PrismaService) private readonly prisma: PrismaService) {}

  /** Find the user linked to this identity, creating the user on first sign-in. */
  async findOrCreateUser(
    provider: IdentityProvider,
    subject: string,
  ): Promise<{ userId: string; created: boolean }> {
    const existing = await this.prisma.authIdentity.findUnique({
      where: { provider_subject: { provider, subject } },
    });
    if (existing) return { userId: existing.userId, created: false };
    try {
      const user = await this.prisma.user.create({
        data: { identities: { create: { provider, subject } } },
      });
      return { userId: user.id, created: true };
    } catch (error) {
      // Two first sign-ins raced; the other one created the identity.
      const raced = await this.prisma.authIdentity.findUnique({
        where: { provider_subject: { provider, subject } },
      });
      if (raced) return { userId: raced.userId, created: false };
      throw error;
    }
  }
}
