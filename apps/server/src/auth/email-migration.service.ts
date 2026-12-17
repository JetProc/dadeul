import { randomUUID } from 'node:crypto';
import {
  HttpException,
  HttpStatus,
  Inject,
  Injectable,
  NotFoundException,
  UnauthorizedException,
} from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service.js';
import { numericCode, randomSecret, safeEqual, sha256 } from './crypto.js';
import { MAILER, type Mailer } from './mailer.js';

export const CODE_TTL_MINUTES = 10;
export const MAX_ATTEMPTS = 5;
export const MAX_CODES_PER_HOUR = 5;
const THIRTY_DAYS_MS = 30 * 24 * 60 * 60 * 1000;
const INVALID = 'Invalid or expired code';

export function normalizeEmail(email: string): string {
  return email.trim().toLowerCase();
}

/** Both operator dates must be explicit, with a timezone. Public launch caps the 30-day window. */
export function migrationDeadline(now = new Date()): Date | null {
  const timestamp = (value = '') =>
    /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?(?:Z|[+-]\d{2}:\d{2})$/.test(value)
      ? Date.parse(value)
      : NaN;
  const start = timestamp(process.env.EMAIL_MIGRATION_START_AT);
  const end = Math.min(start + THIRTY_DAYS_MS, timestamp(process.env.PUBLIC_LAUNCH_AT));
  return start <= now.getTime() && now.getTime() < end ? new Date(end) : null;
}

function activeDeadline(now = new Date()): Date {
  const deadline = migrationDeadline(now);
  if (!deadline) throw new NotFoundException();
  return deadline;
}

@Injectable()
export class EmailMigrationService {
  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(MAILER) private readonly mailer: Mailer,
  ) {}

  async start(rawEmail: string, browser: string): Promise<void> {
    activeDeadline();
    const email = normalizeEmail(rawEmail);
    const code = numericCode();
    const id = randomUUID();
    const identity = await this.prisma.$transaction(async (tx) => {
      // Serialize the count and insert for this normalized address across server instances.
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${email}, 0))`;
      const now = new Date();
      const end = activeDeadline(now);
      const recent = await tx.emailChallenge.count({
        where: { email, createdAt: { gt: new Date(now.getTime() - 60 * 60 * 1000) } },
      });
      if (recent >= MAX_CODES_PER_HOUR) {
        throw new HttpException(
          'Too many codes requested; try again later',
          HttpStatus.TOO_MANY_REQUESTS,
        );
      }
      const existing = await tx.authIdentity.findUnique({
        where: { provider_subject: { provider: 'email', subject: email } },
      });
      await tx.emailChallenge.create({
        data: {
          id,
          email,
          browserHash: sha256(browser),
          createdAt: now,
          codeHash: hashCode(id, code),
          expiresAt: new Date(Math.min(end.getTime(), now.getTime() + CODE_TTL_MINUTES * 60_000)),
        },
      });
      return existing;
    });
    // The HTTP response never depends on the delivery result or how long SMTP takes.
    if (identity && migrationDeadline()) {
      void this.mailer
        .sendMigrationCode({ to: email, code, expiresInMinutes: CODE_TTL_MINUTES })
        .catch(() => {});
    }
  }

  async verify(rawEmail: string, code: string, browser: string | undefined): Promise<string> {
    activeDeadline();
    if (!browser) throw new UnauthorizedException(INVALID);
    const email = normalizeEmail(rawEmail);
    const challenge = await this.prisma.emailChallenge.findFirst({
      where: { email, browserHash: sha256(browser) },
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
      await this.prisma.emailChallenge.updateMany({
        where: { id: challenge.id, consumedAt: null, attempts: { lt: MAX_ATTEMPTS } },
        data: { attempts: { increment: 1 } },
      });
      throw new UnauthorizedException(INVALID);
    }
    const proof = randomSecret();
    await this.prisma.$transaction(async (tx) => {
      const identity = await tx.authIdentity.findUnique({
        where: { provider_subject: { provider: 'email', subject: email } },
      });
      if (!identity) throw new UnauthorizedException(INVALID);
      const now = new Date();
      const end = activeDeadline(now);
      const consumed = await tx.emailChallenge.updateMany({
        where: {
          id: challenge.id,
          expiresAt: { gt: now },
          consumedAt: null,
          attempts: { lt: MAX_ATTEMPTS },
        },
        data: { consumedAt: now },
      });
      if (consumed.count !== 1) throw new UnauthorizedException(INVALID);
      await tx.accountMigrationProof.deleteMany({ where: { expiresAt: { lte: now } } });
      await tx.accountMigrationProof.create({
        data: {
          proofHash: sha256(proof),
          userId: identity.userId,
          expiresAt: new Date(Math.min(end.getTime(), now.getTime() + CODE_TTL_MINUTES * 60_000)),
        },
      });
    });
    return proof;
  }
}

function hashCode(challengeId: string, code: string): string {
  return sha256(`${challengeId}:${code}`);
}
