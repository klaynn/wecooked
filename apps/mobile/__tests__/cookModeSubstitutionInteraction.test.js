const React = require('react');
let mockAuth;
let mockAppStateListener;
let mockRemoval;
const mockRecordCompletion = jest.fn();

jest.mock('react-native', () => {
  const React = require('react');
  const host = (name) => React.forwardRef(({ children, ...props }, ref) =>
    React.createElement(name, { ...(name === 'Pressable' ? { accessible: true } : {}), ...props, ref }, children));
  return {
    AccessibilityInfo: { announceForAccessibility: jest.fn() },
    Alert: { alert: jest.fn() },
    AppState: { addEventListener: jest.fn((_event, listener) => { mockAppStateListener = listener; return { remove: jest.fn() }; }) },
    Platform: { OS: 'ios' },
    Pressable: host('Pressable'), ScrollView: host('ScrollView'), Text: host('Text'),
    TextInput: host('TextInput'), View: host('View'), ActivityIndicator: host('ActivityIndicator'),
    KeyboardAvoidingView: host('KeyboardAvoidingView'),
    Modal: ({ visible, children, ...props }) => visible ? React.createElement('Modal', props, children) : null,
    StyleSheet: { create: (s) => s, flatten: (s) => Array.isArray(s) ? Object.assign({}, ...s.filter(Boolean)) : s || {}, absoluteFill: {} },
  };
});
jest.mock('@expo/vector-icons', () => ({ Ionicons: 'Ionicons' }));
jest.mock('react-native-svg', () => ({ __esModule: true, default: 'Svg', Circle: 'Circle' }));
jest.mock('@react-navigation/native', () => ({ usePreventRemove: jest.fn((enabled, callback) => { mockRemoval = { enabled, callback }; }) }));
jest.mock('react-native-safe-area-context', () => ({ useSafeAreaInsets: () => ({ top: 0, right: 0, bottom: 0, left: 0 }) }));
jest.mock('../src/theme/ThemeContext', () => ({ useTheme: () => ({ colors: require('../src/theme/theme').lightColors }) }));
jest.mock('../src/components/RecipeImage', () => 'RecipeImage');
jest.mock('../src/api/recipeService', () => ({ getRecipeTimeEstimate: jest.fn(() => Promise.reject(Object.assign(new Error('Disabled'), { code: 'SERVING_TIME_ESTIMATES_DISABLED' }))) }));
jest.mock('../src/context/CookHistoryContext', () => ({ useCookHistory: () => ({ recordCompletion: mockRecordCompletion }) }));
jest.mock('../src/context/AuthContext', () => ({ useAuth: () => mockAuth }));
jest.mock('../src/utils/alert', () => ({ notify: jest.fn() }));
jest.mock('../src/api/client', () => {
  class ApiError extends Error { constructor(message, options = {}) { super(message); Object.assign(this, options); } }
  return { ApiError, api: { get: jest.fn(), post: jest.fn(), patch: jest.fn(), delete: jest.fn() } };
});

const { act, cleanup, fireEvent, render } = require('@testing-library/react-native');
const { AccessibilityInfo, Alert, Platform } = require('react-native');
const { api, ApiError } = require('../src/api/client');
const { cookModeIngredientUsages, cookModeIngredientChecklist } = require('../src/utils/recipe');
const CookModeScreen = require('../src/screens/CookModeScreen').default;
const SubstitutionsSheet = require('../src/components/SubstitutionsSheet').default;
const { getRecipeTimeEstimate } = require('../src/api/recipeService');

