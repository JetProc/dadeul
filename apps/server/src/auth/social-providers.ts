import { createPublicKey, verify } from 'node:crypto';
import { ServiceUnavailableException } from '@nestjs/common';
import { z } from 'zod';
import { safeEqual } from './crypto.js';

export const socialProviders = ['kakao', 'google'] as const;
export const SocialProviderInput = z.enum(socialProviders);
export type SocialProvider = z.infer<typeof SocialProviderInput>;

const endpoints = {
  kakao: {
    authorize: 'https://kauth.kakao.com/oauth/authorize',
    token: 'https://kauth.kakao.com/oauth/token',
  },
  google: {
    authorize: 'https://accounts.google.com/o/oauth2/v2/auth',
    token: 'https://oauth2.googleapis.com/token',
  },
};

export function providerConfig(provider: SocialProvider) {
  const prefix = provider.toUpperCase();
  const clientId = process.env[`${prefix}_CLIENT_ID`]?.trim();
  const clientSecret = process.env[`${prefix}_CLIENT_SECRET`]?.trim();
  const origin = process.env.PUBLIC_BASE_URL?.trim();
  if (!clientId || !clientSecret || !origin) return null;
  try {
    const url = new URL(origin);
    if (
      url.origin !== origin.replace(/\/$/, '') ||
      (url.protocol !== 'https:' &&
        !(
          process.env.NODE_ENV !== 'production' &&
          url.protocol === 'http:' &&
          url.hostname === 'localhost'
        ))
    )
      return null;
    return {
      ...endpoints[provider],
      clientId,
      clientSecret,
      redirectUri: `${url.origin}/api/auth/${provider}/callback`,
    };
  } catch {
    return null;
  }
}

function configuredProvider(provider: SocialProvider) {
  const config = providerConfig(provider);
  if (!config) throw new ServiceUnavailableException('Sign-in provider unavailable');
  return config;
}

export function authorizationUrl(
  provider: SocialProvider,
  state: string,
  nonce: string,
  challenge: string,
): string {
  const config = configuredProvider(provider);
  const url = new URL(config.authorize);
  url.search = new URLSearchParams({
    response_type: 'code',
    client_id: config.clientId,
    redirect_uri: config.redirectUri,
    state,
    ...(provider === 'google'
      ? {
          scope: 'openid',
          nonce,
          code_challenge: challenge,
          code_challenge_method: 'S256',
          prompt: 'select_account',
        }
      : { prompt: 'login' }),
  }).toString();
  return url.href;
}

async function providerFetch(url: string, options?: RequestInit): Promise<Response> {
  const response = await fetch(url, {
    ...options,
    redirect: 'error',
    signal: AbortSignal.timeout(5000),
  });
  if (!response.ok) throw new Error('Provider request failed');
  return response;
}

export async function exchangeSubject(
  provider: SocialProvider,
  code: string,
  nonce: string,
  verifier: string,
): Promise<string> {
  const { clientId, clientSecret, redirectUri, token } = configuredProvider(provider);
  const response = await providerFetch(token, {
    method: 'POST',
    body: new URLSearchParams({
      grant_type: 'authorization_code',
      client_id: clientId,
      client_secret: clientSecret,
      redirect_uri: redirectUri,
      code,
      ...(provider === 'google' ? { code_verifier: verifier } : {}),
    }),
  });
  const credentials: unknown = await response.json();
  if (provider === 'google') {
    const { id_token } = z.object({ id_token: z.string() }).parse(credentials);
    const loadKeys = async (): Promise<unknown> =>
      (await providerFetch('https://www.googleapis.com/oauth2/v3/certs')).json();
    return verifyGoogleSubject(id_token, clientId, nonce, loadKeys);
  }
  const { access_token } = z.object({ access_token: z.string().min(1) }).parse(credentials);
  const profile = await providerFetch('https://kapi.kakao.com/v2/user/me', {
    headers: { Authorization: `Bearer ${access_token}` },
  });
  // Kakao's ID is an int64. Retain the decimal source before JSON's number conversion loses precision.
  const data: unknown = JSON.parse(
    await profile.text(),
    (key, value: unknown, context?: { source: string }) =>
      key === 'id' && typeof value === 'number' ? context?.source : value,
  );
  return z.object({ id: z.string().regex(/^[1-9][0-9]{0,18}$/) }).parse(data).id;
}

const googleClaims = z.object({
  iss: z.enum(['https://accounts.google.com', 'accounts.google.com']),
  aud: z.string(),
  azp: z.string().optional(),
  sub: z.string().min(1).max(255),
  exp: z.number().int(),
  nonce: z.string(),
});
const googleKey = z.object({
  kid: z.string(),
  kty: z.literal('RSA'),
  alg: z.literal('RS256'),
  use: z.literal('sig'),
  n: z.string(),
  e: z.string(),
});

export async function verifyGoogleSubject(
  token: string,
  clientId: string,
  nonce: string,
  loadKeys: () => Promise<unknown>,
): Promise<string> {
  const [, header, payload, signature] =
    (token.length <= 16384 &&
      /^([A-Za-z0-9_-]+)\.([A-Za-z0-9_-]+)\.([A-Za-z0-9_-]+)$/.exec(token)) ||
    [];
  if (!header || !payload || !signature) throw new Error('Invalid Google assertion');
  const decode = (segment: string): unknown =>
    JSON.parse(Buffer.from(segment, 'base64url').toString());
  const { kid } = z
    .object({ alg: z.literal('RS256'), kid: z.string().min(1), crit: z.never().optional() })
    .parse(decode(header));
  const claims = googleClaims.parse(decode(payload));
  if (
    claims.aud !== clientId ||
    (claims.azp !== undefined && claims.azp !== clientId) ||
    claims.exp <= Math.floor(Date.now() / 1000) ||
    !safeEqual(claims.nonce, nonce)
  )
    throw new Error('Invalid Google assertion');
  const { keys } = z.object({ keys: z.array(googleKey) }).parse(await loadKeys());
  const matches = keys.filter((key) => key.kid === kid);
  const [match] = matches;
  if (matches.length !== 1 || !match) throw new Error('Invalid Google signing key');
  const key = createPublicKey({ key: match, format: 'jwk' });
  if (
    (key.asymmetricKeyDetails?.modulusLength ?? 0) < 2048 ||
    !verify(
      'RSA-SHA256',
      Buffer.from(`${header}.${payload}`),
      key,
      Buffer.from(signature, 'base64url'),
    )
  )
    throw new Error('Invalid Google signature');
  return claims.sub;
}
