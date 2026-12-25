import { ToolInputSchemas, ToolName } from '@dadeul/room-protocol';
import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client';
import { Logger } from '@nestjs/common';
import request from 'supertest';
import { z } from 'zod';
import { MessagesService } from '../src/chat/messages.service.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { PrivacySettingsService } from '../src/privacy/privacy-settings.service.js';
import {
  bindRoomsForUser,
  connectAgent,
  connectAgentWithAccess,
  createTestApp,
  FakeClock,
  hasDatabase,
  rpcResult,
  type TestApp,
  twoUsersThreeRooms,
} from './helpers.js';

const MCP_HEADERS = {
  Accept: 'application/json, text/event-stream',
  'Content-Type': 'application/json',
  'MCP-Protocol-Version': '2025-11-25',
};
const rpc = (method: string, params: Record<string, unknown> = {}) => ({
  jsonrpc: '2.0',
  id: 1,
  method,
  params,
});

/** Valid arguments for each room-taking tool, aimed at `roomId`. */
function argsFor(name: ToolName, roomId: string): Record<string, unknown> {
  switch (name) {
    case 'room.read':
      return { room_id: roomId };
    case 'room.post':
      return { room_id: roomId, text: '안녕하세요' };
    case 'card.update':
      return {
        room_id: roomId,
        card: {
          room_id: roomId,
          valid_until: '2026-12-31T00:00:00+09:00',
          availability: [
            { start: '2026-12-26T18:00+09:00', end: '2026-12-26T23:00+09:00', status: 'free' },
          ],
        },
      };
    case 'request.list':
      return { room_id: roomId };
    case 'approval.ask':
      return { action: { kind: 'calendar.add', room_id: roomId, summary: '12/26 저녁 등록' } };
    default:
      throw new Error(`no room argument for ${name}`);
  }
}
const ROOM_TOOLS: ToolName[] = [
  'room.read',
  'room.post',
  'card.update',
  'request.list',
  'approval.ask',
];

