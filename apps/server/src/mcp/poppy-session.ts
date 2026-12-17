import { Inject, Injectable } from '@nestjs/common';
import { z } from 'zod';
import { safeEqual, sha256 } from '../auth/crypto.js';
import { CLOCK, type Clock } from '../common/clock.js';
import { CimdFetcher, isCimdClientId } from '../oauth/cimd-fetcher.js';
import {
  CIMD_FETCHES_PER_HOST_PER_MINUTE,
  CIMD_FETCHES_PER_MINUTE,
  isPoppyCompanyHost,
  mcpResource,
  poppyCompanyOrigin,
} from '../oauth/oauth.config.js';
import { decodeJwt, ecPublicKey, verifyJwt, verifyWithJwks } from '../oauth/signed-jwt.js';
import { RateLimiter } from './rate-limiter.js';

const PROOF_WINDOW_SECONDS = 60;
const CLOCK_SKEW_SECONDS = 5;
const KEY_CACHE_MS = 60_000;
const sessionClaims = z.object({
  iss: z.string(),
  aud: z.string(),
  sub: z.string().min(1),
  sid: z.string().regex(/^[A-Za-z0-9_-]{1,256}$/),
  htm: z.string(),
  htu: z.string(),
  iat: z.number().int(),
  jti: z.string().min(1),
  ath: z.string().optional(),
  agent_id: z.string().min(1).optional(),
});
const delegationClaims = z.object({
  iss: z.string(),
  iat: z.number().int(),
  exp: z.number().int(),
  jti: z.string().min(1),
  cnf: z.object({ jwk: ecPublicKey }),
  sub: z.never().optional(),
  aud: z.never().optional(),
  sid: z.never().optional(),
  agent_id: z.never().optional(),
});
type SessionIdentity = { clientId: string; sid: string; subject: string };
type SessionCheck =
  | { identity: SessionIdentity }
  | { error: 'invalid_session' | 'version_unsupported' }
  | { retryAfter: number };

/** Verify the Session proof independently of MCP's transport and OAuth authorization. */
@Injectable()
export class PoppySessionVerifier {
  private readonly cachedKeys = new Map<string, { until: number; keys: Promise<unknown> }>();
  private readonly perHost: RateLimiter;
  private readonly total: RateLimiter;

  constructor(
    @Inject(CimdFetcher) private readonly cimd: CimdFetcher,
    @Inject(CLOCK) private readonly clock: Clock,
  ) {
    const now = () => this.clock.now().getTime();
    this.perHost = new RateLimiter(CIMD_FETCHES_PER_HOST_PER_MINUTE, now);
    this.total = new RateLimiter(CIMD_FETCHES_PER_MINUTE, now);
  }

  async verify(input: {
    session: string | string[];
    version: string | string[] | undefined;
    method: string;
    host: string | undefined;
    path: string;
    token: string | undefined;
  }): Promise<SessionCheck> {
    if (typeof input.version !== 'string' || !/^1\.(0|[1-9][0-9]*)$/.test(input.version))
      return { error: 'version_unsupported' };

    const invalid = { error: 'invalid_session' } as const;
    const company = poppyCompanyOrigin();
    if (
      typeof input.session !== 'string' ||
      !company ||
      !isPoppyCompanyHost(company, input.host) ||
      input.path !== new URL(mcpResource()).pathname
    )
      return invalid;
    try {
      const proof = decodeJwt(input.session, 12_288);
      const claims = sessionClaims.parse(proof.claims);
      const delegation = decodeJwt(proof.header.poppy_dlg ?? '', 8192);
      const { iss, iat, exp, cnf } = delegationClaims.parse(delegation.claims);
      const audience = company.origin;
      const proofsAreCurrent = () => {
        const now = Math.floor(this.clock.now().getTime() / 1000);
        return (
          exp > now &&
          iat <= now + CLOCK_SKEW_SECONDS &&
          claims.iat >= now - PROOF_WINDOW_SECONDS &&
          claims.iat <= now + CLOCK_SKEW_SECONDS
        );
      };
      const tokenHash = input.token ? sha256(input.token) : undefined;
      if (
        proof.header.typ !== 'poppy-session+jwt' ||
        proof.header.alg !== 'ES256' ||
        delegation.header.typ !== 'poppy-delegation+jwt' ||
        delegation.header.alg === 'RS256' ||
        delegation.header.kid === undefined ||
        delegation.header.poppy_dlg !== undefined ||
        iss !== claims.iss ||
        !isCimdClientId(iss) ||
        claims.aud !== audience ||
        claims.htm !== input.method ||
        normalizeProofUrl(claims.htu) !== normalizeProofUrl(audience + input.path) ||
        !proofsAreCurrent() ||
        exp <= iat ||
        exp - iat > 24 * 60 * 60 ||
        claims.iat < iat ||
        claims.iat >= exp ||
        (tokenHash === undefined
          ? claims.ath !== undefined
          : !safeEqual(claims.ath ?? '', tokenHash))
      )
        return invalid;

      const loaded = this.loadKeys(iss);
      if ('retryAfter' in loaded) return loaded;
      const jwks = await loaded.keys;
      if (!proofsAreCurrent() || !verifyWithJwks(delegation, jwks)) return invalid;
      const { crv, kty, x, y } = cnf.jwk;
      if (proof.header.kid !== sha256(JSON.stringify({ crv, kty, x, y }))) return invalid;
      if (!verifyJwt(proof, cnf.jwk)) return invalid;
      return { identity: { clientId: iss, sid: claims.sid, subject: claims.sub } };
    } catch {
      return invalid;
    }
  }

  private loadKeys(clientId: string): { retryAfter: number } | { keys: Promise<unknown> } {
    const now = this.clock.now().getTime();
    const cached = this.cachedKeys.get(clientId);
    if (cached && cached.until > now) return cached;
    const retryAfter = this.total.take('all') || this.perHost.take(new URL(clientId).host);
    if (retryAfter) return { retryAfter };
    for (const [id, entry] of this.cachedKeys) {
      if (entry.until <= now) this.cachedKeys.delete(id);
    }
    // Cache and coalesce both safe outbound fetches. A failed lookup is retried within the limits.
    const keys = this.cimd.fetch(clientId).then((metadata) => {
      if (!metadata.poppyMetadata || !metadata.jwksUri) throw new Error('invalid_metadata');
      return this.cimd.fetchJson(metadata.jwksUri);
    });
    this.cachedKeys.set(clientId, { keys, until: now + KEY_CACHE_MS });
    void keys.catch(() => {
      if (this.cachedKeys.get(clientId)?.keys === keys) this.cachedKeys.delete(clientId);
    });
    return { keys };
  }
}

/** Apply the RFC 9449 URI comparison normalization to a URL without query or fragment. */
function normalizeProofUrl(value: string): string {
  if (!/^https:\/\//i.test(value) || /[?#\\\s]/.test(value)) throw new Error('invalid_htu');
  const url = new URL(value);
  if (url.username || url.password) throw new Error('invalid_htu');
  const path = url.pathname.replace(/%([\da-f]{2})/gi, (_, hex: string) => {
    const character = String.fromCharCode(Number.parseInt(hex, 16));
    return /^[A-Za-z0-9._~-]$/.test(character) ? character : `%${hex.toUpperCase()}`;
  });
  return url.origin + path;
}
