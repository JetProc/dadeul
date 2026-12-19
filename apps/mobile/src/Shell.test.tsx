import { BRIDGE_PROTOCOL_VERSION, toInjectedScript } from '@dadeul/native-bridge';
import { Children, type EffectCallback, isValidElement } from 'react';
import type { WebViewProps } from 'react-native-webview';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { Shell } from './Shell';

const native = vi.hoisted(() => ({
  effects: [] as EffectCallback[],
  lifecycle: vi.fn(),
  links: vi.fn(),
  removeLifecycle: vi.fn(),
  removeLinks: vi.fn(),
  openUrl: vi.fn(),
  inject: vi.fn(),
  share: vi.fn(),
}));

// Render the shell's element tree in Node and exercise the callbacks it gives native components.
vi.mock('react', async (importOriginal) => ({
  ...(await importOriginal<typeof import('react')>()),
  useEffect: (effect: EffectCallback) => native.effects.push(effect),
  useMemo: <T,>(create: () => T) => create(),
  useRef: () => ({ current: { injectJavaScript: native.inject } }),
}));
vi.mock('react-native', () => ({
  AppState: { addEventListener: native.lifecycle },
  Linking: { addEventListener: native.links, openURL: native.openUrl },
  Share: { share: native.share, sharedAction: 'sharedAction' },
  StyleSheet: { create: (styles: unknown) => styles },
  View: 'View',
}));
vi.mock('expo-status-bar', () => ({ StatusBar: 'StatusBar' }));
vi.mock('react-native-webview', () => ({ WebView: 'WebView' }));
vi.mock('expo-web-browser', () => ({}));
vi.mock('expo-secure-store', () => ({}));
vi.mock('./config', () => ({
  WEB_URL: 'https://shell.example.test/start',
  WEB_ORIGIN: 'https://shell.example.test',
}));

const shellUrl = 'https://shell.example.test/start';
const externalUrl = 'https://shell.example.test.other.test/rooms/r1';

function renderShell() {
  const root = Shell();
  const webView = Children.toArray(root.props.children).find(
    (child) => isValidElement<WebViewProps>(child) && String(child.type) === 'WebView',
  );
  if (!isValidElement<WebViewProps>(webView)) throw new Error('Expected the shell WebView');
  return { root, webView: webView.props };
}

describe('native shell', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    native.effects.length = 0;
    native.lifecycle.mockReturnValue({ remove: native.removeLifecycle });
    native.links.mockReturnValue({ remove: native.removeLinks });
  });

  it('fills the root with the configured WebView and hands external navigation to the OS', () => {
    const { root, webView } = renderShell();
    expect(root.props.style).toMatchObject({ flex: 1 });
    expect(webView.style).toMatchObject({ flex: 1 });
    expect(webView.source).toEqual({ uri: shellUrl });
    expect(webView.originWhitelist).toEqual(['https://shell.example.test']);
    const navigate = webView.onShouldStartLoadWithRequest;
    if (!navigate) throw new Error('Expected a navigation guard');
    type Request = Parameters<typeof navigate>[0];
    expect(navigate({ url: shellUrl } as Request)).toBe(true);
    expect(native.openUrl).not.toHaveBeenCalled();
    expect(navigate({ url: externalUrl } as Request)).toBe(false);
    expect(native.openUrl).toHaveBeenCalledExactlyOnceWith(externalUrl);
  });

  it('only invokes native sharing for messages from the configured origin', async () => {
    native.share.mockResolvedValue({ action: 'sharedAction' });
    const { webView } = renderShell();
    const onMessage = webView.onMessage;
    if (!onMessage) throw new Error('Expected a bridge message handler');
    const data = JSON.stringify({
      v: BRIDGE_PROTOCOL_VERSION,
      kind: 'request',
      id: 'share',
      method: 'share.open',
      params: { text: 'Test share' },
    });
    type Message = Parameters<typeof onMessage>[0];
    onMessage({ nativeEvent: { data, url: externalUrl } } as Message);
    expect(native.share).not.toHaveBeenCalled();
    expect(native.inject).not.toHaveBeenCalled();
    onMessage({ nativeEvent: { data, url: shellUrl } } as Message);
    expect(native.share).toHaveBeenCalledExactlyOnceWith({
      title: undefined,
      message: 'Test share',
      url: undefined,
    });
    await vi.waitFor(() => expect(native.inject).toHaveBeenCalledOnce());
    expect(native.inject).toHaveBeenCalledWith(
      toInjectedScript(
        JSON.stringify({
          v: BRIDGE_PROTOCOL_VERSION,
          kind: 'response',
          id: 'share',
          ok: true,
          result: { shared: true },
        }),
      ),
    );
  });

  it('forwards lifecycle and incoming room links, filters OAuth returns and removes listeners', () => {
    renderShell();
    const [subscribe] = native.effects;
    const cleanup = subscribe?.();
    const roomUrl = 'dadeul://rooms/r1';
    native.lifecycle.mock.calls[0]?.[1]('background');
    native.links.mock.calls[0]?.[1]({ url: 'dadeul://auth?code=fixture' });
    native.links.mock.calls[0]?.[1]({ url: roomUrl });
    const event = (name: string, payload: object) =>
      toInjectedScript(
        JSON.stringify({ v: BRIDGE_PROTOCOL_VERSION, kind: 'event', event: name, payload }),
      );
    expect(native.inject.mock.calls).toEqual([
      [event('app.lifecycle', { state: 'background' })],
      [event('deeplink.received', { url: roomUrl })],
    ]);
    cleanup?.();
    expect(native.removeLifecycle).toHaveBeenCalledOnce();
    expect(native.removeLinks).toHaveBeenCalledOnce();
  });
});
