const React = require('react');

jest.mock('react-native', () => {
  const React = require('react');
  const host = (name) => React.forwardRef(({ children, ...props }, ref) => React.createElement(name, { ...(name === 'Pressable' ? { accessible: true } : {}), ...props, ref }, children));
  return {
    Platform: { OS: 'ios' },
    Pressable: host('Pressable'), ScrollView: host('ScrollView'), Text: host('Text'), View: host('View'),
    TextInput: host('TextInput'), ActivityIndicator: host('ActivityIndicator'), KeyboardAvoidingView: host('KeyboardAvoidingView'),
    StyleSheet: { create: (s) => s, flatten: (s) => (Array.isArray(s) ? Object.assign({}, ...s.filter(Boolean)) : s || {}), absoluteFill: {} },
  };
});
jest.mock('@expo/vector-icons', () => ({ Ionicons: 'Ionicons' }));
jest.mock('react-native-safe-area-context', () => ({ useSafeAreaInsets: () => ({ top: 0, bottom: 0 }) }));
jest.mock('../src/theme/ThemeContext', () => ({ useTheme: () => ({ colors: require('../src/theme/theme').lightColors, isDark: false }) }));
jest.mock('../src/components/BrandLockup', () => 'BrandLockup');
jest.mock('../src/theme/brandKit', () => ({ BowlMark: 'BowlMark' }));
jest.mock('../src/components/Input', () => 'Input');
jest.mock('../src/components/Button', () => {
  const React = require('react');
  return ({ title, onPress, disabled }) => React.createElement('Pressable', { accessible: true, accessibilityLabel: title, onPress, disabled }, null);
});
jest.mock('../src/api/authService', () => ({ forgotPassword: jest.fn() }));

const { act, cleanup, fireEvent, render } = require('@testing-library/react-native');
const authService = require('../src/api/authService');
const ForgotPasswordScreen = require('../src/screens/ForgotPasswordScreen').default;
const StatusBanner = require('../src/components/StatusBanner').default;

function renderScreen(params) {
  const navigation = { goBack: jest.fn(), navigate: jest.fn(), canGoBack: () => true };
  const view = render(<ForgotPasswordScreen navigation={navigation} route={{ params }} />);
  const input = () => view.UNSAFE_getByType('Input');
  return { ...view, navigation, input };
}

beforeEach(() => { jest.clearAllMocks(); authService.forgotPassword.mockResolvedValue({}); });
afterEach(() => cleanup());

it('starts with the email carried over from Log in', () => {
  const view = renderScreen({ email: 'cook@example.com' });
  expect(view.input().props.value).toBe('cook@example.com');
  expect(view.getByText('Forgot your password?')).toBeOnTheScreen();
});

it('asks for a valid email before sending anything', async () => {
  const view = renderScreen();
  await act(async () => { fireEvent.press(view.getByLabelText('Send reset link')); });
  expect(authService.forgotPassword).not.toHaveBeenCalled();
  expect(view.input().props.error).toBe('Email is required.');
  act(() => view.input().props.onChangeText('not-an-email'));
  await act(async () => { fireEvent.press(view.getByLabelText('Send reset link')); });
  expect(view.input().props.error).toBe('Enter a valid email address.');
  expect(authService.forgotPassword).not.toHaveBeenCalled();
});

it('sends the trimmed email and shows one fixed, account-neutral confirmation', async () => {
  const view = renderScreen();
  act(() => view.input().props.onChangeText('  cook@example.com  '));
  await act(async () => { fireEvent.press(view.getByLabelText('Send reset link')); });
  expect(authService.forgotPassword).toHaveBeenCalledWith('cook@example.com');
  expect(view.getByText('If an account exists for that email, password reset instructions have been sent.')).toBeOnTheScreen();
  expect(view.getByLabelText('Send again')).toBeOnTheScreen();
});

it('clears the confirmation when the email changes, and shows API failures in a banner', async () => {
  const view = renderScreen({ email: 'cook@example.com' });
  await act(async () => { fireEvent.press(view.getByLabelText('Send reset link')); });
  act(() => view.input().props.onChangeText('other@example.com'));
  expect(view.queryByText(/password reset instructions have been sent/)).toBeNull();

  authService.forgotPassword.mockRejectedValueOnce(Object.assign(new Error('Offline'), { kind: 'network', isNetworkError: true }));
  await act(async () => { fireEvent.press(view.getByLabelText('Send reset link')); });
  expect(view.getByText('Something went wrong. Please try again.')).toBeOnTheScreen();
  expect(view.queryByText(/password reset instructions have been sent/)).toBeNull();
});

it('goes back to Log in', () => {
  const view = renderScreen();
  fireEvent.press(view.getByLabelText('Back to log in'));
  expect(view.navigation.goBack).toHaveBeenCalledTimes(1);
});

describe('StatusBanner', () => {
  it('renders nothing without a message and keeps its action inside the card', () => {
    expect(render(<StatusBanner tone="error" message={null} />).toJSON()).toBeNull();
    const onAction = jest.fn();
    const view = render(<StatusBanner tone="warning" message="Your email isn't verified yet." actionLabel="Resend verification email" onAction={onAction} />);
    expect(view.getByText("Your email isn't verified yet.")).toBeOnTheScreen();
    fireEvent.press(view.getByLabelText('Resend verification email'));
    expect(onAction).toHaveBeenCalledTimes(1);
  });

  it('does not fire a disabled or busy action', () => {
    const onAction = jest.fn();
    const view = render(<StatusBanner message="x" actionLabel="Retry" onAction={onAction} actionBusy />);
    fireEvent.press(view.getByLabelText('Retry'));
    expect(onAction).not.toHaveBeenCalled();
  });
});
