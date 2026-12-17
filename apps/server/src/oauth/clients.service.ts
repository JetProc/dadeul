import { HttpException, HttpStatus, Inject, Injectable, Logger } from '@nestjs/common';
import { randomSecret } from '../auth/crypto.js';
import { CLOCK, type Clock } from '../common/clock.js';
import type { OAuthClient } from '../generated/prisma/client.js';
import { RateLimiter } from '../mcp/rate-limiter.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { CimdError, CimdFetcher, isCimdClientId } from './cimd-fetcher.js';
import {
  CIMD_CACHE_SECONDS,
  CIMD_FETCHES_PER_HOST_PER_MINUTE,
  CIMD_FETCHES_PER_MINUTE,
  CONNECTED_DCR_CLIENT_TTL_SECONDS,
  DCR_PER_ADDRESS_PER_HOUR,
  MAX_UNUSED_DCR_CLIENTS,
  OAuthRateLimit,
  UNUSED_DCR_CLIENT_TTL_SECONDS,
} from './oauth.config.js';
import { isAllowedRedirectUri } from './redirect-uris.js';

/** RFC 7591 error, returned as `{ error, error_description }` with status 400. */
export class RegistrationError extends HttpException {
  constructor(error: 'invalid_redirect_uri' | 'invalid_client_metadata', description: string) {
    super({ error, error_description: description }, HttpStatus.BAD_REQUEST);
  }
}

export interface DcrInput {
  client_name?: unknown;
  redirect_uris?: unknown;
  token_endpoint_auth_method?: unknown;
  grant_types?: unknown;
  response_types?: unknown;
}

