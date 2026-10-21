const { Platform } = require('react-native');
const Notifications = require('expo-notifications');
const {
  COOK_TIMER_CHANNEL,
  COOK_TIMER_PREFIX,
  cancelAllCookTimerNotifications,
  cancelCookTimerNotification,
  scheduleCookTimerNotification,
} = require('../src/notifications/cookTimerNotifications');

const NOW = new Date('2026-10-21T10:00:00Z').getTime();
const deferred = () => { let resolve; const promise = new Promise((r) => { resolve = r; }); return { promise, resolve }; };

beforeEach(() => {
  jest.resetAllMocks();
  jest.useFakeTimers(); jest.setSystemTime(NOW);
  Platform.OS = 'android';
  Notifications.getPermissionsAsync.mockResolvedValue({ granted: true, status: 'granted' });
  Notifications.requestPermissionsAsync.mockResolvedValue({ granted: true, status: 'granted' });
  Notifications.setNotificationChannelAsync.mockResolvedValue(undefined);
  Notifications.scheduleNotificationAsync.mockImplementation(async ({ identifier }) => identifier);
  Notifications.cancelScheduledNotificationAsync.mockResolvedValue(undefined);
  Notifications.getAllScheduledNotificationsAsync.mockResolvedValue([]);
});
afterEach(() => { jest.useRealTimers(); });

it('schedules one dated alert per step on the Cook timers channel with a sound', async () => {
  const ok = await scheduleCookTimerNotification({ key: 2, endAtMs: NOW + 90_000, recipeTitle: 'Adobo' });
  expect(ok).toBe(true);
  expect(Notifications.setNotificationChannelAsync).toHaveBeenCalledWith(COOK_TIMER_CHANNEL, expect.objectContaining({
    name: 'Cook timers', importance: 4, sound: 'default',
  }));
  const request = Notifications.scheduleNotificationAsync.mock.calls[0][0];
  expect(request.identifier).toBe(`${COOK_TIMER_PREFIX}2`);
  expect(request.content).toMatchObject({ title: 'Timer done', body: 'Step 2 timer for Adobo is up.', sound: 'default' });
  expect(request.trigger).toEqual({ type: 'date', date: new Date(NOW + 90_000), channelId: COOK_TIMER_CHANNEL });
});

it('labels the prep-screen timer without a step number and works without a recipe title', async () => {
  await scheduleCookTimerNotification({ key: 0, endAtMs: NOW + 5000 });
  expect(Notifications.scheduleNotificationAsync.mock.calls[0][0].content.body).toBe('Your timer is up.');
});

it('does not send a channel id on iOS and creates no channel', async () => {
  Platform.OS = 'ios';
  await scheduleCookTimerNotification({ key: 1, endAtMs: NOW + 5000 });
  expect(Notifications.setNotificationChannelAsync).not.toHaveBeenCalled();
  expect(Notifications.scheduleNotificationAsync.mock.calls[0][0].trigger).toEqual({ type: 'date', date: new Date(NOW + 5000) });
});

it('asks for permission once when it was never decided and stops quietly when denied', async () => {
  Notifications.getPermissionsAsync.mockResolvedValue({ granted: false, status: 'undetermined', canAskAgain: true });
  Notifications.requestPermissionsAsync.mockResolvedValue({ granted: false, status: 'denied' });
  expect(await scheduleCookTimerNotification({ key: 1, endAtMs: NOW + 5000 })).toBe(false);
  expect(Notifications.requestPermissionsAsync).toHaveBeenCalledTimes(1);
  expect(Notifications.scheduleNotificationAsync).not.toHaveBeenCalled();
});

it('never re-prompts after the user blocked notifications', async () => {
  Notifications.getPermissionsAsync.mockResolvedValue({ granted: false, status: 'denied', canAskAgain: false });
  expect(await scheduleCookTimerNotification({ key: 1, endAtMs: NOW + 5000 })).toBe(false);
  expect(Notifications.requestPermissionsAsync).not.toHaveBeenCalled();
});