const SOURCE = 'aaaaaaaaaaaaaaaaaaaaaaaa';
const SUBSTITUTE = 'bbbbbbbbbbbbbbbbbbbbbbbb';
const RELATION = 'cccccccccccccccccccccccc';
const SECOND_SOURCE = 'dddddddddddddddddddddddd';
const BASE_TIME = new Date('2026-10-17T00:00:00Z');
const relation = (overrides = {}) => ({
  id: RELATION, sourceIngredient: { id: SOURCE, name: 'Egg' },
  substituteIngredient: { id: SUBSTITUTE, name: 'Aquafaba' },
  ratio: { sourceAmount: 1, substituteAmount: 999 },
  contexts: ['baking'], notes: 'Review texture for your recipe.', isActive: true, ...overrides,
});
const recipe = () => ({
  id: 'eeeeeeeeeeeeeeeeeeeeeeee', updatedAt: '2026-10-16T10:00:00Z', title: 'Real recipe', servings: 2,
  ingredients: [
    { ingredient: { id: SOURCE, name: 'Egg' }, quantity: 2, unit: 'piece', note: 'whites' },
    { ingredient: { id: SOURCE, name: 'Egg' }, quantity: null, unit: 'toTaste', optional: true },
  ],
  steps: [{ order: 1, text: 'Whisk.' }, { order: 2, text: 'Bake.' }],
  cooking: { schemaVersion: 1, defaultSpiceLevel: 'mild', spiceAlternatives: [
    { spiceLevel: 'hot', ingredients: [{ ingredient: { id: SECOND_SOURCE, name: 'Chili' }, quantity: 1, unit: 'piece' }] },
  ], stepTimers: [] },
});
const deferred = () => { let resolve; let reject; const promise = new Promise((a, b) => { resolve = a; reject = b; }); return { promise, resolve, reject }; };
const firstAction = 'Find substitute for Egg (whites), ingredient 1';
const secondAction = 'Find substitute for Egg · optional, ingredient 2';
function renderCook(params = {}) {
  const navigation = { goBack: jest.fn(), dispatch: jest.fn() };
  const routeParams = { recipeSource: 'api', recipe: recipe(), servings: 3, ...params };
  return { ...render(<CookModeScreen navigation={navigation} route={{ params: routeParams }} />), navigation, params: routeParams };
}
async function open(view, label = firstAction) { await act(async () => fireEvent.press(view.getByLabelText(label))); }
function choose(view) { fireEvent.press(view.getByLabelText('Select Aquafaba')); }
function confirm(view, amount = '75', unit = 'ml') {
  fireEvent.changeText(view.getByLabelText('Substitute quantity'), amount);
  fireEvent.changeText(view.getByLabelText('Substitute unit'), unit);
  fireEvent.press(view.getByLabelText('Confirm substitution and amount'));
}
async function apply(view, action = firstAction) { await open(view, action); choose(view); confirm(view); }

beforeEach(() => {
  jest.useFakeTimers(); jest.setSystemTime(BASE_TIME); jest.clearAllMocks(); Platform.OS = 'ios';
  mockAuth = { status: 'authenticated', user: { id: 'user-a' }, sessionIdentity: { ownerId: 'user-a', generation: 1, localSessionRevision: 1 } };
  api.get.mockResolvedValue({ substitutions: [relation()] });
  mockRecordCompletion.mockResolvedValue(undefined);
  getRecipeTimeEstimate.mockRejectedValue(Object.assign(new Error('Disabled'), { code: 'SERVING_TIME_ESTIMATES_DISABLED' }));
});
afterEach(() => {
  expect(api.post).not.toHaveBeenCalled(); expect(api.patch).not.toHaveBeenCalled(); expect(api.delete).not.toHaveBeenCalled();
  cleanup(); jest.restoreAllMocks(); jest.useRealTimers();
});

it('withholds default time after a session substitution and refetches on revert without changing availability', async () => {
  getRecipeTimeEstimate.mockResolvedValue({ source: 'heuristic_v1', isEstimated: true, totalTimeMinutes: 45,
    prepTimeMinutes: 15, cookTimeMinutes: 30, capacityCaveat: 'Default recipe only.' });
  const view = renderCook({ recipe: { ...recipe(), prepTimeMinutes: 10, cookTimeMinutes: 30 } });
  await act(async () => {}); expect(view.getByText('45 min')).toBeTruthy();
  await apply(view); expect(view.queryByText('45 min')).toBeNull(); expect(view.getByText('40 min')).toBeTruthy();
  expect(view.getAllByRole('checkbox').every((row) => !row.props.accessibilityState.checked)).toBe(true);
  await act(async () => fireEvent.press(view.getByLabelText('Revert to original, ingredient 1')));
  expect(view.getByText('45 min')).toBeTruthy(); expect(getRecipeTimeEstimate).toHaveBeenCalledTimes(2);
});

