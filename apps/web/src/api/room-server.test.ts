import type { ChatMessage } from '@dadeul/room-protocol';
import type { Socket } from 'socket.io-client';
import { mockApi } from '../test/fetch-mock';
import { ChatError, createRoomServerClient } from './room-server';

const message = (room_id: string, text: string): ChatMessage => ({
  id: `m-${text}`,
  room_id,
  author_kind: 'human',
  kind: 'chat',
  user_id: 'u1',
  text,
  mentions: [],
  created_at: '2026-12-15T09:30:00.000Z',
});

/** Minimal stand-in for a socket.io client socket. */
function fakeSocket(ack: unknown) {
  const listeners = new Set<(m: ChatMessage) => void>();
  const emitWithAck = vi.fn(async () => ack);
  const socket = {
    timeout: () => ({ emitWithAck }),
    on: (_event: string, fn: (m: ChatMessage) => void) => listeners.add(fn),
    off: (_event: string, fn: (m: ChatMessage) => void) => listeners.delete(fn),
  } as unknown as Socket;
  return {
    socket,
    emitWithAck,
    push: (m: ChatMessage) => {
      for (const fn of listeners) fn(m);
    },
  };
}

describe('room server client', () => {
  it('calls the REST API with snake_case bodies', async () => {
    const fetch = mockApi({
      'POST /rooms/join': (body) => ({ status: 200, body: { id: 'r1', echo: body } }),
      'GET /rooms/r1/messages': () => ({ status: 200, body: { messages: [], has_more: false } }),
    });
    const client = createRoomServerClient(() => fakeSocket(null).socket);
    expect(await client.joinRoom('abc')).toMatchObject({ echo: { invite_code: 'abc' } });
    await client.listMessages('r1', { before: 'm9', limit: 20 });
    expect(String(fetch.mock.calls[1]?.[0])).toMatch(/\/rooms\/r1\/messages\?before=m9&limit=20$/);
  });

  it('sends over the socket and surfaces refusals as ChatError', async () => {
    const ok = fakeSocket({ ok: true, data: message('r1', 'hi') });
    const client = createRoomServerClient(() => ok.socket);
    expect(await client.sendMessage({ roomId: 'r1', text: 'hi', clientId: 'c1' })).toMatchObject({
      text: 'hi',
    });
    expect(ok.emitWithAck).toHaveBeenCalledWith('message.send', {
      room_id: 'r1',
      text: 'hi',
      client_id: 'c1',
    });

    const refused = fakeSocket({ ok: false, error: { code: 'forbidden', message: 'no' } });
    await expect(
      createRoomServerClient(() => refused.socket).sendMessage({ roomId: 'r1', text: 'hi' }),
    ).rejects.toBeInstanceOf(ChatError);
  });

  it('subscribes to one room and unsubscribes', () => {
    const fake = fakeSocket(null);
    const client = createRoomServerClient(() => fake.socket);
    const received: string[] = [];
    const off = client.subscribeToRoom('r1', (m) => received.push(m.text));
    fake.push(message('r1', 'a'));
    fake.push(message('r2', 'b'));
    off();
    fake.push(message('r1', 'c'));
    expect(received).toEqual(['a']);
  });
});
