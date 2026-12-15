import { mockApi } from '../test/fetch-mock';
import { completeHandoff, pkceChallenge } from './native-handoff';

describe('native handoff', () => {
  it('computes the PKCE S256 challenge (RFC 7636 test vector)', async () => {
    expect(await pkceChallenge('dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk')).toBe(
      'E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM',
    );
  });

  it('redirects the browser back to the app with a one-time code', async () => {
    mockApi({ 'POST /auth/native/handoff': () => ({ status: 200, body: { code: 'abc' } }) });
    const navigate = vi.fn();
    await completeHandoff('challenge', navigate);
    expect(navigate).toHaveBeenCalledWith('dadeul://auth?code=abc');
  });
});
