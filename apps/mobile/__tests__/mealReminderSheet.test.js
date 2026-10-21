const React = require('react');

jest.mock('react-native', () => {
  const React = require('react');
  const host = (name) => React.forwardRef(({ children, ...props }, ref) => React.createElement(name, { ...props, ref }, children));
  return {
    ActivityIndicator: host('ActivityIndicator'), Modal: ({ visible, children }) => (visible ? React.createElement('Modal', null, children) : null),
    Pressable: host('Pressable'), ScrollView: host('ScrollView'), Text: host('Text'), View: host('View'),
    StyleSheet: { absoluteFillObject: {}, create: (s) => s, flatten: (s) => (Array.isArray(s) ? Object.assign({}, ...s.filter(Boolean)) : s || {}) },
  };
});
jest.mock('@expo/vector-icons', () => ({ Ionicons: 'Ionicons' }));
jest.mock('react-native-safe-area-context', () => ({ useSafeAreaInsets: () => ({ bottom: 0 }) }));
jest.mock('../src/theme/ThemeContext', () => ({ useTheme: () => ({ colors: require('../src/theme/theme').lightColors }) }));

const { cleanup, fireEvent, render } = require('@testing-library/react-native');
const MealPlanReminderSheet = require('../src/components/MealPlanReminderSheet').default;
const { describeReminderDay, describeReminderStatus } = require('../src/components/MealPlanReminderSheet');
const { fmtClock, joinTime, splitTime } = require('../src/components/TimeWheelPicker');

afterEach(cleanup);

describe('time wheel conversions', () => {
  it.each([
    ['00:00', '12:00 AM'], ['00:30', '12:30 AM'], ['09:05', '9:05 AM'], ['12:00', '12:00 PM'], ['13:45', '1:45 PM'], ['23:59', '11:59 PM'],
  ])('formats %s as %s and survives a round trip', (value, shown) => {
    expect(fmtClock(value)).toBe(shown);
    expect(joinTime(splitTime(value))).toBe(value);
  });

  it('falls back to 9:00 AM for missing or malformed values', () => {
    for (const bad of [null, '', '9:5', '24:00', 'abc']) expect(joinTime(splitTime(bad))).toBe('09:00');
    expect(fmtClock('bad')).toBe('');
  });
});

describe('plain-language descriptions', () => {
  it('describes the planned day without shifting time zones', () => {
    expect(describeReminderDay('2026-10-23')).toMatch(/Friday/);
    expect(describeReminderDay('nope')).toBe('the planned day');
  });

  it('maps reminder state to one plain sentence', () => {
    expect(describeReminderStatus({ hasReminder: false }).text).toBeNull();
    expect(describeReminderStatus({ hasReminder: true, status: { kind: 'scheduled' } })).toMatchObject({ tone: 'ok' });
    expect(describeReminderStatus({ hasReminder: true, status: { kind: 'unavailable' } }).text).toMatch(/Turn on notifications/);
    expect(describeReminderStatus({ hasReminder: true, status: { kind: 'degraded' } }).text).toMatch(/Try again/);
    expect(describeReminderStatus({ hasReminder: true, status: { kind: 'pending' } }).text).toMatch(/Setting it up/);
    expect(describeReminderStatus({ hasReminder: true, awaitingCapacity: true, status: { kind: 'scheduled' } }).tone).toBe('warn');
  });
});

describe('MealPlanReminderSheet', () => {
  const entry = (overrides = {}) => ({ id: 'e1', dateKey: '2026-10-23', isAvailable: true, recipe: { title: 'Chicken Adobo' }, reminder: null, ...overrides });
  const props = (overrides = {}) => ({
    visible: true, pending: false, error: null, status: { kind: 'pending' }, entry: entry(),
    onSave: jest.fn(), onCancelReminder: jest.fn(), onClose: jest.fn(), onRetry: jest.fn(), onManualRetry: jest.fn(),
    onRequestPermission: jest.fn(), onOpenSettings: jest.fn(), ...overrides,
  });

  it('explains what will happen and saves the chosen 24-hour time', () => {
    const p = props();
    const view = render(<MealPlanReminderSheet {...p} />);
    expect(view.getByText('Cook reminder')).toBeOnTheScreen();
    expect(view.getByText(/to cook Chicken Adobo, even if the app is closed/)).toBeOnTheScreen();
    expect(view.getByText('Reminder set for 9:00 AM')).toBeOnTheScreen();
    expect(view.queryByText('Turn reminder off')).toBeNull();
    fireEvent.press(view.getByLabelText('Save reminder'));
    expect(p.onSave).toHaveBeenCalledWith('09:00', expect.any(String));
    expect(view.getByText('Set reminder')).toBeOnTheScreen();
  });

  it('shows the saved time, a clear status and only the actions that apply', () => {
    const p = props({ entry: entry({ reminder: { localTime: '18:30', timeZone: 'Asia/Manila' } }), status: { kind: 'unavailable', permission: 'unavailable' } });
    const view = render(<MealPlanReminderSheet {...p} />);
    expect(view.getByText('Reminder set for 6:30 PM')).toBeOnTheScreen();
    expect(view.getByText(/this phone can.t show reminders yet/i)).toBeOnTheScreen();
    expect(view.getByText('Update reminder')).toBeOnTheScreen();
    fireEvent.press(view.getByLabelText('Turn on notifications'));
    fireEvent.press(view.getByLabelText('Open device settings'));
    fireEvent.press(view.getByLabelText('Turn reminder off'));
    expect(p.onRequestPermission).toHaveBeenCalledTimes(1);
    expect(p.onOpenSettings).toHaveBeenCalledTimes(1);
    expect(p.onCancelReminder).toHaveBeenCalledTimes(1);
    expect(view.queryByLabelText('Try again')).toBeNull();
  });

  it('hides notification and retry links once the reminder is on', () => {
    const p = props({ entry: entry({ reminder: { localTime: '18:30', timeZone: 'UTC' } }), status: { kind: 'scheduled', permission: 'granted', selectedIds: new Set(['e1']) } });
    const view = render(<MealPlanReminderSheet {...p} />);
    expect(view.getByText(/^On\. You.ll get a notification on this phone\.$/)).toBeOnTheScreen();
    expect(view.queryByLabelText('Turn on notifications')).toBeNull();
    expect(view.queryByLabelText('Open device settings')).toBeNull();
    expect(view.queryByLabelText('Try again')).toBeNull();
  });

  it('offers a single Try again for a sync problem and shows progress while saving', () => {
    const p = props({ entry: entry({ reminder: { localTime: '08:00', timeZone: 'UTC' } }), status: { kind: 'degraded', permission: 'granted' } });
    const view = render(<MealPlanReminderSheet {...p} />);
    fireEvent.press(view.getByLabelText('Try again'));
    expect(p.onManualRetry).toHaveBeenCalledTimes(1);
    view.rerender(<MealPlanReminderSheet {...p} pending />);
    expect(view.getByText('Saving…')).toBeOnTheScreen();
  });
});
