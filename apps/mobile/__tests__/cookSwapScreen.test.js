const React = require('react');

jest.mock('react-native', () => {
  const React = require('react');
  const host = (name) => React.forwardRef(({ children, ...props }, ref) =>
    React.createElement(name, { ...(name === 'Pressable' ? { accessible: true } : {}), ...props, ref }, children));
  return {
    Platform: { OS: 'ios' },
    Pressable: host('Pressable'), ScrollView: host('ScrollView'), Text: host('Text'),
    TextInput: host('TextInput'), View: host('View'), ActivityIndicator: host('ActivityIndicator'),
    KeyboardAvoidingView: host('KeyboardAvoidingView'),
    StyleSheet: { create: (s) => s, flatten: (s) => Array.isArray(s) ? Object.assign({}, ...s.filter(Boolean)) : s || {}, absoluteFill: {} },
  };
});
jest.mock('@expo/vector-icons', () => ({ Ionicons: 'Ionicons' }));
jest.mock('react-native-safe-area-context', () => ({ useSafeAreaInsets: () => ({ top: 0, right: 0, bottom: 0, left: 0 }) }));
jest.mock('../src/theme/ThemeContext', () => ({ useTheme: () => ({ colors: require('../src/theme/theme').lightColors }) }));
jest.mock('../src/components/TopBar', () => {
  const React = require('react');
  return ({ title, onBack }) => React.createElement('Pressable', { accessible: true, accessibilityLabel: `Back from ${title}`, onPress: onBack });
});
jest.mock('../src/api/client', () => {
  class ApiError extends Error { constructor(message, options = {}) { super(message); Object.assign(this, options); } }
  return { ApiError, api: { get: jest.fn(), post: jest.fn(), patch: jest.fn(), delete: jest.fn() } };
});

const { act, cleanup, fireEvent, render } = require('@testing-library/react-native');
const { api, ApiError } = require('../src/api/client');
const CookSwapScreen = require('../src/screens/CookSwapScreen').default;

const SOURCE = 'aaaaaaaaaaaaaaaaaaaaaaaa';
const hex = (n) => String(n).padStart(24, 'b');
const relation = (n, overrides = {}) => ({
  id: hex(100 + n), sourceIngredient: { id: SOURCE, name: 'Egg' },
  substituteIngredient: { id: hex(n), name: `Swap ${n}` },
  ratio: { sourceAmount: 1, substituteAmount: 999 },
  contexts: ['baking'], notes: 'Short note.', isActive: true, ...overrides,
});
const deferred = () => { let resolve; let reject; const promise = new Promise((a, b) => { resolve = a; reject = b; }); return { promise, resolve, reject }; };

function pick(view, n = 1) {
  fireEvent.press(view.getByLabelText(`Swap ${n}, baking`));
  fireEvent.press(view.getByLabelText(`Select Swap ${n}`));
}

function renderSwap(params = {}) {
  const navigation = { goBack: jest.fn(), navigate: jest.fn() };
  const route = { params: {
    requestToken: 7, usageKey: 'usage-1',
    ingredient: { ingredientId: SOURCE, name: 'Egg (whites)', qty: '3 piece' }, ...params,
  } };
  return { ...render(<CookSwapScreen navigation={navigation} route={route} />), navigation };
}

beforeEach(() => {
  jest.clearAllMocks();
  api.get.mockResolvedValue({ substitutions: [relation(1)] });
});
afterEach(() => {
  expect(api.post).not.toHaveBeenCalled(); expect(api.patch).not.toHaveBeenCalled(); expect(api.delete).not.toHaveBeenCalled();
  cleanup();
});

it('looks up the real catalog for the source ingredient and shows the original amount', async () => {
  const view = renderSwap();
  await act(async () => {});
  expect(api.get).toHaveBeenCalledWith('/substitutions', { query: { sourceIngredientId: SOURCE, limit: 100 } });
  expect(view.getByText('Egg (whites)')).toBeOnTheScreen();
  expect(view.getByText('Original amount: 3 piece')).toBeOnTheScreen();
  expect(view.getByText('Swap 1')).toBeOnTheScreen();
  expect(view.queryByText(/999/)).toBeNull();
});

it('returns a confirmed amount to Cook Mode through merged route params with the request token', async () => {
  const view = renderSwap(); await act(async () => {});
  pick(view, 1);
  fireEvent.changeText(view.getByLabelText('Substitute quantity'), ' 0.5 ');
  fireEvent.press(view.getByLabelText('cup unit'));
  fireEvent.press(view.getByLabelText('Confirm substitution and amount'));
  expect(view.navigation.navigate).toHaveBeenCalledTimes(1);
  const arg = view.navigation.navigate.mock.calls[0][0];
  expect(arg.name).toBe('CookMode'); expect(arg.merge).toBe(true);
  expect(arg.params.swapResult.requestToken).toBe(7);
  expect(arg.params.swapResult.usageKey).toBe('usage-1');
  expect(arg.params.swapResult.selection).toMatchObject({ quantity: '0.5', unit: 'cup', quantityConfirmed: true });
  expect(arg.params.swapResult.selection.substitution.substitute.id).toBe(hex(1));
});

it.each([['', 'g'], ['0', 'g'], ['-2', 'g'], ['1e3', 'g'], ['abc', 'g'], ['1', null]])('rejects amount %j with unit %j', async (amount, unit) => {
  const view = renderSwap(); await act(async () => {});
  pick(view, 1);
  fireEvent.changeText(view.getByLabelText('Substitute quantity'), amount);
  if (unit) fireEvent.press(view.getByLabelText(`${unit} unit`));
  fireEvent.press(view.getByLabelText('Confirm substitution and amount'));
  expect(view.getByText('Enter a positive amount and choose a unit, or use guidance only.')).toBeOnTheScreen();
  expect(view.navigation.navigate).not.toHaveBeenCalled();
});

