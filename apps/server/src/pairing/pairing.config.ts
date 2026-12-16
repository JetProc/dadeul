import { randomBytes } from 'node:crypto';
import { AssistantChoice } from '@dadeul/room-protocol';
import { publicBaseUrl } from '../oauth/oauth.config.js';

/** Spec 023 FR-010: a one-time code is good for 5 minutes. */
export const PAIRING_CODE_TTL_SECONDS = 5 * 60;
/** FR-013: access tokens live an hour; refresh tokens 30 days after their last use. */
export const PAIRING_ACCESS_TTL_SECONDS = 60 * 60;
export const PAIRING_REFRESH_TTL_SECONDS = 30 * 24 * 60 * 60;
/** FR-010: codes a user may create per minute. */
export const PAIRING_CODES_PER_MINUTE = 5;
/** FR-011: failed exchanges for one code before it is dropped. */
export const PAIRING_CODE_MAX_FAILURES = 5;
/** FR-011: failed exchanges from one address per minute, then a 15-minute lock. */
export const PAIRING_FAILURES_PER_ADDRESS_PER_MINUTE = 10;
export const PAIRING_ADDRESS_LOCK_SECONDS = 15 * 60;
/** Used or expired codes are deleted within this long (spec 023, key entities). */
export const PAIRING_CODE_RETENTION_SECONDS = 24 * 60 * 60;

/** Every choice on the "내 AI 연결" screen, in order (FR-001). Claude connects with its own button. */
export const ASSISTANT_CHOICES = Object.values(AssistantChoice);
export type { PairingProvider } from '@dadeul/room-protocol';

/**
 * 32 letters and digits without 0, O, 1 and I, so a code read aloud or copied by hand stays
 * unambiguous. Eight of them carry 40 bits (FR-010).
 */
export const CODE_ALPHABET = '23456789ABCDEFGHJKLMNPQRSTUVWXYZ';
export const CODE_PATTERN = /^DDL-[2-9A-HJ-NP-Z]{4}-[2-9A-HJ-NP-Z]{4}$/;

/** A fresh code such as `DDL-7Q4K-M2XP`. */
export function newPairingCode(): string {
  const bytes = randomBytes(8);
  const chars = [...bytes].map((b) => CODE_ALPHABET[b & 31]);
  return `DDL-${chars.slice(0, 4).join('')}-${chars.slice(4).join('')}`;
}

/** What the assistant sent, upper-cased and without spaces, or null when it cannot be a code. */
export function normalizePairingCode(raw: unknown): string | null {
  if (typeof raw !== 'string' || raw.length > 64) return null;
  const code = raw.replace(/\s+/g, '').toUpperCase();
  return CODE_PATTERN.test(code) ? code : null;
}

/**
 * Where the install document is served (FR-017). `CONNECT_DOC_URL` overrides it for a deployment
 * whose web origin differs; the default follows the public origin of this server.
 */
export function connectDocUrl(): string {
  return process.env.CONNECT_DOC_URL?.trim() || `${publicBaseUrl()}/connect.md`;
}

/** Base of the REST tool endpoints (FR-015). */
export function agentApiBaseUrl(): string {
  return `${publicBaseUrl()}/agent`;
}
