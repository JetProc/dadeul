import request from 'supertest';
import { createTestApp, hasDatabase, type TestApp } from './helpers.js';

const register = (t: TestApp, forwardedFor: string) =>
  request(t.app.getHttpServer())
    .post('/oauth/register')
    .set('X-Forwarded-For', forwardedFor)
    .send({ client_name: 'x', redirect_uris: ['http://127.0.0.1:1/cb'] });

describe.skipIf(!hasDatabase)('dynamic registration limit behind a proxy (e2e, database)', () => {
  let t: TestApp;
  afterEach(async () => {
    await t.app.close();
    delete process.env.TRUST_PROXY_HOPS;
  });

  it('counts each forwarded client separately with TRUST_PROXY_HOPS=1', async () => {
    process.env.TRUST_PROXY_HOPS = '1';
    t = await createTestApp();
    for (let i = 0; i < 10; i++) await register(t, '203.0.113.1').expect(201);
    await register(t, '203.0.113.1').expect(429);
    await register(t, '203.0.113.2').expect(201);
  });

  it('ignores X-Forwarded-For by default', async () => {
    t = await createTestApp();
    for (let i = 0; i < 10; i++) await register(t, `198.51.100.${i}`).expect(201);
    await register(t, '198.51.100.99').expect(429);
  });
});
