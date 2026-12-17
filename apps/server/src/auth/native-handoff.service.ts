import { Inject, Injectable, UnauthorizedException } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service.js';
import { randomSecret, sha256, verifyPkce } from './crypto.js';

export const HANDOFF_TTL_SECONDS = 120;

/**
 * Moves a sign-in that finished in the system browser into the native shell.
 *
 * 1. The shell makes a random `codeVerifier` and opens the sign-in page in the browser
 *    (`auth.openBrowser`) with `codeChallenge = base64url(sha256(codeVerifier))`.
 * 2. Once signed in, the page calls `create` and redirects to `dadeul://auth?code=...`.
 * 3. The shell sends `code` and `codeVerifier` to `exchange` and gets a bearer session.
 *
 * The verifier never leaves the shell, so an app that intercepts the deep link cannot use the code.
 */
@Injectable()
export class NativeHandoffService {
  constructor(@Inject(PrismaService) private readonly prisma: PrismaService) {}

  async create(userId: string, codeChallenge: string): Promise<string> {
    const code = randomSecret();
    await this.prisma.nativeHandoff.create({
      data: {
        userId,
        codeHash: sha256(code),
        codeChallenge,
        expiresAt: new Date(Date.now() + HANDOFF_TTL_SECONDS * 1000),
      },
    });
    return code;
  }

  /** Returns the user id if the code is valid, unused, unexpired and matches the verifier. */
  async exchange(code: string, codeVerifier: string): Promise<string> {
    const handoff = await this.prisma.nativeHandoff.findUnique({
      where: { codeHash: sha256(code) },
    });
    if (
      !handoff ||
      handoff.consumedAt ||
      handoff.expiresAt <= new Date() ||
      !verifyPkce(codeVerifier, handoff.codeChallenge)
    ) {
      throw new UnauthorizedException('Invalid or expired handoff code');
    }
    const consumed = await this.prisma.nativeHandoff.updateMany({
      where: { id: handoff.id, consumedAt: null, expiresAt: { gt: new Date() } },
      data: { consumedAt: new Date() },
    });
    if (consumed.count !== 1) throw new UnauthorizedException('Invalid or expired handoff code');
    return handoff.userId;
  }
}