it.each([[NOW + 500], [NOW - 1000], [Number.NaN], [undefined]])('ignores an end time that is too soon or invalid (%s)', async (endAtMs) => {
  expect(await scheduleCookTimerNotification({ key: 1, endAtMs })).toBe(false);
  expect(Notifications.scheduleNotificationAsync).not.toHaveBeenCalled();
});

it('does nothing off device', async () => {
  Platform.OS = 'web';
  expect(await scheduleCookTimerNotification({ key: 1, endAtMs: NOW + 5000 })).toBe(false);
  await cancelCookTimerNotification(1); await cancelAllCookTimerNotifications();
  expect(Notifications.getPermissionsAsync).not.toHaveBeenCalled();
  expect(Notifications.cancelScheduledNotificationAsync).not.toHaveBeenCalled();
});

it('swallows native failures so the on-screen timer is unaffected', async () => {
  Notifications.scheduleNotificationAsync.mockRejectedValue(new Error('native'));
  await expect(scheduleCookTimerNotification({ key: 1, endAtMs: NOW + 5000 })).resolves.toBe(false);
  Notifications.cancelScheduledNotificationAsync.mockRejectedValue(new Error('native'));
  await expect(cancelCookTimerNotification(1)).resolves.toBeUndefined();
  Notifications.getAllScheduledNotificationsAsync.mockRejectedValue(new Error('native'));
  await expect(cancelAllCookTimerNotifications()).resolves.toBeUndefined();
});

it('a pause while the permission prompt is open leaves nothing scheduled', async () => {
  const prompt = deferred();
  Notifications.getPermissionsAsync.mockReturnValue(prompt.promise);
  const pending = scheduleCookTimerNotification({ key: 3, endAtMs: NOW + 60_000 });
  await cancelCookTimerNotification(3);
  prompt.resolve({ granted: true });
  expect(await pending).toBe(false);
  expect(Notifications.scheduleNotificationAsync).not.toHaveBeenCalled();
});

it('a pause that lands after the native schedule call cancels the alert again', async () => {
  const scheduling = deferred();
  Notifications.scheduleNotificationAsync.mockReturnValue(scheduling.promise);
  const pending = scheduleCookTimerNotification({ key: 4, endAtMs: NOW + 60_000 });
  await Promise.resolve(); await Promise.resolve(); await Promise.resolve(); await Promise.resolve();
  await cancelCookTimerNotification(4);
  scheduling.resolve(`${COOK_TIMER_PREFIX}4`);
  expect(await pending).toBe(false);
  expect(Notifications.cancelScheduledNotificationAsync).toHaveBeenLastCalledWith(`${COOK_TIMER_PREFIX}4`);
});

it('rescheduling a step replaces its alert instead of adding a second one', async () => {
  await scheduleCookTimerNotification({ key: 1, endAtMs: NOW + 10_000 });
  await scheduleCookTimerNotification({ key: 1, endAtMs: NOW + 20_000 });
  const ids = Notifications.scheduleNotificationAsync.mock.calls.map(([request]) => request.identifier);
  expect(ids).toEqual([`${COOK_TIMER_PREFIX}1`, `${COOK_TIMER_PREFIX}1`]);
});

it('cancel-all removes only cook timer alerts, leaving meal reminders alone', async () => {
  Notifications.getAllScheduledNotificationsAsync.mockResolvedValue([
    { identifier: `${COOK_TIMER_PREFIX}1` }, { identifier: `${COOK_TIMER_PREFIX}2` },
    { identifier: 'wecooked.meal4.v1.abc' }, { identifier: 'other' }, {},
  ]);
  await cancelAllCookTimerNotifications();
  expect(Notifications.cancelScheduledNotificationAsync.mock.calls.map(([id]) => id).sort())
    .toEqual([`${COOK_TIMER_PREFIX}1`, `${COOK_TIMER_PREFIX}2`]);
});
