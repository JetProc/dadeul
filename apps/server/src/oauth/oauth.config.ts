import { webOrigins } from '../env.js';

/** Access tokens live 15 minutes, refresh tokens 30 days with rotation (spec 013 D5). */
export const ACCESS_TOKEN_TTL_SECONDS = 15 * 60;
export const REFRESH_TOKEN_TTL_SECONDS = 30 * 24 * 60 * 60;
/** Authorization codes are single-use and short-lived. */
export const CODE_TTL_SECONDS = 60;
/**
 * A dynamically registered client nobody has connected is removed after this long (D2). Short, so
 * that a burst of registrations cannot hold the global cap for long.
 */
export const UNUSED_DCR_CLIENT_TTL_SECONDS = 60 * 60;
/**
 * A dynamically registered client that was ever connected is kept this long after its last use,
 * because AI apps reuse the client_id they were issued (013 FR-003a).
 */
export const CONNECTED_DCR_CLIENT_TTL_SECONDS = 90 * 24 * 60 * 60;
/** Cached CIMD documents are fetched again after this long. */
export const CIMD_CACHE_SECONDS = 60 * 60;
/** Dynamic registrations allowed per remote address per hour (D2). */
export const DCR_PER_ADDRESS_PER_HOUR = 10;
/** CIMD document fetches allowed per document host, and in total, per minute. */
export const CIMD_FETCHES_PER_HOST_PER_MINUTE = 10;
export const CIMD_FETCHES_PER_MINUTE = 60;
/** Upper bound on registered clients that have never been connected (D2). */
export const MAX_UNUSED_DCR_CLIENTS = 1000;

export class OAuthRateLimit extends Error {
  constructor(
    readonly retryAfter: number,
    readonly code: 'slow_down' | 'temporarily_unavailable',
  ) {
    super(code);
  }
}

/**
 * Public HTTPS origin of this server, e.g. `https://api.dadeul.example`. Issuer of tokens and
 * prefix of the MCP resource. Defaults to the local development address.
 */
export function publicBaseUrl(): string {
  const base = process.env.PUBLIC_BASE_URL ?? `http://localhost:${process.env.PORT ?? 3000}`;
  return base.replace(/\/+$/, '');
}

/** The protected resource (RFC 8707) an access token must name to use MCP. */
export function mcpResource(): string {
  return `${publicBaseUrl()}/mcp`;
}

/** Poppy discovery and authorization require a canonical HTTPS company origin. */
export function poppyCompanyOrigin(): URL | null {
  try {
    const configured = publicBaseUrl();
    const url = new URL(configured);
    return url.protocol === 'https:' && url.origin === configured ? url : null;
  } catch {
    return null;
  }
}

export function isPoppyCompanyHost(url: URL, header: string | undefined): boolean {
  const host = header?.toLowerCase();
  return host === url.host || (!url.port && host === `${url.host}:443`);
}

export function protectedResourceMetadataUrl(): string {
  return `${publicBaseUrl()}/.well-known/oauth-protected-resource/mcp`;
}

/** Where the web app runs, for the sign-in and consent pages. */
export function webBaseUrl(): string {
  return (process.env.WEB_BASE_URL ?? webOrigins()[0] ?? 'http://localhost:5173').replace(
    /\/+$/,
    '',
  );
}
