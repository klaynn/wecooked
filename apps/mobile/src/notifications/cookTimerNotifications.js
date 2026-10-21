import { Platform } from 'react-native';
import * as Notifications from 'expo-notifications';

// Local "your timer is done" alerts for Cook Mode. Best effort and device-only:
// every failure resolves quietly so the on-screen timer never depends on it.
// The in-app countdown stays the source of truth; this only makes sure the cook
// is told when the app is in the background or the screen is locked (and rings
// in the foreground through the handler in NativePushContext).

export const COOK_TIMER_PREFIX = 'wecooked.cooktimer.v1.';
export const COOK_TIMER_CHANNEL = 'cook-timers';
const MIN_LEAD_MS = 1000;

const isNative = () => Platform.OS === 'ios' || Platform.OS === 'android';
const identifierFor = (key) => `${COOK_TIMER_PREFIX}${key}`;

// Bumped on every schedule/cancel for a key so a slow permission prompt or
// native call that finishes after a pause/reset cannot leave a stray alert.
const generations = new Map();
const bump = (key) => {
  const next = (generations.get(key) || 0) + 1;
  generations.set(key, next);
  return next;
};

async function ensurePermission() {
  const current = await Notifications.getPermissionsAsync();
  if (current?.granted === true || current?.status === 'granted') return true;
  if (current?.canAskAgain === false) return false;
  const requested = await Notifications.requestPermissionsAsync();
  return requested?.granted === true || requested?.status === 'granted';
}

async function ensureChannel() {
  if (Platform.OS !== 'android') return;
  await Notifications.setNotificationChannelAsync(COOK_TIMER_CHANNEL, {
    name: 'Cook timers',
    importance: Notifications.AndroidImportance.HIGH,
    sound: 'default',
    enableVibrate: true,
    vibrationPattern: [0, 250, 250, 250],
  });
}

function bodyFor({ key, recipeTitle }) {
  const subject = Number(key) > 0 ? `Step ${key} timer` : 'Your timer';
  return recipeTitle ? `${subject} for ${recipeTitle} is up.` : `${subject} is up.`;
}

// Resolves true when an alert was scheduled for `endAtMs`.
export async function scheduleCookTimerNotification({ key, endAtMs, recipeTitle = '' }) {
  if (!isNative() || !Number.isFinite(endAtMs) || endAtMs - Date.now() < MIN_LEAD_MS) return false;
  const generation = bump(key);
  const identifier = identifierFor(key);
  try {
    if (!(await ensurePermission()) || generations.get(key) !== generation) return false;
    await ensureChannel();
    if (generations.get(key) !== generation) return false;
    await Notifications.scheduleNotificationAsync({
      identifier,
      content: {
        title: 'Timer done',
        body: bodyFor({ key, recipeTitle }),
        sound: 'default',
        data: { kind: 'cookTimer' },
      },
      trigger: {
        type: Notifications.SchedulableTriggerInputTypes.DATE,
        date: new Date(endAtMs),
        ...(Platform.OS === 'android' ? { channelId: COOK_TIMER_CHANNEL } : {}),
      },
    });
    if (generations.get(key) !== generation) {
      await Notifications.cancelScheduledNotificationAsync(identifier);
      return false;
    }
    return true;
  } catch {
    return false;
  }
}

export async function cancelCookTimerNotification(key) {
  if (!isNative()) return;
  bump(key);
  try {
    await Notifications.cancelScheduledNotificationAsync(identifierFor(key));
  } catch {
    // Nothing scheduled, or the native call failed; either way there is nothing to retry.
  }
}

export async function cancelAllCookTimerNotifications() {
  if (!isNative()) return;
  for (const key of [...generations.keys()]) bump(key);
  try {
    const scheduled = await Notifications.getAllScheduledNotificationsAsync();
    await Promise.all((scheduled || [])
      .map((request) => request?.identifier)
      .filter((id) => typeof id === 'string' && id.startsWith(COOK_TIMER_PREFIX))
      .map((id) => Notifications.cancelScheduledNotificationAsync(id).catch(() => {})));
  } catch {
    // Best effort only.
  }
}