it('uses the real service query and requires explicit amount confirmation without copying quantities or ratios', async () => {
  const original = recipe(); const before = JSON.stringify(original);
  const view = renderCook({ recipe: original });
  await open(view); choose(view);
  expect(api.get).toHaveBeenCalledWith('/substitutions', { query: { sourceIngredientId: SOURCE, limit: 100 } });
  expect(view.getByLabelText('Substitute quantity').props.value).toBe('');
  expect(view.getByLabelText('Substitute unit').props.value).toBe('');
  expect(view.getByText('Original: Egg (whites) · 3 piece')).toBeOnTheScreen();
  expect(view.queryByText(/999/)).toBeNull();
  expect(view.queryByText(/Substituted ·/)).toBeNull();
  confirm(view, '0.25', 'cup');
  expect(view.getByText('0.25 cup')).toBeOnTheScreen();
  expect(view.getByText('Substituted · User-confirmed amount (unverified)')).toBeOnTheScreen();
  expect(view.getAllByRole('checkbox').every((r) => !r.props.accessibilityState.checked)).toBe(true);
  expect(JSON.stringify(original)).toBe(before);
});

it.each([['', 'ml'], ['0', 'ml'], ['-1', 'g'], ['1e3', 'g'], ['NaN', 'g'], ['1', ''], ['1', '\n']])('rejects invalid user quantity/unit %s/%s', async (amount, unit) => {
  const view = renderCook(); await open(view); choose(view); confirm(view, amount, unit);
  expect(view.getByText('Enter a positive amount and a unit, or choose guidance only.')).toBeOnTheScreen();
  expect(view.queryByText(/Substituted ·/)).toBeNull();
});

it('keeps duplicate usages, availability, original notes and optional amounts independent through apply and revert', async () => {
  const view = renderCook(); await apply(view);
  expect(view.getByText('Egg · optional')).toBeOnTheScreen(); expect(view.getByText('To taste')).toBeOnTheScreen();
  fireEvent.press(view.getByLabelText('Aquafaba, ingredient 1'));
  expect(view.queryByLabelText(firstAction)).toBeNull();
  expect(view.getByLabelText('Egg · optional, ingredient 2').props.accessibilityState.checked).toBe(false);
  fireEvent.press(view.getByLabelText('Revert to original, ingredient 1'));
  expect(view.getByLabelText('Egg (whites), ingredient 1').props.accessibilityState.checked).toBe(true);
  expect(view.getByText('3 piece')).toBeOnTheScreen();
  expect(view.queryByText('Aquafaba')).toBeNull();
  fireEvent.press(view.getByLabelText('Egg (whites), ingredient 1'));
  await apply(view, secondAction);
  expect(view.getByLabelText('Aquafaba, ingredient 2')).toBeOnTheScreen();
  expect(view.getByLabelText('Egg (whites), ingredient 1')).toBeOnTheScreen();
});

it('retains the session overlay through cooking steps and check-all without recording history', async () => {
  const view = renderCook(); await apply(view);
  fireEvent.press(view.getByText('Check all')); fireEvent.press(view.getByText('Start cooking'));
  fireEvent.press(view.getByText('Next Step')); fireEvent.press(view.getByText('Back')); fireEvent.press(view.getByText('Back'));
  expect(view.getByLabelText('Aquafaba, ingredient 1').props.accessibilityState.checked).toBe(true);
  expect(view.getByText('75 ml')).toBeOnTheScreen(); expect(mockRecordCompletion).not.toHaveBeenCalled();
});

