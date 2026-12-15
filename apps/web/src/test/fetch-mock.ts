import { vi } from 'vitest';

type Handler = (body: unknown) => { status: number; body?: unknown };

/**
 * Stub `fetch` with handlers keyed by "METHOD /path" (path without the API base URL).
 * Unknown routes return 404. Returns the mock so tests can inspect calls.
 */
export function mockApi(routes: Record<string, Handler>) {
  const mock = vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
    const url = new URL(String(input));
    const key = `${init?.method ?? 'GET'} ${url.pathname}`;
    const handler = routes[key];
    const body = init?.body ? JSON.parse(String(init.body)) : undefined;
    const result = handler ? handler(body) : { status: 404, body: { message: 'Not Found' } };
    return new Response(result.body === undefined ? null : JSON.stringify(result.body), {
      status: result.status,
      headers: { 'Content-Type': 'application/json' },
    });
  });
  vi.stubGlobal('fetch', mock);
  return mock;
}
