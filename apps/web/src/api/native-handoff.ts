import { bridge } from '../lib/bridge';
import type { Me } from './auth';
import { apiFetch, setSessionToken } from './http';

/**
 * Sign-in that has to happen in the system browser (OAuth providers such as Kakao, later) and
 * return to the native shell. Email sign-in does not need this: it works inside the WebView.
 *
 * Shell: `signInWithSystemBrowser(signInUrl)` opens `<signInUrl>?handoff=<challenge>`.
 * Browser: after signing in, the page calls `completeHandoff(challenge)`, which redirects to
 * `dadeul://auth?code=...`. Shell: the code plus the verifier it kept becomes a bearer session.
 */
export const HANDOFF_CALLBACK_PREFIX = 'dadeul://auth';

function base64url(bytes: Uint8Array): string {
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export async function pkceChallenge(verifier: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier));
  return base64url(new Uint8Array(digest));
}

/** Native shell: run the browser sign-in and store the resulting bearer token. */
export async function signInWithSystemBrowser(signInUrl: string): Promise<Me> {
  const verifier = base64url(crypto.getRandomValues(new Uint8Array(32)));
  const url = new URL(signInUrl);
  url.searchParams.set('handoff', await pkceChallenge(verifier));
  const { callbackUrl } = await bridge.call('auth.openBrowser', {
    url: url.toString(),
    callbackUrlPrefix: HANDOFF_CALLBACK_PREFIX,
  });
  const code = new URL(callbackUrl).searchParams.get('code');
  if (!code) throw new Error('sign-in was not completed');
  const res = await apiFetch<{ token: string; user: Me }>('/auth/native/exchange', {
    method: 'POST',
    body: { code, codeVerifier: verifier },
  });
  await setSessionToken(res.token);
  return res.user;
}

/** Browser, signed in: send the session back to the native shell that asked for it. */
export async function completeHandoff(
  codeChallenge: string,
  navigate: (url: string) => void = (url) => window.location.assign(url),
): Promise<void> {
  const { code } = await apiFetch<{ code: string }>('/auth/native/handoff', {
    method: 'POST',
    body: { codeChallenge },
  });
  navigate(`${HANDOFF_CALLBACK_PREFIX}?code=${encodeURIComponent(code)}`);
}
