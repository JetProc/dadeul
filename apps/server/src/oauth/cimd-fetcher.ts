import { lookup as dnsLookup } from 'node:dns/promises';
import { request } from 'node:https';
import type { LookupFunction } from 'node:net';
import { BlockList, isIP } from 'node:net';
import { z } from 'zod';
import { isAllowedRedirectUri, isPoppyRedirectUri } from './redirect-uris.js';
import { SIGNING_ALGORITHMS, type SigningAlgorithm } from './signed-jwt.js';

export const CIMD_MAX_BYTES = 64 * 1024;
export const CIMD_TIMEOUT_MS = 5000;

export const CIMD_FETCHER_OPTIONS = Symbol('CIMD_FETCHER_OPTIONS');

export interface CimdFetcherOptions {
  /** Ports allowed in CIMD URLs. Production: 443 only. */
  allowedPorts?: number[];
  /** Addresses exempt from the private-network block. Tests only (local HTTPS fixture). */
  allowedAddresses?: string[];
  /** Extra CA certificates to trust. Tests only. */
  ca?: string;
  /** DNS resolver. Tests map fixture host names to loopback. */
  resolve?: (host: string) => Promise<{ address: string; family: number }[]>;
  timeoutMs?: number;
  maxBytes?: number;
}

export class CimdError extends Error {
  constructor(readonly reason: string) {
    super(`CIMD rejected: ${reason}`);
    this.name = 'CimdError';
  }
}

/** The part of a client ID metadata document this server uses. */
export const ClientMetadataDocument = z.object({
  client_id: z.string(),
  client_name: z.string().min(1).max(200),
  redirect_uris: z.array(z.string()).min(1).max(20),
  token_endpoint_auth_method: z.enum(['none', 'private_key_jwt']).optional(),
  jwks_uri: z.string().optional(),
  token_endpoint_auth_signing_alg: z.string().optional(),
  logo_uri: z.string().optional(),
  client_secret: z.unknown().optional(),
  client_secret_expires_at: z.unknown().optional(),
  jwks: z.unknown().optional(),
});
export interface ClientMetadata {
  clientId: string;
  name: string;
  redirectUris: string[];
  jwksUri?: string;
  signingAlgorithm?: SigningAlgorithm;
  poppyMetadata: boolean;
}

/** IPv4 ranges that are not ordinary public unicast (RFC 6890 special-purpose and friends). */
const blockedV4 = new BlockList();
for (const [net, prefix] of [
  ['0.0.0.0', 8],
  ['10.0.0.0', 8],
  ['100.64.0.0', 10],
  ['127.0.0.0', 8],
  ['169.254.0.0', 16],
  ['172.16.0.0', 12],
  ['192.0.0.0', 24],
  ['192.0.2.0', 24],
  ['192.88.99.0', 24],
  ['192.168.0.0', 16],
  ['198.18.0.0', 15],
  ['198.51.100.0', 24],
  ['203.0.113.0', 24],
  ['224.0.0.0', 3],
] as const)
  blockedV4.addSubnet(net, prefix, 'ipv4');

/**
 * IPv6 is an allow list: only global unicast 2000::/3, minus ranges that are special-purpose or
 * embed or tunnel to another address (Teredo 2001::/32, ORCHID and other 2001:0::/23 blocks,
 * documentation 2001:db8::/32, 6to4 2002::/16, 3fff::/20). Everything else, including
 * ::a.b.c.d, ::ffff:a.b.c.d, 64:ff9b::/96, 64:ff9b:1::/48, 100::/64, ULA and link-local, is
 * outside 2000::/3 and so refused.
 */
const globalV6 = new BlockList();
globalV6.addSubnet('2000::', 3, 'ipv6');
const blockedV6 = new BlockList();
for (const [net, prefix] of [
  ['2001::', 23],
  ['2001:db8::', 32],
  ['2002::', 16],
  ['3fff::', 20],
] as const)
  blockedV6.addSubnet(net, prefix, 'ipv6');