it('records only the existing explicit Cook History payload after a substituted session', async () => {
  const view = renderCook(); await apply(view);
  fireEvent.press(view.getByText('Start cooking')); fireEvent.press(view.getByText('Next Step'));
  await act(async () => fireEvent.press(view.getByText('Finish Cooking')));
  expect(mockRecordCompletion).toHaveBeenCalledTimes(1);
  expect(mockRecordCompletion).toHaveBeenCalledWith({ recipeId: view.params.recipe.id, servings: 3 });
});

it('can apply explicit guidance without claiming or fabricating an amount', async () => {
  const view = renderCook(); await open(view); choose(view);
  fireEvent.press(view.getByLabelText('Use as guidance only, quantity unconfirmed'));
  expect(view.getByText('Quantity not confirmed')).toBeOnTheScreen();
  expect(view.getByText('Substituted · Guidance only; quantity unconfirmed')).toBeOnTheScreen();
  expect(view.getByLabelText('Aquafaba, ingredient 1').props.accessibilityState.checked).toBe(false);
});

it('confirms spice invalidation and ignores a dismissed or replayed confirmation', async () => {
  const view = renderCook(); await apply(view);
  fireEvent.press(view.getByLabelText('Aquafaba, ingredient 1'));
  fireEvent.press(view.getByLabelText('Spice level hot'));
  const cancelled = Alert.alert.mock.calls.at(-1)[2];
  act(() => cancelled[0].onPress()); act(() => cancelled[1].onPress());
  expect(view.getByLabelText('Aquafaba, ingredient 1').props.accessibilityState.checked).toBe(true);
  fireEvent.press(view.getByLabelText('Spice level hot'));
  const accepted = Alert.alert.mock.calls.at(-1)[2];
  act(() => { accepted[1].onPress(); accepted[1].onPress(); });
  expect(view.getByText('Chili')).toBeOnTheScreen(); expect(view.queryByText('Aquafaba')).toBeNull();
  expect(view.getByRole('checkbox').props.accessibilityState.checked).toBe(false);
  fireEvent.press(view.getByLabelText('Spice level mild'));
  expect(view.queryByText('Aquafaba')).toBeNull();
});

it.each(['revision', 'recipe', 'servings', 'account', 'relogin', 'logout'])('drops overlays and captured confirmation after %s changes', async (change) => {
  const view = renderCook(); await apply(view); await open(view, secondAction); choose(view);
  fireEvent.changeText(view.getByLabelText('Substitute quantity'), '10');
  fireEvent.changeText(view.getByLabelText('Substitute unit'), 'g');
  const lateConfirm = view.getByLabelText('Confirm substitution and amount').props.onPress;
  const params = { ...view.params };
  if (change === 'revision') params.recipe = { ...params.recipe, updatedAt: '2026-10-17T01:00:00Z' };
  if (change === 'recipe') params.recipe = { ...params.recipe, id: 'ffffffffffffffffffffffff' };
  if (change === 'servings') params.servings = 4;
  if (change === 'account') mockAuth = { status: 'authenticated', user: { id: 'user-b' }, sessionIdentity: { ownerId: 'user-b', generation: 2, localSessionRevision: 2 } };
  if (change === 'relogin') mockAuth = { ...mockAuth, sessionIdentity: { ownerId: 'user-a', generation: 2, localSessionRevision: 2 } };
  if (change === 'logout') mockAuth = { status: 'anonymous', user: null, sessionIdentity: null };
  view.rerender(<CookModeScreen navigation={view.navigation} route={{ params }} />);
  act(() => lateConfirm());
  expect(view.queryByText('Aquafaba')).toBeNull(); expect(view.queryByText(/Substituted ·/)).toBeNull();
});

