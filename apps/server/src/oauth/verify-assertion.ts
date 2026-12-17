import { createPublicKey, verify } from 'node:crypto';
import { z } from 'zod';

export interface AssertionInput {
  assertion?: string | undefined;
  assertionType?: string | undefined;
}
const headerSchema = z.object({
  alg: z.literal('RS256'),
  kid: z.string().min(1),
  crit: z.never().optional(),
});
const claimsSchema = z.object({
  iss: z.string(),
  sub: z.string(),
  aud: z.union([z.string(), z.array(z.string())]),
  exp: z.number().int(),
  nbf: z.number().int().optional(),
  iat: z.number().int().optional(),
  jti: z.string().min(1),
});
const keySchema = z.object({
  kid: z.string(),
  kty: z.literal('RSA'),
  n: z.string(),
  e: z.string(),
  alg: z.literal('RS256').optional(),
  use: z.literal('sig').optional(),
  key_ops: z.array(z.string()).optional(),
});

export async function verifyAssertion(
  input: AssertionInput,
  clientId: string,
  issuer: string,
  now: Date,
  loadKeys: () => Promise<unknown>,
) {
  if (
    input.assertionType !== 'urn:ietf:params:oauth:client-assertion-type:jwt-bearer' ||
    !input.assertion ||
    input.assertion.length > 16384
  )
    throw new Error('assertion');
  const match = /^([A-Za-z0-9_-]+)\.([A-Za-z0-9_-]+)\.([A-Za-z0-9_-]+)$/.exec(input.assertion);
  const [, header, payload, signature] = match ?? [];
  if (!header || !payload || !signature) throw new Error('format');
  const decode = (segment: string) =>
    JSON.parse(Buffer.from(segment, 'base64url').toString('utf8'));
  const { kid } = headerSchema.parse(decode(header));
  const claims = claimsSchema.parse(decode(payload));
  const seconds = Math.floor(now.getTime() / 1000);
  const audiences = [claims.aud].flat();
  if (
    claims.iss !== clientId ||
    claims.sub !== clientId ||
    !audiences.some((a) => a === issuer || a === issuer + '/oauth/token') ||
    claims.exp <= seconds ||
    claims.exp > seconds + 600 ||
    (claims.nbf ?? 0) > seconds ||
    (claims.iat ?? 0) > seconds
  )
    throw new Error('claims');
  const { keys } = z.object({ keys: z.array(z.unknown()) }).parse(await loadKeys());
  const candidates = keys
    .map((key) => keySchema.safeParse(key))
    .flatMap((result) =>
      result.success &&
      result.data.kid === kid &&
      (!result.data.key_ops || result.data.key_ops.includes('verify'))
        ? [result.data]
        : [],
    );
  const [candidate] = candidates;
  if (!candidate || candidates.length !== 1) throw new Error('key');
  const key = createPublicKey({ key: candidate, format: 'jwk' });
  if (
    (key.asymmetricKeyDetails?.modulusLength ?? 0) < 2048 ||
    !verify(
      'RSA-SHA256',
      Buffer.from(header + '.' + payload),
      key,
      Buffer.from(signature, 'base64url'),
    )
  )
    throw new Error('signature');
  return claims;
}
