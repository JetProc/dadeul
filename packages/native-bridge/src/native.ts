import {
  BRIDGE_PROTOCOL_VERSION,
  BridgeError,
  type BridgeErrorCode,
  type BridgeEvent,
  type BridgeEventPayload,
  type BridgeMethod,
  BridgeMethods,
  type BridgeParams,
  type BridgeResult,
  type EventEnvelope,
  parseJson,
  RequestEnvelope,
  type ResponseEnvelope,
} from './protocol.js';

/** Implementation of every bridge method, provided by the native shell. */
export type NativeHandlers = {
  [M in BridgeMethod]: (params: BridgeParams<M>) => Promise<BridgeResult<M>>;
};

export interface NativeBridgeOptions {
  handlers: NativeHandlers;
  /**
   * Origins (e.g. `https://app.dadeul.example`) allowed to call the bridge. Messages from any
   * other page loaded in the WebView are dropped, so a navigated-away page cannot use native
   * capabilities.
   */
  allowedOrigins: readonly string[];
  /** Deliver a JSON string to the web side (e.g. via `webView.injectJavaScript(toInjectedScript(json))`). */
  send: (json: string) => void;
}

export interface NativeBridge {
  /** Handle a raw message from the WebView. `sourceUrl` is the URL of the page that sent it. */
  handleMessage(raw: string, sourceUrl: string): Promise<void>;
  /** Push an event to the web side. */
  emit<E extends BridgeEvent>(event: E, payload: BridgeEventPayload<E>): void;
}

function originOf(url: string): string | undefined {
  try {
    return new URL(url).origin;
  } catch {
    return undefined;
  }
}

export function createNativeBridge(options: NativeBridgeOptions): NativeBridge {
  const allowed = new Set(options.allowedOrigins);

  const respond = (msg: ResponseEnvelope) => options.send(JSON.stringify(msg));
  const fail = (id: string, code: BridgeErrorCode, message: string) =>
    respond({
      v: BRIDGE_PROTOCOL_VERSION,
      kind: 'response',
      id,
      ok: false,
      error: { code, message },
    });

  return {
    async handleMessage(raw, sourceUrl) {
      const origin = originOf(sourceUrl);
      if (!origin || !allowed.has(origin)) return;

      const parsed = RequestEnvelope.safeParse(parseJson(raw));
      if (!parsed.success) return;
      const { id, method, params } = parsed.data;

      const spec = BridgeMethods[method];
      const p = spec.params.safeParse(params ?? {});
      if (!p.success) {
        fail(id, 'invalid_params', p.error.issues.map((i) => i.message).join('; '));
        return;
      }

      try {
        const handler = options.handlers[method] as (x: unknown) => Promise<unknown>;
        const result = spec.result.parse(await handler(p.data));
        respond({ v: BRIDGE_PROTOCOL_VERSION, kind: 'response', id, ok: true, result });
      } catch (error) {
        if (error instanceof BridgeError) fail(id, error.code, error.message);
        else fail(id, 'internal', error instanceof Error ? error.message : String(error));
      }
    },

    emit(event, payload) {
      const msg: EventEnvelope = { v: BRIDGE_PROTOCOL_VERSION, kind: 'event', event, payload };
      options.send(JSON.stringify(msg));
    },
  };
}

/**
 * JavaScript to inject into the WebView to deliver `json` to the web client.
 * The JSON is embedded as a string literal, so it cannot break out of the call.
 */
export function toInjectedScript(json: string): string {
  return `window.__dadeulBridge&&window.__dadeulBridge.receive(${JSON.stringify(json)});true;`;
}