it.each(['success', 'error'])('ignores an old lookup %s after close and reopening another usage', async (outcome) => {
  const old = deferred(); const fresh = deferred(); api.get.mockReturnValueOnce(old.promise).mockReturnValueOnce(fresh.promise);
  const view = renderCook(); await open(view);
  fireEvent.press(view.getByLabelText('Close substitution finder'));
  await open(view, secondAction);
  await act(async () => fresh.resolve({ substitutions: [relation()] }));
  if (outcome === 'success') await act(async () => old.resolve({ substitutions: [relation({ substituteIngredient: { id: SUBSTITUTE, name: 'Old result' } })] }));
  else await act(async () => old.reject(new Error('Old failure')));
  expect(view.queryByText('Old result')).toBeNull(); choose(view); confirm(view);
  expect(view.getByLabelText('Aquafaba, ingredient 2')).toBeOnTheScreen();
  expect(view.getByLabelText('Egg (whites), ingredient 1')).toBeOnTheScreen();
});

it('deduplicates rapid opens and drops captured confirmation and close callbacks after switching usages', async () => {
  const view = renderCook();
  act(() => { fireEvent.press(view.getByLabelText(firstAction)); fireEvent.press(view.getByLabelText(firstAction)); });
  await act(async () => {}); expect(api.get).toHaveBeenCalledTimes(1);
  choose(view);
  fireEvent.changeText(view.getByLabelText('Substitute quantity'), '5');
  fireEvent.changeText(view.getByLabelText('Substitute unit'), 'g');
  const staleConfirm = view.getByLabelText('Confirm substitution and amount').props.onPress;
  const staleClose = view.getByLabelText('Close substitution finder').props.onPress;
  await open(view, secondAction);
  act(() => { staleConfirm(); staleClose(); });
  expect(view.getByLabelText('Select Aquafaba')).toBeOnTheScreen();
  choose(view); confirm(view);
  expect(view.getByLabelText('Aquafaba, ingredient 2')).toBeOnTheScreen();
  expect(view.getByLabelText('Egg (whites), ingredient 1')).toBeOnTheScreen();
});

it('drops pending results on spice change and does not resurrect them on return to the old spice', async () => {
  const pending = deferred(); api.get.mockReturnValueOnce(pending.promise);
  const view = renderCook(); await open(view);
  fireEvent.press(view.getByLabelText('Spice level hot'));
  await act(async () => pending.resolve({ substitutions: [relation()] }));
  expect(view.queryByText('Aquafaba')).toBeNull(); expect(view.getByText('Chili')).toBeOnTheScreen();
  fireEvent.press(view.getByLabelText('Spice level mild'));
  expect(view.queryByText('Aquafaba')).toBeNull();
  await open(view); expect(api.get).toHaveBeenCalledTimes(2);
});

it('does not apply captured confirmation after an availability change or component unmount', async () => {
  const view = renderCook(); await open(view); choose(view);
  fireEvent.changeText(view.getByLabelText('Substitute quantity'), '5');
  fireEvent.changeText(view.getByLabelText('Substitute unit'), 'g');
  const staleConfirm = view.getByLabelText('Confirm substitution and amount').props.onPress;
  fireEvent.press(view.getByLabelText('Egg (whites), ingredient 1'));
  act(() => staleConfirm()); expect(view.queryByText('Aquafaba')).toBeNull();
  view.unmount(); act(() => staleConfirm()); expect(mockRecordCompletion).not.toHaveBeenCalled();
});

it('handles empty, error and retry through the real service, including a malformed response', async () => {
  api.get.mockRejectedValueOnce(new ApiError('Offline', { kind: 'network', isNetworkError: true }));
  const view = renderCook(); await open(view);
  expect(view.getByText(/Check your connection/)).toBeOnTheScreen();
  api.get.mockResolvedValueOnce({ substitutions: [] });
  await act(async () => fireEvent.press(view.getByLabelText('Retry substitutes')));
  expect(view.getByText('No substitutions available.')).toBeOnTheScreen();
  fireEvent.press(view.getByLabelText('Close substitution finder'));
  api.get.mockResolvedValueOnce({ substitutions: [relation({ sourceIngredient: { id: SECOND_SOURCE, name: 'Wrong source' } })] });
  await open(view); expect(view.queryByLabelText('Select Aquafaba')).toBeNull();
  api.get.mockResolvedValueOnce({ substitutions: [relation()] });
  await act(async () => fireEvent.press(view.getByLabelText('Retry substitutes')));
  choose(view); confirm(view); expect(view.getByText('75 ml')).toBeOnTheScreen();
});