export function isPublicAddress(address: string): boolean {
  const family = isIP(address);
  if (family === 4) return !blockedV4.check(address, 'ipv4');
  if (family === 6) {
    // Node's BlockList matches IPv4-mapped forms against IPv4 rules, so judge by the text first.
    if (address.includes('.')) return false;
    return globalV6.check(address, 'ipv6') && !blockedV6.check(address, 'ipv6');
  }
  return false;
}

/** Is `value` shaped like a CIMD client id: an HTTPS URL with a path? */
export function isCimdClientId(value: string): boolean {
  if (!isHttpsDocumentUrl(value) || new URL(value).pathname === '/') return false;
  const path = /^https:\/\/[^/?]+(\/[^?]*)/i.exec(value)?.[1];
  return path !== undefined && !/(?:^|\/)(?:\.|%2e){1,2}(?:\/|$)/i.test(path);
}

function isHttpsDocumentUrl(value: string): boolean {
  try {
    const url = new URL(value);
    const authority = /^https:\/\/([^/?]+)/i.exec(value)?.[1];
    return !!authority && !authority.includes('@') && !/[#\\\s]/.test(value) && !!url.hostname;
  } catch {
    return false;
  }
}

/**
 * Fetches client ID metadata documents (spec 013 FR-003). HTTPS only, standard port only, every
 * resolved address must be public and the connection is pinned to the checked address (no DNS
 * rebinding), redirects are not followed, the body is capped at 64 KB and the whole fetch at 5 s.
 */
export class CimdFetcher {
  private readonly allowedPorts: number[];
  private readonly allowedAddresses: Set<string>;
  private readonly timeoutMs: number;
  private readonly maxBytes: number;

  constructor(private readonly options: CimdFetcherOptions = {}) {
    this.allowedPorts = options.allowedPorts ?? [443];
    this.allowedAddresses = new Set(options.allowedAddresses ?? []);
    this.timeoutMs = options.timeoutMs ?? CIMD_TIMEOUT_MS;
    this.maxBytes = options.maxBytes ?? CIMD_MAX_BYTES;
  }

  async fetch(clientId: string): Promise<ClientMetadata> {
    if (!isCimdClientId(clientId)) throw new CimdError('not_https_url');
    const json = await this.fetchJson(clientId);
    const parsed = ClientMetadataDocument.safeParse(json);
    if (!parsed.success) throw new CimdError('invalid_metadata');
    if (parsed.data.client_id !== clientId) throw new CimdError('client_id_mismatch');
    if (!parsed.data.redirect_uris.every(isAllowedRedirectUri))
      throw new CimdError('invalid_redirect_uri');
    const { jwks_uri, token_endpoint_auth_method, token_endpoint_auth_signing_alg, logo_uri } =
      parsed.data;
    const signed = token_endpoint_auth_method === 'private_key_jwt';
    const algorithm = SIGNING_ALGORITHMS.find((alg) => alg === token_endpoint_auth_signing_alg);
    if (
      signed &&
      (!jwks_uri ||
        !isHttpsDocumentUrl(jwks_uri) ||
        new URL(jwks_uri).hostname !== new URL(clientId).hostname ||
        (token_endpoint_auth_signing_alg !== undefined && !algorithm) ||
        (algorithm === 'RS256' && new URL(jwks_uri).origin !== new URL(clientId).origin))
    )
      throw new CimdError('invalid_metadata');
    return {
      ...(signed && jwks_uri ? { jwksUri: jwks_uri } : {}),
      ...(signed && algorithm ? { signingAlgorithm: algorithm } : {}),
      clientId,
      name: parsed.data.client_name,
      redirectUris: parsed.data.redirect_uris,
      poppyMetadata:
        signed &&
        algorithm !== 'RS256' &&
        parsed.data.jwks === undefined &&
        parsed.data.client_secret === undefined &&
        parsed.data.client_secret_expires_at === undefined &&
        (logo_uri === undefined || isHttpsDocumentUrl(logo_uri)) &&
        parsed.data.redirect_uris.every((uri) => isPoppyRedirectUri(uri, clientId)),
    };
  }

  async fetchJson(clientId: string): Promise<unknown> {
    if (!isHttpsDocumentUrl(clientId)) throw new CimdError('not_https_url');
    const url = new URL(clientId);
    const port = url.port ? Number(url.port) : 443;
    if (!this.allowedPorts.includes(port)) throw new CimdError('port');
    const host = url.hostname.replace(/^\[|\]$/g, '');
    const started = performance.now();
    let timeout: NodeJS.Timeout | undefined;
    let body: string;
    try {
      const address = await Promise.race([
        this.resolveChecked(host),
        new Promise<never>((_, reject) => {
          timeout = setTimeout(() => reject(new CimdError('timeout')), this.timeoutMs);
        }),
      ]);
      const remaining = this.timeoutMs - (performance.now() - started);
      if (remaining <= 0) throw new CimdError('timeout');
      body = await this.get(url, port, address, remaining);
    } finally {
      clearTimeout(timeout);
    }
    try {
      return JSON.parse(body);
    } catch {
      throw new CimdError('not_json');
    }
  }

  private async resolveChecked(host: string): Promise<{ address: string; family: number }> {
    let addresses: { address: string; family: number }[];
    if (isIP(host)) addresses = [{ address: host, family: isIP(host) }];
    else {
      try {
        addresses = this.options.resolve
          ? await this.options.resolve(host)
          : await dnsLookup(host, { all: true, verbatim: true });
      } catch {
        throw new CimdError('dns');
      }
    }
    if (addresses.length === 0) throw new CimdError('dns');
    for (const a of addresses) {
      if (!isPublicAddress(a.address) && !this.allowedAddresses.has(a.address))
        throw new CimdError('private_address');
    }
    // biome-ignore lint/style/noNonNullAssertion: length checked above
    return addresses[0]!;
  }

  private get(
    url: URL,
    port: number,
    pinned: { address: string; family: number },
    timeoutMs: number,
  ): Promise<string> {
    const lookup: LookupFunction = (_host, options, callback) => {
      if (typeof options === 'object' && options.all)
        (callback as (e: null, a: { address: string; family: number }[]) => void)(null, [pinned]);
      else callback(null, pinned.address, pinned.family);
    };
    return new Promise((resolveBody, rejectBody) => {
      let deadline: NodeJS.Timeout | undefined;
      const resolve = (body: string) => {
        clearTimeout(deadline);
        resolveBody(body);
      };
      const reject = (error: CimdError) => {
        clearTimeout(deadline);
        rejectBody(error);
      };
      const req = request(
        {
          host: url.hostname.replace(/^\[|\]$/g, ''),
          servername: isIP(url.hostname) ? undefined : url.hostname,
          port,
          path: `${url.pathname}${url.search}`,
          method: 'GET',
          headers: { Accept: 'application/json' },
          lookup,
          ca: this.options.ca,
          timeout: timeoutMs,
          agent: false,
        },
        (res) => {
          if (res.statusCode !== 200) {
            res.resume();
            reject(new CimdError('status'));
            return;
          }
          const length = Number(res.headers['content-length'] ?? 0);
          if (length > this.maxBytes) {
            res.destroy();
            reject(new CimdError('too_large'));
            return;
          }
          const chunks: Buffer[] = [];
          let size = 0;
          res.on('data', (chunk: Buffer) => {
            size += chunk.length;
            if (size > this.maxBytes) {
              res.destroy();
              reject(new CimdError('too_large'));
              return;
            }
            chunks.push(chunk);
          });
          res.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
          res.on('error', () => reject(new CimdError('network')));
        },
      );
      deadline = setTimeout(() => {
        req.destroy();
        reject(new CimdError('timeout'));
      }, timeoutMs);
      req.on('timeout', () => {
        req.destroy();
        reject(new CimdError('timeout'));
      });
      req.on('error', () => reject(new CimdError('network')));
      req.end();
    });
  }
}