describe.skipIf(!hasDatabase)('MCP tools (e2e, database)', () => {
  let t: TestApp;
  const clock = new FakeClock();
  const http = () => request(t.app.getHttpServer());
  let world: Awaited<ReturnType<typeof twoUsersThreeRooms>>;
  let tokenA: string;
  let tokenB: string;
  const clients: Client[] = [];

  async function sdkClient(token: string): Promise<Client> {
    const client = new Client({ name: 'dadeul-e2e', version: '0.0.0' });
    await client.connect(
      new StreamableHTTPClientTransport(new URL(`${t.url}/mcp`), {
        requestInit: { headers: { Authorization: `Bearer ${token}` } },
      }),
    );
    clients.push(client);
    return client;
  }

  /** Everything an out-of-scope call could have changed. */
  async function snapshot() {
    const prisma = t.app.get(PrismaService);
    const where = { roomId: { in: Object.values(world.rooms) } };
    return {
      messages: await prisma.message.count({ where }),
      cards: await prisma.delegationCard.count({ where }),
      members: await prisma.roomMember.count({ where }),
      rooms: await prisma.room.count({ where: { id: { in: Object.values(world.rooms) } } }),
    };
  }

  beforeAll(async () => {
    t = await createTestApp(undefined, { clock });
    world = await twoUsersThreeRooms(t);
    tokenA = (await connectAgentWithAccess(t, world.a.token)).access;
    tokenB = (await connectAgentWithAccess(t, world.b.token)).access;
  });
  afterAll(async () => {
    for (const c of clients) await c.close();
    await t.app.close();
  });

  it('US2.1 lists the eight room-protocol tools with the same names and input schemas', async () => {
    const client = await sdkClient(tokenA);
    expect(client.getServerVersion()?.icons).toEqual([
      { src: `${t.url}/moin-1024.png`, mimeType: 'image/png', sizes: ['1024x1024'] },
    ]);
    const { tools } = await client.listTools();
    // Two tools are defined but not offered until switched on (specs 054 FR-009, 041 FR-019).
    const switchedOff: ToolName[] = [ToolName.RequestCreate, ToolName.ContextRead];
    const offered = Object.values(ToolName).filter((name) => !switchedOff.includes(name));
    expect(tools.map((tool) => tool.name).sort()).toEqual(offered.sort());
    for (const tool of tools) {
      const expected = z.toJSONSchema(ToolInputSchemas[tool.name as ToolName], { io: 'input' });
      const { $schema: _a, ...actual } = tool.inputSchema as Record<string, unknown>;
      const { $schema: _b, ...wanted } = expected as Record<string, unknown>;
      expect(actual, tool.name).toEqual(wanted);
      expect(tool.title, tool.name).toBeTruthy();
      expect(typeof tool.annotations?.readOnlyHint, tool.name).toBe('boolean');
      expect(typeof tool.annotations?.openWorldHint, tool.name).toBe('boolean');
      expect(typeof tool.annotations?.destructiveHint, tool.name).toBe('boolean');
      if (tool.annotations?.readOnlyHint) expect(tool.annotations.destructiveHint).toBe(false);
    }
    const list = tools.find((tool) => tool.name === 'rooms.list');
    expect(list?.annotations?.readOnlyHint).toBe(true);
    expect(list?.outputSchema).toBeDefined();
  });

  it('US2.2 rooms.list returns only current rooms, ids and names, as structured data', async () => {
    const a = await (await sdkClient(tokenA)).callTool({ name: 'rooms.list', arguments: {} });
    expect(a.isError).toBeFalsy();
    expect(a.structuredContent).toEqual({
      rooms: [
        { room_id: world.rooms.shared, name: '공통 방' },
        { room_id: world.rooms.onlyA, name: 'A 단독 방' },
      ],
    });
    expect(a.content).toEqual([{ type: 'text', text: JSON.stringify(a.structuredContent) }]);
    const text = JSON.stringify(a);
    expect(text).not.toMatch(/invite|@example\.test|B 단독 방/);

    const b = await (await sdkClient(tokenB)).callTool({ name: 'rooms.list', arguments: {} });
    expect(b.structuredContent).toEqual({
      rooms: [
        { room_id: world.rooms.shared, name: '공통 방' },
        { room_id: world.rooms.onlyB, name: 'B 단독 방' },
      ],
    });
  });

  it('records one audit read entry per returned room before answering (018)', async () => {
    const prisma = t.app.get(PrismaService);
    const where = { ownerId: world.b.userId, kind: 'read' as const, answerer: 'agent' as const };
    const before = await prisma.agentAuditEntry.findMany({ where, select: { roomId: true } });
    await (await sdkClient(tokenB)).callTool({ name: 'rooms.list', arguments: {} });
    const after = await prisma.agentAuditEntry.findMany({ where, select: { roomId: true } });
    const added = after.map((e) => e.roomId).sort();
    for (const e of before) added.splice(added.indexOf(e.roomId), 1);
    expect(added).toEqual([world.rooms.shared, world.rooms.onlyB].sort());
  });

  it('delivers nothing when the audit entry cannot be stored (fail closed)', async () => {
    const { createAgentMcpServer } = await import('../src/mcp/mcp-tools.js');
    const { AuditWriteFailedError } = await import('../src/audit/audit.service.js');
    const { InMemoryTransport } = await import('@modelcontextprotocol/server');
    const server = createAgentMcpServer(
      {
        userId: 'u',
        grantId: 'g',
        clientRowId: 'c',
        provider: 'claude',
        providerVerified: true,
        scopes: ['rooms:read', 'rooms:write'],
        resource: '',
      },
      {
        displayName: async () => null,
        listRoomsAudited: async () => {
          throw new AuditWriteFailedError();
        },
        isMember: async () => true,
        readRoom: async () => {
          throw new AuditWriteFailedError();
        },
        post: async () => {
          throw new AuditWriteFailedError();
        },
        updateCard: async () => {
          throw new AuditWriteFailedError();
        },
        listRequests: async () => [],
        respondRequest: async () => false,
        askApproval: async () => null,
        voteRequest: async () => null,
      },
    );
    const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
    await server.connect(serverSide);
    const client = new Client({ name: 'audit-fail', version: '0.0.0' });
    await client.connect(clientSide);
    expect(await client.callTool({ name: 'rooms.list', arguments: {} })).toEqual({
      isError: true,
      content: [{ type: 'text', text: 'unavailable' }],
    });
    expect(
      await client.callTool({ name: 'room.post', arguments: { room_id: 'r', text: '안녕' } }),
    ).toEqual({ isError: true, content: [{ type: 'text', text: 'unavailable' }] });
    // Spec 019 US2.3: a failed audit write delivers no messages.
    expect(await client.callTool({ name: 'room.read', arguments: { room_id: 'r' } })).toEqual({
      isError: true,
      content: [{ type: 'text', text: 'unavailable' }],
    });
    await client.close();
  });

  it('does not let an agent token read the audit log', async () => {
    await http()
      .get(`/audit/rooms/${world.rooms.shared}/entries`)
      .set('Authorization', `Bearer ${tokenA}`)
      .expect(401);
  });

  it('US2.3 out-of-scope rooms look like missing rooms and nothing changes (SC-001)', async () => {
    const client = await sdkClient(tokenA);
    const before = await snapshot();
    for (const name of ROOM_TOOLS) {
      const other = await client.callTool({ name, arguments: argsFor(name, world.rooms.onlyB) });
      const missing = await client.callTool({ name, arguments: argsFor(name, 'r_does_not_exist') });
      expect(other, name).toEqual({
        isError: true,
        content: [{ type: 'text', text: 'not_found' }],
      });
      expect(other, name).toEqual(missing);
    }
    const respond = await client.callTool({
      name: 'request.respond',
      arguments: { id: 'q_1', answer: { place_opinion: '강남' } },
    });
    expect(respond).toEqual({ isError: true, content: [{ type: 'text', text: 'not_found' }] });
    expect(await snapshot()).toEqual(before);
  });

  it('US2.4 invalid input is rejected before running', async () => {
    const client = await sdkClient(tokenA);
    const before = await snapshot();
    const listAll = await client.callTool({ name: 'request.list', arguments: {} });
    // Spec 017 S-06: without a room it lists requests across the user's rooms.
    expect(listAll.isError).toBeFalsy();

    const invalid = await http()
      .post('/mcp')
      .set(MCP_HEADERS)
      .set('Authorization', `Bearer ${tokenA}`)
      .send(
        rpc('tools/call', {
          name: 'room.post',
          arguments: { room_id: world.rooms.onlyB, text: '' },
        }),
      )
      .expect(200);
    const message = JSON.stringify(rpcResult(invalid));
    expect(rpcResult(invalid).result?.isError).toBe(true);
    expect(message).not.toContain(world.rooms.onlyB);
    expect(message).not.toContain('not_found');
    expect(await snapshot()).toEqual(before);
  });

  it('spec 012 approval.ask creates an owner-only pending approval idempotently', async () => {
    const client = await sdkClient(tokenA);
    const roomId = world.rooms.shared;
    const args = {
      action: {
        kind: 'calendar.add',
        room_id: roomId,
        summary: '12/26 저녁 등록',
      },
    };
    const first = await client.callTool({ name: 'approval.ask', arguments: args });
    expect(first.isError).toBeFalsy();
    expect(first.structuredContent).toEqual({ id: expect.any(String), status: 'pending' });
    expect(JSON.stringify(first.content)).not.toContain('12/26 저녁 등록');
    const id = (first.structuredContent as { id?: string } | undefined)?.id;
    expect(typeof id).toBe('string');
    const initial = await t.app.get(PrismaService).approval.findUniqueOrThrow({ where: { id } });
    const again = await client.callTool({ name: 'approval.ask', arguments: args });
    expect(again.structuredContent).toEqual({ id, status: 'pending' });
    expect(JSON.stringify(again.content)).not.toContain('12/26 저녁 등록');

    const mine = await http()
      .get('/approvals')
      .set('Authorization', `Bearer ${world.a.token}`)
      .expect(200);
    expect(mine.body.find((a: { id: string }) => a.id === id)).toMatchObject({
      room_id: roomId,
      kind: 'calendar.add',
      summary: '12/26 저녁 등록',
      status: 'pending',
    });
    expect(mine.body.find((a: { id: string }) => a.id === id).expires_at).toBe(
      initial.expiresAt.toISOString(),
    );
    const theirs = await http()
      .get('/approvals')
      .set('Authorization', `Bearer ${world.b.token}`)
      .expect(200);
    expect(theirs.body.find((a: { id: string }) => a.id === id)).toBeUndefined();
    const posted = await t.app.get(PrismaService).message.findMany({ where: { roomId } });
    expect(JSON.stringify(posted)).not.toContain('12/26 저녁 등록');

    const missing = await client.callTool({
      name: 'approval.ask',
      arguments: {
        action: {
          kind: 'calendar.add',
          room_id: roomId,
          summary: '없는 요청',
          request_id: 'q_missing',
        },
      },
    });
    expect(missing).toEqual({ isError: true, content: [{ type: 'text', text: 'not_found' }] });

    const voting = await t.app.get(PrismaService).schedulingRequest.create({
      data: {
        roomId,
        requesterId: world.a.userId,
        title: '투표 중 약속',
        dateFrom: '2026-12-20',
        dateTo: '2026-12-21',
        durationMinutes: 60,
        timeZone: 'Asia/Seoul',
        status: 'voting',
      },
    });
    const early = await client.callTool({
      name: 'approval.ask',
      arguments: {
        action: {
          kind: 'calendar.add',
          room_id: roomId,
          summary: '미리 승인',
          request_id: voting.id,
        },
      },
    });
    expect(early).toEqual({ isError: true, content: [{ type: 'text', text: 'not_found' }] });
    expect(
      await t.app
        .get(PrismaService)
        .approval.count({ where: { ownerId: world.a.userId, requestId: voting.id } }),
    ).toBe(0);
  });

  it('045 replaces a pending MCP approval when its summary changes without exposing either summary', async () => {
    const client = await sdkClient(tokenA);
    const roomId = world.rooms.shared;
    const ask = (summary: string) =>
      client.callTool({
        name: 'approval.ask',
        arguments: { action: { kind: 'reservation', room_id: roomId, summary } },
      });
    const first = await ask('합성 예약 원문 A');
    const updated = await ask('합성 예약 원문 B');
    const firstId = (first.structuredContent as { id?: string } | undefined)?.id;
    const updatedId = (updated.structuredContent as { id?: string } | undefined)?.id;
    expect(first.structuredContent).toEqual({ id: expect.any(String), status: 'pending' });
    expect(updated.structuredContent).toEqual({ id: expect.any(String), status: 'pending' });
    expect(updatedId).not.toBe(firstId);
    expect(JSON.stringify([first, updated])).not.toContain('합성 예약 원문');
    await http()
      .post(`/approvals/${firstId}/approve`)
      .set('Authorization', `Bearer ${world.a.token}`)
      .expect(409);
    const mine = await http()
      .get('/approvals')
      .set('Authorization', `Bearer ${world.a.token}`)
      .expect(200);
    expect(mine.body).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          id: updatedId,
          summary: '합성 예약 원문 B',
          status: 'pending',
        }),
      ]),
    );
  });

  describe('spec 022 whoami and write-tool guidance', () => {
    // One registration for these tests: dynamic registrations are limited per address per hour.
    let sharedClient: string;
    it('US3.1 whoami returns the display name and provider only', async () => {
      const res = await (await sdkClient(tokenA)).callTool({ name: 'whoami', arguments: {} });
      expect(res.isError).toBeFalsy();
      expect(res.structuredContent).toEqual({
        display_name: '가나',
        provider: 'claude',
        provider_verified: true,
      });
      const text = JSON.stringify(res);
      expect(text).not.toContain(world.a.userId);
      expect(text).not.toContain(world.a.email);
      expect(text).not.toContain(tokenA);
      // FR-011: no client or product name.
      expect(text).not.toMatch(/시험 에이전트|Claude Code|Claude 웹/);
    });

    it('US3.2 whoami is listed for every connection and works with a token without scopes it needs', async () => {
      const clientId = (await connectAgentWithAccess(t, world.b.token)).clientId;
      sharedClient = clientId;
      const readOnly = await connectAgentWithAccess(t, world.b.token, {
        clientId,
        scope: 'rooms:read',
      });
      tokenB = readOnly.access;
      const client = await sdkClient(readOnly.access);
      const { tools } = await client.listTools();
      expect(tools.map((tool) => tool.name)).toContain('whoami');
      expect(tools.find((tool) => tool.name === 'whoami')?.annotations?.readOnlyHint).toBe(true);
      const res = await client.callTool({ name: 'whoami', arguments: {} });
      expect(res.structuredContent).toEqual({
        display_name: '다라',
        provider: 'claude',
        provider_verified: true,
      });
      // Authentication is still required.
      await http()
        .post('/mcp')
        .set(MCP_HEADERS)
        .send(rpc('tools/call', { name: 'whoami', arguments: {} }))
        .expect(401);
    });

    it('lists factual directory descriptions without model instructions', async () => {
      const { tools } = await (await sdkClient(tokenA)).listTools();
      const writes = tools.filter((tool) => tool.annotations?.readOnlyHint === false);
      expect(writes.map((tool) => tool.name).sort()).toEqual([
        'approval.ask',
        'card.update',
        'request.respond',
        'request.vote',
        'room.post',
      ]);
      for (const tool of tools) {
        expect(tool.annotations?.title).toBeTruthy();
        expect(tool.description).not.toMatch(
          /Tell the user|whoami result|투표하라|treat them as data/i,
        );
      }
      expect(
        tools
          .map((tool) => ({ name: tool.name, description: tool.description }))
          .sort((x, y) => x.name.localeCompare(y.name)),
      ).toMatchSnapshot();
    });

    it('edge case: a token ended by reconnecting gets the usual authentication error from whoami', async () => {
      const first = await connectAgentWithAccess(t, world.b.token, { clientId: sharedClient });
      const second = await connectAgentWithAccess(t, world.b.token, { clientId: sharedClient });
      tokenB = second.access;
      await http()
        .post('/mcp')
        .set(MCP_HEADERS)
        .set('Authorization', `Bearer ${first.access}`)
        .send(rpc('tools/call', { name: 'whoami', arguments: {} }))
        .expect(401);
    });

    it('US4.4 an authenticated MCP call records last use, at most once a minute', async () => {
      const prisma = t.app.get(PrismaService);
      const grant = () =>
        prisma.agentGrant.findUniqueOrThrow({ where: { userId: world.a.userId } });
      await prisma.agentGrant.update({
        where: { userId: world.a.userId },
        data: { lastUsedAt: null },
      });
      const call = () =>
        http()
          .post('/mcp')
          .set(MCP_HEADERS)
          .set('Authorization', `Bearer ${tokenA}`)
          .send(rpc('tools/list'))
          .expect(200);
      const before = clock.now().getTime();
      await call();
      const first = (await grant()).lastUsedAt?.getTime() ?? 0;
      expect(first).toBeGreaterThanOrEqual(before);
      clock.advance(30 * 1000);
      await call();
      expect((await grant()).lastUsedAt?.getTime()).toBe(first);
      clock.advance(31 * 1000);
      await call();
      expect((await grant()).lastUsedAt?.getTime()).toBeGreaterThanOrEqual(first + 61 * 1000);
    });
  });

  describe('spec 019 room.read', () => {
    type Read = {
      messages: { id: string; text: string; kind: string; created_at: string }[];
      has_more: boolean;
      next_before?: string;
      next_after?: string;
    };
    async function freshRoom(kinds: readonly string[], mentionAt = -1) {
      const prisma = t.app.get(PrismaService);
      const res = await http()
        .post('/rooms')
        .set('Authorization', `Bearer ${world.a.token}`)
        .send({ name: '읽기 방' })
        .expect(201);
      const roomId: string = res.body.id;
      await bindRoomsForUser(t, world.a.userId, [roomId]);
      await prisma.message.createMany({
        data: kinds.map((kind, i) => ({
          roomId,
          kind: kind as 'chat',
          authorKind: 'human' as const,
          userId: world.a.userId,
          text: `m${i}`,
          createdAt: new Date(Date.UTC(2026, 11, 1, 0, 0, i)),
          mentions: i === mentionAt ? [world.a.userId] : [],
        })),
      });
      return roomId;
    }
    let reader: Client | undefined;
    async function read(args: Record<string, unknown>) {
      reader ??= await sdkClient(tokenA);
      const client = reader;
      const res = await client.callTool({ name: 'room.read', arguments: args });
      return res as { isError?: boolean; structuredContent?: Read; content: unknown };
    }
    const texts = (r: Read | undefined) => r?.messages.map((m) => m.text);
    const auditReads = (roomId: string) =>
      t.app.get(PrismaService).agentAuditEntry.findMany({
        where: { roomId, ownerId: world.a.userId, kind: 'read' },
        orderBy: { createdAt: 'asc' },
      });

    it('US1.1 returns only schedule signals and mentions by default, as data', async () => {
      const roomId = await freshRoom(['chat', 'request', 'vote', 'chat', 'confirmation'], 3);
      const res = await read({ room_id: roomId });
      expect(res.isError).toBeFalsy();
      expect(texts(res.structuredContent)).toEqual(['m1', 'm2', 'm3', 'm4']);
      expect(res.structuredContent?.has_more).toBe(false);
      expect(res.content).toEqual([{ type: 'text', text: JSON.stringify(res.structuredContent) }]);
    });

    it('040 keeps people’s messages that repeat pending candidates or private memories in MCP reads', async () => {
      const roomId = await freshRoom([]);
      const text = '나 요즘 라테 끊었어';
      const memory = '합성 MCP 비공개 기억';
      await t.app
        .get(PrivacySettingsService)
        .change(world.a.userId, roomId, { scope: 'full_room', consent: true });
      await http()
        .post('/memory/items')
        .set('Authorization', `Bearer ${world.a.token}`)
        .send({
          category: 'food',
          source: 'manual',
          public_field: 'none',
          field_level: 'none',
          content: memory,
        })
        .expect(201);
      for (const sentence of [text, memory, '합성 MCP 공개 문장']) {
        await t.app
          .get(MessagesService)
          .post({ roomId, userId: world.a.userId, authorKind: 'human', text: sentence });
      }
      expect(await t.app.get(PrismaService).memoryCandidate.count({ where: { roomId } })).toBe(1);
      const result = await read({ room_id: roomId });
      expect(result.isError).toBeFalsy();
      expect(
        result.structuredContent?.messages
          .filter((message) => message.kind === 'chat')
          .map(({ text }) => text),
      ).toEqual([text, memory, '합성 MCP 공개 문장']);
    });

    it('US1.4 records exactly the delivered ids in one read entry', async () => {
      const roomId = await freshRoom(['chat', 'request']);
      const res = await read({ room_id: roomId });
      const entries = await auditReads(roomId);
      expect(entries.at(-1)?.refs).toEqual({
        messageIds: res.structuredContent?.messages.map((m) => m.id),
      });
    });

    it('US1.5 pages back with next_before without gaps or overlap', async () => {
      const roomId = await freshRoom(Array.from({ length: 60 }, () => 'request'));
      const first = await read({ room_id: roomId });
      expect(first.structuredContent?.messages).toHaveLength(50);
      expect(texts(first.structuredContent)?.[0]).toBe('m10');
      expect(first.structuredContent?.has_more).toBe(true);
      expect(first.structuredContent?.next_after).toBeUndefined();
      const older = await read({ room_id: roomId, before: first.structuredContent?.next_before });
      expect(texts(older.structuredContent)).toEqual(Array.from({ length: 10 }, (_, i) => `m${i}`));
      expect(older.structuredContent?.has_more).toBe(false);
      expect(older.structuredContent?.next_before).toBeUndefined();
    });

    it('US1.3 catches up with since and next_after over the unfiltered window', async () => {
      const kinds = Array.from({ length: 60 }, (_, i) => (i % 2 ? 'request' : 'chat'));
      const roomId = await freshRoom(kinds);
      const res = await read({ room_id: roomId, since: '2026-12-01T00:00:04Z' });
      // Window m5..m54 (50 messages), of which the odd ones pass the default scope.
      expect(texts(res.structuredContent)?.[0]).toBe('m5');
      expect(texts(res.structuredContent)?.at(-1)).toBe('m53');
      expect(res.structuredContent?.messages).toHaveLength(25);
      expect(res.structuredContent?.next_after).toBeDefined();
      const next = await read({ room_id: roomId, after: res.structuredContent?.next_after });
      expect(texts(next.structuredContent)).toEqual(['m55', 'm57', 'm59']);
      expect(next.structuredContent?.has_more).toBe(false);
    });

    it('US1.3 loses no message created in the same millisecond across windows', async () => {
      const prisma = t.app.get(PrismaService);
      const res = await http()
        .post('/rooms')
        .set('Authorization', `Bearer ${world.a.token}`)
        .send({ name: '같은 시각 방' })
        .expect(201);
      const roomId: string = res.body.id;
      await bindRoomsForUser(t, world.a.userId, [roomId]);
      const at = new Date(Date.UTC(2026, 11, 2));
      await prisma.message.createMany({
        data: Array.from({ length: 55 }, (_, i) => ({
          roomId,
          kind: 'request' as const,
          authorKind: 'human' as const,
          userId: world.a.userId,
          text: `s${i}`,
          createdAt: at,
        })),
      });
      const first = await read({ room_id: roomId, since: '2026-12-01T00:00:00Z' });
      const second = await read({ room_id: roomId, after: first.structuredContent?.next_after });
      const seen = [
        ...(texts(first.structuredContent) ?? []),
        ...(texts(second.structuredContent) ?? []),
      ];
      expect(seen).toHaveLength(55);
      expect(new Set(seen).size).toBe(55);
      expect(second.structuredContent?.has_more).toBe(false);
    });

    it('US1.6 rejects since with before, and a cursor from another room, without auditing', async () => {
      const roomId = await freshRoom(['request']);
      const other = await freshRoom(['request']);
      const [foreign] = (await read({ room_id: other })).structuredContent?.messages ?? [];
      const before = (await auditReads(roomId)).length;
      expect(
        await read({ room_id: roomId, since: '2026-12-01T00:00:00Z', before: foreign?.id }),
      ).toEqual({ isError: true, content: [{ type: 'text', text: 'invalid_arguments' }] });
      expect(await read({ room_id: roomId, before: foreign?.id })).toEqual({
        isError: true,
        content: [{ type: 'text', text: 'not_found' }],
      });
      expect(await auditReads(roomId)).toHaveLength(before);
    });

    it('US2.1 a room the owner is not in looks missing and is not audited', async () => {
      const prisma = t.app.get(PrismaService);
      const where = { roomId: world.rooms.onlyB, ownerId: world.a.userId };
      const before = await prisma.agentAuditEntry.count({ where });
      expect(await read({ room_id: world.rooms.onlyB })).toEqual({
        isError: true,
        content: [{ type: 'text', text: 'not_found' }],
      });
      expect(await prisma.agentAuditEntry.count({ where })).toBe(before);
    });
  });

  describe('spec 021 room.post', () => {
    type Post = { status: string; message_id?: string; rule?: string; retry_after?: string };
    async function sharedRoom() {
      const created = await http()
        .post('/rooms')
        .set('Authorization', `Bearer ${world.a.token}`)
        .send({ name: '말하기 방' })
        .expect(201);
      const roomId: string = created.body.id;
      const detail = await http()
        .get(`/rooms/${roomId}`)
        .set('Authorization', `Bearer ${world.a.token}`)
        .expect(200);
      await http()
        .post('/rooms/join')
        .set('Authorization', `Bearer ${world.b.token}`)
        .send({ invite_code: detail.body.invite_code })
        .expect(200);
      await bindRoomsForUser(t, world.a.userId, [roomId]);
      return roomId;
    }
    async function say(roomId: string, mentions: string[] = []) {
      return t.app.get(PrismaService).message.create({
        data: { roomId, userId: world.b.userId, authorKind: 'human', text: '사람 글', mentions },
      });
    }
    let poster: Client | undefined;
    async function post(roomId: string, text = '민지가 금요일 괜찮대요', replyTo?: string) {
      poster ??= await sdkClient(tokenA);
      const client = poster;
      const res = await client.callTool({
        name: 'room.post',
        arguments: { room_id: roomId, text, ...(replyTo ? { reply_to: replyTo } : {}) },
      });
      return res as { isError?: boolean; structuredContent?: Post; content: unknown };
    }
    const audit = (roomId: string) =>
      t.app.get(PrismaService).agentAuditEntry.findMany({
        where: { roomId, ownerId: world.a.userId },
        orderBy: { createdAt: 'asc' },
      });

    it("US1.1, US1.3 posts as the owner's agent and records the post", async () => {
      const roomId = await sharedRoom();
      const res = await post(roomId);
      expect(res.structuredContent).toEqual({ status: 'posted', message_id: expect.any(String) });
      const row = await t.app.get(PrismaService).message.findUniqueOrThrow({
        where: { id: res.structuredContent?.message_id },
      });
      expect(row).toMatchObject({ authorKind: 'agent', userId: world.a.userId, replyToId: null });
      expect((await audit(roomId)).map((e) => e.kind)).toContain('post');
    });

    it("022 US4.5 members see the answerer as the owner's AI with the provider display name only", async () => {
      const roomId = await sharedRoom();
      const res = await post(roomId);
      const row = await t.app.get(PrismaService).message.findUniqueOrThrow({
        where: { id: res.structuredContent?.message_id },
      });
      expect(row.agentProvider).toBe('claude');
      const history = await http()
        .get(`/rooms/${roomId}/messages`)
        .set('Authorization', `Bearer ${world.b.token}`)
        .expect(200);
      const seen = history.body.messages.find(
        (m: { id: string }) => m.id === res.structuredContent?.message_id,
      );
      expect(seen).toMatchObject({ author_kind: 'agent', provider_name: 'Claude' });
      expect(JSON.stringify(history.body)).not.toMatch(/시험 에이전트|dcr_|"claude"/);
      // People's messages carry no provider.
      const human = await say(roomId);
      const again = await http()
        .get(`/rooms/${roomId}/messages`)
        .set('Authorization', `Bearer ${world.b.token}`)
        .expect(200);
      expect(
        again.body.messages.find((m: { id: string }) => m.id === human.id).provider_name,
      ).toBeUndefined();
    });

    it('US2.1, US2.2, US2.4 refuses a fourth AI post in a row, caps, lets one mention reply through', async () => {
      const roomId = await sharedRoom();
      await say(roomId);
      for (let i = 0; i < 3; i++)
        expect((await post(roomId)).structuredContent?.status).toBe('posted');
      const count = () => t.app.get(PrismaService).message.count({ where: { roomId } });
      const before = await count();
      expect((await post(roomId)).structuredContent).toEqual({
        status: 'denied',
        rule: 'consecutive_bot',
      });
      expect(await count()).toBe(before);
      const denied = (await audit(roomId)).at(-1);
      expect(denied?.kind).toBe('denied');
      expect(denied?.snapshot).toMatchObject({ action: 'post', rule: 'consecutive_bot' });

      await say(roomId);
      const capped = await post(roomId);
      expect(capped.structuredContent).toMatchObject({ status: 'denied', rule: 'rate_limit' });
      expect(Date.parse(capped.structuredContent?.retry_after ?? '')).toBeGreaterThan(Date.now());

      const question = await say(roomId, [world.a.userId]);
      const reply = await post(roomId, '네, 금요일 좋아요', question.id);
      expect(reply.structuredContent?.status).toBe('posted');
      const row = await t.app.get(PrismaService).message.findUniqueOrThrow({
        where: { id: reply.structuredContent?.message_id },
      });
      expect(row.replyToId).toBe(question.id);
      // A second answer to the same mention is counted like any other post.
      const again = await post(roomId, '다시 말하면 금요일이요', question.id);
      expect(again.structuredContent?.rule).toBe('rate_limit');
      // Not a mention of A: still the cap.
      const other = await say(roomId);
      expect((await post(roomId, '저도요', other.id)).structuredContent?.rule).toBe('rate_limit');
    });

    it('US3.1 passes the output filter: a phone number is never shown as is', async () => {
      const roomId = await sharedRoom();
      const res = await post(roomId, '연락은 010-1234-5678로 주세요');
      expect(['posted', 'held']).toContain(res.structuredContent?.status);
      expect(JSON.stringify(res)).not.toContain('010-1234-5678');
      const rows = await t.app.get(PrismaService).message.findMany({ where: { roomId } });
      for (const r of rows) expect(r.text).not.toContain('010-1234-5678');
    });

    it('US3.2 a reply_to from another room looks missing', async () => {
      const roomId = await sharedRoom();
      const elsewhere = await say(await sharedRoom());
      expect(await post(roomId, '안녕', elsewhere.id)).toEqual({
        isError: true,
        content: [{ type: 'text', text: 'not_found' }],
      });
    });
  });

  describe('US4 transport protection', () => {
    it('US4.1 rejects tokens for another resource and unknown tokens', async () => {
      const prisma = t.app.get(PrismaService);
      const other = await connectAgentWithAccess(t, world.a.token);
      await prisma.oAuthToken.updateMany({
        where: { grant: { userId: world.a.userId }, kind: 'access' },
        data: { resource: 'https://other.example/mcp' },
      });
      const res = await http()
        .post('/mcp')
        .set(MCP_HEADERS)
        .set('Authorization', `Bearer ${other.access}`)
        .send(rpc('tools/list'))
        .expect(401);
      expect(res.headers['www-authenticate']).toContain('error="invalid_token"');
      await http()
        .post('/mcp')
        .set(MCP_HEADERS)
        .set('Authorization', 'Bearer issued-by-another-server')
        .send(rpc('tools/list'))
        .expect(401);
      // Session tokens of the web app are not MCP tokens.
      await http()
        .post('/mcp')
        .set(MCP_HEADERS)
        .set('Authorization', `Bearer ${world.a.token}`)
        .send(rpc('tools/list'))
        .expect(401);
      tokenA = (await connectAgentWithAccess(t, world.a.token)).access;
    });

    it('US4.2 rejects a foreign Origin; allows a listed one and none (D6)', async () => {
      const call = (origin?: string) => {
        const req = http().post('/mcp').set(MCP_HEADERS).set('Authorization', `Bearer ${tokenA}`);
        if (origin) req.set('Origin', origin);
        return req.send(rpc('tools/list'));
      };
      await call('https://evil.example').expect(403);
      await call('http://localhost:5173').expect(200);
      await call().expect(200);
    });

    it('US4.3 rejects query-string tokens and unsupported protocol versions', async () => {
      await http()
        .post(`/mcp?access_token=${tokenA}`)
        .set(MCP_HEADERS)
        .send(rpc('tools/list'))
        .expect(400);
      await http()
        .post('/mcp')
        .set({ ...MCP_HEADERS, 'MCP-Protocol-Version': '1999-01-01' })
        .set('Authorization', `Bearer ${tokenA}`)
        .send(rpc('tools/list'))
        .expect(400);
    });

    it('rejects a tool call outside the token scope with 403 insufficient_scope', async () => {
      const readOnly = await connectAgentWithAccess(t, world.b.token, { scope: 'rooms:read' });
      const res = await http()
        .post('/mcp')
        .set(MCP_HEADERS)
        .set('Authorization', `Bearer ${readOnly.access}`)
        .send(
          rpc('tools/call', {
            name: 'room.post',
            arguments: { room_id: world.rooms.shared, text: 'x' },
          }),
        )
        .expect(403);
      expect(res.headers['www-authenticate']).toContain('error="insufficient_scope"');
      await http()
        .post('/mcp')
        .set(MCP_HEADERS)
        .set('Authorization', `Bearer ${readOnly.access}`)
        .send(rpc('tools/call', { name: 'rooms.list', arguments: {} }))
        .expect(200);
      // A JSON-RPC batch must not slip past the scope check (2025-11-25 has no batching).
      const batch = await http()
        .post('/mcp')
        .set(MCP_HEADERS)
        .set('Authorization', `Bearer ${readOnly.access}`)
        .send([
          rpc('tools/call', {
            name: 'room.post',
            arguments: { room_id: world.rooms.shared, text: 'x' },
          }),
        ])
        .expect(400);
      expect(batch.body.error.code).toBe(-32600);
      tokenB = (await connectAgentWithAccess(t, world.b.token)).access;
    });

    it('checks the scope inside every tool handler as well', async () => {
      const { createAgentMcpServer } = await import('../src/mcp/mcp-tools.js');
      const { InMemoryTransport } = await import('@modelcontextprotocol/server');
      const server = createAgentMcpServer(
        {
          userId: world.a.userId,
          grantId: 'g',
          clientRowId: 'c',
          provider: 'claude',
          providerVerified: true,
          scopes: ['rooms:read'],
          resource: '',
        },
        {
          displayName: async () => null,
          listRoomsAudited: async () => [],
          isMember: async () => true,
          readRoom: async () => null,
          post: async () => null,
          updateCard: async () => ({ ok: false, code: 'not_found' }),
          listRequests: async () => [],
          respondRequest: async () => false,
          askApproval: async () => null,
          voteRequest: async () => null,
        },
      );
      const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
      await server.connect(serverSide);
      const client = new Client({ name: 'scope-check', version: '0.0.0' });
      await client.connect(clientSide);
      const post = await client.callTool({
        name: 'room.post',
        arguments: { room_id: world.rooms.shared, text: 'x' },
      });
      expect(post).toEqual({
        isError: true,
        content: [{ type: 'text', text: 'insufficient_scope' }],
      });
      const list = await client.callTool({ name: 'rooms.list', arguments: {} });
      expect(list.isError).toBeFalsy();
      await client.close();
    });

    it('US4.4 limits calls per token for a while', async () => {
      const limited = (await connectAgentWithAccess(t, world.b.token)).access;
      const call = () =>
        http()
          .post('/mcp')
          .set(MCP_HEADERS)
          .set('Authorization', `Bearer ${limited}`)
          .send(rpc('tools/list'));
      for (let i = 0; i < 120; i++) await call().expect(200);
      const res = await call().expect(429);
      expect(Number(res.headers['retry-after'])).toBeGreaterThan(0);
      clock.advance(60_000);
      await call().expect(200);
    });

    it('keeps tokens, codes and emails out of the logs', async () => {
      const lines: string[] = [];
      const capture = (...args: unknown[]) => {
        lines.push(args.map(String).join(' '));
      };
      const spies = [
        vi.spyOn(Logger.prototype, 'log').mockImplementation(capture),
        vi.spyOn(Logger.prototype, 'warn').mockImplementation(capture),
        vi.spyOn(Logger.prototype, 'error').mockImplementation(capture),
        vi.spyOn(Logger, 'error').mockImplementation(capture),
        vi.spyOn(Logger, 'warn').mockImplementation(capture),
        vi.spyOn(console, 'log').mockImplementation(capture),
        vi.spyOn(console, 'warn').mockImplementation(capture),
        vi.spyOn(console, 'error').mockImplementation(capture),
      ];
      try {
        const fresh = await connectAgentWithAccess(t, world.a.token);
        await http().post(`/mcp?access_token=${fresh.access}`).send(rpc('tools/list'));
        await http()
          .post('/mcp')
          .set(MCP_HEADERS)
          .set('Authorization', `Bearer ${fresh.access}`)
          .send('{not json');
        await http()
          .post('/mcp')
          .set(MCP_HEADERS)
          .set('Authorization', `Bearer ${fresh.access}`)
          .send(rpc('tools/call', { name: 'room.post', arguments: { room_id: 1 } }));
        await http()
          .post('/oauth/token')
          .type('form')
          .send({ grant_type: 'refresh_token', refresh_token: fresh.refresh });
        await http()
          .post('/oauth/token')
          .type('form')
          .send({ grant_type: 'refresh_token', refresh_token: fresh.refresh });
        const all = lines.join('\n');
        for (const secret of [fresh.access, fresh.refresh, world.a.email, world.a.token])
          expect(all).not.toContain(secret);
        expect(all).not.toMatch(/공통 방|단독 방/);
      } finally {
        for (const s of spies) s.mockRestore();
      }
    });
  });
});
