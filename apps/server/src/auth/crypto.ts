import { createHash, randomBytes, randomInt, timingSafeEqual } from 'node:crypto';

/** A random URL-safe secret (session tokens, handoff codes). 32 bytes by default. */
export function randomSecret(bytes = 32): string {
  return randomBytes(bytes).toString('base64url');
}

/** SHA-256 as base64url. Secrets are stored only as hashes. */
export function sha256(value: string): string {
  return createHash('sha256').update(value).digest('base64url');
}

/** A numeric one-time code, zero-padded, e.g. "042917". */
export function numericCode(digits = 6): string {
  return randomInt(0, 10 ** digits)
    .toString()
    .padStart(digits, '0');
}

/** Constant-time string comparison. */
export function safeEqual(a: string, b: string): boolean {
  const left = Buffer.from(a);
  const right = Buffer.from(b);
  return left.length === right.length && timingSafeEqual(left, right);
}

/** PKCE S256: base64url(sha256(verifier)) must equal the challenge sent earlier. */
export function verifyPkce(verifier: string, challenge: string): boolean {
  return safeEqual(sha256(verifier), challenge);
}
