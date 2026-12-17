import { constants, createPublicKey, type JsonWebKey, verify } from 'node:crypto';
import { z } from 'zod';

export const POPPY_SIGNING_ALGORITHMS = ['ES256', 'PS384'] as const;
export const SIGNING_ALGORITHMS = ['RS256', ...POPPY_SIGNING_ALGORITHMS] as const;
export type SigningAlgorithm = (typeof SIGNING_ALGORITHMS)[number];

const base64url = z.string().regex(/^[A-Za-z0-9_-]+$/);
const keyMetadata = {
  use: z.literal('sig').optional(),
  key_ops: z.array(z.string()).optional(),
  d: z.never().optional(),
  p: z.never().optional(),
  q: z.never().optional(),
  dp: z.never().optional(),
  dq: z.never().optional(),
  qi: z.never().optional(),
  oth: z.never().optional(),
};
export const ecPublicKey = z.object({
  ...keyMetadata,
  kty: z.literal('EC'),
  crv: z.literal('P-256'),
  x: base64url.length(43),
  y: base64url.length(43),
});
const rsaPublicKey = z.object({
  ...keyMetadata,
  kty: z.literal('RSA'),
  n: base64url,
  e: base64url,
});
const jwks = z.object({ keys: z.array(z.record(z.string(), z.unknown())) });
const jwtHeader = z.object({
  alg: z.enum(SIGNING_ALGORITHMS),
  kid: z.string().min(1).optional(),
  typ: z.string().optional(),
  crit: z.never().optional(),
  b64: z.never().optional(),
  poppy_dlg: z.string().optional(),
});

export function decodeJwt(raw: string, maxLength: number) {
  if (raw.length > maxLength) throw new Error('oversize');
  const match = /^([A-Za-z0-9_-]+)\.([A-Za-z0-9_-]+)\.([A-Za-z0-9_-]+)$/.exec(raw);
  const [, header, payload, signature] = match ?? [];
  if (!header || !payload || !signature) throw new Error('bad_format');
  const decode = (segment: string): unknown =>
    JSON.parse(Buffer.from(segment, 'base64url').toString('utf8'));
  const signatureBytes = Buffer.from(signature, 'base64url');
  if (signatureBytes.toString('base64url') !== signature) throw new Error('bad_format');
  return {
    header: jwtHeader.parse(decode(header)),
    claims: decode(payload),
    input: Buffer.from(`${header}.${payload}`),
    signature: signatureBytes,
  };
}

type SignedJwt = ReturnType<typeof decodeJwt>;

export function verifyJwt(jwt: SignedJwt, publicJwk: unknown): boolean {
  const { alg } = jwt.header;
  const parsed = (alg === 'ES256' ? ecPublicKey : rsaPublicKey).safeParse(publicJwk);
  if (!parsed.success || (parsed.data.key_ops && !parsed.data.key_ops.includes('verify')))
    return false;
  try {
    const key = createPublicKey({ key: parsed.data as JsonWebKey, format: 'jwk' });
    if (alg === 'ES256') {
      return verify('sha256', jwt.input, { key, dsaEncoding: 'ieee-p1363' }, jwt.signature);
    }
    if ((key.asymmetricKeyDetails?.modulusLength ?? 0) < 2048) return false;
    if (alg === 'PS384') {
      return verify(
        'sha384',
        jwt.input,
        { key, padding: constants.RSA_PKCS1_PSS_PADDING, saltLength: 48 },
        jwt.signature,
      );
    }
    return verify('sha256', jwt.input, key, jwt.signature);
  } catch {
    return false;
  }
}

export function verifyWithJwks(jwt: SignedJwt, document: unknown): boolean {
  const parsed = jwks.safeParse(document);
  if (!parsed.success) return false;
  const { alg, kid } = jwt.header;
  if (
    alg !== 'RS256' &&
    parsed.data.keys.some(
      (key) =>
        key.kty === 'oct' ||
        ['k', 'd', 'p', 'q', 'dp', 'dq', 'qi', 'oth'].some((part) => part in key),
    )
  )
    return false;
  const keys = parsed.data.keys.filter(
    (key) => (kid === undefined || key.kid === kid) && (key.alg === undefined || key.alg === alg),
  );
  const [key] = keys;
  return keys.length === 1 && verifyJwt(jwt, key);
}
