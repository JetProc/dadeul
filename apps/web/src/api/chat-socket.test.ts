import { describe, expect, it } from 'vitest';
import { socketTarget } from './chat-socket';

describe('socketTarget', () => {
  it('keeps an absolute server URL as is', () => {
    expect(socketTarget('http://localhost:3000')).toEqual({ url: 'http://localhost:3000' });
  });

  it('turns a same-origin prefix into the socket.io path', () => {
    expect(socketTarget('/api')).toEqual({ url: undefined, path: '/api/socket.io' });
    expect(socketTarget('/api/')).toEqual({ url: undefined, path: '/api/socket.io' });
  });
});
