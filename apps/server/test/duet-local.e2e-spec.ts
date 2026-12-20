import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client';
import request from 'supertest';
import { MessagesService } from '../src/chat/messages.service.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { ProxyRuntime } from '../src/proxy/proxy-runtime.js';
import {
  connectAgent,
  connectAgentWithAccess,
  createTestApp,
  hasDatabase,
  twoUsersThreeRooms,
} from './helpers.js';

it.skipIf(!hasDatabase)(
  '#17: two local OAuth clients share cards, get a proxy reply and respond to a request',
  async () => {
    const privateRule = 'SYNTHETIC-PRIVATE-RULE';
    const proxyReply = '저녁에 시간이 비어 있대요';
    const proxyModel = {
      reply: vi.fn(async () => proxyReply),
    };
    const t = await createTestApp(undefined, { proxyModel });
    const clients = [
      new Client({ name: 'Duet local A', version: '0.0.0' }),
      new Client({ name: 'Duet local B', version: '0.0.0' }),
    ] as const;
    try {
      const { a, b, rooms } = await twoUsersThreeRooms(t);
      const roomId = rooms.shared;
      const now = Date.now();
      const day = new Date(now + 3 * 86_400_000).toISOString().slice(0, 10);
      const validUntil = new Date(now + 5 * 86_400_000).toISOString();
      for (const [user, client] of [
        [a, clients[0]],
        [b, clients[1]],
      ] as const) {
        const { access } = await connectAgentWithAccess(t, user.token);
        await client.connect(
          new StreamableHTTPClientTransport(new URL('/mcp', t.url), {
            requestInit: { headers: { Authorization: `Bearer ${access}` } },
          }),
        );
        const result = await client.callTool({
          name: 'card.update',
          arguments: {
            room_id: roomId,
            card: {
              room_id: roomId,
              valid_until: validUntil,
              availability: [
                { start: `${day}T18:00:00+09:00`, end: `${day}T23:00:00+09:00`, status: 'free' },
              ],
              standing_rules: [privateRule],
            },
          },
        });
        expect(result.isError).toBeFalsy();
        expect(result.structuredContent).toMatchObject({ room_id: roomId });
      }

      const question = await t.app.get(MessagesService).post({
        roomId,
        userId: a.userId,
        authorKind: 'human',
        text: '저녁 시간 괜찮아?',
        mentions: [b.userId],
      });
      if (question.status !== 'posted') throw new Error('Synthetic question was not posted');
      await t.app.get(ProxyRuntime).onHumanMessage(question.message);
      expect(proxyModel.reply).toHaveBeenCalledOnce();
      expect(JSON.stringify(proxyModel.reply.mock.calls)).not.toContain(privateRule);

      const db = t.app.get(PrismaService);
      expect(
        await db.message.findFirst({ where: { roomId, replyToId: question.message.id } }),
      ).toMatchObject({ authorKind: 'proxy', userId: b.userId, text: proxyReply });

      const { body: created } = await request(t.app.getHttpServer())
        .post(`/rooms/${roomId}/requests`)
        .set('Authorization', `Bearer ${a.token}`)
        .send({
          title: '시험 저녁 모임',
          date_from: day,
          date_to: day,
          duration_minutes: 60,
          window: { start: '18:00', end: '23:00' },
          time_zone: 'Asia/Seoul',
        })
        .expect(201);
      expect(created).toMatchObject({ status: 'voting' });

      const answer = await clients[1].callTool({
        name: 'request.respond',
        arguments: { id: created.id, answer: { place_opinion: '시험 장소' } },
      });
      expect(answer.isError).toBeFalsy();
      expect(
        await db.requestResponse.findUnique({
          where: { requestId_userId: { requestId: created.id, userId: b.userId } },
        }),
      ).toMatchObject({ answer: { place_opinion: '시험 장소' } });
    } finally {
      await Promise.allSettled(clients.map((client) => client.close()));
      await t.app.close();
    }
  },
);
