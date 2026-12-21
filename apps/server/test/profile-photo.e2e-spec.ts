import sharp from 'sharp';
import request from 'supertest';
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
  const upload = (token: string, bytes: Buffer) =>
    http()
      .put('/auth/me/photo')
      .set('Authorization', `Bearer ${token}`)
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
    await http().delete('/auth/me/photo').set('Authorization', a).expect(204);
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
});
