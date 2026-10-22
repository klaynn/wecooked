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
jest.mock('@expo/vector-icons', () => ({ Ionicons: 'Ionicons', MaterialCommunityIcons: 'MaterialCommunityIcons' }));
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
const { getRecipeTimeEstimate } = require('../src/api/recipeService');

const SOURCE = 'aaaaaaaaaaaaaaaaaaaaaaaa';
const SUBSTITUTE = 'bbbbbbbbbbbbbbbbbbbbbbbb';
const RELATION = 'cccccccccccccccccccccccc';
const SECOND_SOURCE = 'dddddddddddddddddddddddd';
const BASE_TIME = new Date('2026-10-17T00:00:00Z');
const substitution = (overrides = {}) => ({
  id: RELATION, source: { id: SOURCE, name: 'Egg' }, substitute: { id: SUBSTITUTE, name: 'Aquafaba' },
  contexts: ['baking'], notes: 'Review texture for your recipe.', ...overrides,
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

// Starting with open ingredients first shows the "not ready yet" notice; the
// button then reads "Start anyway". Most flows under test just want to cook.
function pressStart(view) {
  fireEvent.press(view.getAllByText(/^Start (cooking|anyway)$/)[0]);
  if (view.queryByText('Start anyway')) fireEvent.press(view.getByText('Start anyway'));
}

const firstAction = 'Find substitute for Egg (whites), ingredient 1';
const secondAction = 'Find substitute for Egg · optional, ingredient 2';
function renderCook(params = {}) {
  const navigation = { goBack: jest.fn(), dispatch: jest.fn(), navigate: jest.fn(), setParams: jest.fn() };
  const routeParams = { recipeSource: 'api', recipe: recipe(), servings: 3, ...params };
  return { ...render(<CookModeScreen navigation={navigation} route={{ params: routeParams }} />), navigation, params: routeParams };
}
// Opening a swap navigates to the full swap screen with a request token.
function open(view, label = firstAction) {
  act(() => { fireEvent.press(view.getByLabelText(label)); });
  const call = view.navigation.navigate.mock.calls.at(-1);
  expect(call[0]).toBe('CookSwap');
  return call[1];
}
const selectionOf = (overrides = {}) => ({
  substitution: substitution(), quantity: '75', unit: 'ml', quantityConfirmed: true, ...overrides,
});
// The swap screen returns its choice as route params on the same CookMode screen.
function deliver(view, opened, selection = selectionOf(), tokenOverrides = {}) {
  const swapResult = { requestToken: opened.requestToken, usageKey: opened.usageKey, selection, ...tokenOverrides };
  view.params = { ...view.params, swapResult };
  view.rerender(<CookModeScreen navigation={view.navigation} route={{ params: view.params }} />);
}
function apply(view, action = firstAction, selection) { const opened = open(view, action); deliver(view, opened, selection); return opened; }

beforeEach(() => {
  jest.useFakeTimers(); jest.setSystemTime(BASE_TIME); jest.clearAllMocks(); Platform.OS = 'ios';
  mockAuth = { status: 'authenticated', user: { id: 'user-a' }, sessionIdentity: { ownerId: 'user-a', generation: 1, localSessionRevision: 1 } };
  mockRecordCompletion.mockResolvedValue(undefined);
  getRecipeTimeEstimate.mockRejectedValue(Object.assign(new Error('Disabled'), { code: 'SERVING_TIME_ESTIMATES_DISABLED' }));
});
afterEach(() => {
  expect(api.get).not.toHaveBeenCalled();
  expect(api.post).not.toHaveBeenCalled(); expect(api.patch).not.toHaveBeenCalled(); expect(api.delete).not.toHaveBeenCalled();
  cleanup(); jest.restoreAllMocks(); jest.useRealTimers();
});

it('withholds default time after a session substitution and refetches on revert without changing availability', async () => {
  getRecipeTimeEstimate.mockResolvedValue({ source: 'heuristic_v1', isEstimated: true, totalTimeMinutes: 45,
    prepTimeMinutes: 15, cookTimeMinutes: 30, capacityCaveat: 'Default recipe only.' });
  const view = renderCook({ recipe: { ...recipe(), prepTimeMinutes: 10, cookTimeMinutes: 30 } });
  await act(async () => {}); expect(view.getByText('45 min')).toBeTruthy();
  apply(view); expect(view.queryByText('45 min')).toBeNull(); expect(view.getByText('40 min')).toBeTruthy();
  expect(view.getAllByRole('checkbox').every((row) => !row.props.accessibilityState.checked)).toBe(true);
  await act(async () => fireEvent.press(view.getByLabelText('Revert to original, ingredient 1')));
  expect(view.getByText('45 min')).toBeTruthy(); expect(getRecipeTimeEstimate).toHaveBeenCalledTimes(2);
});

it('opens the full swap screen with the ingredient and a token, and applies only an explicitly confirmed amount', () => {
  const original = recipe(); const before = JSON.stringify(original);
  const view = renderCook({ recipe: original });
  const opened = open(view);
  expect(opened.ingredient).toEqual({ ingredientId: SOURCE, name: 'Egg (whites)', qty: '3 piece', quantity: 3, unit: 'piece' });
  expect(typeof opened.requestToken).toBe('number');
  expect(JSON.parse(opened.usageKey).at(-1)).toBe(0);
  expect(view.queryByText(/Substituted ·/)).toBeNull();
  deliver(view, opened, selectionOf({ quantity: '0.25', unit: 'cup' }));
  expect(view.getByText('0.25 cup')).toBeOnTheScreen();
  expect(view.getByText('Substituted · Amount from the catalog ratio')).toBeOnTheScreen();
  expect(view.getAllByRole('checkbox').every((r) => !r.props.accessibilityState.checked)).toBe(true);
  expect(JSON.stringify(original)).toBe(before);
  expect(view.navigation.setParams).toHaveBeenCalledWith({ swapResult: undefined });
});

it.each([
  ['', 'ml'], ['0', 'ml'], ['-1', 'g'], ['1e3', 'g'], ['NaN', 'g'], ['1', ''], ['1', 'stone'], ['1', 'toTaste'], [75, 'ml'],
])('ignores a returned swap with invalid quantity/unit %j/%j', (quantity, unit) => {
  const view = renderCook(); const opened = open(view);
  deliver(view, opened, selectionOf({ quantity, unit }));
  expect(view.queryByText(/Substituted ·/)).toBeNull(); expect(view.queryByText('Aquafaba')).toBeNull();
});

it.each([
  ['an unconfirmed swap that carries an amount', { quantityConfirmed: false, quantity: '5', unit: 'g' }],
  ['a swap for a different source ingredient', { substitution: substitution({ source: { id: SECOND_SOURCE, name: 'Chili' } }) }],
  ['a non-canonical substitute id', { substitution: substitution({ substitute: { id: 's1', name: 'Mock' } }) }],
  ['a malformed substitution', { substitution: { id: RELATION } }],
])('ignores %s', (_label, overrides) => {
  const view = renderCook(); const opened = open(view);
  deliver(view, opened, selectionOf(overrides));
  expect(view.queryByText(/Substituted ·/)).toBeNull();
});

it('keeps duplicate usages, availability, original notes and optional amounts independent through apply and revert', () => {
  const view = renderCook(); apply(view);
  expect(view.getByText('Egg · optional')).toBeOnTheScreen(); expect(view.getByText('To taste')).toBeOnTheScreen();
  fireEvent.press(view.getByLabelText('Aquafaba, ingredient 1'));
  expect(view.queryByLabelText(firstAction)).toBeNull();
  expect(view.getByLabelText('Egg · optional, ingredient 2').props.accessibilityState.checked).toBe(false);
  fireEvent.press(view.getByLabelText('Revert to original, ingredient 1'));
  expect(view.getByLabelText('Egg (whites), ingredient 1').props.accessibilityState.checked).toBe(true);
  expect(view.getByText('3 piece')).toBeOnTheScreen();
  expect(view.queryByText('Aquafaba')).toBeNull();
  fireEvent.press(view.getByLabelText('Egg (whites), ingredient 1'));
  apply(view, secondAction);
  expect(view.getByLabelText('Aquafaba, ingredient 2')).toBeOnTheScreen();
  expect(view.getByLabelText('Egg (whites), ingredient 1')).toBeOnTheScreen();
});

it('retains the session overlay through cooking steps and check-all without recording history', () => {
  const view = renderCook(); apply(view);
  fireEvent.press(view.getByText('Check all')); pressStart(view);
  fireEvent.press(view.getByText('Next Step')); fireEvent.press(view.getByText('Back')); fireEvent.press(view.getByText('Back'));
  expect(view.getByLabelText('Aquafaba, ingredient 1').props.accessibilityState.checked).toBe(true);
  expect(view.getByText('75 ml')).toBeOnTheScreen(); expect(mockRecordCompletion).not.toHaveBeenCalled();
});

it('records only the existing explicit Cook History payload after a substituted session', async () => {
  const view = renderCook(); apply(view);
  pressStart(view); fireEvent.press(view.getByText('Next Step'));
  await act(async () => fireEvent.press(view.getByText('Finish Cooking')));
  expect(mockRecordCompletion).toHaveBeenCalledTimes(1);
  expect(mockRecordCompletion).toHaveBeenCalledWith({ recipeId: view.params.recipe.id, servings: 3 });
});

it('can apply explicit guidance without claiming or fabricating an amount', () => {
  const view = renderCook();
  apply(view, firstAction, selectionOf({ quantity: null, unit: null, quantityConfirmed: false }));
  expect(view.getByText('Follow the catalog ratio')).toBeOnTheScreen();
  expect(view.getByText('Substituted · Follow the catalog ratio (no measurable original amount)')).toBeOnTheScreen();
  expect(view.getByLabelText('Aquafaba, ingredient 1').props.accessibilityState.checked).toBe(false);
});

it('confirms spice invalidation and ignores a dismissed or replayed confirmation', () => {
  const view = renderCook(); apply(view);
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

it.each(['revision', 'recipe', 'servings', 'account', 'relogin', 'logout'])('drops overlays and a swap returned after %s changes', (change) => {
  const view = renderCook(); apply(view); const opened = open(view, secondAction);
  const params = { ...view.params };
  if (change === 'revision') params.recipe = { ...params.recipe, updatedAt: '2026-10-17T01:00:00Z' };
  if (change === 'recipe') params.recipe = { ...params.recipe, id: 'ffffffffffffffffffffffff' };
  if (change === 'servings') params.servings = 4;
  if (change === 'account') mockAuth = { status: 'authenticated', user: { id: 'user-b' }, sessionIdentity: { ownerId: 'user-b', generation: 2, localSessionRevision: 2 } };
  if (change === 'relogin') mockAuth = { ...mockAuth, sessionIdentity: { ownerId: 'user-a', generation: 2, localSessionRevision: 2 } };
  if (change === 'logout') mockAuth = { status: 'anonymous', user: null, sessionIdentity: null };
  view.params = params;
  view.rerender(<CookModeScreen navigation={view.navigation} route={{ params }} />);
  deliver(view, opened);
  expect(view.queryByText('Aquafaba')).toBeNull(); expect(view.queryByText(/Substituted ·/)).toBeNull();
});

it('applies only the newest request token and ignores a result from an older one', () => {
  const view = renderCook();
  const older = open(view);
  const newer = open(view, secondAction);
  expect(newer.requestToken).toBeGreaterThan(older.requestToken);
  deliver(view, older);
  expect(view.queryByText('Aquafaba')).toBeNull();
  deliver(view, newer);
  expect(view.getByLabelText('Aquafaba, ingredient 2')).toBeOnTheScreen();
  expect(view.getByLabelText('Egg (whites), ingredient 1')).toBeOnTheScreen();
});

it('ignores a result whose usage does not match the request, and one replayed after it was applied', () => {
  const view = renderCook(); const opened = open(view);
  deliver(view, opened, selectionOf(), { usageKey: 'other-usage' });
  expect(view.queryByText('Aquafaba')).toBeNull();
  deliver(view, opened);
  expect(view.getByLabelText('Aquafaba, ingredient 1')).toBeOnTheScreen();
  fireEvent.press(view.getByLabelText('Revert to original, ingredient 1'));
  deliver(view, opened);
  expect(view.queryByText('Aquafaba')).toBeNull();
});

it('drops a pending request on spice change and does not resurrect it on return to the old spice', () => {
  const view = renderCook(); const opened = open(view);
  fireEvent.press(view.getByLabelText('Spice level hot'));
  deliver(view, opened);
  expect(view.queryByText('Aquafaba')).toBeNull(); expect(view.getByText('Chili')).toBeOnTheScreen();
  fireEvent.press(view.getByLabelText('Spice level mild'));
  expect(view.queryByText('Aquafaba')).toBeNull();
  deliver(view, opened);
  expect(view.queryByText('Aquafaba')).toBeNull();
});

it('does not apply a returned swap after an availability change or component unmount', () => {
  const view = renderCook(); const opened = open(view);
  fireEvent.press(view.getByLabelText('Egg (whites), ingredient 1'));
  deliver(view, opened); expect(view.queryByText('Aquafaba')).toBeNull();
  view.unmount(); expect(mockRecordCompletion).not.toHaveBeenCalled();
});

it('does not offer a lookup for checked, legacy text, or unresolved ingredient rows', () => {
  const view = renderCook(); fireEvent.press(view.getByLabelText('Egg (whites), ingredient 1'));
  expect(view.queryByLabelText(firstAction)).toBeNull(); expect(view.navigation.navigate).not.toHaveBeenCalled();
  view.rerender(<CookModeScreen navigation={view.navigation} route={{ params: { recipeSource: 'legacy', recipe: { ...recipe(), id: 'legacy', ingredients: [] }, ingredients: ['Some eggs'] } }} />);
  expect(view.queryByLabelText(/Find substitute for/)).toBeNull(); expect(view.navigation.navigate).not.toHaveBeenCalled();
});

it('does not offer session selection without a usable recipe revision', () => {
  const view = renderCook({ recipe: { ...recipe(), updatedAt: undefined } });
  expect(view.queryByLabelText(/Find substitute for/)).toBeNull(); expect(view.navigation.navigate).not.toHaveBeenCalled();
});

it('preserves timer pause, circular view, elapsed completion and guarded exit while selecting substitutes', () => {
  const view = renderCook();
  pressStart(view);
  fireEvent.changeText(view.getByLabelText('Seconds'), '10'); fireEvent.press(view.getByLabelText('Start timer'));
  fireEvent.press(view.getByText('Back')); // back to Gather; the step timer keeps running
  apply(view); expect(mockRemoval.enabled).toBe(true);
  act(() => jest.advanceTimersByTime(2000));
  pressStart(view); fireEvent.press(view.getByLabelText('Pause timer'));
  expect(view.getByText('PAUSED')).toBeOnTheScreen(); fireEvent.press(view.getByLabelText('Resume timer'));
  act(() => mockRemoval.callback({ data: { action: { type: 'GO_BACK' } } }));
  expect(Alert.alert.mock.calls.at(-1)[0]).toBe('Discard timer?');
  jest.clearAllTimers(); act(() => { jest.setSystemTime(new Date(BASE_TIME.getTime() + 20000)); mockAppStateListener('active'); });
  expect(view.getByText('DONE')).toBeOnTheScreen(); expect(AccessibilityInfo.announceForAccessibility).toHaveBeenCalledTimes(1);
  expect(mockRecordCompletion).not.toHaveBeenCalled();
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

describe('gather step feedback', () => {
  it('explains what is missing on the first Start tap, highlights it, and starts on "Start anyway"', () => {
    const view = renderCook();
    fireEvent.press(view.getByText('Start cooking'));
    expect(view.getByText('Start anyway')).toBeOnTheScreen();
    expect(view.getByText(/1 ingredient is not ready yet: Egg \(whites\)\. Check it off, or tap Substitute if you don't have it\./)).toBeOnTheScreen();
    expect(view.queryByText('Next Step')).toBeNull(); // still on the gather step
    fireEvent.press(view.getByText('Start anyway'));
    expect(view.getByText('Next Step')).toBeOnTheScreen();
  });

  it('does not block when every required ingredient is checked, even if an optional one is not', () => {
    const view = renderCook();
    fireEvent.press(view.getByLabelText('Egg (whites), ingredient 1'));
    fireEvent.press(view.getByText('Start cooking'));
    expect(view.queryByText('Start anyway')).toBeNull();
    expect(view.getByText('Next Step')).toBeOnTheScreen();
  });

  it('counts a swapped ingredient as ready even if the swap is not checked off yet', () => {
    const view = renderCook();
    apply(view);
    fireEvent.press(view.getByText('Start cooking'));
    expect(view.queryByText('Start anyway')).toBeNull();
    expect(view.getByText('Next Step')).toBeOnTheScreen();
  });

  it('clears the warning as soon as the last open ingredient is resolved', () => {
    const view = renderCook();
    fireEvent.press(view.getByText('Start cooking'));
    expect(view.getByText(/not ready yet/)).toBeOnTheScreen();
    fireEvent.press(view.getByLabelText('Egg (whites), ingredient 1'));
    expect(view.queryByText(/not ready yet/)).toBeNull();
    expect(view.getByText('Start cooking')).toBeOnTheScreen();
  });

  it('confirms an applied swap in a banner and removes it on revert', () => {
    const view = renderCook();
    apply(view);
    expect(view.getByText('Swapped Egg (whites) for Aquafaba.')).toBeOnTheScreen();
    fireEvent.press(view.getByLabelText('Revert to original, ingredient 1'));
    expect(view.queryByText(/Swapped Egg/)).toBeNull();
  });

  it('puts the Substitute link under the ingredient name', () => {
    const view = renderCook();
    expect(view.getByLabelText(firstAction)).toBeOnTheScreen();
    expect(view.getAllByText('Substitute').length).toBeGreaterThan(0);
  });
});
