import { randomBytes, scryptSync } from 'node:crypto';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import request from 'supertest';
import { CSRF_COOKIE, readCookie, SESSION_COOKIE } from '../src/auth/cookies.js';
import { sha256 } from '../src/auth/crypto.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { createTestApp, hasDatabase, signIn, signInConnected } from './helpers.js';

describe.skipIf(!hasDatabase)('review video (044, database)', () => {
  it('requires a live cookie, matching identity and review-login portal on each media request', async () => {
    const folder = await mkdtemp(join(tmpdir(), 'review-video-test-'));
    const asset = Buffer.from('00000018667479706d706432000000006d70343269736f6d', 'hex');
    const file = join(folder, 'fixture.mp4');
    await writeFile(file, asset);
    const t = await createTestApp(undefined, { proxyModel: null });
    try {
      const http = () => request(t.app.getHttpServer());
      const db = t.app.get(PrismaService);
      const ordinary = await signInConnected(t);
      vi.stubEnv('REVIEW_LOGIN_ENABLED', '1');
      vi.stubEnv('REVIEW_VIDEO_ENABLED', '1');
      vi.stubEnv('REVIEW_VIDEO_PORTAL', 'chatgpt');
      vi.stubEnv('REVIEW_VIDEO_FILE', file);

      async function reviewer(prefix: string) {
        const user = await signInConnected(t);
        const room = await http()
          .post('/rooms')
          .set('Authorization', `Bearer ${user.token}`)
          .send({ name: '심사 시험 방' })
          .expect(201);
        const password = randomBytes(32).toString('hex');
        const salt = randomBytes(16);
        vi.stubEnv(`${prefix}REVIEW_USER_ID`, user.userId);
        vi.stubEnv(`${prefix}REVIEW_ROOM_ID`, room.body.id);
        vi.stubEnv(
          `${prefix}REVIEW_PASSWORD_HASH`,
          `scrypt-16384-8-1:${salt.toString('hex')}:${scryptSync(password, salt, 32).toString('hex')}`,
        );
        async function login() {
          const res = await http()
            .post('/auth/review')
            .send({ id: user.userId, password })
            .expect(204);
          return (res.headers['set-cookie'] as unknown as string[])
            .map((v) => v.split(';')[0])
            .join('; ');
        }
        return { ...user, login };
      }
      const claude = await reviewer('');
      const target = await reviewer('CHATGPT_');
      const ok = await target.login();
      const other = await claude.login();
      function requiredCookie(cookie: string, name: string): string {
        const value = readCookie(cookie, name);
        if (!value) throw new Error('Missing fixture cookie');
        return value;
      }
      const token = (cookie: string) => requiredCookie(cookie, SESSION_COOKIE);
      const row = (cookie: string) =>
        db.session.findUniqueOrThrow({ where: { tokenHash: sha256(token(cookie)) } });

      const path = '/internal/review-video';
      const fetchVideo = (mode: 'head' | 'get' | 'range', cookie?: string) => {
        const req = (mode === 'head' ? http().head(path) : http().get(path))
          .set('X-Dadeul-Review-Video', '1')
          .set('If-None-Match', '*');
        if (mode === 'range') req.set('Range', 'bytes=0-7');
        if (cookie) req.set('Cookie', cookie);
        return req.expect('Cache-Control', 'private, no-store');
      };
      async function reject(status: number, cookie?: string) {
        for (const mode of ['head', 'get', 'range'] as const) {
          const denied = await fetchVideo(mode, cookie).expect(status);
          expect(denied.headers['content-type'] ?? '').not.toMatch(/video\/mp4/);
          expect(denied.headers['content-range']).toBeUndefined();
        }
      }

      const full = await fetchVideo('get', ok)
        .buffer(true)
        .expect(200)
        .expect('Content-Type', /video\/mp4/);
      expect(Buffer.from(full.body)).toEqual(asset);
      const head = await fetchVideo('head', ok)
        .expect(200)
        .expect('Content-Length', String(asset.length));
      expect(head.text).toBeUndefined();
      const range = await fetchVideo('range', ok)
        .buffer(true)
        .expect(206)
        .expect('Content-Range', `bytes 0-7/${asset.length}`);
      expect(Buffer.from(range.body)).toEqual(asset.subarray(0, 8));
      expect((await row(ok)).reviewPortal).toBe('chatgpt');
      await http().get(path).set('Cookie', ok).expect(404);

      await reject(401);
      await reject(404, `${SESSION_COOKIE}=${ordinary.token}`);
      const legacy = `${SESSION_COOKIE}=${target.token}`;
      expect((await row(legacy)).reviewPortal).toBeNull();
      await reject(404, legacy);
      expect((await row(other)).reviewPortal).toBe('claude');
      await reject(404, other);

      // Change only the stored portal, keeping a valid session of the configured identity.
      const matchingIdentity = await target.login();
      await db.session.update({
        where: { tokenHash: sha256(token(matchingIdentity)) },
        data: { reviewPortal: 'claude' },
      });
      expect((await row(matchingIdentity)).userId).toBe(target.userId);
      await reject(404, matchingIdentity);
      // Change only the stored portal on the other identity to match the submission's portal.
      await db.session.update({
        where: { tokenHash: sha256(token(other)) },
        data: { reviewPortal: 'chatgpt' },
      });
      expect((await row(other)).userId).toBe(claude.userId);
      await reject(404, other);

      const expired = await target.login();
      await db.session.update({
        where: { tokenHash: sha256(token(expired)) },
        data: { expiresAt: new Date(0) },
      });
      await reject(401, expired);
      await http()
        .post('/auth/sign-out')
        .set('Cookie', ok)
        .set('X-CSRF-Token', requiredCookie(ok, CSRF_COOKIE))
        .expect(204);
      await reject(401, ok);

      const rollback = await target.login();
      vi.stubEnv('REVIEW_VIDEO_FILE', join(folder, 'missing.mp4'));
      await reject(404, rollback);
      vi.stubEnv('REVIEW_VIDEO_FILE', file);
      vi.stubEnv('REVIEW_VIDEO_ENABLED', '0');
      await reject(404, rollback);
      await http().get('/auth/me').set('Cookie', rollback).expect(200);
    } finally {
      vi.unstubAllEnvs();
      await t.app.close();
      await rm(folder, { recursive: true, force: true });
    }
  });
});
