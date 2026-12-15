import { z } from 'zod';

/**
 * Wire protocol between the web app (inside a WebView) and the native shell.
 *
 * Every message is a JSON string carrying a version `v`. Bump `BRIDGE_PROTOCOL_VERSION` on any
 * breaking change; both sides reject messages with a different version.
 */
export const BRIDGE_PROTOCOL_VERSION = 1 as const;

// ---- Methods (web -> native request, native -> web response) ----

export const HapticStyle = z.enum(['light', 'medium', 'heavy', 'success', 'warning', 'error']);
export type HapticStyle = z.infer<typeof HapticStyle>;

/** Params and result schema for every method the native shell implements. */
export const BridgeMethods = {
  /** Push notification token for this device, or null if not granted / not available. */
  'push.getToken': {
    params: z.object({}),
    result: z.object({
      token: z.string().nullable(),
      platform: z.enum(['ios', 'android', 'web']),
    }),
  },
  /**
   * Open the system browser for an OAuth / sign-in flow and resolve with the callback URL once
   * the app is reopened through `callbackUrlPrefix` (a deep link).
   */
  'auth.openBrowser': {
    params: z.object({
      url: z.url({ protocol: /^https$/ }),
      callbackUrlPrefix: z.string().min(1),
    }),
    result: z.object({ callbackUrl: z.string() }),
  },
  'secureStorage.get': {
    params: z.object({ key: z.string().min(1).max(128) }),
    result: z.object({ value: z.string().nullable() }),
  },
  'secureStorage.set': {
    /** `value: null` deletes the key. */
    params: z.object({ key: z.string().min(1).max(128), value: z.string().max(4096).nullable() }),
    result: z.object({}),
  },
  'haptics.impact': {
    params: z.object({ style: HapticStyle }),
    result: z.object({}),
  },
  'share.open': {
    params: z
      .object({
        title: z.string().max(200).optional(),
        text: z.string().max(2000).optional(),
        url: z.url().optional(),
      })
      .refine((p) => p.text !== undefined || p.url !== undefined, {
        message: 'share needs text or url',
      }),
    result: z.object({ shared: z.boolean() }),
  },
} as const;

export type BridgeMethod = keyof typeof BridgeMethods;
export type BridgeParams<M extends BridgeMethod> = z.input<(typeof BridgeMethods)[M]['params']>;
export type BridgeResult<M extends BridgeMethod> = z.infer<(typeof BridgeMethods)[M]['result']>;
export const BRIDGE_METHODS = Object.keys(BridgeMethods) as BridgeMethod[];

// ---- Events (native -> web) ----

export const BridgeEvents = {
  /** A push notification arrived (foreground) or was tapped (`opened: true`). */
  'push.received': z.object({
    title: z.string().optional(),
    body: z.string().optional(),
    data: z.record(z.string(), z.unknown()).default({}),
    opened: z.boolean(),
  }),
  /** The app was opened through a deep link. */
  'deeplink.received': z.object({ url: z.string() }),
  /** App moved between foreground and background. */
  'app.lifecycle': z.object({ state: z.enum(['active', 'inactive', 'background']) }),
} as const;

export type BridgeEvent = keyof typeof BridgeEvents;
export type BridgeEventPayload<E extends BridgeEvent> = z.infer<(typeof BridgeEvents)[E]>;
export const BRIDGE_EVENTS = Object.keys(BridgeEvents) as BridgeEvent[];

// ---- Envelopes ----

export const BridgeErrorCode = z.enum([
  'unsupported',
  'invalid_params',
  'not_implemented',
  'cancelled',
  'internal',
]);
export type BridgeErrorCode = z.infer<typeof BridgeErrorCode>;

const version = z.literal(BRIDGE_PROTOCOL_VERSION);
const methodName = z.enum(BRIDGE_METHODS as [BridgeMethod, ...BridgeMethod[]]);
const eventName = z.enum(BRIDGE_EVENTS as [BridgeEvent, ...BridgeEvent[]]);

export const RequestEnvelope = z.object({
  v: version,
  kind: z.literal('request'),
  id: z.string().min(1).max(64),
  method: methodName,
  params: z.unknown(),
});
export type RequestEnvelope = z.infer<typeof RequestEnvelope>;

export const ResponseEnvelope = z.discriminatedUnion('ok', [
  z.object({
    v: version,
    kind: z.literal('response'),
    id: z.string().min(1).max(64),
    ok: z.literal(true),
    result: z.unknown(),
  }),
  z.object({
    v: version,
    kind: z.literal('response'),
    id: z.string().min(1).max(64),
    ok: z.literal(false),
    error: z.object({ code: BridgeErrorCode, message: z.string() }),
  }),
]);
export type ResponseEnvelope = z.infer<typeof ResponseEnvelope>;

export const EventEnvelope = z.object({
  v: version,
  kind: z.literal('event'),
  event: eventName,
  payload: z.unknown(),
});
export type EventEnvelope = z.infer<typeof EventEnvelope>;

/** Messages the web side sends. */
export const WebToNativeMessage = RequestEnvelope;
/** Messages the native side sends. */
export const NativeToWebMessage = z.union([ResponseEnvelope, EventEnvelope]);
export type NativeToWebMessage = z.infer<typeof NativeToWebMessage>;

/** Error thrown on the web side when a bridge call fails. */
export class BridgeError extends Error {
  constructor(
    readonly code: BridgeErrorCode,
    message: string,
  ) {
    super(message);
    this.name = 'BridgeError';
  }
}

/** Parse a raw JSON string, returning undefined for anything that is not valid JSON. */
export function parseJson(raw: unknown): unknown {
  if (typeof raw !== 'string') return undefined;
  try {
    return JSON.parse(raw);
  } catch {
    return undefined;
  }
}
