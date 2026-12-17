import { ForbiddenException, Inject, Injectable, UnauthorizedException } from '@nestjs/common';
import type { SocialAuthFlow } from '../generated/prisma/client.js';
import { PrismaService } from '../prisma/prisma.service.js';
import type { AuthUser } from './auth.types.js';
import { randomSecret, safeEqual, sha256 } from './crypto.js';
import { migrationDeadline } from './email-migration.service.js';
import { IdentityService } from './identity.service.js';
import { authorizationUrl, exchangeSubject, type SocialProvider } from './social-providers.js';

export const SOCIAL_FLOW_SECONDS = 600;
export const MIGRATION_PROOF_COOKIE = 'dadeul_migration_proof';

type Purpose =
  | { purpose: 'login'; challenge?: string | undefined }
  | { purpose: 'link'; actor: AuthUser }
  | { purpose: 'migrate'; proof: string; challenge?: string | undefined };

@Injectable()
export class SocialAuthService {
  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(IdentityService) private readonly identities: IdentityService,
  ) {}

  async start(provider: SocialProvider, origin: string, nextPath: string, intent: Purpose) {
    const state = randomSecret();
    const browser = randomSecret();
    const nonce = sha256(`nonce:${browser}`);
    const verifier = sha256(`pkce:${browser}`);
    const now = new Date();
    const expiresAt = new Date(now.getTime() + SOCIAL_FLOW_SECONDS * 1000);
    const url = authorizationUrl(provider, state, nonce, sha256(verifier));
    const proofHash = intent.purpose === 'migrate' ? sha256(intent.proof) : null;
    const actor = intent.purpose === 'link' ? intent.actor : null;
    if (proofHash) {
      const deadline = migrationDeadline(now);
      const proof = await this.prisma.accountMigrationProof.findUnique({ where: { proofHash } });
      if (!deadline || !proof || proof.expiresAt <= now) throw new UnauthorizedException();
    }
    await this.prisma.$transaction([
      this.prisma.socialAuthFlow.deleteMany({ where: { expiresAt: { lte: now } } }),
      this.prisma.socialAuthFlow.create({
        data: {
          stateHash: sha256(state),
          browserHash: sha256(browser),
          provider,
          purpose: intent.purpose,
          origin,
          nextPath,
          expiresAt,
          proofHash,
          userId: actor?.userId ?? null,
          sessionId: actor?.sessionId ?? null,
          challenge: intent.purpose !== 'link' ? (intent.challenge ?? null) : null,
        },
      }),
    ]);
    return { url, state, browser };
  }

  async consume(
    provider: SocialProvider,
    state: string,
    browser: string,
  ): Promise<SocialAuthFlow | null> {
    const now = new Date();
    const where = {
      stateHash: sha256(state),
      provider,
      browserHash: sha256(browser),
      expiresAt: { gt: now },
    };
    const flow = await this.prisma.socialAuthFlow.findFirst({ where });
    if (!flow) return null;
    const removed = await this.prisma.socialAuthFlow.deleteMany({
      where: { ...where, expiresAt: { gt: new Date() } },
    });
    return removed.count === 1 ? flow : null;
  }

  async finish(
    flow: SocialAuthFlow,
    provider: SocialProvider,
    code: string,
    browser: string,
    actor: AuthUser | null,
    proof: string | undefined,
  ): Promise<string> {
    if (
      flow.purpose === 'link' &&
      (actor?.sessionId !== flow.sessionId || actor?.userId !== flow.userId)
    )
      throw new UnauthorizedException();
    if (
      flow.purpose === 'migrate' &&
      (!proof ||
        !flow.proofHash ||
        !safeEqual(sha256(proof), flow.proofHash) ||
        !migrationDeadline())
    )
      throw new UnauthorizedException();

    const subject = await exchangeSubject(
      provider,
      code,
      sha256(`nonce:${browser}`),
      sha256(`pkce:${browser}`),
    );
    if (flow.expiresAt <= new Date()) throw new UnauthorizedException();
    if (flow.purpose === 'login')
      return (await this.identities.findOrCreateUser(provider, subject)).userId;

    return this.prisma.$transaction(async (tx) => {
      let userId: string;
      let authorizationExpiresAt: Date;
      if (flow.purpose === 'link' && actor) {
        // Serialize the write with session revocation, and recheck after the remote exchange.
        const [session] = await tx.$queryRaw<{ user_id: string; expires_at: Date }[]>`
          SELECT user_id, expires_at FROM sessions WHERE id = ${actor.sessionId} FOR UPDATE
        `;
        if (!session || session.user_id !== actor.userId || session.expires_at <= new Date())
          throw new UnauthorizedException();
        userId = actor.userId;
        authorizationExpiresAt = session.expires_at;
      } else if (flow.purpose === 'migrate' && flow.proofHash && migrationDeadline()) {
        const proof = await tx.accountMigrationProof.findUnique({
          where: { proofHash: flow.proofHash },
        });
        const consumed = await tx.accountMigrationProof.deleteMany({
          where: { proofHash: flow.proofHash, expiresAt: { gt: new Date() } },
        });
        if (!proof || consumed.count !== 1) throw new UnauthorizedException();
        userId = proof.userId;
        authorizationExpiresAt = proof.expiresAt;
      } else {
        throw new UnauthorizedException();
      }
      const owner = await this.identities.link(tx, userId, provider, subject);
      if (owner !== userId) throw new ForbiddenException();
      const now = new Date();
      if (
        flow.expiresAt <= now ||
        authorizationExpiresAt <= now ||
        (flow.purpose === 'migrate' && !migrationDeadline(now))
      )
        throw new UnauthorizedException();
      return userId;
    });
  }
}
