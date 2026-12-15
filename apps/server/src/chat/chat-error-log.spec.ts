import { chatErrorLog } from './chat-error-log.js';

const secrets = ['SYNTH-BODY-7731', 'SYNTHINVITE42', 'synth-token-abc', 'synth@example.test'];

function prismaLike(message: string, extra: Record<string, unknown> = {}): Error {
  return Object.assign(new Error(message), { name: 'PrismaClientKnownRequestError', ...extra });
}

describe('chatErrorLog', () => {
  it('keeps the event, the error class and the Prisma code only', () => {
    const error = prismaLike(
      `Key (invite_code)=(${secrets[1]}) already exists; text ${secrets[0]}`,
      {
        code: 'P2002',
        meta: { target: ['invite_code'], detail: `Key (invite_code)=(${secrets[1]})` },
        clientVersion: '7.10.1',
      },
    );
    const line = chatErrorLog('chat.http_failed', error, { route: 'POST /rooms' });
    expect(JSON.parse(line)).toEqual({
      event: 'chat.http_failed',
      route: 'POST /rooms',
      error: 'PrismaClientKnownRequestError',
      prisma_code: 'P2002',
    });
    for (const value of secrets) expect(line).not.toContain(value);
    expect(line).not.toContain('invite_code');
  });

  it('drops names and codes that do not match their format', () => {
    const error = Object.assign(new Error(secrets[0]), {
      name: `Bad ${secrets[2]}`,
      code: secrets[3],
    });
    const line = chatErrorLog('chat.event_failed', error);
    expect(JSON.parse(line)).toEqual({ event: 'chat.event_failed', error: 'unknown' });
    for (const value of secrets) expect(line).not.toContain(value);
  });

  it('handles thrown values that are not errors', () => {
    expect(JSON.parse(chatErrorLog('chat.event_failed', secrets[0]))).toEqual({
      event: 'chat.event_failed',
      error: 'unknown',
    });
    expect(JSON.parse(chatErrorLog('chat.event_failed', { code: 'P2025' }))).toEqual({
      event: 'chat.event_failed',
      error: 'unknown',
      prisma_code: 'P2025',
    });
  });
});
