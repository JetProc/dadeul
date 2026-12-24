import request from 'supertest';
import { MessagesService } from '../src/chat/messages.service.js';
import type { Prisma } from '../src/generated/prisma/client.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { PrivacySettingsService } from '../src/privacy/privacy-settings.service.js';
import { createTestApp, hasDatabase, type TestApp, twoUsersThreeRooms } from './helpers.js';

describe.skipIf(!hasDatabase)('040 owner memory book', () => {
  let t: TestApp;

  beforeAll(async () => {
    t = await createTestApp(undefined, { proxyModel: null, guardProvider: null });
  });
  afterAll(async () => t.app.close());

  const http = () => request(t.app.getHttpServer());
  const auth = (token: string) => ({ Authorization: `Bearer ${token}` });

  it('saves owner-only memories, guards all reads and deletes content without copying it to audit', async () => {
    const { a, b } = await twoUsersThreeRooms(t);
    const secret = '합성 기억 내용';
    const body = {
      category: 'food',
      content: secret,
      public_field: 'none',
      field_level: 'none',
      source: 'manual',
    };
    await http().post('/memory/items').send(body).expect(401);
    await http()
      .post('/memory/items')
      .set(auth(a.token))
      .send({ ...body, visibility: { kind: 'all_rooms' } })
      .expect(400);
    const created = await http().post('/memory/items').set(auth(a.token)).send(body).expect(201);
    const id = created.body.item.id as string;
    expect(created.body.item.visibility).toBe('owner_only');
    const home = await http()
      .get('/memory')
      .set(auth(a.token))
      .expect('Cache-Control', 'no-store')
      .expect(200);
    expect(home.body.categories[0]).toMatchObject({
      slug: 'food',
      stitches: 1,
      confirmed_items: 1,
    });
    expect(JSON.stringify(home.body)).not.toContain(secret);
    const owned = await http().get('/memory/categories/food').set(auth(a.token)).expect(200);
    expect(owned.body.items).toHaveLength(1);
    const other = await http().get('/memory/categories/food').set(auth(b.token)).expect(200);
    expect(other.body.items).toEqual([]);
    const patch = (token: string, version: number) =>
      http()
        .patch(`/memory/items/${id}`)
        .set(auth(token))
        .send({ content: '수정된 합성 기억', version });
    await patch(b.token, 1).expect(404);
    await patch(a.token, 1).expect(200);
    await patch(a.token, 1).expect(409);
    await http().delete(`/memory/items/${id}`).set(auth(b.token)).expect(404);
    await http().delete(`/memory/items/${id}`).set(auth(a.token)).expect(204);
    const db = t.app.get(PrismaService);
    expect(await db.memoryItem.count({ where: { ownerId: a.userId } })).toBe(0);
    const audit = await http().get('/memory/audit').set(auth(a.token)).expect(200);
    expect(audit.body.entries.map((entry: { action: string }) => entry.action).sort()).toEqual([
      'create',
      'delete',
      'update',
    ]);
    expect(JSON.stringify(audit.body)).not.toContain(secret);
    expect(JSON.stringify(audit.body)).not.toContain('수정된 합성 기억');
  });

  it('refuses new or edited health memories but keeps saved ones viewable and deletable', async () => {
    const { a, b } = await twoUsersThreeRooms(t);
    const db = t.app.get(PrismaService);
    const body = {
      category: 'health',
      content: '합성 건강 기억',
      public_field: 'none',
      field_level: 'none',
      source: 'manual',
    };
    await http().post('/memory/items').set(auth(a.token)).send(body).expect(400);
    expect(await db.memoryItem.count({ where: { ownerId: a.userId } })).toBe(0);
    const empty = await http().get('/memory').set(auth(a.token)).expect(200);
    expect(empty.body.categories).toHaveLength(7);
    expect(JSON.stringify(empty.body)).not.toContain('health');

    const saved = await db.memoryItem.create({
      data: {
        ownerId: a.userId,
        category: 'health',
        content: body.content,
        source: 'manual',
        publicField: 'none',
        fieldLevel: 'none',
      },
    });
    const edit = await http()
      .patch(`/memory/items/${saved.id}`)
      .set(auth(a.token))
      .send({ content: '고친 합성 기억', version: 1 })
      .expect(400);
    expect(edit.body.message).toBe('category_unavailable');
    expect(await db.memoryItem.findUniqueOrThrow({ where: { id: saved.id } })).toMatchObject({
      category: 'health',
      content: body.content,
      version: 1,
    });
    const home = await http().get('/memory').set(auth(a.token)).expect(200);
    expect(home.body.categories[0]).toMatchObject({ slug: 'health', confirmed_items: 1 });
    const owned = await http().get('/memory/categories/health').set(auth(a.token)).expect(200);
    expect(owned.body.items).toMatchObject([{ content: body.content, visibility: 'owner_only' }]);
    const other = await http().get('/memory/categories/health').set(auth(b.token)).expect(200);
    expect(other.body.items).toEqual([]);
    await http().delete(`/memory/items/${saved.id}`).set(auth(a.token)).expect(204);
    expect(await db.memoryItem.count({ where: { ownerId: a.userId } })).toBe(0);
  });

  it('drops a health candidate without saving it under any category', async () => {
    const { a, rooms } = await twoUsersThreeRooms(t);
    await t.app
      .get(PrivacySettingsService)
      .change(a.userId, rooms.shared, { scope: 'full_room', consent: true });
    const db = t.app.get(PrismaService);
    await t.app.get(MessagesService).post({
      roomId: rooms.shared,
      userId: a.userId,
      authorKind: 'human',
      text: '나 요즘 커피 끊었어',
    });
    const candidate = await db.memoryCandidate.findFirstOrThrow({ where: { ownerId: a.userId } });
    expect(candidate.category).toBe('food');
    await db.memoryCandidate.update({ where: { id: candidate.id }, data: { category: 'health' } });
    await http()
      .post(`/memory/candidates/utterance/${candidate.id}/decision`)
      .set(auth(a.token))
      .send({ decision: 'remember' })
      .expect(410);
    expect(await db.memoryItem.count({ where: { ownerId: a.userId } })).toBe(0);
    expect(await db.memoryCandidate.count({ where: { ownerId: a.userId } })).toBe(0);
  });

  it('holds only a source reference, allows one owner decision, and invalidates changed messages', async () => {
    const { a, b, rooms } = await twoUsersThreeRooms(t);
    const sender = t.app.get(MessagesService);
    const db = t.app.get(PrismaService);
    const text = '나 요즘 커피 끊었어';
    const post = async () => {
      const result = await sender.post({
        roomId: rooms.shared,
        userId: a.userId,
        text,
        authorKind: 'human',
      });
      if (result.status !== 'posted') throw new Error('Expected a posted message');
      return result.message.id;
    };
    await post();
    expect(await db.memoryCandidate.count({ where: { ownerId: a.userId } })).toBe(0);
    await t.app
      .get(PrivacySettingsService)
      .change(a.userId, rooms.shared, { scope: 'full_room', consent: true });
    const first = await post();
    const stored = await db.memoryCandidate.findFirstOrThrow({ where: { sourceMessageId: first } });
    expect(JSON.stringify(stored)).not.toContain(text);
    expect(await db.memoryItem.count({ where: { ownerId: a.userId } })).toBe(0);
    const list = await http().get('/memory/candidates').set(auth(a.token)).expect(200);
    expect(list.body.utterances).toEqual([
      expect.objectContaining({ id: stored.id, statement: text }),
    ]);
    const others = await http().get('/memory/candidates').set(auth(b.token)).expect(200);
    expect(others.body.utterances).toEqual([]);
    const decide = (id: string, actor: string, decision = 'remember') =>
      http()
        .post(`/memory/candidates/utterance/${id}/decision`)
        .set(auth(actor))
        .send({ decision });
    await decide(stored.id, b.token).expect(410);
    const decisions = await Promise.all([decide(stored.id, a.token), decide(stored.id, a.token)]);
    expect(decisions.map(({ status }) => status).sort()).toEqual([204, 410]);
    expect(await db.memoryItem.findMany({ where: { ownerId: a.userId } })).toEqual([
      expect.objectContaining({ content: text, source: 'conversation', visibility: 'owner_only' }),
    ]);

    const second = await post();
    const stale = await db.memoryCandidate.findFirstOrThrow({ where: { sourceMessageId: second } });
    await db.message.update({ where: { id: second }, data: { version: { increment: 1 } } });
    await decide(stale.id, a.token).expect(410);
    expect(await db.memoryCandidate.findUnique({ where: { id: stale.id } })).toBeNull();

    const third = await post();
    const wrong = await db.memoryCandidate.findFirstOrThrow({ where: { sourceMessageId: third } });
    await decide(wrong.id, a.token, 'wrong').expect(204);
    const suppression = await db.memoryCandidateSuppression.findFirstOrThrow({
      where: { sourceMessageId: third },
    });
    expect(JSON.stringify(suppression)).not.toContain(text);
    expect(await db.memoryItem.count({ where: { ownerId: a.userId } })).toBe(1);
  });
  it('does not expose a source before its candidate is registered', async () => {
    const { a, rooms } = await twoUsersThreeRooms(t);
    await t.app
      .get(PrivacySettingsService)
      .change(a.userId, rooms.shared, { scope: 'full_room', consent: true });
    const db = t.app.get(PrismaService);
    const transaction = db.$transaction.bind(db);
    const where = { roomId: rooms.shared, text: '나 요즘 두유 끊었어' };
    let observed: number | undefined;
    const spy = vi.spyOn(db, '$transaction').mockImplementationOnce(
      (async <T>(operation: (tx: Prisma.TransactionClient) => Promise<T>): Promise<T> =>
        transaction(async (tx) => {
          const result = await operation(tx);
          observed = await db.message.count({ where });
          return result;
        })) as typeof db.$transaction,
    );
    try {
      const posted = await t.app.get(MessagesService).post({
        ...where,
        userId: a.userId,
        authorKind: 'human',
      });
      expect(posted.status).toBe('posted');
      expect(observed).toBe(0);
      expect(await db.memoryCandidate.count({ where: { sourceMessage: where } })).toBe(1);
    } finally {
      spy.mockRestore();
    }
  });
  it('rolls back the message when candidate registration fails (fail-closed)', async () => {
    const { a, rooms } = await twoUsersThreeRooms(t);
    await t.app
      .get(PrivacySettingsService)
      .change(a.userId, rooms.shared, { scope: 'full_room', consent: true });
    const sender = t.app.get(MessagesService);
    const db = t.app.get(PrismaService);
    const text = '나 요즘 녹차 끊었어';
    const where = { roomId: rooms.shared, text };
    const transaction = db.$transaction.bind(db);
    const spy = vi.spyOn(db, '$transaction').mockImplementationOnce(
      (async <T>(operation: (tx: Prisma.TransactionClient) => Promise<T>): Promise<T> =>
        transaction(async (tx) => {
          const wrapped = new Proxy(tx, {
            get(target, prop, receiver) {
              if (prop === 'memoryCandidate') {
                const delegate = Reflect.get(target, prop, receiver);
                return new Proxy(delegate, {
                  get(delegateTarget, delegateProp, delegateReceiver) {
                    if (delegateProp === 'create') {
                      return async () => {
                        throw new Error('candidate registration failed');
                      };
                    }
                    const value = Reflect.get(delegateTarget, delegateProp, delegateReceiver);
                    return typeof value === 'function' ? value.bind(delegateTarget) : value;
                  },
                });
              }
              const value = Reflect.get(target, prop, receiver);
              return typeof value === 'function' ? value.bind(target) : value;
            },
          });
          return operation(wrapped as Prisma.TransactionClient);
        })) as typeof db.$transaction,
    );
    try {
      await expect(
        sender.post({ roomId: rooms.shared, userId: a.userId, authorKind: 'human', text }),
      ).rejects.toThrow('candidate registration failed');
      expect(await db.message.count({ where })).toBe(0);
      expect(
        await db.memoryCandidate.count({ where: { ownerId: a.userId, roomId: rooms.shared } }),
      ).toBe(0);
    } finally {
      spy.mockRestore();
    }
    const posted = await sender.post({
      roomId: rooms.shared,
      userId: a.userId,
      authorKind: 'human',
      text,
    });
    expect(posted.status).toBe('posted');
    expect(await db.message.count({ where })).toBe(1);
    expect(
      await db.memoryCandidate.count({ where: { ownerId: a.userId, roomId: rooms.shared } }),
    ).toBe(1);
  });
});
