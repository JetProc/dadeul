import type { ChatMessage } from '@dadeul/room-protocol';
import { Logger } from '@nestjs/common';
import { Prisma } from '../generated/prisma/client.js';
import { ProxyRuntime } from './proxy-runtime.js';

const SECRET = '합성 비공개 문장';

class SyntheticFailure extends Error {}

const renamed = Object.assign(new SyntheticFailure(SECRET), { name: SECRET, code: SECRET });
const prismaError = new Prisma.PrismaClientKnownRequestError(SECRET, {
  code: 'P2028',
  clientVersion: 'test',
  meta: { detail: SECRET },
});

describe('proxy.mention_all_failed log (spec 036)', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it.each([
    ['the class name of an error', renamed, 'SyntheticFailure'],
    ['the fixed code of a Prisma error', prismaError, 'P2028'],
    ['"unknown" for a thrown non-error', SECRET, 'unknown'],
  ])('records only %s', async (_, thrown, expected) => {
    const logged = vi.spyOn(Logger.prototype, 'error').mockImplementation(() => {});
    const markHandoff = vi.fn(async () => {});
    const unused = {} as never;
    const runtime = new ProxyRuntime(
      unused,
      unused,
      unused,
      unused,
      { now: () => new Date('2026-12-25T00:00:00Z') },
      unused,
      { markHandoff } as never,
      { canAccessAgentRoom: () => Promise.reject(thrown) } as never,
      unused,
    );
    const trigger = {
      id: 'message-1',
      room_id: 'room-1',
      user_id: 'user-1',
      author_kind: 'human',
      text: SECRET,
    } as ChatMessage;

    await runtime.onMentionAll(trigger, 'owner-1');

    // The exact arguments: no message, stack or user text in any of them.
    expect(logged.mock.calls).toEqual([
      [
        JSON.stringify({
          event: 'proxy.mention_all_failed',
          room_id: 'room-1',
          message_id: 'message-1',
          error: expected,
        }),
      ],
    ]);
    expect(markHandoff).toHaveBeenCalledWith('message-1', 'owner-1');
  });
});
