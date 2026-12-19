import { isRunningInExpoGo, UnavailabilityError } from 'expo';
import * as Notifications from 'expo-notifications';
import * as SecureStore from 'expo-secure-store';
import { openAuthSessionAsync, WebBrowserResultType } from 'expo-web-browser';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { nativeHandlers } from './native-handlers';

const { platform } = vi.hoisted(() => ({ platform: { OS: 'ios' } }));

vi.mock('react-native', () => ({ Share: {}, Platform: platform }));
vi.mock('expo', () => ({
  isRunningInExpoGo: vi.fn(() => false),
  UnavailabilityError: class extends Error {},
}));
vi.mock('expo-notifications', () => ({
  AndroidImportance: { DEFAULT: 3 },
  getPermissionsAsync: vi.fn(),
  requestPermissionsAsync: vi.fn(),
  setNotificationChannelAsync: vi.fn(),
  getDevicePushTokenAsync: vi.fn(),
  getExpoPushTokenAsync: vi.fn(),
}));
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

beforeEach(() => {
  vi.resetAllMocks();
  platform.OS = 'ios';
});

describe('native push permission', () => {
  const permissions = vi.mocked(Notifications.getPermissionsAsync);
  const prompt = vi.mocked(Notifications.requestPermissionsAsync);

  it('returns null when permission has been denied and cannot be requested again', async () => {
    permissions.mockResolvedValue({ granted: false, canAskAgain: false } as never);
    await expect(nativeHandlers['push.getToken']({})).resolves.toEqual({
      token: null,
      platform: 'ios',
    });
    expect(prompt).not.toHaveBeenCalled();
  });

  it('requests permission once for concurrent calls and returns null while no provider is configured', async () => {
    platform.OS = 'android';
    permissions.mockResolvedValue({ granted: false, canAskAgain: true } as never);
    prompt.mockResolvedValue({ granted: true } as never);
    await expect(
      Promise.all([nativeHandlers['push.getToken']({}), nativeHandlers['push.getToken']({})]),
    ).resolves.toEqual([
      { token: null, platform: 'android' },
      { token: null, platform: 'android' },
    ]);
    expect(permissions).toHaveBeenCalledOnce();
    expect(Notifications.setNotificationChannelAsync).toHaveBeenCalledBefore(prompt);
    expect(prompt).toHaveBeenCalledOnce();
    expect(Notifications.getDevicePushTokenAsync).not.toHaveBeenCalled();
    expect(Notifications.getExpoPushTokenAsync).not.toHaveBeenCalled();
  });

  it('does not prompt an already authorized user and does not expose a token', async () => {
    permissions.mockResolvedValue({ granted: true, canAskAgain: true } as never);
    await expect(nativeHandlers['push.getToken']({})).resolves.toEqual({
      token: null,
      platform: 'ios',
    });
    expect(prompt).not.toHaveBeenCalled();
  });

  it('rejects unsupported platforms and Expo Go without prompting', async () => {
    platform.OS = 'web';
    await expect(nativeHandlers['push.getToken']({})).rejects.toMatchObject({
      code: 'unsupported',
    });
    platform.OS = 'android';
    vi.mocked(isRunningInExpoGo).mockReturnValue(true);
    await expect(nativeHandlers['push.getToken']({})).rejects.toMatchObject({
      code: 'unsupported',
    });
    expect(permissions).not.toHaveBeenCalled();
  });

  it('maps unavailable modules and permission errors without exposing native diagnostics', async () => {
    permissions
      .mockRejectedValueOnce(new UnavailabilityError('Notifications', 'getPermissionsAsync'))
      .mockRejectedValueOnce(new Error('synthetic-sensitive-token'));
    await expect(nativeHandlers['push.getToken']({})).rejects.toMatchObject({
      code: 'unsupported',
    });
    await expect(nativeHandlers['push.getToken']({})).rejects.toMatchObject({
      code: 'internal',
      message: 'Unable to check notification permission',
    });
  });
});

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
