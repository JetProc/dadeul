import { type CimdFixture, startCimdFixture } from '../../test/helpers.js';
import { CimdError, CimdFetcher, isCimdClientId, isPublicAddress } from './cimd-fetcher.js';
import { isAllowedRedirectUri } from './redirect-uris.js';

describe('CimdFetcher (US1.2)', () => {
  let fx: CimdFixture;
  let fetcher: CimdFetcher;
  const doc = (clientId: string, extra: Record<string, unknown> = {}) =>
    JSON.stringify({
      client_id: clientId,
      client_name: '시험 에이전트',
      redirect_uris: ['https://agent.example/callback', 'http://127.0.0.1:33418/cb'],
      ...extra,
    });
  const reason = (p: Promise<unknown>) =>
    p.then(
      () => 'ok',
      (e: unknown) => (e instanceof CimdError ? e.reason : String(e)),
    );

  beforeAll(async () => {
    fx = await startCimdFixture();
    fetcher = new CimdFetcher({ ...fx.options, timeoutMs: 500 });
  });
  afterAll(() => fx.close());

  it('accepts a document whose client_id is its own URL', async () => {
    const id = `${fx.base}/agents/ok.json`;
    fx.routes.set('/agents/ok.json', { body: doc(id) });
    await expect(fetcher.fetch(id)).resolves.toEqual({
      clientId: id,
      name: '시험 에이전트',
      redirectUris: ['https://agent.example/callback', 'http://127.0.0.1:33418/cb'],
      poppyMetadata: false,
    });
  });

  it('rejects a client_id mismatch, bad redirect URIs and confidential clients', async () => {
    const id = `${fx.base}/agents/mismatch.json`;
    fx.routes.set('/agents/mismatch.json', { body: doc(`${fx.base}/agents/other.json`) });
    expect(await reason(fetcher.fetch(id))).toBe('client_id_mismatch');

    const http = `${fx.base}/agents/http.json`;
    fx.routes.set('/agents/http.json', {
      body: doc(http, { redirect_uris: ['http://agent.example/cb'] }),
    });
    expect(await reason(fetcher.fetch(http))).toBe('invalid_redirect_uri');

    const secret = `${fx.base}/agents/secret.json`;
    fx.routes.set('/agents/secret.json', {
      body: doc(secret, { token_endpoint_auth_method: 'client_secret_basic' }),
    });
    expect(await reason(fetcher.fetch(secret))).toBe('invalid_metadata');
  });

  it('rejects documents over 64 KB and responses slower than the time limit', async () => {
    const big = `${fx.base}/agents/big.json`;
    fx.routes.set('/agents/big.json', {
      body: doc(big, { padding: 'x'.repeat(64 * 1024) }),
    });
    expect(await reason(fetcher.fetch(big))).toBe('too_large');

    const slow = `${fx.base}/agents/slow.json`;
    fx.routes.set('/agents/slow.json', { body: doc(slow), delayMs: 1500 });
    expect(await reason(fetcher.fetch(slow))).toBe('timeout');
  });

  it('does not follow redirects', async () => {
    const id = `${fx.base}/agents/moved.json`;
    fx.routes.set('/agents/moved.json', { status: 302, body: '' });
    expect(await reason(fetcher.fetch(id))).toBe('status');
  });

  it('applies the deadline while waiting for DNS as well as HTTPS', async () => {
    const stalled = new CimdFetcher({
      ...fx.options,
      timeoutMs: 20,
      resolve: () => new Promise(() => {}),
    });
    expect(await reason(stalled.fetch(`${fx.base}/agents/ok.json`))).toBe('timeout');
  });

  it('refuses private, loopback and link-local addresses and non-HTTPS URLs', async () => {
    const strict = new CimdFetcher({
      allowedPorts: fx.options.allowedPorts,
      resolve: async (host) =>
        host === 'internal.test'
          ? [{ address: '10.0.0.7', family: 4 }]
          : [
              { address: '93.184.216.34', family: 4 },
              { address: '169.254.169.254', family: 4 },
            ],
    });
    const port = fx.options.allowedPorts?.[0];
    expect(await reason(strict.fetch(`https://internal.test:${port}/a.json`))).toBe(
      'private_address',
    );
    expect(await reason(strict.fetch(`https://mixed.test:${port}/a.json`))).toBe('private_address');
    expect(await reason(strict.fetch(`https://127.0.0.1:${port}/a.json`))).toBe('private_address');
    expect(await reason(strict.fetch(`${fx.base}/agents/ok.json`))).toBe('private_address');
    expect(await reason(new CimdFetcher().fetch(`${fx.base}/agents/ok.json`))).toBe('port');
    expect(await reason(strict.fetch('http://agent.example/a.json'))).toBe('not_https_url');
    expect(await reason(strict.fetch('https://agent.example/'))).toBe('not_https_url');
  });

  it('classifies addresses and client ids', () => {
    for (const a of [
      '127.0.0.1',
      '10.1.2.3',
      '172.16.0.1',
      '192.168.1.1',
      '169.254.169.254',
      '::1',
      'fe80::1',
      'fd00::1',
      '::ffff:127.0.0.1',
      '100.64.0.1',
      '0.0.0.0',
    ])
      expect(isPublicAddress(a), a).toBe(false);
    for (const a of [
      '192.88.99.1',
      '192.0.2.1',
      '198.51.100.7',
      '203.0.113.9',
      '2002:7f00:1::1',
      '::127.0.0.1',
      '::10.0.0.1',
      '64:ff9b::7f00:1',
      '64:ff9b:1::a00:1',
      '2001::1',
      '2001:db8::1',
      '100::1',
      '::',
      'fc00::1',
      'ff02::1',
      '3fff::1',
      'not-an-ip',
    ])
      expect(isPublicAddress(a), a).toBe(false);
    for (const a of ['93.184.216.34', '2606:4700::1111', '2001:4860:4860::8888'])
      expect(isPublicAddress(a), a).toBe(true);
    expect(isCimdClientId('https://agent.example/client.json')).toBe(true);
    expect(isCimdClientId('https://agent.example')).toBe(false);
    expect(isCimdClientId('https://agent.example/stale/%2e%2e/client.json')).toBe(false);
    expect(isCimdClientId('https://@agent.example/client.json')).toBe(false);
    expect(isCimdClientId('dcr_abc')).toBe(false);
  });
});

describe('redirect URI rules (US1.2, DCR)', () => {
  it('allows HTTPS and loopback HTTP only', () => {
    expect(isAllowedRedirectUri('https://claude.example/api/callback')).toBe(true);
    expect(isAllowedRedirectUri('http://localhost:6274/oauth/callback')).toBe(true);
    expect(isAllowedRedirectUri('http://127.0.0.1:9999/cb')).toBe(true);
    expect(isAllowedRedirectUri('http://[::1]:9999/cb')).toBe(true);
    expect(isAllowedRedirectUri('http://agent.example/cb')).toBe(false);
    expect(isAllowedRedirectUri('https://agent.example/cb#frag')).toBe(false);
    expect(isAllowedRedirectUri('javascript:alert(1)')).toBe(false);
    expect(isAllowedRedirectUri('not a url')).toBe(false);
  });
});
