import { readCookie, sessionCookie } from './cookies.js';
import { numericCode, randomSecret, safeEqual, sha256, verifyPkce } from './crypto.js';

describe('auth crypto helpers', () => {
  it('makes six-digit codes and unique secrets', () => {
    expect(numericCode()).toMatch(/^\d{6}$/);
    expect(randomSecret()).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(randomSecret()).not.toBe(randomSecret());
  });

  it('checks PKCE S256 verifiers', () => {
    const verifier = randomSecret();
    expect(verifyPkce(verifier, sha256(verifier))).toBe(true);
    expect(verifyPkce(randomSecret(), sha256(verifier))).toBe(false);
    expect(safeEqual('abc', 'abcd')).toBe(false);
  });
});

describe('session cookie', () => {
  it('reads one cookie from a header', () => {
    expect(readCookie('a=1; dadeul_session=x%2By; b=2', 'dadeul_session')).toBe('x+y');
    expect(readCookie('a=1', 'dadeul_session')).toBeUndefined();
    expect(readCookie(undefined, 'dadeul_session')).toBeUndefined();
  });

  it('is HttpOnly and SameSite=Lax', () => {
    expect(sessionCookie('t', 60)).toBe(
      'dadeul_session=t; Path=/; Max-Age=60; HttpOnly; SameSite=Lax',
    );
  });

  it('adds Secure only in production', () => {
    vi.stubEnv('NODE_ENV', 'production');
    try {
      expect(sessionCookie('t', 60)).toBe(
        'dadeul_session=t; Path=/; Max-Age=60; HttpOnly; SameSite=Lax; Secure',
      );
    } finally {
      vi.unstubAllEnvs();
    }
    vi.stubEnv('NODE_ENV', 'development');
    try {
      expect(sessionCookie('t', 60)).not.toContain('Secure');
    } finally {
      vi.unstubAllEnvs();
    }
  });
});
