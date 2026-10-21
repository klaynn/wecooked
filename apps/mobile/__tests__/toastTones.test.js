const React = require('react');

jest.mock('react-native', () => {
  const React = require('react');
  const host = (name) => React.forwardRef(({ children, ...props }, ref) => React.createElement(name, { ...props, ref }, children));
  return {
    Text: host('Text'), View: host('View'),
    StyleSheet: { create: (s) => s, flatten: (s) => s || {}, absoluteFill: {} },
  };
});
jest.mock('@expo/vector-icons', () => ({ Ionicons: 'Ionicons' }));
jest.mock('react-native-safe-area-context', () => ({ useSafeAreaInsets: () => ({ top: 0, bottom: 0 }) }));
jest.mock('../src/theme/ThemeContext', () => ({ useTheme: () => ({ colors: require('../src/theme/theme').lightColors }) }));

const { act, cleanup, render } = require('@testing-library/react-native');
const { ToastProvider, useToast } = require('../src/context/ToastContext');

let toast;
function Probe() { toast = useToast(); return null; }
const setup = () => render(<ToastProvider><Probe /></ToastProvider>);
const iconName = (view) => view.UNSAFE_getByType('Ionicons').props.name;

beforeEach(() => { jest.useFakeTimers(); });
afterEach(() => { cleanup(); jest.useRealTimers(); });

it('a plain toast is a quick success message', () => {
  const view = setup();
  act(() => toast.show('Saved to favorites'));
  expect(iconName(view)).toBe('checkmark-circle');
  act(() => { jest.advanceTimersByTime(2500); });
  expect(view.queryByText('Saved to favorites')).toBeNull();
});

it('an error toast shows a warning icon and stays long enough to read', () => {
  const view = setup();
  act(() => toast.show('Could not remove item. Delete rejected', { tone: 'error' }));
  expect(iconName(view)).toBe('alert-circle');
  act(() => { jest.advanceTimersByTime(3000); });
  expect(view.getByText('Could not remove item. Delete rejected')).toBeOnTheScreen();
  act(() => { jest.advanceTimersByTime(2000); });
  expect(view.queryByText('Could not remove item. Delete rejected')).toBeNull();
});

it('an info toast uses the info icon and a middle duration', () => {
  const view = setup();
  act(() => toast.show('Your existing review was reloaded.', { tone: 'info' }));
  expect(iconName(view)).toBe('information-circle');
  act(() => { jest.advanceTimersByTime(3000); });
  expect(view.getByText('Your existing review was reloaded.')).toBeOnTheScreen();
  act(() => { jest.advanceTimersByTime(1000); });
  expect(view.queryByText('Your existing review was reloaded.')).toBeNull();
});

it('an explicit icon still wins over the tone icon', () => {
  const view = setup();
  act(() => toast.show('Removed from favorites', { icon: 'heart-dislike' }));
  expect(iconName(view)).toBe('heart-dislike');
});
