import { createHash } from 'node:crypto';
import sharp from 'sharp';
import request from 'supertest';
import { csrfTokenFor } from '../src/pairing/join-secret.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { createTestApp, hasDatabase, signInConnected, type TestApp } from './helpers.js';

describe.skipIf(!hasDatabase)('private profile photos', () => {
  let t: TestApp;
  beforeAll(async () => {
    t = await createTestApp();
  });
  afterAll(async () => {
    await t.app.close();
  });
  const http = () => request(t.app.getHttpServer());
  const ORIGIN = 'http://localhost:5173';
  const webWrite = (token: string) => ({
    Origin: ORIGIN,
    'X-CSRF-Token': csrfTokenFor(token),
  });
  const upload = (token: string, bytes: Buffer) =>
    http()
      .put('/auth/me/photo')
      .set({ Authorization: `Bearer ${token}`, ...webWrite(token) })
      .attach('photo', bytes, 'photo.png');
  const image = () =>
    sharp({ create: { width: 600, height: 720, channels: 3, background: '#26789d' } })
      .png()
      .withMetadata()
      .toBuffer();

  it('re-encodes both sizes, limits access to shared rooms and expires previous versions', async () => {
    const owner = await signInConnected(t, undefined, '봄');
    const peer = await signInConnected(t, undefined, '여름');
    const a = `Bearer ${owner.token}`,
      b = `Bearer ${peer.token}`;
    const bytes = await image();
    const {
      body: { photoId },
    } = await upload(owner.token, bytes).expect(200);
    const path = `/profile-photos/${photoId}`;
    await http().get(path).expect(401);
    await http().get(path).set('Authorization', b).expect(404);
    const full = await http().get(path).set('Authorization', a).expect(200);
    expect(full.headers['cache-control']).toContain('no-store');
    const info = await sharp(full.body).metadata();
    expect(info).toMatchObject({ width: 512, height: 512, format: 'webp' });
    expect(info.exif).toBeUndefined();
    expect((await http().get('/auth/me').set('Authorization', a)).body.photoId).toBe(photoId);
    const { body: room } = await http()
      .post('/rooms')
      .set('Authorization', a)
      .send({ name: '예시' })
      .expect(201);
    await http()
      .post('/rooms/join')
      .set('Authorization', b)
      .send({ invite_code: room.invite_code })
      .expect(200);
    const list = await http().get('/rooms').set('Authorization', b).expect(200);
    expect(list.body[0].preview_members[0].photo_id).toBe(photoId);
    expect(room.members[0].photo_id).toBe(photoId);
    const thumb = await http().get(`${path}?size=thumb`).set('Authorization', b).expect(200);
    expect(await sharp(thumb.body).metadata()).toMatchObject({ width: 96, height: 96 });
    await t.app
      .get(PrismaService)
      .roomMember.delete({ where: { roomId_userId: { roomId: room.id, userId: peer.userId } } });
    await http().get(path).set('Authorization', b).expect(404);
    const next = await upload(owner.token, bytes).expect(200);
    expect(next.body.photoId).not.toBe(photoId);
    await http().get(path).set('Authorization', a).expect(404);
    await http()
      .delete('/auth/me/photo')
      .set({ Authorization: a, ...webWrite(owner.token) })
      .expect(204);
    await http().get(`/profile-photos/${next.body.photoId}`).set('Authorization', a).expect(404);
    expect((await http().get('/auth/me').set('Authorization', a)).body.photoId).toBeUndefined();
  });

  it('rejects invalid and oversized uploads and removes the photo on withdrawal', async () => {
    const owner = await signInConnected(t);
    await upload(owner.token, Buffer.from('not an image')).expect(400);
    await upload(
      owner.token,
      Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"/>'),
    ).expect(400);
    await upload(owner.token, Buffer.alloc(10 * 1024 * 1024 + 1)).expect(413);
    const {
      body: { photoId },
    } = await upload(owner.token, await image()).expect(200);
    await http().delete('/auth/me').set('Authorization', `Bearer ${owner.token}`).expect(204);
    expect(
      await t.app.get(PrismaService).profilePhoto.findUnique({ where: { id: photoId } }),
    ).toBeNull();
  });

  it('requires the session CSRF token and an exact allowed Origin to change the photo', async () => {
    const owner = await signInConnected(t);
    const other = await signInConnected(t);
    const bytes = await image();
    const Cookie = `dadeul_session=${owner.token}`;
    const valid = { Cookie, ...webWrite(owner.token) };
    const put = (headers: Record<string, string>) =>
      http().put('/auth/me/photo').set(headers).attach('photo', bytes, 'photo.png');
    const remove = (headers: Record<string, string>) =>
      http().delete('/auth/me/photo').set(headers);
    const photoId = async () =>
      (await http().get('/auth/me').set('Cookie', Cookie).expect(200)).body.photoId;
    const rejected: Record<string, string>[] = [
      { Cookie },
      { Cookie, Origin: ORIGIN },
      { Cookie, 'X-CSRF-Token': csrfTokenFor(owner.token) },
      { ...valid, Origin: 'https://evil.example' },
      { ...valid, 'X-CSRF-Token': 'wrong' },
      { ...valid, 'X-CSRF-Token': csrfTokenFor(other.token) },
      { Authorization: `Bearer ${owner.token}` },
    ];

    for (const headers of rejected) await put(headers).expect(403);
    expect(await photoId()).toBeUndefined();

    const saved = (await put(valid).expect(200)).body.photoId;
    for (const headers of rejected) await remove(headers).expect(403);
    expect(await photoId()).toBe(saved);

    await remove(valid).expect(204);
    expect(await photoId()).toBeUndefined();
  });

  it('limits photo uploads per person and leaves removal available', async () => {
    const owner = await signInConnected(t);
    const other = await signInConnected(t);
    const bytes = Buffer.from('not an image');
    for (let i = 0; i < 10; i += 1) await upload(owner.token, bytes).expect(400);
    const limited = await upload(owner.token, bytes).expect(429);
    expect(Number(limited.headers['retry-after'])).toBeGreaterThan(0);
    await upload(other.token, bytes).expect(400);
    await http()
      .delete('/auth/me/photo')
      .set({ Authorization: `Bearer ${owner.token}`, ...webWrite(owner.token) })
      .expect(204);
  });

  it('records only a hash and time when a photo is replaced, removed or withdrawn', async () => {
    const prisma = t.app.get(PrismaService);
    const owner = await signInConnected(t);
    const Authorization = `Bearer ${owner.token}`;
    const bytes = await image();
    const hashOf = (id: string) => createHash('sha256').update(id, 'utf8').digest('hex');
    const record = (id: string) =>
      prisma.profilePhotoDeletion.findUnique({ where: { photoHash: hashOf(id) } });
    const save = async (): Promise<string> =>
      (await upload(owner.token, bytes).expect(200)).body.photoId;

    const first = await save();
    expect(await record(first)).toBeNull();
    const second = await save();
    expect(await record(first)).toEqual({ photoHash: hashOf(first), deletedAt: expect.any(Date) });
    expect(await record(second)).toBeNull();

    await http()
      .delete('/auth/me/photo')
      .set({ Authorization, ...webWrite(owner.token) })
      .expect(204);
    expect(await record(second)).toBeTruthy();

    const third = await save();
    await http().delete('/auth/me').set('Authorization', Authorization).expect(204);
    expect(await record(third)).toBeTruthy();
  });
});