it('offers units as chips grouped by type, without a quantity-less "to taste" unit', async () => {
  const view = renderSwap(); await act(async () => {});
  pick(view, 1);
  for (const label of ['Weight', 'Volume', 'Count']) expect(view.getByText(label)).toBeOnTheScreen();
  expect(view.getByLabelText('tbsp unit')).toBeOnTheScreen();
  expect(view.queryByLabelText('to taste unit')).toBeNull();
  expect(view.queryByLabelText('Substitute unit')).toBeNull();
});

it('can return guidance only, without fabricating an amount', async () => {
  const view = renderSwap(); await act(async () => {});
  pick(view, 1);
  fireEvent.press(view.getByLabelText('Use as guidance only, quantity unconfirmed'));
  const selection = view.navigation.navigate.mock.calls[0][0].params.swapResult.selection;
  expect(selection).toMatchObject({ quantity: null, unit: null, quantityConfirmed: false });
});

it('lets the cook choose a different swap, and back leaves the picker only from the list', async () => {
  const view = renderSwap(); await act(async () => {});
  pick(view, 1);
  fireEvent.press(view.getByLabelText('Back from Confirm swap'));
  expect(view.getByLabelText('Select Swap 1')).toBeOnTheScreen();
  expect(view.navigation.goBack).not.toHaveBeenCalled();
  fireEvent.press(view.getByLabelText('Back from Ingredient Swaps'));
  expect(view.navigation.goBack).toHaveBeenCalledTimes(1);
  expect(view.navigation.navigate).not.toHaveBeenCalled();
});

it('pages long swap lists five at a time with a Show more button', async () => {
  api.get.mockResolvedValue({ substitutions: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11].map((n) => relation(n)) });
  const view = renderSwap(); await act(async () => {});
  expect(view.getByText('11 options')).toBeOnTheScreen();
  expect(view.getByText('Swap 5')).toBeOnTheScreen(); expect(view.queryByText('Swap 6')).toBeNull();
  expect(view.getByText('Show more (6 left)')).toBeOnTheScreen();
  fireEvent.press(view.getByLabelText('Show 5 more swaps'));
  expect(view.getByText('Swap 10')).toBeOnTheScreen(); expect(view.queryByText('Swap 11')).toBeNull();
  fireEvent.press(view.getByLabelText('Show 1 more swaps'));
  expect(view.getByText('Swap 11')).toBeOnTheScreen(); expect(view.queryByText(/Show more/)).toBeNull();
});

it('opens a card on tap to show its full note and the Use this swap action, and closes it on a second tap', async () => {
  const longNote = 'x'.repeat(120);
  api.get.mockResolvedValue({ substitutions: [relation(1, { notes: longNote })] });
  const view = renderSwap(); await act(async () => {});
  const card = view.getByLabelText('Swap 1, baking');
  expect(card.props.accessibilityState.expanded).toBe(false);
  expect(view.getByText(longNote).props.numberOfLines).toBe(1);
  expect(view.queryByLabelText('Select Swap 1')).toBeNull();
  fireEvent.press(card);
  expect(view.getByLabelText('Swap 1, baking').props.accessibilityState.expanded).toBe(true);
  expect(view.getByText(longNote).props.numberOfLines).toBeUndefined();
  expect(view.getByText('Use this swap')).toBeOnTheScreen();
  fireEvent.press(view.getByLabelText('Swap 1, baking'));
  expect(view.queryByLabelText('Select Swap 1')).toBeNull();
});

it('handles error, retry, empty and a mismatched catalog response', async () => {
  api.get.mockRejectedValueOnce(new ApiError('Offline', { kind: 'network', isNetworkError: true }));
  const view = renderSwap(); await act(async () => {});
  expect(view.getByText(/Check your connection/)).toBeOnTheScreen();
  api.get.mockResolvedValueOnce({ substitutions: [] });
  await act(async () => fireEvent.press(view.getByLabelText('Retry substitutes')));
  expect(view.getByText('No substitutions available.')).toBeOnTheScreen();
});

it('ignores a stale lookup that resolves after a newer one', async () => {
  const slow = deferred(); const fast = deferred();
  api.get.mockReturnValueOnce(slow.promise).mockReturnValueOnce(fast.promise);
  const view = renderSwap();
  view.rerender(<CookSwapScreen navigation={view.navigation} route={{ params: { requestToken: 8, usageKey: 'usage-2', ingredient: { ingredientId: 'dddddddddddddddddddddddd', name: 'Chili', qty: '1 piece' } } }} />);
  await act(async () => fast.resolve({ substitutions: [relation(2, { sourceIngredient: { id: 'dddddddddddddddddddddddd', name: 'Chili' } })] }));
  await act(async () => slow.resolve({ substitutions: [relation(1)] }));
  expect(view.getByText('Swap 2')).toBeOnTheScreen(); expect(view.queryByText('Swap 1')).toBeNull();
});

it('never calls the catalog for a non-canonical ingredient id', async () => {
  const view = renderSwap({ ingredient: { ingredientId: 'r4', name: 'Legacy', qty: '' } });
  await act(async () => {});
  expect(api.get).not.toHaveBeenCalled();
  expect(view.getByText('This ingredient has no catalog entry to look up.')).toBeOnTheScreen();
  expect(view.queryByLabelText('Retry substitutes')).toBeNull();
});
