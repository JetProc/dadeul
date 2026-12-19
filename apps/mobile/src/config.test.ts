import { afterAll, beforeAll, expect, it, vi } from 'vitest';

let resolveWebUrl: typeof import('./config').resolveWebUrl;

beforeAll(async () => {
  vi.stubGlobal('__DEV__', true);
  ({ resolveWebUrl } = await import('./config'));
});

afterAll(() => vi.unstubAllGlobals());

it('keeps the development server override and uses the build URL in a release', () => {
  const development = 'http://10.0.2.2:5173';
  const release = 'https://web.example.test/rooms';
  expect(resolveWebUrl(true, undefined, release)?.origin).toBe('http://localhost:5173');
  expect(resolveWebUrl(true, development, release)?.origin).toBe(development);
  expect(resolveWebUrl(false, development, release)?.href).toBe(release);
});

it('requires an HTTPS address without embedded credentials in release builds', () => {
  for (const value of [undefined, '', ' ', 'http://web.test', 'https://user:pass@web.test']) {
    expect(resolveWebUrl(false, 'http://localhost:5173', value)).toBeUndefined();
  }
});
