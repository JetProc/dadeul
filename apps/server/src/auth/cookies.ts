export const SESSION_COOKIE = 'dadeul_session';
export const CSRF_COOKIE = 'dadeul_csrf';

/** Read one cookie from a raw `Cookie` header. */
export function readCookie(header: string | undefined, name: string): string | undefined {
  if (!header) return undefined;
  for (const part of header.split(';')) {
    const eq = part.indexOf('=');
    if (eq === -1) continue;
    if (part.slice(0, eq).trim() === name) {
      try {
        return decodeURIComponent(part.slice(eq + 1).trim());
      } catch {
        return undefined;
      }
    }
  }
  return undefined;
}

/** `Set-Cookie` value for the session cookie. `maxAgeSeconds: 0` clears it. */
export function sessionCookie(value: string, maxAgeSeconds: number): string {
  return authCookie(SESSION_COOKIE, value, maxAgeSeconds);
}

export function authCookie(name: string, value: string, maxAgeSeconds: number): string {
  const attrs = [
    `${name}=${encodeURIComponent(value)}`,
    'Path=/',
    `Max-Age=${maxAgeSeconds}`,
    'HttpOnly',
    'SameSite=Lax',
  ];
  if (process.env.NODE_ENV === 'production') attrs.push('Secure');
  return attrs.join('; ');
}

/** Readable double-submit CSRF cookie; pairs with the HMAC bound to the session token. */
export function csrfCookie(value: string, maxAgeSeconds: number): string {
  const attrs = [
    `${CSRF_COOKIE}=${encodeURIComponent(value)}`,
    'Path=/',
    `Max-Age=${maxAgeSeconds}`,
    'SameSite=Lax',
  ];
  if (process.env.NODE_ENV === 'production') attrs.push('Secure');
  return attrs.join('; ');
}
