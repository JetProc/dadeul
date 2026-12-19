import { BridgeError, type BridgeEventPayload, type BridgeResult } from '@dadeul/native-bridge';
import { isRunningInExpoGo, UnavailabilityError } from 'expo';
import * as Notifications from 'expo-notifications';
import { AppState, Platform } from 'react-native';

function notificationPlatform() {
  const platform = Platform.OS;
  if ((platform === 'ios' || platform === 'android') && !isRunningInExpoGo()) return platform;
}

type PushTokenResult = BridgeResult<'push.getToken'>;
let permissionRequest: Promise<PushTokenResult> | undefined;

export async function requestPushToken(): Promise<PushTokenResult> {
  const platform = notificationPlatform();
  if (!platform) throw new BridgeError('unsupported', 'Push notifications require a native build');

  permissionRequest ??= checkPermission(platform).finally(() => {
    permissionRequest = undefined;
  });
  return permissionRequest;
}

async function checkPermission(platform: 'ios' | 'android'): Promise<PushTokenResult> {
  try {
    const permission = await Notifications.getPermissionsAsync();
    if (!permission.granted && permission.canAskAgain) {
      // Android requires a channel before the app can display the permission prompt.
      if (platform === 'android') {
        await Notifications.setNotificationChannelAsync('default', {
          name: '알림',
          importance: Notifications.AndroidImportance.DEFAULT,
        });
      }
      await Notifications.requestPermissionsAsync(
        platform === 'ios' ? { ios: { allowAlert: true } } : undefined,
      );
    }

    // Token acquisition stays disabled until the provider and registration policy are approved.
    return { token: null, platform };
  } catch (error) {
    if (error instanceof UnavailabilityError) {
      throw new BridgeError('unsupported', 'Push notifications are unavailable on this build');
    }
    throw new BridgeError('internal', 'Unable to check notification permission');
  }
}

const HISTORY_LIMIT = 128;

export function subscribeToPushSignals(
  isWebReady: () => boolean,
  emit: (payload: BridgeEventPayload<'push.received'>) => void,
) {
  if (!notificationPlatform()) return;

  const seen = new Set<string>();
  let active = true;
  const forward = (notification: Notifications.Notification, opened: boolean) => {
    if (!active || !isWebReady()) return;
    const key = JSON.stringify([notification.request.identifier, notification.date, opened]);
    if (seen.has(key)) return;
    seen.add(key);
    if (seen.size > HISTORY_LIMIT) {
      const oldest = seen.values().next();
      if (!oldest.done) seen.delete(oldest.value);
    }
    // The bridge carries only the signal until notification content has an approved policy.
    emit({ data: {}, opened });
  };

  const subscriptions: { remove(): void }[] = [];
  const stop = () => {
    active = false;
    for (const subscription of subscriptions) subscription.remove();
  };
  try {
    subscriptions.push(
      Notifications.addNotificationReceivedListener((notification) => {
        if (AppState.currentState === 'active') forward(notification, false);
      }),
    );
    subscriptions.push(
      Notifications.addNotificationResponseReceivedListener((response) => {
        if (response.actionIdentifier === Notifications.DEFAULT_ACTION_IDENTIFIER) {
          forward(response.notification, true);
        }
      }),
    );
    return stop;
  } catch {
    // An unavailable listener must not prevent the rest of the shell from starting.
    stop();
  }
}
