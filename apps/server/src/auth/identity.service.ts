import { Inject, Injectable } from '@nestjs/common';
import type { Prisma } from '../generated/prisma/client.js';
import { PrismaService } from '../prisma/prisma.service.js';
import type { SocialProvider } from './social-providers.js';

@Injectable()
export class IdentityService {
  constructor(@Inject(PrismaService) private readonly prisma: PrismaService) {}

  /** Find the user linked to this identity, creating the user on first sign-in. */
  async findOrCreateUser(
    provider: SocialProvider,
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

  /** Claim an unowned identity without ever changing an existing owner. */
  async link(
    tx: Prisma.TransactionClient,
    userId: string,
    provider: SocialProvider,
    subject: string,
  ): Promise<string> {
    await tx.authIdentity.createMany({ data: { userId, provider, subject }, skipDuplicates: true });
    const identity = await tx.authIdentity.findUniqueOrThrow({
      where: { provider_subject: { provider, subject } },
    });
    return identity.userId;
  }
}
