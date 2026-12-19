import * as SecureStore from 'expo-secure-store';
import { openAuthSessionAsync, WebBrowserResultType } from 'expo-web-browser';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { nativeHandlers } from './native-handlers';

vi.mock('react-native', () => ({ Share: {} }));
vi.mock('./config', () => ({ WEB_ORIGIN: 'https://shell.example.test' }));
vi.mock('expo-web-browser', () => ({
  openAuthSessionAsync: vi.fn(),
  WebBrowserResultType: { DISMISS: 'dismiss' },
}));
vi.mock('expo-secure-store', () => ({
  getItemAsync: vi.fn(),
  setItemAsync: vi.fn(),
  deleteItemAsync: vi.fn(),
  WHEN_UNLOCKED_THIS_DEVICE_ONLY: 'when-unlocked-this-device-only',
}));

const signIn = {
  url: 'https://shell.example.test/sign-in?handoff=fixture',
  callbackUrlPrefix: 'dadeul://auth',
};
const openBrowser = vi.mocked(openAuthSessionAsync);

beforeEach(() => vi.resetAllMocks());

describe('native sign-in browser', () => {
  it('returns the handoff URL from the configured sign-in page', async () => {
    const url = 'dadeul://auth?code=fixture';
    openBrowser.mockResolvedValue({ type: 'success', url });
    await expect(nativeHandlers['auth.openBrowser'](signIn)).resolves.toEqual({ callbackUrl: url });
    expect(openBrowser).toHaveBeenCalledExactlyOnceWith(signIn.url, signIn.callbackUrlPrefix, {
      preferEphemeralSession: true,
    });
  });

  it('rejects an unrelated origin before opening the browser', async () => {
    await expect(
      nativeHandlers['auth.openBrowser']({ ...signIn, url: 'https://other.test/sign-in' }),
    ).rejects.toMatchObject({ code: 'invalid_params' });
    expect(openBrowser).not.toHaveBeenCalled();
  });

  it('rejects an unexpected callback even if the browser returned success', async () => {
    openBrowser.mockResolvedValue({ type: 'success', url: 'dadeul://rooms?code=fixture' });
    await expect(nativeHandlers['auth.openBrowser'](signIn)).rejects.toMatchObject({
      code: 'invalid_params',
    });
  });

  it('maps browser dismissal and native failure to bridge errors', async () => {
    openBrowser
      .mockResolvedValueOnce({ type: WebBrowserResultType.DISMISS })
      .mockRejectedValueOnce(new Error('OS'));
    await expect(nativeHandlers['auth.openBrowser'](signIn)).rejects.toMatchObject({
      code: 'cancelled',
    });
    await expect(nativeHandlers['auth.openBrowser'](signIn)).rejects.toMatchObject({
      code: 'internal',
    });
  });
});

describe('native secure storage', () => {
  const key = 'fixture.session';

  it('uses device-only storage, returns the stored value, and deletes on null', async () => {
    const value = 'fixture-token';
    vi.mocked(SecureStore.getItemAsync).mockResolvedValueOnce(value).mockResolvedValueOnce(null);
    vi.mocked(SecureStore.setItemAsync).mockResolvedValue(undefined);
    vi.mocked(SecureStore.deleteItemAsync).mockResolvedValue(undefined);
    await expect(nativeHandlers['secureStorage.set']({ key, value })).resolves.toEqual({});
    expect(SecureStore.setItemAsync).toHaveBeenCalledExactlyOnceWith(key, value, {
      keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY,
    });
    await expect(nativeHandlers['secureStorage.get']({ key })).resolves.toEqual({ value });
    await expect(nativeHandlers['secureStorage.set']({ key, value: null })).resolves.toEqual({});
    expect(SecureStore.deleteItemAsync).toHaveBeenCalledExactlyOnceWith(key);
    await expect(nativeHandlers['secureStorage.get']({ key })).resolves.toEqual({ value: null });
    expect(vi.mocked(SecureStore.getItemAsync).mock.calls).toEqual([[key], [key]]);
  });

  it('maps read, write, and delete failures to bridge errors', async () => {
    const failure = new Error('OS');
    vi.mocked(SecureStore.getItemAsync).mockRejectedValue(failure);
    vi.mocked(SecureStore.setItemAsync).mockRejectedValue(failure);
    vi.mocked(SecureStore.deleteItemAsync).mockRejectedValue(failure);
    await expect(nativeHandlers['secureStorage.get']({ key })).rejects.toMatchObject({
      code: 'internal',
    });
    await expect(
      nativeHandlers['secureStorage.set']({ key, value: 'fixture-token' }),
    ).rejects.toMatchObject({ code: 'internal' });
    await expect(nativeHandlers['secureStorage.set']({ key, value: null })).rejects.toMatchObject({
      code: 'internal',
    });
  });
});
