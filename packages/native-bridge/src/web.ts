import {
  BRIDGE_PROTOCOL_VERSION,
  BridgeError,
  type BridgeEvent,
  type BridgeEventPayload,
  BridgeEvents,
  type BridgeMethod,
  BridgeMethods,
  type BridgeParams,
  type BridgeResult,
  NativeToWebMessage,
  parseJson,
  type RequestEnvelope,
} from './protocol.js';

/** What the web app sees, inside the native shell or in a plain browser. */
export interface BridgeClient {
  /** True when running inside the native shell. */
  readonly isNative: boolean;
  call<M extends BridgeMethod>(method: M, params: BridgeParams<M>): Promise<BridgeResult<M>>;
  /** Subscribe to a native event. Returns an unsubscribe function. */
  on<E extends BridgeEvent>(
    event: E,
    listener: (payload: BridgeEventPayload<E>) => void,
  ): () => void;
}

/** Minimal slice of `window` the client uses; injectable for tests. */
export interface BridgeWindow {
  ReactNativeWebView?: { postMessage(message: string): void };
  __dadeulBridge?: { receive(json: string): void };
  navigator?: {
    share?: (data: { title?: string; text?: string; url?: string }) => Promise<void>;
    vibrate?: (pattern: number) => boolean;
  };
  document?: {
    visibilityState?: string;
    addEventListener?(type: 'visibilitychange', listener: () => void): void;
  };
}

export interface BridgeClientOptions {
  window?: BridgeWindow;
  /** Reject a native call that gets no response within this many ms. Default 30s. */
  timeoutMs?: number;
}

type Listener = (payload: unknown) => void;

export function createBridgeClient(options: BridgeClientOptions = {}): BridgeClient {
  const win: BridgeWindow =
    options.window ?? (typeof window === 'undefined' ? {} : (window as unknown as BridgeWindow));
  const listeners = new Map<BridgeEvent, Set<Listener>>();

  const on: BridgeClient['on'] = (event, listener) => {
    let set = listeners.get(event);
    if (!set) {
      set = new Set();
      listeners.set(event, set);
    }
    set.add(listener as Listener);
    return () => set.delete(listener as Listener);
  };
  const dispatch = (event: BridgeEvent, payload: unknown) => {
    for (const l of listeners.get(event) ?? []) l(payload);
  };

  const native = win.ReactNativeWebView;
  if (native) {
    return createNativeClient(win, native, on, dispatch, options.timeoutMs ?? 30_000);
  }
  return createBrowserFallback(win, on, dispatch);
}

function createNativeClient(
  win: BridgeWindow,
  native: { postMessage(message: string): void },
  on: BridgeClient['on'],
  dispatch: (event: BridgeEvent, payload: unknown) => void,
  timeoutMs: number,
): BridgeClient {
  const pending = new Map<
    string,
    {
      resolve: (v: unknown) => void;
      reject: (e: unknown) => void;
      method: BridgeMethod;
      timer: ReturnType<typeof setTimeout>;
    }
  >();
  let seq = 0;

  win.__dadeulBridge = {
    receive(json) {
      const parsed = NativeToWebMessage.safeParse(parseJson(json));
      if (!parsed.success) return;
      const msg = parsed.data;
      if (msg.kind === 'event') {
        const payload = BridgeEvents[msg.event].safeParse(msg.payload);
        if (payload.success) dispatch(msg.event, payload.data);
        return;
      }
      const entry = pending.get(msg.id);
      if (!entry) return;
      pending.delete(msg.id);
      clearTimeout(entry.timer);
      if (!msg.ok) {
        entry.reject(new BridgeError(msg.error.code, msg.error.message));
        return;
      }
      const result = BridgeMethods[entry.method].result.safeParse(msg.result);
      if (result.success) entry.resolve(result.data);
      else entry.reject(new BridgeError('internal', 'native returned an invalid result'));
    },
  };

  return {
    isNative: true,
    on,
    call(method, params) {
      seq += 1;
      const id = `w${seq}`;
      const msg: RequestEnvelope = {
        v: BRIDGE_PROTOCOL_VERSION,
        kind: 'request',
        id,
        method,
        params,
      };
      return new Promise((resolve, reject) => {
        const timer = setTimeout(
          () => {
            pending.delete(id);
            reject(new BridgeError('internal', `bridge call ${method} timed out`));
          },
          method === 'auth.openBrowser' ? Math.max(timeoutMs, 30 * 60_000) : timeoutMs,
        );
        pending.set(id, { resolve: resolve as (v: unknown) => void, reject, method, timer });
        native.postMessage(JSON.stringify(msg));
      });
    },
  };
}

/**
 * Plain-browser behaviour. Nothing here persists secrets: secure storage is in-memory only,
 * because localStorage is readable by any script on the page.
 */
function createBrowserFallback(
  win: BridgeWindow,
  on: BridgeClient['on'],
  dispatch: (event: BridgeEvent, payload: unknown) => void,
): BridgeClient {
  const memory = new Map<string, string>();

  win.document?.addEventListener?.('visibilitychange', () => {
    dispatch('app.lifecycle', {
      state: win.document?.visibilityState === 'hidden' ? 'background' : 'active',
    });
  });

  const impl: { [M in BridgeMethod]: (p: BridgeParams<M>) => Promise<BridgeResult<M>> } = {
    'push.getToken': async () => ({ token: null, platform: 'web' }),
    'auth.openBrowser': async () => {
      throw new BridgeError('unsupported', 'use a normal redirect sign-in flow in the browser');
    },
    'secureStorage.get': async ({ key }) => ({ value: memory.get(key) ?? null }),
    'secureStorage.set': async ({ key, value }) => {
      if (value === null) memory.delete(key);
      else memory.set(key, value);
      return {};
    },
    'haptics.impact': async () => {
      win.navigator?.vibrate?.(10);
      return {};
    },
    'share.open': async (params) => {
      if (!win.navigator?.share) return { shared: false };
      try {
        await win.navigator.share(params);
        return { shared: true };
      } catch {
        return { shared: false };
      }
    },
  };

  return {
    isNative: false,
    on,
    async call(method, params) {
      const p = BridgeMethods[method].params.safeParse(params);
      if (!p.success)
        throw new BridgeError('invalid_params', p.error.issues.map((i) => i.message).join('; '));
      return (impl[method] as (x: unknown) => Promise<BridgeResult<typeof method>>)(p.data);
    },
  };
}
