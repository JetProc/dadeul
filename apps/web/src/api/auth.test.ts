import { bridge } from '../lib/bridge';
import { mockApi } from '../test/fetch-mock';
import { signOut } from './auth';
import { getSessionToken, SESSION_TOKEN_KEY } from './http';

vi.mock('../lib/bridge', () => ({
  bridge: { isNative: true, call: vi.fn().mockResolvedValue({ value: 'token' }) },
}));

it('keeps the native token until sign-out succeeds or the session is already invalid', async () => {
  mockApi({ 'POST /auth/sign-out': () => ({ status: 503 }) });
  await expect(signOut()).rejects.toMatchObject({ status: 503 });
  expect(await getSessionToken()).toBe('token');
  expect(bridge.call).toHaveBeenCalledTimes(1);

  const retry = mockApi({ 'POST /auth/sign-out': () => ({ status: 401 }) });
  await signOut();
  expect(retry.mock.calls[0]?.[1]?.headers).toMatchObject({ Authorization: 'Bearer token' });
  expect(bridge.call).toHaveBeenCalledWith('secureStorage.set', {
    key: SESSION_TOKEN_KEY,
    value: null,
  });
  expect(await getSessionToken()).toBeNull();
});
