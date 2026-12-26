import { BRIDGE_PROTOCOL_VERSION, ROOM_LINK_READY, toInjectedScript } from '@dadeul/native-bridge';
import { Children, type EffectCallback, isValidElement } from 'react';
import type { WebViewProps } from 'react-native-webview';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { Shell } from './Shell';

const native = vi.hoisted(() => ({
  platform: { OS: 'android' },
  appState: { currentState: 'active' },
  effects: [] as EffectCallback[],
  lifecycle: vi.fn(),
  links: vi.fn(),
  initialUrl: vi.fn(),
  back: vi.fn(),
  removeBack: vi.fn(),
  goBack: vi.fn(),
  reload: vi.fn(),
  page: 'loading',
  setPage: vi.fn(),
  preventError: vi.fn(),
  removeLifecycle: vi.fn(),
  removeLinks: vi.fn(),
  openUrl: vi.fn(),
  inject: vi.fn(),
  share: vi.fn(),
  notification: vi.fn(),
  response: vi.fn(),
  removeNotification: vi.fn(),
  removeResponse: vi.fn(),
  permission: vi.fn(),
}));

// Render the shell's element tree in Node and exercise the callbacks it gives native components.
vi.mock('react', async (importOriginal) => ({
  ...(await importOriginal<typeof import('react')>()),
  useEffect: (effect: EffectCallback) => native.effects.push(effect),
  useMemo: <T,>(create: () => T) => create(),
  useRef: (current: unknown) => ({
    current:
      current === null
        ? { injectJavaScript: native.inject, goBack: native.goBack, reload: native.reload }
        : current,
  }),
  useState: () => [native.page, native.setPage],
}));
vi.mock('react-native', () => ({
  ActivityIndicator: 'ActivityIndicator',
  AppState: {
    get currentState() {
      return native.appState.currentState;
    },
    addEventListener: native.lifecycle,
  },
  BackHandler: { addEventListener: native.back },
  Linking: {
    addEventListener: native.links,
    getInitialURL: native.initialUrl,
    openURL: native.openUrl,
  },
  Platform: native.platform,
  Pressable: 'Pressable',
  Share: { share: native.share, sharedAction: 'sharedAction' },
  StyleSheet: { create: (styles: unknown) => styles },
  Text: 'Text',
  View: 'View',
}));
vi.mock('expo-status-bar', () => ({ StatusBar: 'StatusBar' }));
vi.mock('expo', () => ({ isRunningInExpoGo: () => false }));
vi.mock('expo-notifications', () => ({
  addNotificationReceivedListener: native.notification,
  addNotificationResponseReceivedListener: native.response,
  getPermissionsAsync: native.permission,
  DEFAULT_ACTION_IDENTIFIER: 'default-action',
}));
vi.mock('react-native-webview', () => ({ WebView: 'WebView' }));
vi.mock('expo-web-browser', () => ({}));
vi.mock('expo-secure-store', () => ({}));
vi.mock('./config', () => ({
  WEB_URL: 'https://shell.example.test/start',
  WEB_ORIGIN: 'https://shell.example.test',
}));

const shellUrl = 'https://shell.example.test/start';
const externalUrl = 'https://shell.example.test.other.test/rooms/r1';
const trustedScript = (payload: object) =>
  `if (window.location.origin === "https://shell.example.test") { ${toInjectedScript(JSON.stringify(payload))} } true;`;

function renderShell() {
  const root = Shell();
  const webView = Children.toArray(root.props.children).find(
    (child) => isValidElement<WebViewProps>(child) && String(child.type) === 'WebView',
  );
  if (!isValidElement<WebViewProps>(webView)) throw new Error('Expected the shell WebView');
  return { root, webView: webView.props };
}

function receive(webView: WebViewProps, data: string, url = shellUrl) {
  const handler = webView.onMessage;
  if (!handler) throw new Error('Expected a bridge message handler');
  handler({ nativeEvent: { data, url } } as Parameters<typeof handler>[0]);
}

function simulateNavigation(webView: WebViewProps, url: string) {
  function emit<K extends 'onLoadStart' | 'onLoad' | 'onHttpError' | 'onError'>(
    name: K,
    overrides: object = {},
  ) {
    const handler = webView[name];
    if (!handler) throw new Error(`Expected ${name}`);
    handler({
      nativeEvent: { url, loading: name === 'onLoadStart', canGoBack: true, ...overrides },
      preventDefault: native.preventError,
    } as never);
  }
  return {
    start: (loading = true) => emit('onLoadStart', { loading }),
    finish: () => emit('onLoad'),
    fail: (statusCode: number) => emit('onHttpError', { statusCode }),
    error: () =>
      emit('onError', { code: -1009, domain: 'NSURLErrorDomain', description: 'Offline' }),
  };
}

