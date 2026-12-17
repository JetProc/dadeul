import { randomBytes, scryptSync } from 'node:crypto';
import request from 'supertest';
import { createTestApp, hasDatabase, signIn } from './helpers.js';

describe.skipIf(!hasDatabase)('isolated directory review login', () => {
  it('issues a cookie for the fixed member only, limits attempts and locks membership', async () => {
    const t = await createTestApp();
    try {
      const http = () => request(t.app.getHttpServer());
      const reviewer = await signIn(t);
      const other = await signIn(t);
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
      for (let i = 0; i < 3; i++) await login(other.userId).expect(401);
      await login().expect(429);
    } finally {
      vi.unstubAllEnvs();
      await t.app.close();
    }
  });
});