it('does not offer a lookup for checked, legacy text, or unresolved ingredient rows', () => {
  const view = renderCook(); fireEvent.press(view.getByLabelText('Egg (whites), ingredient 1'));
  expect(view.queryByLabelText(firstAction)).toBeNull(); expect(api.get).not.toHaveBeenCalled();
  view.rerender(<CookModeScreen navigation={view.navigation} route={{ params: { recipeSource: 'legacy', recipe: { ...recipe(), id: 'legacy', ingredients: [] }, ingredients: ['Some eggs'] } }} />);
  expect(view.queryByText('Find substitute')).toBeNull(); expect(api.get).not.toHaveBeenCalled();
});

it('does not offer session selection without a usable recipe revision', () => {
  const view = renderCook({ recipe: { ...recipe(), updatedAt: undefined } });
  expect(view.queryByText('Find substitute')).toBeNull(); expect(api.get).not.toHaveBeenCalled();
});

it('preserves timer pause, circular view, elapsed completion and guarded exit while selecting substitutes', async () => {
  const view = renderCook();
  fireEvent.press(view.getAllByText('Start cooking')[0]);
  fireEvent.changeText(view.getByLabelText('Seconds'), '10'); fireEvent.press(view.getByLabelText('Start timer'));
  fireEvent.press(view.getByText('Back')); // back to Gather; the step timer keeps running
  await apply(view); expect(mockRemoval.enabled).toBe(true);
  act(() => jest.advanceTimersByTime(2000));
  fireEvent.press(view.getByText('Start cooking')); fireEvent.press(view.getByLabelText('Pause timer'));
  fireEvent.press(view.getByLabelText('Expand cook timer'));
  expect(view.getByText('PAUSED')).toBeOnTheScreen(); fireEvent.press(view.getByLabelText('Resume timer'));
  act(() => mockRemoval.callback({ data: { action: { type: 'GO_BACK' } } }));
  expect(Alert.alert.mock.calls.at(-1)[0]).toBe('Discard timer?');
  jest.clearAllTimers(); act(() => { jest.setSystemTime(new Date(BASE_TIME.getTime() + 20000)); mockAppStateListener('active'); });
  expect(view.getByText('DONE')).toBeOnTheScreen(); expect(AccessibilityInfo.announceForAccessibility).toHaveBeenCalledTimes(1);
  expect(mockRecordCompletion).not.toHaveBeenCalled();
});

it('preserves informational sheet mode without exposing selection controls', async () => {
  const view = render(<SubstitutionsSheet visible ingredient={{ id: SOURCE, name: 'Egg' }} onClose={jest.fn()} />);
  await act(async () => {});
  expect(view.getByText('Aquafaba')).toBeOnTheScreen(); expect(view.queryByLabelText('Select Aquafaba')).toBeNull();
});

it('retains original authored indices and separates revision and spice identities without changing the checklist contract', () => {
  const original = recipe(); original.ingredients.unshift(null);
  const usages = cookModeIngredientUsages(original, 3, [], original.ingredients, 'mild');
  expect(usages.map((row) => JSON.parse(row.usageKey).at(-1))).toEqual([1, 2]);
  expect(new Set(usages.map((row) => row.usageKey)).size).toBe(2);
  const revision = cookModeIngredientUsages({ ...original, updatedAt: 'new' }, 3, [], original.ingredients, 'mild');
  const spice = cookModeIngredientUsages(original, 3, [], original.ingredients, 'hot');
  expect(revision[0].usageKey).not.toBe(usages[0].usageKey); expect(spice[0].usageKey).not.toBe(usages[0].usageKey);
  expect(cookModeIngredientChecklist(original, 3, [], original.ingredients)).toEqual(usages.map(({ name, qty }) => ({ name, qty })));
});
