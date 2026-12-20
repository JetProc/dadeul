import { randomBytes, scryptSync } from 'node:crypto';
import request from 'supertest';
import { createTestApp, hasDatabase, signIn, signInConnected } from './helpers.js';

describe.skipIf(!hasDatabase)('isolated directory review login', () => {
  it('issues a cookie for the fixed member only, limits attempts and locks membership', async () => {
    const t = await createTestApp();
    try {
      const http = () => request(t.app.getHttpServer());
      const challenge = '/.well-known/openai-apps-challenge';
      vi.stubEnv('OPENAI_APPS_CHALLENGE', '');
      await http().get(challenge).expect(404);
      vi.stubEnv('OPENAI_APPS_CHALLENGE', 'example-domain-proof');
      await http()
        .get(challenge)
        .expect('Content-Type', /text\/plain/)
        .expect(200, 'example-domain-proof');
      const reviewer = await signInConnected(t);
      const other = await signInConnected(t);
      const create = (token: string) =>
        http()
          .post('/rooms')
          .set('Authorization', `Bearer ${token}`)
          .send({ name: '합성 방' })
          .expect(201);
      const room = await create(reviewer.token);
      const foreign = await create(other.token);
      const password = randomBytes(32).toString('hex');
      const salt = randomBytes(16);
      const login = (id = reviewer.userId, key = password) =>
        http().post('/auth/review').send({ id, password: key });
      vi.stubEnv('REVIEW_LOGIN_ENABLED', '0');
      await login().expect(404);
      vi.stubEnv('REVIEW_LOGIN_ENABLED', '1');
      vi.stubEnv('REVIEW_USER_ID', reviewer.userId);
      vi.stubEnv('REVIEW_ROOM_ID', room.body.id);
      vi.stubEnv('REVIEW_PASSWORD_HASH', '');
      await login().expect(404);
      vi.stubEnv(
        'REVIEW_PASSWORD_HASH',
        `scrypt-16384-8-1:${salt.toString('hex')}:${scryptSync(password, salt, 32).toString('hex')}`,
      );
      await login(other.userId).expect(401);
      await login(reviewer.userId, 'invalid').expect(401);
      const session = await login().expect(204);
      const cookie = String(session.headers['set-cookie']).split(';')[0] ?? '';
      const rooms = await http().get('/rooms').set('Cookie', cookie).expect(200);
      expect(rooms.body.map((r: { id: string }) => r.id)).toEqual([room.body.id]);
      const reviewMe = await http().get('/auth/me').set('Cookie', cookie).expect(200);
      expect(reviewMe.body.reviewExemptRoomIds).toEqual([room.body.id]);
      const normalMe = await http()
        .get('/auth/me')
        .set('Authorization', `Bearer ${other.token}`)
        .expect(200);
      expect(normalMe.body.reviewExemptRoomIds).toEqual([]);
      await http()
        .post('/rooms/join')
        .set('Cookie', cookie)
        .send({ invite_code: foreign.body.invite_code })
        .expect(403);
      await http().post('/rooms').set('Cookie', cookie).send({ name: '합성 방' }).expect(403);
      await http()
        .post('/rooms/join')
        .set('Authorization', `Bearer ${other.token}`)
        .send({ invite_code: room.body.invite_code })
        .expect(404);
      await http().delete('/auth/me').set('Cookie', cookie).expect(403);
      const secondPassword = randomBytes(32).toString('hex');
      vi.stubEnv('CHATGPT_REVIEW_USER_ID', other.userId);
      vi.stubEnv('CHATGPT_REVIEW_ROOM_ID', foreign.body.id);
      vi.stubEnv(
        'CHATGPT_REVIEW_PASSWORD_HASH',
        `scrypt-16384-8-1:${salt.toString('hex')}:${scryptSync(secondPassword, salt, 32).toString('hex')}`,
      );
      const second = await login(other.userId, secondPassword).expect(204);
      const secondCookie = String(second.headers['set-cookie']).split(';')[0] ?? '';
      const secondMe = await http().get('/auth/me').set('Cookie', secondCookie).expect(200);
      expect(secondMe.body.reviewExemptRoomIds).toEqual([foreign.body.id]);
      await http().post('/rooms').set('Cookie', secondCookie).send({ name: '새 방' }).expect(403);
      await http().delete('/auth/me').set('Cookie', secondCookie).expect(403);
      await login(reviewer.userId, secondPassword).expect(401);
      await login(other.userId).expect(401);
      await login().expect(429);
    } finally {
      vi.unstubAllEnvs();
      await t.app.close();
    }
  });
});
