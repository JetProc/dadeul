import { BridgeError, type NativeHandlers } from '@dadeul/native-bridge';
import * as SecureStore from 'expo-secure-store';
import { openAuthSessionAsync } from 'expo-web-browser';
import { Share } from 'react-native';
import { WEB_ORIGIN } from './config';
import { requestPushToken } from './push-notifications';

export const nativeHandlers: NativeHandlers = {
  'push.getToken': requestPushToken,

  'auth.openBrowser': async ({ url, callbackUrlPrefix }) => {
    const page = new URL(url);
    if (
      page.origin !== WEB_ORIGIN ||
      page.pathname !== '/sign-in' ||
      callbackUrlPrefix !== 'dadeul://auth'
    ) {
      throw new BridgeError('invalid_params', 'Invalid sign-in destination');
    }
    const result = await openAuthSessionAsync(url, callbackUrlPrefix, {
      preferEphemeralSession: true,
    }).catch(() => {
      throw new BridgeError('internal', 'Unable to open sign-in');
    });
    if (result.type !== 'success') throw new BridgeError('cancelled', 'Sign-in cancelled');
    const callback = new URL(result.url);
    if (
      callback.protocol !== 'dadeul:' ||
      callback.host !== 'auth' ||
      callback.username ||
      callback.password ||
      callback.hash ||
      callback.pathname !== '' ||
      callback.searchParams.getAll('code').length !== 1
    )
      throw new BridgeError('invalid_params', 'Invalid sign-in callback');
    return { callbackUrl: result.url };
  },

  'secureStorage.get': async ({ key }) => {
    const value = await SecureStore.getItemAsync(key).catch(() => {
      throw new BridgeError('internal', 'Unable to read secure storage');
    });
    return { value };
  },
  'secureStorage.set': async ({ key, value }) => {
    const operation =
      value === null
        ? SecureStore.deleteItemAsync(key)
        : SecureStore.setItemAsync(key, value, {
            keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY,
          });
    await operation.catch(() => {
      throw new BridgeError('internal', 'Unable to update secure storage');
    });
    return {};
  },

  // TODO(bridge): expo-haptics impactAsync / notificationAsync mapped from `style`.
  'haptics.impact': async () => ({}),

  'share.open': async ({ title, text, url }) => {
    const message = [text, url].filter(Boolean).join('\n');
    const result = await Share.share({ title, message, url });
    return { shared: result.action === Share.sharedAction };
  },
};
