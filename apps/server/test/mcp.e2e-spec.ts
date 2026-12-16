import { ToolInputSchemas, ToolName } from '@dadeul/room-protocol';
import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client';
import { Logger } from '@nestjs/common';
import request from 'supertest';
import { z } from 'zod';
import { PrismaService } from '../src/prisma/prisma.service.js';
import {
  connectAgent,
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
    tokenA = (await connectAgent(t, world.a.token)).access;
    tokenB = (await connectAgent(t, world.b.token)).access;
  });
  afterAll(async () => {
    for (const c of clients) await c.close();
    await t.app.close();
  });

  it('US2.1 lists the seven room-protocol tools with the same names and input schemas', async () => {
    const client = await sdkClient(tokenA);
    const { tools } = await client.listTools();
    expect(tools.map((tool) => tool.name).sort()).toEqual(Object.values(ToolName).sort());
    for (const tool of tools) {
      const expected = z.toJSONSchema(ToolInputSchemas[tool.name as ToolName], { io: 'input' });
      const { $schema: _a, ...actual } = tool.inputSchema as Record<string, unknown>;
      const { $schema: _b, ...wanted } = expected as Record<string, unknown>;
      expect(actual, tool.name).toEqual(wanted);
      expect(tool.title, tool.name).toBeTruthy();
      expect(tool.annotations?.readOnlyHint !== undefined, tool.name).toBe(true);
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
      { userId: 'u', grantId: 'g', clientRowId: 'c', scopes: ['rooms:read'], resource: '' },
      {
        listRoomsAudited: async () => {
          throw new AuditWriteFailedError();
        },
        isMember: async () => true,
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

  it('US2.4 unimplemented tools say so; invalid input is rejected before running', async () => {
    const client = await sdkClient(tokenA);
    const before = await snapshot();
    for (const name of ROOM_TOOLS) {
      const res = await client.callTool({ name, arguments: argsFor(name, world.rooms.shared) });
      expect(res, name).toEqual({
        isError: true,
        content: [{ type: 'text', text: 'not_implemented' }],
      });
    }
    const listAll = await client.callTool({ name: 'request.list', arguments: {} });
    expect(listAll.isError).toBe(true);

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

  describe('US4 transport protection', () => {
    it('US4.1 rejects tokens for another resource and unknown tokens', async () => {
      const prisma = t.app.get(PrismaService);
      const other = await connectAgent(t, world.a.token);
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
      tokenA = (await connectAgent(t, world.a.token)).access;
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
      const readOnly = await connectAgent(t, world.b.token, { scope: 'rooms:read' });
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
      tokenB = (await connectAgent(t, world.b.token)).access;
    });

    it('checks the scope inside every tool handler as well', async () => {
      const { createAgentMcpServer } = await import('../src/mcp/mcp-tools.js');
      const { InMemoryTransport } = await import('@modelcontextprotocol/server');
      const server = createAgentMcpServer(
        {
          userId: world.a.userId,
          grantId: 'g',
          clientRowId: 'c',
          scopes: ['rooms:read'],
          resource: '',
        },
        { listRoomsAudited: async () => [], isMember: async () => true },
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
      const limited = (await connectAgent(t, world.b.token)).access;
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
        const fresh = await connectAgent(t, world.a.token);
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
