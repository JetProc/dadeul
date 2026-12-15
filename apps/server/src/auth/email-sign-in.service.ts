import { randomUUID } from 'node:crypto';
import {
  HttpException,
  HttpStatus,
  Inject,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service.js';
import { numericCode, safeEqual, sha256 } from './crypto.js';
import { IdentityService } from './identity.service.js';
import { MAILER, type Mailer } from './mailer.js';

export const CODE_TTL_MINUTES = 10;
export const MAX_ATTEMPTS = 5;
/** Codes one address may request per hour. */
export const MAX_CODES_PER_HOUR = 5;

const INVALID = 'Invalid or expired code';

/** Lowercase and trim, so "Me@Example.com " and "me@example.com" are one account. */
export function normalizeEmail(email: string): string {
  return email.trim().toLowerCase();
}

/**
 * Email one-time code sign-in. Signing in with a new address creates the account, so there is no
 * separate sign-up. Only a hash of each code is stored, salted with the challenge id.
 */
@Injectable()
export class EmailSignInService {
  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(IdentityService) private readonly identities: IdentityService,
    @Inject(MAILER) private readonly mailer: Mailer,
  ) {}

  async start(rawEmail: string): Promise<void> {
    const email = normalizeEmail(rawEmail);
    const code = numericCode();
    const id = randomUUID();
    await this.prisma.$transaction(async (tx) => {
      // Serialize the count and insert for this normalized address across server instances.
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${email}, 0))`;
      const now = Date.now();
      const recent = await tx.emailChallenge.count({
        where: { email, createdAt: { gt: new Date(now - 60 * 60 * 1000) } },
      });
      if (recent >= MAX_CODES_PER_HOUR) {
        throw new HttpException(
          'Too many codes requested; try again later',
          HttpStatus.TOO_MANY_REQUESTS,
        );
      }
      await tx.emailChallenge.create({
        data: {
          id,
          email,
          createdAt: new Date(now),
          codeHash: hashCode(id, code),
          expiresAt: new Date(now + CODE_TTL_MINUTES * 60 * 1000),
        },
      });
    });
    await this.mailer.sendSignInCode({ to: email, code, expiresInMinutes: CODE_TTL_MINUTES });
  }

  /** Check the latest code for this address. Returns the user id on success. */
  async verify(rawEmail: string, code: string): Promise<{ userId: string; created: boolean }> {
    const email = normalizeEmail(rawEmail);
    const challenge = await this.prisma.emailChallenge.findFirst({
      where: { email },
      orderBy: { createdAt: 'desc' },
    });
    if (
      !challenge ||
      challenge.consumedAt ||
      challenge.expiresAt <= new Date() ||
      challenge.attempts >= MAX_ATTEMPTS
    ) {
      throw new UnauthorizedException(INVALID);
    }
    if (!safeEqual(hashCode(challenge.id, code), challenge.codeHash)) {
      await this.prisma.emailChallenge.update({
        where: { id: challenge.id },
        data: { attempts: { increment: 1 } },
      });
      throw new UnauthorizedException(INVALID);
    }
    // Consume atomically so a code works once even under concurrent requests.
    const consumed = await this.prisma.emailChallenge.updateMany({
      where: { id: challenge.id, consumedAt: null, attempts: { lt: MAX_ATTEMPTS } },
      data: { consumedAt: new Date() },
    });
    if (consumed.count !== 1) throw new UnauthorizedException(INVALID);
    return this.identities.findOrCreateUser('email', email);
  }
}

function hashCode(challengeId: string, code: string): string {
  return sha256(`${challengeId}:${code}`);
}
