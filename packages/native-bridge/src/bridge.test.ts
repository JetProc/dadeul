import { describe, expect, it, vi } from 'vitest';
import {
  BRIDGE_PROTOCOL_VERSION,
  BridgeError,
  type BridgeWindow,
  createBridgeClient,
  createNativeBridge,
  type NativeHandlers,
  NativeToWebMessage,
  RequestEnvelope,
  toInjectedScript,
} from './index.js';

const ORIGIN = 'https://app.dadeul.test';

const handlers = (): NativeHandlers => ({
  'push.getToken': async () => ({ token: 'tok', platform: 'ios' }),
  'auth.openBrowser': async () => ({ callbackUrl: 'dadeul://auth?code=1' }),
  'secureStorage.get': async ({ key }) => ({ value: key === 'k' ? 'v' : null }),
  'secureStorage.set': async () => ({}),
  'haptics.impact': async () => ({}),
  'share.open': async () => {
    throw new BridgeError('not_implemented', 'share not wired yet');
  },
});

/** Wire a web client and a native bridge together in memory, like a WebView would. */
function connect(sourceUrl = `${ORIGIN}/rooms`) {
  const win: BridgeWindow = {};
  const native = createNativeBridge({
    handlers: handlers(),
    allowedOrigins: [ORIGIN],
    send: (json) => queueMicrotask(() => win.__dadeulBridge?.receive(json)),
  });
  win.ReactNativeWebView = {
    postMessage: (raw) => void native.handleMessage(raw, sourceUrl),
  };
  const client = createBridgeClient({ window: win, timeoutMs: 50 });
  return { client, native, win };
}

describe('envelopes', () => {
  it('accepts a well-formed request and rejects other versions and unknown methods', () => {
    const req = {
      v: BRIDGE_PROTOCOL_VERSION,
      kind: 'request',
      id: 'w1',
      method: 'haptics.impact',
      params: {},
    };
    expect(RequestEnvelope.safeParse(req).success).toBe(true);
    expect(RequestEnvelope.safeParse({ ...req, v: 2 }).success).toBe(false);
    expect(RequestEnvelope.safeParse({ ...req, method: 'fs.read' }).success).toBe(false);
  });

  it('parses responses and events from native', () => {
    expect(
      NativeToWebMessage.safeParse({ v: 1, kind: 'response', id: 'w1', ok: true, result: {} })
        .success,
    ).toBe(true);
    expect(
      NativeToWebMessage.safeParse({
        v: 1,
        kind: 'response',
        id: 'w1',
        ok: false,
        error: { code: 'unsupported', message: 'no' },
      }).success,
    ).toBe(true);
    expect(
      NativeToWebMessage.safeParse({ v: 1, kind: 'event', event: 'app.lifecycle', payload: {} })
        .success,
    ).toBe(true);
  });
});

describe('web client <-> native bridge', () => {
  it('round-trips a request and validates the result', async () => {
    const { client } = connect();
    expect(client.isNative).toBe(true);
    await expect(client.call('push.getToken', {})).resolves.toEqual({
      token: 'tok',
      platform: 'ios',
    });
    await expect(client.call('secureStorage.get', { key: 'k' })).resolves.toEqual({ value: 'v' });
  });

  it('turns handler errors into BridgeError with the same code', async () => {
    const { client } = connect();
    await expect(client.call('share.open', { text: 'hi' })).rejects.toMatchObject({
      name: 'BridgeError',
      code: 'not_implemented',
    });
  });

  it('rejects invalid params on the native side', async () => {
    const { client } = connect();
    await expect(
      client.call('auth.openBrowser', {
        url: 'http://insecure.test',
        callbackUrlPrefix: 'dadeul://',
      }),
    ).rejects.toMatchObject({ code: 'invalid_params' });
  });

  it('ignores messages from pages outside the allowed origins', async () => {
    const { client } = connect('https://evil.test/');
    await expect(client.call('push.getToken', {})).rejects.toThrow(/timed out/);
  });

  it('delivers native events to subscribers until they unsubscribe', async () => {
    const { client, native } = connect();
    const listener = vi.fn();
    const off = client.on('deeplink.received', listener);
    native.emit('deeplink.received', { url: 'dadeul://rooms/r_1' });
    await Promise.resolve();
    expect(listener).toHaveBeenCalledWith({ url: 'dadeul://rooms/r_1' });
    off();
    native.emit('deeplink.received', { url: 'dadeul://rooms/r_2' });
    await Promise.resolve();
    expect(listener).toHaveBeenCalledTimes(1);
  });

  it('drops malformed JSON from native without throwing', () => {
    const { win } = connect();
    expect(() => win.__dadeulBridge?.receive('{not json')).not.toThrow();
  });
});

describe('toInjectedScript', () => {
  it('embeds the payload as a string literal that cannot break out', () => {
    const json = JSON.stringify({ x: '");alert(1);("' });
    const script = toInjectedScript(json);
    let received: string | undefined;
    const fakeWindow = { __dadeulBridge: { receive: (j: string) => (received = j) } };
    new Function('window', script)(fakeWindow);
    expect(received).toBe(json);
  });
});

describe('browser fallback', () => {
  it('works without the native shell', async () => {
    const vibrate = vi.fn(() => true);
    const client = createBridgeClient({ window: { navigator: { vibrate } } });
    expect(client.isNative).toBe(false);
    await expect(client.call('push.getToken', {})).resolves.toEqual({
      token: null,
      platform: 'web',
    });
    await client.call('haptics.impact', { style: 'light' });
    expect(vibrate).toHaveBeenCalled();
    await expect(client.call('share.open', { text: 'hi' })).resolves.toEqual({ shared: false });
  });

  it('keeps secure storage in memory only', async () => {
    const client = createBridgeClient({ window: {} });
    await client.call('secureStorage.set', { key: 'session', value: 's' });
    await expect(client.call('secureStorage.get', { key: 'session' })).resolves.toEqual({
      value: 's',
    });
    await client.call('secureStorage.set', { key: 'session', value: null });
    await expect(client.call('secureStorage.get', { key: 'session' })).resolves.toEqual({
      value: null,
    });
  });

  it('reports auth.openBrowser as unsupported', async () => {
    const client = createBridgeClient({ window: {} });
    await expect(
      client.call('auth.openBrowser', { url: 'https://auth.test', callbackUrlPrefix: 'x' }),
    ).rejects.toMatchObject({ code: 'unsupported' });
  });

  it('emits app.lifecycle on visibility changes', () => {
    let fire: (() => void) | undefined;
    const doc = {
      visibilityState: 'hidden',
      addEventListener: (_: 'visibilitychange', l: () => void) => {
        fire = l;
      },
    };
    const client = createBridgeClient({ window: { document: doc } });
    const listener = vi.fn();
    client.on('app.lifecycle', listener);
    fire?.();
    expect(listener).toHaveBeenCalledWith({ state: 'background' });
  });
});