function retry() {
  const status = Children.toArray(renderShell().root.props.children).at(-1);
  if (!isValidElement<{ children: React.ReactNode }>(status)) throw new Error('Expected status');
  const error = status.props.children;
  if (!isValidElement<{ children: React.ReactNode }>(error)) throw new Error('Expected error');
  const button = Children.toArray(error.props.children).at(-1);
  if (!isValidElement<{ onPress: () => void }>(button)) throw new Error('Expected retry');
  button.props.onPress();
}

describe('native shell', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    native.effects.length = 0;
    native.page = 'loading';
    native.platform.OS = 'android';
    native.appState.currentState = 'active';
    native.setPage.mockImplementation((update) => {
      native.page = typeof update === 'function' ? update(native.page) : update;
    });
    native.lifecycle.mockReturnValue({ remove: native.removeLifecycle });
    native.links.mockReturnValue({ remove: native.removeLinks });
    native.initialUrl.mockResolvedValue(null);
    native.openUrl.mockResolvedValue(undefined);
    native.back.mockReturnValue({ remove: native.removeBack });
    native.notification.mockReturnValue({ remove: native.removeNotification });
    native.response.mockReturnValue({ remove: native.removeResponse });
  });

  it('only forwards distinct notification signals to the ready trusted WebView and removes listeners', () => {
    const { webView } = renderShell();
    const stop = native.effects[0]?.();
    const notify = native.notification.mock.calls[0]?.[0];
    const open = native.response.mock.calls[0]?.[0];
    const fixture = {
      date: 1,
      request: {
        identifier: 'synthetic-notification',
        content: {
          title: 'synthetic-private-title',
          data: { token: 'synthetic-token', url: 'dadeul://rooms/private' },
        },
      },
    };
    const tap = { actionIdentifier: 'default-action', notification: fixture };
    receive(webView, ROOM_LINK_READY, externalUrl);
    notify(fixture);
    open(tap);
    expect(native.inject).not.toHaveBeenCalled();
    receive(webView, ROOM_LINK_READY);
    native.appState.currentState = 'background';
    notify(fixture);
    expect(native.inject).not.toHaveBeenCalled();
    native.appState.currentState = 'active';
    notify(fixture);
    notify(fixture);
    open({ ...tap, actionIdentifier: 'other-action' });
    open(tap);
    open(tap);

    expect(native.inject.mock.calls).toEqual(
      [false, true].map((opened) => [
        trustedScript({
          v: BRIDGE_PROTOCOL_VERSION,
          kind: 'event',
          event: 'push.received',
          payload: { data: {}, opened },
        }),
      ]),
    );
    expect(native.openUrl).not.toHaveBeenCalled();
    stop?.();
    notify({ ...fixture, date: 2 });
    expect(native.inject).toHaveBeenCalledTimes(2);
    expect(native.removeNotification).toHaveBeenCalledOnce();
    expect(native.removeResponse).toHaveBeenCalledOnce();
  });

  it('removes the receive subscription when registering the tap listener fails', () => {
    native.response.mockImplementationOnce(() => {
      throw new Error('synthetic native listener failure');
    });
    renderShell();
    const stop = native.effects[0]?.();
    expect(native.removeNotification).toHaveBeenCalledOnce();
    stop?.();
    expect(native.removeNotification).toHaveBeenCalledOnce();
    expect(native.removeLinks).toHaveBeenCalledOnce();
  });

  it('never starts native permission checks for a push request from an external origin', async () => {
    const { webView } = renderShell();
    const request = JSON.stringify({
      v: BRIDGE_PROTOCOL_VERSION,
      kind: 'request',
      id: 'push',
      method: 'push.getToken',
      params: {},
    });
    receive(webView, request, externalUrl);
    expect(native.permission).not.toHaveBeenCalled();
    expect(native.inject).not.toHaveBeenCalled();
    native.permission.mockResolvedValue({ granted: true });
    receive(webView, request);
    await vi.waitFor(() => expect(native.inject).toHaveBeenCalledOnce());
    expect(native.permission).toHaveBeenCalledOnce();
    expect(native.inject).toHaveBeenCalledWith(
      trustedScript({
        v: BRIDGE_PROTOCOL_VERSION,
        kind: 'response',
        id: 'push',
        ok: true,
        result: { token: null, platform: 'android' },
      }),
    );
  });

  it.each(['ios', 'android'])('opens a message link outside the %s WebView (059)', (platform) => {
    native.platform.OS = platform;
    const { webView } = renderShell();
    const open = webView.onOpenWindow;
    if (!open) throw new Error('Expected a new window handler');
    open({ nativeEvent: { targetUrl: externalUrl } } as Parameters<typeof open>[0]);
    expect(native.openUrl).toHaveBeenCalledExactlyOnceWith(externalUrl);
    expect(native.inject).not.toHaveBeenCalled();
    expect(native.reload).not.toHaveBeenCalled();
    receive(webView, ROOM_LINK_READY, externalUrl);
    expect(native.inject).not.toHaveBeenCalled();
  });

  it('fills the root with the configured WebView and hands external navigation to the OS', () => {
    const { root, webView } = renderShell();
    expect(root.props.style).toMatchObject({ flex: 1 });
    expect(webView.style).toMatchObject({ flex: 1 });
    expect(webView.source).toEqual({ uri: shellUrl });
    expect(webView.automaticallyAdjustContentInsets).toBe(false);
    expect(webView.contentInsetAdjustmentBehavior).toBe('never');
    const navigate = webView.onShouldStartLoadWithRequest;
    if (!navigate) throw new Error('Expected a navigation guard');
    type Request = Parameters<typeof navigate>[0];
    expect(navigate({ url: shellUrl } as Request)).toBe(true);
    expect(native.openUrl).not.toHaveBeenCalled();
    expect(navigate({ url: externalUrl } as Request)).toBe(false);
    expect(native.openUrl).toHaveBeenCalledExactlyOnceWith(externalUrl);
    expect(navigate({ url: externalUrl, isTopFrame: false } as Request)).toBe(false);
    expect(navigate({ url: 'dadeul://auth?code=fixture' } as Request)).toBe(false);
    expect(native.openUrl).toHaveBeenCalledOnce();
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
      trustedScript({
        v: BRIDGE_PROTOCOL_VERSION,
        kind: 'response',
        id: 'share',
        ok: true,
        result: { shared: true },
      }),
    );
  });

  it('forwards lifecycle and incoming room links, filters OAuth returns and removes listeners', () => {
    const { webView } = renderShell();
    const [subscribe] = native.effects;
    const cleanup = subscribe?.();
    const roomUrl = 'dadeul://rooms/r1';
    native.lifecycle.mock.calls[0]?.[1]('background');
    native.links.mock.calls[0]?.[1]({ url: 'dadeul://auth?code=fixture' });
    receive(webView, ROOM_LINK_READY);
    native.links.mock.calls[0]?.[1]({ url: roomUrl });
    const event = (name: string, payload: object) =>
      trustedScript({ v: BRIDGE_PROTOCOL_VERSION, kind: 'event', event: name, payload });
    expect(native.inject.mock.calls).toEqual([
      [event('app.lifecycle', { state: 'background' })],
      [event('deeplink.received', { url: roomUrl })],
    ]);
    cleanup?.();
    expect(native.removeLifecycle).toHaveBeenCalledOnce();
    expect(native.removeLinks).toHaveBeenCalledOnce();
    expect(native.removeBack).toHaveBeenCalledOnce();
  });

  it('delivers a launch link once the trusted web document subscribes', async () => {
    const url = 'dadeul://rooms/launch_room';
    native.initialUrl.mockResolvedValue(url);
    const { webView } = renderShell();
    native.effects[0]?.();
    await Promise.resolve();
    receive(webView, ROOM_LINK_READY, externalUrl);
    expect(native.inject).not.toHaveBeenCalled();
    receive(webView, ROOM_LINK_READY);
    receive(webView, ROOM_LINK_READY);
    expect(native.inject).toHaveBeenCalledExactlyOnceWith(
      trustedScript({
        v: BRIDGE_PROTOCOL_VERSION,
        kind: 'event',
        event: 'deeplink.received',
        payload: { url },
      }),
    );
  });

  it('keeps the room subscriber ready across same-document Android navigation', () => {
    const { webView } = renderShell();
    native.effects[0]?.();
    receive(webView, ROOM_LINK_READY);
    const start = webView.onLoadStart;
    if (!start) throw new Error('Expected a load start handler');
    start({ nativeEvent: { loading: false } } as Parameters<typeof start>[0]);
    native.links.mock.calls[0]?.[1]({ url: 'dadeul://rooms/r_next' });
    expect(native.inject).toHaveBeenCalledOnce();
  });

  it('uses WebView history before the Android system back action', () => {
    const { webView } = renderShell();
    native.effects[0]?.();
    const back = native.back.mock.calls[0]?.[1];
    expect(back()).toBe(false);
    const navigate = webView.onNavigationStateChange;
    if (!navigate) throw new Error('Expected a navigation state handler');
    type Navigation = Parameters<typeof navigate>[0];
    navigate({ canGoBack: true } as Navigation);
    expect(back()).toBe(true);
    expect(native.goBack).toHaveBeenCalledOnce();
    navigate({ canGoBack: false } as Navigation);
    expect(back()).toBe(false);
  });

  it.each([404, 503])('recovers after Android history returns from an HTTP %i', (statusCode) => {
    const { webView } = renderShell();
    native.effects[0]?.();
    const failed = simulateNavigation(webView, `${shellUrl}/failed`);
    const previous = simulateNavigation(webView, shellUrl);
    failed.start();
    failed.fail(statusCode);
    failed.finish();
    expect(native.page).toBe('error');
    simulateNavigation(webView, externalUrl).finish();
    expect(native.page).toBe('error');

    webView.onNavigationStateChange?.({ canGoBack: true } as never);
    expect(native.back.mock.calls[0]?.[1]()).toBe(true);
    expect(native.goBack).toHaveBeenCalledOnce();
    previous.start();
    failed.finish();
    expect(native.page).toBe('error');
    previous.finish();
    expect(native.page).toBe('ready');
    expect(Children.toArray(renderShell().root.props.children)).toEqual([
      expect.objectContaining({ type: 'StatusBar' }),
      expect.objectContaining({ type: 'WebView' }),
    ]);
  });

  it('keeps the error visible when the history destination also fails', () => {
    const { webView } = renderShell();
    native.effects[0]?.();
    const failed = simulateNavigation(webView, `${shellUrl}/failed`);
    const previous = simulateNavigation(webView, shellUrl);
    failed.start();
    failed.fail(404);
    webView.onNavigationStateChange?.({ canGoBack: true } as never);
    expect(native.back.mock.calls[0]?.[1]()).toBe(true);
    previous.start();
    previous.fail(503);
    failed.finish();
    previous.finish();
    expect(native.page).toBe('error');
  });

  it('offers a retry for a URL-less iOS provisional failure of the initial document', () => {
    native.platform.OS = 'ios';
    const { webView } = renderShell();
    const initial = simulateNavigation(webView, shellUrl);
    const urlLess = simulateNavigation(webView, '');
    initial.start(false);
    urlLess.error();
    expect(native.page).toBe('error');
    retry();
    expect(native.reload).toHaveBeenCalledOnce();
    expect(native.page).toBe('loading');
    urlLess.error();
    initial.finish();
    expect(native.page).toBe('loading');
    initial.start(false);
    initial.finish();
    expect(native.page).toBe('ready');
    urlLess.error();
    expect(native.page).toBe('ready');
    expect(native.preventError).toHaveBeenCalledTimes(3);
  });

  it('rejects URL-less iOS errors without an active trusted initial document request', () => {
    native.platform.OS = 'ios';
    const { webView } = renderShell();
    const urlLess = simulateNavigation(webView, '');
    urlLess.error();
    expect(native.page).toBe('loading');
    simulateNavigation(webView, shellUrl).start(false);
    const external = simulateNavigation(webView, externalUrl);
    external.error();
    expect(native.page).toBe('loading');
    external.start(false);
    external.error();
    urlLess.error();
    expect(native.page).toBe('loading');
  });

  it('shows loading on startup and lets people retry a load failure', () => {
    const { root, webView } = renderShell();
    expect(Children.toArray(root.props.children)).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          props: expect.objectContaining({
            children: expect.objectContaining({
              props: expect.objectContaining({ accessibilityLabel: '다들을 불러오는 중' }),
            }),
          }),
        }),
      ]),
    );
    simulateNavigation(webView, shellUrl).error();
    expect(native.setPage).toHaveBeenLastCalledWith('error');
    native.page = 'error';
    retry();
    expect(native.setPage).toHaveBeenLastCalledWith('loading');
    expect(native.reload).toHaveBeenCalledOnce();
    const attempt = simulateNavigation(webView, shellUrl);
    attempt.finish();
    expect(native.page).toBe('loading');
    attempt.start();
    attempt.finish();
    expect(native.page).toBe('ready');
  });
});
