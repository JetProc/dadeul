import { bridge } from '../lib/bridge';

/** Room server base URL. Override with `VITE_API_URL`. */
export const API_URL: string = import.meta.env.VITE_API_URL ?? 'http://localhost:3000';

/** Secure-storage key for the native shell's bearer token. */
export const SESSION_TOKEN_KEY = 'dadeul.session';

export class ApiError extends Error {
  constructor(
    readonly status: number,
    message: string,
    readonly body?: unknown,
  ) {
    super(message);
    this.name = 'ApiError';
  }
}

let cachedToken: string | null | undefined;
let cachedCsrf: string | null | undefined;

function readCsrfCookie(requireUnique = false): string | null {
  if (typeof document === 'undefined') return null;
  let value: string | null = null;
  try {
    for (const part of document.cookie.split(';')) {
      const eq = part.indexOf('=');
      if (eq === -1 || part.slice(0, eq).trim() !== 'dadeul_csrf') continue;
      if (value !== null) return null;
      value = decodeURIComponent(part.slice(eq + 1).trim());
      if (!requireUnique) return value;
    }
  } catch {
    return null;
  }
  return value;
}

/** A browser's cached token can outlive a cookie change in another tab. */
export function hasCurrentCsrf(expected: string | undefined): boolean {
  if (!expected?.trim()) return false;
  if (bridge.isNative) return Boolean(cachedToken) && cachedCsrf === expected;
  return readCsrfCookie(true) === expected;
}

export function setCsrfToken(token: string | null): void {
  cachedCsrf = token;
}

export function getCsrfToken(): string | null {
  return readCsrfCookie() ?? cachedCsrf ?? null;
}

/**
 * The native shell's bearer token, or null in a browser (which uses the HttpOnly cookie).
 * Read once from secure storage, then cached.
 */
export async function getSessionToken(): Promise<string | null> {
  if (!bridge.isNative) return null;
  if (cachedToken === undefined) {
    cachedToken = (await bridge.call('secureStorage.get', { key: SESSION_TOKEN_KEY })).value;
  }
  return cachedToken;
}

export async function setSessionToken(token: string | null): Promise<void> {
  if (bridge.isNative)
    await bridge.call('secureStorage.set', { key: SESSION_TOKEN_KEY, value: token });
  cachedToken = token;
}

/**
 * JSON request to the room server. Sends the session cookie in browsers and the bearer token in
 * the native shell. Throws `ApiError` for non-2xx responses; returns undefined for 204.
 */
export async function apiFetch<T>(
  path: string,
  init: {
    method?: string;
    body?: unknown;
    cache?: RequestCache;
    signal?: AbortSignal;
    csrfToken?: string;
    /** Let the request finish after the page is left, e.g. when an AI app opens. */
    keepalive?: boolean;
  } = {},
): Promise<T> {
  const headers: Record<string, string> = {};
  const form = init.body instanceof FormData ? init.body : undefined;
  if (!form && init.body !== undefined) headers['Content-Type'] = 'application/json';
  const token = await getSessionToken();
  if (token) headers.Authorization = `Bearer ${token}`;
  const method = init.method ?? 'GET';
  if (method !== 'GET' && method !== 'HEAD') {
    const csrf = init.csrfToken ?? getCsrfToken();
    if (csrf) headers['X-CSRF-Token'] = csrf;
  }

  const res = await fetch(`${API_URL}${path}`, {
    method,
    headers,
    body: form ?? JSON.stringify(init.body),
    ...(init.signal ? { signal: init.signal } : {}),
    ...(init.cache ? { cache: init.cache } : {}),
    ...(init.keepalive ? { keepalive: true } : {}),
    credentials: 'include',
  });
  if (res.status === 204) return undefined as T;
  const data: unknown = await res.json().catch(() => undefined);
  if (!res.ok) {
    const message =
      typeof data === 'object' && data && 'message' in data && typeof data.message === 'string'
        ? data.message
        : res.statusText;
    throw new ApiError(res.status, message, data);
  }
  return data as T;
}

/** A file from the room server (e.g. an ICS download), with the same credentials as `apiFetch`. */
export async function apiFetchBlob(path: string): Promise<Blob> {
  const headers: Record<string, string> = {};
  const token = await getSessionToken();
  if (token) headers.Authorization = `Bearer ${token}`;
  const res = await fetch(`${API_URL}${path}`, { headers, credentials: 'include' });
  if (!res.ok) throw new ApiError(res.status, res.statusText);
  return res.blob();
}
