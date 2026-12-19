import request from 'supertest';
import { connectSocket, createTestApp, type TestApp } from './helpers.js';

/** Runs without a database: only paths that are rejected before any query. */
describe('server (e2e)', () => {
  let t: TestApp;

  beforeAll(async () => {
    t = await createTestApp();
  });

  afterAll(async () => {
    await t.app.close();
  });

  it('GET /health returns ok without signing in', async () => {
    await request(t.app.getHttpServer()).get('/health').expect(200).expect({ status: 'ok' });
  });

  it('rejects unauthenticated API requests with 401', async () => {
    await request(t.app.getHttpServer()).get('/auth/me').expect(401);
  });

  it('keeps the 037 vote delegation route unregistered', async () => {
    await request(t.app.getHttpServer()).post('/vote-delegations/revoke').send({}).expect(404);
  });

  it('rejects unauthenticated socket connections', async () => {
    await expect(connectSocket(t.url)).rejects.toThrow('unauthorized');
  });
});