/** Agent clients: CIMD documents (fetched and cached) and dynamic registrations (FR-003). */
@Injectable()
export class ClientsService {
  private readonly logger = new Logger('OAuthClients');
  private readonly registrations = new Map<string, number[]>();
  private readonly cimdPerHost: RateLimiter;
  private readonly cimdTotal: RateLimiter;

  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(CimdFetcher) private readonly cimd: CimdFetcher,
    @Inject(CLOCK) private readonly clock: Clock,
  ) {
    const now = () => this.clock.now().getTime();
    this.cimdPerHost = new RateLimiter(CIMD_FETCHES_PER_HOST_PER_MINUTE, now);
    this.cimdTotal = new RateLimiter(CIMD_FETCHES_PER_MINUTE, now);
  }

  /** RFC 7591 dynamic registration for public clients. */
  async register(input: DcrInput, remoteAddress: string): Promise<OAuthClient> {
    const uris = input.redirect_uris;
    if (!Array.isArray(uris) || uris.length === 0 || uris.length > 20)
      throw new RegistrationError('invalid_redirect_uri', 'redirect_uris is required');
    if (!uris.every((u): u is string => typeof u === 'string' && isAllowedRedirectUri(u)))
      throw new RegistrationError(
        'invalid_redirect_uri',
        'redirect_uris must be https or loopback http',
      );
    const method = input.token_endpoint_auth_method ?? 'none';
    if (method !== 'none')
      throw new RegistrationError('invalid_client_metadata', 'only public clients are supported');
    const name = input.client_name;
    if (name !== undefined && (typeof name !== 'string' || name.length === 0 || name.length > 200))
      throw new RegistrationError('invalid_client_metadata', 'client_name is invalid');
    for (const [field, allowed] of [
      ['grant_types', ['authorization_code', 'refresh_token']],
      ['response_types', ['code']],
    ] as const) {
      const value = input[field];
      if (
        value !== undefined &&
        !(Array.isArray(value) && value.every((v) => (allowed as readonly string[]).includes(v)))
      )
        throw new RegistrationError('invalid_client_metadata', `${field} is not supported`);
    }

    this.takeRegistrationSlot(remoteAddress);
    const countUnused = () =>
      this.prisma.oAuthClient.count({
        where: { kind: 'dcr', grants: { none: {} }, lastUsedAt: null },
      });
    let unused = await countUnused();
    if (unused >= MAX_UNUSED_DCR_CLIENTS) {
      // Clear stale registrations now rather than waiting for the hourly purge.
      await this.purgeUnused();
      unused = await countUnused();
    }
    if (unused >= MAX_UNUSED_DCR_CLIENTS)
      throw new HttpException({ error: 'temporarily_unavailable' }, HttpStatus.TOO_MANY_REQUESTS);

    return this.prisma.oAuthClient.create({
      data: {
        kind: 'dcr',
        clientId: `dcr_${randomSecret(18)}`,
        name: typeof name === 'string' ? name : 'Unnamed agent',
        redirectUris: uris,
      },
    });
  }

  /**
   * The client for an authorization request, or null when unknown. A CIMD URL is fetched on first
   * use and again after the cache period; a failed refetch makes the client unknown.
   */
  async resolve(clientId: string): Promise<OAuthClient | null> {
    const existing = await this.prisma.oAuthClient.findUnique({ where: { clientId } });
    if (!isCimdClientId(clientId)) {
      if (existing?.kind === 'dcr') return existing;
      this.logUnknown(clientId);
      return null;
    }
    const fresh =
      existing?.metadataFetchedAt &&
      (!existing.jwksUri || existing.poppyMetadata !== null) &&
      this.clock.now().getTime() - existing.metadataFetchedAt.getTime() < CIMD_CACHE_SECONDS * 1000;
    if (existing && fresh) return existing;
    // Limit outbound fetches so authorization requests cannot be used to hammer a host.
    const wait = this.cimdPerHost.take(new URL(clientId).host) || this.cimdTotal.take('all');
    if (wait > 0) throw new OAuthRateLimit(wait, 'slow_down');
    let metadata: Awaited<ReturnType<CimdFetcher['fetch']>>;
    try {
      metadata = await this.cimd.fetch(clientId);
    } catch (error) {
      if (error instanceof CimdError) {
        this.logUnknown(clientId, error.reason);
        throw error;
      }
      throw error;
    }
    const data = {
      name: metadata.name,
      jwksUri: metadata.jwksUri ?? null,
      signingAlgorithm: metadata.signingAlgorithm ?? null,
      poppyMetadata: metadata.poppyMetadata,
      redirectUris: metadata.redirectUris,
      metadataFetchedAt: this.clock.now(),
    };
    return this.prisma.oAuthClient.upsert({
      where: { clientId },
      create: { kind: 'cimd', clientId, ...data },
      update: data,
    });
  }

  /**
   * 013 FR-003b: why a client_id was not accepted, without secrets. DCR ids are cut to 8
   * characters; for CIMD only the host is kept, never the path or query.
   */
  logUnknown(clientId: string | undefined, cimdReason?: string): void {
    let detail: string;
    if (clientId && isCimdClientId(clientId))
      detail = `kind=cimd host=${new URL(clientId).host} reason=${cimdReason ?? 'unknown'}`;
    else if (clientId?.startsWith('dcr_')) detail = `kind=dcr id=${clientId.slice(0, 8)}`;
    else detail = clientId ? 'kind=unrecognized' : 'kind=missing';
    this.logger.warn(`invalid_client ${detail}`);
  }

  /**
   * Remove clients nobody is connected to: never-connected DCR after the unused period, DCR that
   * was connected once after the long retention (013 FR-003a), CIMD after its cache.
   */
  async purgeUnused(): Promise<void> {
    const now = this.clock.now().getTime();
    await this.prisma.oAuthClient.deleteMany({
      where: {
        grants: { none: {} },
        pendingCodes: { none: {} },
        OR: [
          {
            kind: 'dcr',
            lastUsedAt: null,
            createdAt: { lt: new Date(now - UNUSED_DCR_CLIENT_TTL_SECONDS * 1000) },
          },
          {
            kind: 'dcr',
            lastUsedAt: { lt: new Date(now - CONNECTED_DCR_CLIENT_TTL_SECONDS * 1000) },
          },
          {
            kind: 'cimd',
            metadataFetchedAt: { lt: new Date(now - CIMD_CACHE_SECONDS * 1000) },
          },
        ],
      },
    });
  }

  private takeRegistrationSlot(remoteAddress: string): void {
    const now = this.clock.now().getTime();
    const recent = (this.registrations.get(remoteAddress) ?? []).filter(
      (t) => now - t < 60 * 60 * 1000,
    );
    if (recent.length >= DCR_PER_ADDRESS_PER_HOUR)
      throw new HttpException({ error: 'slow_down' }, HttpStatus.TOO_MANY_REQUESTS);
    recent.push(now);
    this.registrations.set(remoteAddress, recent);
    if (this.registrations.size > 10_000)
      for (const [address, times] of this.registrations)
        if (times.every((t) => now - t >= 60 * 60 * 1000)) this.registrations.delete(address);
  }
}
