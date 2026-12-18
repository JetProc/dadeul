import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { randomSecret, sha256 } from '../auth/crypto.js';

let ephemeralSecret: string | undefined;

function configuredSecret(): string {
  if (!ephemeralSecret) ephemeralSecret = randomSecret(48);
  return (
    process.env.JOIN_SIGNING_SECRET?.trim() ||
    process.env.LINK_SIGNING_SECRET?.trim() ||
    // Ephemeral per-process secret when no environment key is configured. Tokens never outlive
    // the process in local development and deployments set a stable key.
    ephemeralSecret
  );
}

function secretList(): { kid: string; secret: string }[] {
  const current = configuredSecret();
  const kid = process.env.JOIN_SIGNING_KID?.trim() || 'v1';
  const previous = process.env.JOIN_SIGNING_SECRET_PREVIOUS?.trim();
  return [
    { kid, secret: current },
    ...(previous ? [{ kid: `${kid}-prev`, secret: previous }] : []),
  ];
}

export function hmac256(key: string, value: string): string {
  return createHmac('sha256', key).update(value).digest('base64url');
}

export function safeEqualString(a: string, b: string): boolean {
  const left = Buffer.from(a);
  const right = Buffer.from(b);
  return left.length === right.length && timingSafeEqual(left, right);
}

/**
 * The 4-digit comparison code derived from the server key and a stored per-link/request nonce
 * (spec 035). `branch` is `a` for the full request and `b` for the read-only link code.
 */
export function deriveJoinCode(branch: 'a' | 'b', linkId: string, nonce: string): string {
  const digest = createHmac('sha256', configuredSecret())
    .update(`${branch}:${linkId}:${nonce}`)
    .digest();
  return (digest.readUInt32BE(0) % 10000).toString().padStart(4, '0');
}

export function newJoinNonce(): string {
  return randomBytes(24).toString('base64url');
}

export function csrfTokenFor(sessionToken: string): string {
  return hmac256(configuredSecret(), `csrf:${sessionToken}`);
}

export interface ReplyRefPayload {
  ver: 1;
  kid: string;
  linkId: string;
  ownerId: string;
  roomId: string;
  approvalVersion: number;
  exp: number;
}

export function createReplyRef(input: Omit<ReplyRefPayload, 'ver' | 'kid'>): string {
  const { kid, secret } = secretList()[0] as { kid: string; secret: string };
  const payload: ReplyRefPayload = { ver: 1, kid, ...input };
  const body = Buffer.from(JSON.stringify(payload)).toString('base64url');
  return `${body}.${hmac256(secret, body)}`;
}

export function verifyReplyRef(raw: string): ReplyRefPayload | null {
  if (!raw || raw.length > 1024) return null;
  const [body, signature, extra] = raw.split('.');
  if (!body || !signature || extra !== undefined) return null;
  for (const key of secretList()) {
    if (!safeEqualString(hmac256(key.secret, body), signature)) continue;
    try {
      const parsed = JSON.parse(Buffer.from(body, 'base64url').toString('utf8')) as unknown;
      if (!parsed || typeof parsed !== 'object') return null;
      const p = parsed as Partial<ReplyRefPayload>;
      if (
        p.ver !== 1 ||
        p.kid !== key.kid ||
        typeof p.linkId !== 'string' ||
        typeof p.ownerId !== 'string' ||
        typeof p.roomId !== 'string' ||
        typeof p.approvalVersion !== 'number' ||
        typeof p.exp !== 'number'
      )
        return null;
      return p as ReplyRefPayload;
    } catch {
      return null;
    }
  }
  return null;
}

export function replyRefHash(replyRef: string): string {
  return sha256(replyRef);
}

/** Official link origin: https://dadeul.app unless explicitly configured safely. */
export function officialJoinOrigin(): string {
  const raw = process.env.JOIN_BASE_URL?.trim();
  if (!raw) return 'https://dadeul.app';
  try {
    const url = new URL(raw);
    if (
      url.protocol !== 'https:' ||
      url.hostname !== 'dadeul.app' ||
      url.username ||
      url.password ||
      (url.port && url.port !== '443') ||
      url.pathname !== '/' ||
      url.search ||
      url.hash
    )
      return 'https://dadeul.app';
    return 'https://dadeul.app';
  } catch {
    return 'https://dadeul.app';
  }
}

export function joinLink(token: string): string {
  return `${officialJoinOrigin()}/join?token=${encodeURIComponent(token)}`;
}

export function summaryLink(pass: string): string {
  return `${officialJoinOrigin()}/join/summary?pass=${encodeURIComponent(pass)}`;
}

export function replyUrl(replyRef: string): string {
  return `${officialJoinOrigin()}/r/${replyRef}`;
}
