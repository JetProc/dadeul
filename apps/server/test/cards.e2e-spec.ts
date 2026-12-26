import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client';
import { Logger } from '@nestjs/common';
import request from 'supertest';
import { CardsService } from '../src/cards/cards.service.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { PrivacySettingsService } from '../src/privacy/privacy-settings.service.js';
import {
  connectAgent,
  connectAgentWithAccess,
  createTestApp,
  FakeClock,
  hasDatabase,
  type TestApp,
  twoUsersThreeRooms,
} from './helpers.js';
import { privacyEdit } from './privacy-edit.js';

// Synthetic values only. The sentinels must never leave the server.
const SECRET_TITLE = 'SENTINEL-야근-7731';
const SECRET_RULE = 'SENTINEL-확정 전에 물어볼 것-7731';
const SECRET_AMOUNT = 77310;

describe.skipIf(!hasDatabase)('card.update (spec 014, e2e, database)', () => {
  let t: TestApp;
  const clock = new FakeClock();
  let world: Awaited<ReturnType<typeof twoUsersThreeRooms>>;
  let client: Client;
  const logs: string[] = [];
  const http = () => request(t.app.getHttpServer());
  const inDays = (d: number) => new Date(clock.now().getTime() + d * 86_400_000).toISOString();

  function card(roomId: string, extra: Record<string, unknown> = {}) {
    return {
      room_id: roomId,
      valid_until: inDays(3),
      availability: [
        { start: '2026-12-26T18:00+09:00', end: '2026-12-26T23:00+09:00', status: 'free' },
      ],
      busy_reasons: [
        { start: '2026-12-24T18:00+09:00', end: '2026-12-24T22:00+09:00', title: SECRET_TITLE },
      ],
      budget: { per_person_max: SECRET_AMOUNT },
      standing_rules: [SECRET_RULE],
      ...extra,
    };
  }
  async function update(roomId: string, c: Record<string, unknown> = card(roomId)) {
    return (await client.callTool({
      name: 'card.update',
      arguments: { room_id: roomId, card: c },
    })) as { isError?: boolean; structuredContent?: Record<string, unknown>; content: unknown };
  }
  const listCards = (roomId: string, token = world.b.token) =>
    http().get(`/rooms/${roomId}/cards`).set('Authorization', `Bearer ${token}`);
  const row = (roomId: string, userId = world.a.userId) =>
    t.app.get(PrismaService).delegationCard.findUnique({
      where: { roomId_userId: { roomId, userId } },
    });

  beforeAll(async () => {
    for (const level of ['log', 'warn', 'error'] as const)
      vi.spyOn(Logger.prototype, level).mockImplementation((m: unknown) => {
        logs.push(String(m));
      });
    t = await createTestApp(undefined, { clock });
    world = await twoUsersThreeRooms(t);
    const token = (await connectAgentWithAccess(t, world.a.token)).access;
    client = new Client({ name: 'cards-e2e', version: '0.0.0' });
    await client.connect(
      new StreamableHTTPClientTransport(new URL(`${t.url}/mcp`), {
        requestInit: { headers: { Authorization: `Bearer ${token}` } },
      }),
    );
  });
  afterAll(async () => {
    await client.close();
    await t.app.close();
    vi.restoreAllMocks();
  });

  it('US1.1, US1.5 stores public and private parts by default levels and names fields only', async () => {
    const roomId = world.rooms.shared;
    const res = await update(roomId);
    expect(res.isError).toBeFalsy();
    expect(res.structuredContent).toMatchObject({
      room_id: roomId,
      public_fields: expect.arrayContaining(['availability', 'busy']),
      private_fields: expect.arrayContaining(['busy_reasons', 'budget', 'standing_rules']),
    });
    const stored = await row(roomId);
    expect(JSON.stringify(stored?.publicPart)).not.toContain('SENTINEL');
    expect(JSON.stringify(stored?.privatePart)).toContain(SECRET_TITLE);
    expect(JSON.stringify(res)).not.toContain('SENTINEL');
    expect(JSON.stringify(res)).not.toContain(String(SECRET_AMOUNT));
  });

  it('US1.2 replaces the whole card', async () => {
    const roomId = world.rooms.shared;
    await update(roomId, {
      room_id: roomId,
      valid_until: inDays(2),
      origin: { station: '강남역' },
    });
    const stored = await row(roomId);
    expect(JSON.stringify(stored)).not.toContain('SENTINEL');
    expect(JSON.stringify(stored)).toContain('강남역');
    await update(roomId);
  });

  it('US1.3, US1.4 refuses mismatched, expired, too long and out-of-room cards with codes only', async () => {
    const roomId = world.rooms.shared;
    const before = await row(roomId);
    const err = (text: string) => ({ isError: true, content: [{ type: 'text', text }] });
    expect(await update(roomId, card(world.rooms.onlyA))).toEqual(err('room_mismatch'));
    expect(await update(roomId, card(roomId, { valid_until: inDays(-1) }))).toEqual(err('expired'));
    expect(await update(roomId, card(roomId, { valid_until: inDays(15) }))).toEqual(
      err('validity_too_long'),
    );
    expect(await update(world.rooms.onlyB, card(world.rooms.onlyB))).toEqual(err('not_found'));
    expect(await row(roomId)).toEqual(before);
    expect(await row(world.rooms.onlyB)).toBeNull();
    const denied = await t.app.get(PrismaService).agentAuditEntry.findMany({
      where: { roomId, ownerId: world.a.userId, kind: 'denied' },
    });
    expect(denied.map((e) => (e.snapshot as { rule?: string }).rule)).toEqual(
      expect.arrayContaining(['room_mismatch', 'expired', 'validity_too_long']),
    );
    for (const e of denied) expect(e.snapshot).toMatchObject({ action: 'card_update' });
    // valid_until must be a strict ISO 8601 time with an offset; the SDK rejects others first.
    const bad = await update(roomId, card(roomId, { valid_until: '2026-13-45 25:00' }));
    expect(bad.isError).toBe(true);
    expect(JSON.stringify(bad)).not.toContain('2026-13-45');
    expect(await row(roomId)).toEqual(before);
  });

  it('records card_update with the version only (018)', async () => {
    const roomId = world.rooms.shared;
    await update(roomId);
    const entry = await t.app.get(PrismaService).agentAuditEntry.findFirst({
      where: { roomId, ownerId: world.a.userId, kind: 'card_update' },
      orderBy: { createdAt: 'desc' },
    });
    expect(entry?.refs).toEqual({ cardVersion: expect.any(String) });
    expect(JSON.stringify(entry)).not.toContain('SENTINEL');
  });

  it('US4 members read public parts only; non-members get 404', async () => {
    const roomId = world.rooms.shared;
    await update(roomId);
    const res = await listCards(roomId).expect(200);
    expect(res.body.cards).toHaveLength(1);
    expect(res.body.cards[0]).toMatchObject({ user_id: world.a.userId });
    expect(JSON.stringify(res.body)).not.toContain('SENTINEL');
    expect(JSON.stringify(res.body)).not.toContain(String(SECRET_AMOUNT));
    await listCards(world.rooms.onlyA).expect(404);
  });

  it('US3 widening and narrowing levels apply from the next read; other rooms are unchanged', async () => {
    const roomId = world.rooms.shared;
    await update(roomId);
    await update(world.rooms.onlyA, card(world.rooms.onlyA));
    const settings = t.app.get(PrivacySettingsService);
    const wide = {
      time: 'details',
      location: 'station',
      budget: 'amount',
      food: 'preferences',
    } as const;
    await settings.change(world.a.userId, roomId, privacyEdit(wide));
    const widened = JSON.stringify((await listCards(roomId).expect(200)).body);
    expect(widened).toContain(SECRET_TITLE);
    expect(widened).toContain(String(SECRET_AMOUNT));
    expect(widened).not.toContain(SECRET_RULE);
    expect(JSON.stringify((await row(world.rooms.onlyA))?.publicPart)).not.toContain('SENTINEL');
    const narrow = { time: 'none', location: 'none', budget: 'none', food: 'none' };
    await settings.change(world.a.userId, roomId, { levels: narrow as never });
    const narrowed = (await listCards(roomId).expect(200)).body;
    expect(JSON.stringify(narrowed)).not.toContain('SENTINEL');
    expect(narrowed.cards[0].public.availability).toBeUndefined();
  });

  it('US2 hides expired cards, purges them, and deletes the card when the owner leaves', async () => {
    const roomId = world.rooms.shared;
    await update(roomId, card(roomId, { valid_until: inDays(1) }));
    // Expire it in place: moving the clock would also expire the agent's access token.
    await t.app.get(PrismaService).delegationCard.update({
      where: { roomId_userId: { roomId, userId: world.a.userId } },
      data: { validUntil: new Date(clock.now().getTime() - 1000) },
    });
    expect((await listCards(roomId).expect(200)).body.cards).toEqual([]);
    expect(await t.app.get(CardsService).purgeExpired()).toBeGreaterThanOrEqual(1);
    expect(await row(roomId)).toBeNull();
    await update(roomId, card(roomId, { valid_until: inDays(1) }));
    await http()
      .post(`/rooms/${roomId}/leave`)
      .set('Authorization', `Bearer ${world.a.token}`)
      .send({ successorId: world.b.userId })
      .expect(204);
    expect(await row(roomId)).toBeNull();
  });

  it('SC-001 keeps sentinels out of the logs', () => {
    expect(logs.join('\n')).not.toContain('SENTINEL');
    expect(logs.join('\n')).not.toContain(String(SECRET_AMOUNT));
  });
});
