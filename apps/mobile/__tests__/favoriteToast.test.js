const React = require('react');

let mockFavorites;
jest.mock('react-native', () => {
  const React = require('react');
  const host = (name) => React.forwardRef(({ children, ...props }, ref) => React.createElement(name, { ...props, ref }, children));
  return {
    Alert: { alert: jest.fn() },
    Pressable: host('Pressable'), Text: host('Text'), View: host('View'), ActivityIndicator: host('ActivityIndicator'),
    StyleSheet: { create: (s) => s, flatten: (s) => (Array.isArray(s) ? Object.assign({}, ...s.filter(Boolean)) : s || {}), absoluteFill: {} },
  };
});
jest.mock('@expo/vector-icons', () => ({ Ionicons: 'Ionicons' }));
jest.mock('react-native-safe-area-context', () => ({ useSafeAreaInsets: () => ({ top: 0, bottom: 0 }) }));
jest.mock('../src/theme/ThemeContext', () => ({ useTheme: () => ({ colors: require('../src/theme/theme').lightColors }) }));
jest.mock('../src/context/FavoritesContext', () => ({ useFavorites: () => mockFavorites }));

const { act, cleanup, fireEvent, render } = require('@testing-library/react-native');
const { Alert } = require('react-native');
const FavoriteHeart = require('../src/components/FavoriteHeart').default;
const { ToastProvider } = require('../src/context/ToastContext');

const recipe = { id: '507f1f77bcf86cd799439011', title: 'Adobo' };
function setup({ saved = false, result = { ok: true } } = {}) {
  mockFavorites = {
    isFavorite: () => saved, isPending: () => false, isInitializing: false, status: 'ready',
    toggleFavorite: jest.fn(async () => result), reload: jest.fn(),
  };
  return render(<ToastProvider><FavoriteHeart recipe={recipe} /></ToastProvider>);
}

beforeEach(() => { jest.useFakeTimers(); jest.clearAllMocks(); });
afterEach(() => { cleanup(); jest.useRealTimers(); });

it('confirms a new favorite with a toast that disappears by itself', async () => {
  const view = setup({ saved: false });
  await act(async () => { fireEvent.press(view.getByLabelText('Save to favorites')); });
  expect(view.getByText('Saved to favorites')).toBeOnTheScreen();
  act(() => { jest.advanceTimersByTime(2500); });
  expect(view.queryByText('Saved to favorites')).toBeNull();
});

it('confirms removal', async () => {
  const view = setup({ saved: true });
  await act(async () => { fireEvent.press(view.getByLabelText('Remove from favorites')); });
  expect(view.getByText('Removed from favorites')).toBeOnTheScreen();
});

it('shows the error as a toast, not a success message or a popup, when saving fails', async () => {
  const view = setup({ result: { ok: false, error: 'Could not save.' } });
  await act(async () => { fireEvent.press(view.getByLabelText('Save to favorites')); });
  expect(Alert.alert).not.toHaveBeenCalled();
  expect(view.getByText('Could not save.')).toBeOnTheScreen();
  expect(view.queryByText('Saved to favorites')).toBeNull();
});

it('stays quiet for a no-op', async () => {
  const quiet = setup({ result: { ok: true, noop: true } });
  await act(async () => { fireEvent.press(quiet.getByLabelText('Save to favorites')); });
  expect(quiet.queryByText('Saved to favorites')).toBeNull();
});

it('works without a provider', async () => {
  mockFavorites = { isFavorite: () => false, isPending: () => false, isInitializing: false, status: 'ready', toggleFavorite: jest.fn(async () => ({ ok: true })), reload: jest.fn() };
  const bare = render(<FavoriteHeart recipe={recipe} />);
  await act(async () => { fireEvent.press(bare.getByLabelText('Save to favorites')); });
  expect(mockFavorites.toggleFavorite).toHaveBeenCalledTimes(1);
});
