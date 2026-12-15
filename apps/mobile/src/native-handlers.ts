import { BridgeError, type NativeHandlers } from '@dadeul/native-bridge';
import { Share } from 'react-native';

const notYet = (what: string): never => {
  throw new BridgeError('not_implemented', `${what} is not implemented in the native shell yet`);
};

/**
 * Native implementations of every bridge method.
 * Stubs throw `not_implemented`; they are tracked in the "native bridge" M1 issue.
 */
export const nativeHandlers: NativeHandlers = {
  // TODO(bridge): expo-notifications — request permission, return the Expo/FCM/APNs token.
  'push.getToken': async () => notYet('push.getToken'),

  // TODO(bridge): expo-web-browser openAuthSessionAsync(url, callbackUrlPrefix) and return the URL.
  'auth.openBrowser': async () => notYet('auth.openBrowser'),

  // TODO(bridge): expo-secure-store getItemAsync / setItemAsync / deleteItemAsync.
  'secureStorage.get': async () => notYet('secureStorage.get'),
  'secureStorage.set': async () => notYet('secureStorage.set'),

  // TODO(bridge): expo-haptics impactAsync / notificationAsync mapped from `style`.
  'haptics.impact': async () => ({}),

  'share.open': async ({ title, text, url }) => {
    const message = [text, url].filter(Boolean).join('\n');
    const result = await Share.share({ title, message, url });
    return { shared: result.action === Share.sharedAction };
  },
};
