const React = require('react');
const mockAddRecipe = jest.fn();
const mockFavoritePress = jest.fn();
let mockPalette = null;
let mockAuth;
let mockUseRealShoppingList = false;

jest.mock('react-native', () => {
  const ReactModule = require('react');
  const host = (name) => ReactModule.forwardRef(({ children, ...props }, ref) => (
    ReactModule.createElement(name, { ...props, ref }, children)
  ));
  return {
    View: host('View'), Text: host('Text'), ScrollView: host('ScrollView'), Pressable: host('Pressable'),
    ActivityIndicator: host('ActivityIndicator'),
    StyleSheet: { create: (styles) => styles, flatten: (style) => style },
    Share: { share: jest.fn(() => Promise.resolve()) },
    Alert: { alert: jest.fn() },
    Platform: { OS: 'ios' },
  };
});
jest.mock('@expo/vector-icons', () => ({ Ionicons: 'Ionicons', MaterialCommunityIcons: 'MaterialCommunityIcons' }));
jest.mock('@react-navigation/native', () => ({
  useFocusEffect: (callback) => require('react').useEffect(() => callback(), [callback]),
}));
jest.mock('react-native-safe-area-context', () => ({ useSafeAreaInsets: () => ({ top: 0, bottom: 0 }) }));
jest.mock('../src/theme/ThemeContext', () => ({
  useTheme: () => ({ colors: mockPalette || new Proxy({}, { get: () => '#000' }) }),
}));
jest.mock('../src/components/Badge', () => 'Badge');
jest.mock('../src/components/RecipeImage', () => 'RecipeImage');
jest.mock('../src/components/FavoriteHeart', () => {
  const ReactModule = require('react');
  return ({ recipe: favoriteRecipe, ...props }) => ReactModule.createElement(
    'Pressable',
    {
      ...props,
      accessibilityRole: 'button',
      accessibilityLabel: 'Favorite recipe',
      onPress: () => mockFavoritePress(favoriteRecipe),
    },
    'Favorite',
  );
});
jest.mock('../src/components/CollectionPickerSheet', () => 'CollectionPickerSheet');
jest.mock('../src/components/MealPlanSheet', () => 'MealPlanSheet');
jest.mock('../src/components/Button', () => {
  const ReactModule = require('react');
  return ({ title, onPress, disabled }) => ReactModule.createElement(
    'Pressable', { accessibilityRole: 'button', accessibilityLabel: title, onPress, disabled }, title,
  );
});
jest.mock('../src/context/ShoppingListContext', () => {
  const actual = jest.requireActual('../src/context/ShoppingListContext');
  return { ...actual, useShoppingList: () => mockUseRealShoppingList ? actual.useShoppingList()
    : { addRecipe: mockAddRecipe, isMutating: false, pendingAction: null } };
});
jest.mock('../src/api/shoppingListService', () => ({ getShoppingList: jest.fn(), addRecipe: jest.fn() }));
jest.mock('../src/context/AuthContext', () => ({ useAuth: () => mockAuth }));
jest.mock('../src/api/recipeService', () => ({
  getRecipe: jest.fn(),
  getRecipeTimeEstimate: jest.fn(),
  parseRecipeNutrition: (...args) => jest.requireActual('../src/api/recipeService').parseRecipeNutrition(...args),
}));
jest.mock('../src/api/recipeErrors', () => ({ getRecipeErrorMessage: () => 'Recipe request failed.' }));
jest.mock('../src/api/reviewService', () => ({
  getRecipeReviews: jest.fn(), createRecipeReview: jest.fn(), updateReview: jest.fn(),
}));
jest.mock('../src/api/reviewErrors', () => ({ getReviewErrorMessage: () => 'Review request failed.' }));
jest.mock('../src/api/cookHistoryService', () => ({ getRecipeStatus: jest.fn() }));
jest.mock('../src/hooks/useRecipeScreenRefresh', () => jest.fn());

const { act, cleanup, fireEvent, render, waitFor } = require('@testing-library/react-native');
const { getRecipe, getRecipeTimeEstimate } = require('../src/api/recipeService');
const { getRecipeReviews } = require('../src/api/reviewService');
const { getRecipeStatus } = require('../src/api/cookHistoryService');
const { lightColors, darkColors } = require('../src/theme/theme');
const RecipeDetailScreen = require('../src/screens/RecipeDetailScreen').default;
const { recipeNutritionPresentation } = require('../src/screens/RecipeDetailScreen');
const { selectedCookingIngredients } = require('../src/utils/cookingSelection');
const { ShoppingListProvider, useShoppingList } = require('../src/context/ShoppingListContext');
const shoppingListService = require('../src/api/shoppingListService');

function recipe(overrides = {}) {
  return {
    id: '507f1f77bcf86cd799439099', title: 'Chicken Adobo', description: 'Braised chicken.',
    difficulty: 'easy', prepTimeMinutes: 10, cookTimeMinutes: 30, servings: 4,
    updatedAt: '2026-10-14T00:00:00.000Z', cooking: null,
    ingredients: [{ ingredient: { id: 'i1', name: 'Chicken' }, quantity: 1, unit: 'kg', optional: false, note: null }],
    instructions: ['Simmer until tender.'], steps: [{ order: 1, text: 'Simmer until tender.' }],
    dietaryTags: [], region: null, category: null, imageUrl: null,
    nutrition: {
      schemaVersion: 1, basis: 'perServing', caloriesKcal: 320, proteinGrams: 28,
      carbohydrateGrams: 12, fatGrams: 18, sugarGrams: 3, fiberGrams: 2,
    },
    ...overrides,
  };
}

function renderScreen(navigation = { goBack: jest.fn(), navigate: jest.fn() }) {
  return render(<RecipeDetailScreen
    navigation={navigation}
    route={{ params: { recipeSource: 'api', recipeId: '507f1f77bcf86cd799439099' } }}
  />);
}

beforeEach(() => {
  jest.clearAllMocks();
  getRecipeTimeEstimate.mockRejectedValue(Object.assign(new Error('Disabled'), { code: 'SERVING_TIME_ESTIMATES_DISABLED' }));
  mockPalette = null;
  mockUseRealShoppingList = false;
  mockAuth = { status: 'authenticated', user: { id: 'user-a' },
    sessionIdentity: { ownerId: 'user-a', generation: 1, localSessionRevision: 1 } };
  getRecipeReviews.mockResolvedValue({
    summary: { averageRating: 0, ratingCount: 0 }, currentUserReview: null,
  });
  getRecipeStatus.mockResolvedValue({ hasCooked: false });
});

afterEach(() => cleanup());

// The screen debounces stepper taps (250 ms) before requesting an estimate.
const settle = () => act(async () => { await new Promise((resolve) => setTimeout(resolve, 300)); });

function deferred() {
  let resolve;
  let reject;
  const promise = new Promise((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
}

function estimate(overrides = {}) {
  return { schemaVersion: 1, policyVersion: 'serving-time-v1', recipeId: recipe().id,
    recipeUpdatedAt: recipe().updatedAt, baseServings: 4, selectedServings: 8,
    source: 'heuristic_v1', isEstimated: true, reason: null, prepTimeMinutes: 25,
    cookTimeMinutes: 40, totalTimeMinutes: 65, capacityCaveat: 'Equipment capacity applies.', ...overrides };
}

it('uses the backend estimate above base, keeps baseline below base and preserves nutrition and cooking handoff', async () => {
  const original = recipe({ prepTimeMinutes: 15, cookTimeMinutes: 40 }); const snapshot = JSON.stringify(original);
  getRecipe.mockResolvedValue(original); getRecipeTimeEstimate.mockResolvedValue(estimate());
  const navigation = { goBack: jest.fn(), navigate: jest.fn() }; const view = renderScreen(navigation);
  await view.findByText('Chicken Adobo'); expect(view.getByText('55 min')).toBeTruthy(); expect(getRecipeTimeEstimate).not.toHaveBeenCalled();
  fireEvent.press(view.getByLabelText('Decrease servings')); expect(view.getByText('55 min')).toBeTruthy();
  for (let i = 0; i < 5; i += 1) fireEvent.press(view.getByLabelText('Increase servings'));
  expect(await view.findByText('1 hr 5 min')).toBeTruthy(); expect(view.queryByText(/ESTIMATED|Prep|Cook /)).toBeNull();
  expect(getRecipeTimeEstimate).toHaveBeenLastCalledWith(original.id, { servings: 8, expectedUpdatedAt: original.updatedAt, baseServings: 4 });
  fireEvent.press(view.getByLabelText('Nutrition information, per serving')); expect(view.getByText('320 kcal')).toBeTruthy();
  fireEvent.press(view.getByLabelText('Nutrition view: Total Recipe')); expect(view.getByText('2560 kcal')).toBeTruthy();
  fireEvent.press(view.getByLabelText('Start Cooking'));
  expect(navigation.navigate).toHaveBeenCalledWith('CookMode', expect.objectContaining({ recipe: original, servings: 8, ingredients: ['2 kg Chicken'] }));
  expect(JSON.stringify(original)).toBe(snapshot);
});

it('ignores out-of-order and A-B-A serving requests, then retries without local estimates', async () => {
  getRecipe.mockResolvedValue(recipe()); const first = deferred(); const second = deferred(); const third = deferred();
  getRecipeTimeEstimate.mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise).mockReturnValueOnce(third.promise);
  const view = renderScreen(); await view.findByText('Chicken Adobo');
  fireEvent.press(view.getByLabelText('Increase servings')); await settle();
  fireEvent.press(view.getByLabelText('Increase servings')); await settle();
  fireEvent.press(view.getByLabelText('Decrease servings')); await settle();
  await act(async () => first.resolve(estimate({ selectedServings: 5 })));
  expect(view.queryByText('ESTIMATED')).toBeNull();
  await act(async () => second.resolve(estimate({ selectedServings: 6 })));
  expect(view.queryByText('ESTIMATED')).toBeNull();
  await act(async () => third.reject(new Error('Offline')));
  expect(view.getByText('40 min')).toBeTruthy();
  getRecipeTimeEstimate.mockResolvedValueOnce(estimate({ selectedServings: 5, prepTimeMinutes: 15, cookTimeMinutes: 30, totalTimeMinutes: 45 }));
  await act(async () => fireEvent.press(view.getByLabelText('Retry time estimate'))); await settle();
  expect(view.getByText('45 min')).toBeTruthy();
});

it('retains serving selection, ingredients and nutrition beyond the estimate ratio limit', async () => {
  getRecipe.mockResolvedValue(recipe({ servings: 1 }));
  getRecipeTimeEstimate.mockResolvedValue(estimate({ source: 'unavailable', isEstimated: false, reason: 'ratio_limit', prepTimeMinutes: null, cookTimeMinutes: null, totalTimeMinutes: null }));
  const navigation = { goBack: jest.fn(), navigate: jest.fn() }; const view = renderScreen(navigation); await view.findByText('Chicken Adobo');
  for (let i = 0; i < 9; i += 1) fireEvent.press(view.getByLabelText('Increase servings'));
  await act(async () => {});
  expect(view.getByLabelText('Increase servings').props.disabled).toBe(false);
  fireEvent.press(view.getByLabelText('Nutrition information, per serving')); fireEvent.press(view.getByLabelText('Nutrition view: Total Recipe'));
  expect(view.getByText('3200 kcal')).toBeTruthy(); expect(view.queryByText('ESTIMATED')).toBeNull();
  fireEvent.press(view.getByLabelText('Start Cooking'));
  expect(navigation.navigate).toHaveBeenCalledWith('CookMode', expect.objectContaining({ servings: 10, ingredients: ['10 kg Chicken'] }));
});

it('keeps the last estimate on screen while the next serving count loads', async () => {
  getRecipe.mockResolvedValue(recipe()); const next = deferred();
  getRecipeTimeEstimate.mockResolvedValueOnce(estimate({ selectedServings: 5, totalTimeMinutes: 50 })).mockReturnValueOnce(next.promise);
  const view = renderScreen(); await view.findByText('Chicken Adobo');
  fireEvent.press(view.getByLabelText('Increase servings')); await settle();
  expect(view.getByText('50 min')).toBeTruthy();
  fireEvent.press(view.getByLabelText('Increase servings')); await settle();
  expect(view.getByText('50 min')).toBeTruthy(); expect(view.queryByText('40 min')).toBeNull();
  await act(async () => next.resolve(estimate({ selectedServings: 6, totalTimeMinutes: 58 })));
  expect(view.getByText('58 min')).toBeTruthy();
});

it('discards an old account estimate on session replacement', async () => {
  getRecipe.mockResolvedValue(recipe()); const pending = deferred(); getRecipeTimeEstimate.mockReturnValueOnce(pending.promise);
  const view = renderScreen(); await view.findByText('Chicken Adobo'); fireEvent.press(view.getByLabelText('Increase servings')); await settle();
  mockAuth = { ...mockAuth, user: { id: 'user-b' }, sessionIdentity: { ownerId: 'user-b', generation: 2, localSessionRevision: 1 } };
  view.rerender(<RecipeDetailScreen navigation={{ goBack: jest.fn(), navigate: jest.fn() }} route={{ params: { recipeSource: 'api', recipeId: recipe().id } }} />);
  await view.findByText('Chicken Adobo'); await act(async () => pending.resolve(estimate()));
  expect(view.queryByText('ESTIMATED')).toBeNull(); expect(view.getByText('40 min')).toBeTruthy();
});

it('keeps a disabled response nonblocking and makes no extra requests on unrelated rerenders', async () => {
  getRecipe.mockResolvedValue(recipe()); const navigation = { goBack: jest.fn(), navigate: jest.fn() };
  const view = renderScreen(navigation); await view.findByText('Chicken Adobo');
  await act(async () => fireEvent.press(view.getByLabelText('Increase servings'))); await settle();
  expect(view.getByText('40 min')).toBeTruthy(); expect(view.queryByText(/unavailable/i)).toBeNull();
  expect(view.queryByLabelText('Retry time estimate')).toBeNull(); expect(getRecipeTimeEstimate).toHaveBeenCalledTimes(1);
  fireEvent.press(view.getByLabelText('Nutrition information, per serving'));
  fireEvent.press(view.getByLabelText('Nutrition view: Total Recipe')); fireEvent.press(view.getByLabelText('Nutrition view: Per Serving'));
  expect(view.getByText('320 kcal')).toBeTruthy(); expect(getRecipeTimeEstimate).toHaveBeenCalledTimes(1);
  fireEvent.press(view.getByLabelText('Start Cooking'));
  expect(navigation.navigate).toHaveBeenCalledWith('CookMode', expect.objectContaining({ servings: 5 }));
});

it('discards a pending estimate when a fresh recipe revision replaces Details', async () => {
  const pending = deferred(); getRecipe.mockResolvedValue(recipe()); getRecipeTimeEstimate.mockReturnValueOnce(pending.promise);
  const view = renderScreen(); await view.findByText('Chicken Adobo'); fireEvent.press(view.getByLabelText('Increase servings')); await settle();
  const refresh = require('../src/hooks/useRecipeScreenRefresh'); const onRefresh = refresh.mock.calls.at(-1)[0];
  getRecipe.mockResolvedValueOnce(recipe({ updatedAt: '2026-10-17T12:00:00.000Z', cookTimeMinutes: 50 }));
  await act(async () => onRefresh());
  await act(async () => pending.resolve(estimate()));
  expect(view.queryByText('ESTIMATED')).toBeNull(); expect(view.getByText('1 hr')).toBeTruthy();
  expect(getRecipeTimeEstimate).toHaveBeenCalledTimes(1);
});

it('forwards a selected import through the real provider lock and ignores its old session result', async () => {
  mockUseRealShoppingList = true;
  const oldImport = deferred();
  const oldList = { id: 'old-list', items: [], createdAt: null, updatedAt: null };
  const newList = { ...oldList, id: 'new-list' };
  shoppingListService.getShoppingList.mockResolvedValueOnce(oldList).mockResolvedValue(newList);
  shoppingListService.addRecipe.mockReturnValue(oldImport.promise);
  getRecipe.mockResolvedValue(recipe());
  let context;
  function Observer() { context = useShoppingList(); return null; }
  const navigation = { navigate: jest.fn(), goBack: jest.fn() };
  const tree = () => <ShoppingListProvider><Observer /><RecipeDetailScreen navigation={navigation}
    route={{ params: { recipeSource: 'api', recipeId: recipe().id } }} /></ShoppingListProvider>;
  const view = render(tree());
  await view.findByText('Chicken Adobo');
  await waitFor(() => expect(context.isReady).toBe(true));
  const press = view.getByLabelText('Add ingredients to grocery list').props.onPress;
  act(() => { press(); press(); });
  expect(shoppingListService.addRecipe).toHaveBeenCalledTimes(1);
  expect(shoppingListService.addRecipe).toHaveBeenCalledWith(recipe().id, {
    servings: 4, expectedRecipeUpdatedAt: recipe().updatedAt,
  });
  mockAuth = { ...mockAuth, sessionIdentity: { ownerId: 'user-a', generation: 2, localSessionRevision: 2 } };
  view.rerender(tree());
  await waitFor(() => expect(context.list?.id).toBe('new-list'));
  await act(async () => oldImport.resolve(oldList));
  expect(context.list.id).toBe('new-list');
  expect(navigation.navigate).not.toHaveBeenCalled();
});

it.each(['account', 'relogin', 'route', 'unmount'])('ignores a pending detail GET after %s changes', async (change) => {
  const oldGet = deferred();
  getRecipe.mockReturnValueOnce(oldGet.promise).mockResolvedValue(recipe({ title: 'Current recipe' }));
  const navigation = { navigate: jest.fn(), goBack: jest.fn() };
  const view = renderScreen(navigation);
  if (change === 'unmount') view.unmount();
  else {
    const recipeId = change === 'route' ? '507f1f77bcf86cd799439098' : recipe().id;
    if (change === 'route') getRecipe.mockResolvedValue(recipe({ id: recipeId, title: 'Current recipe' }));
    if (change === 'account') mockAuth = { status: 'authenticated', user: { id: 'user-b' },
      sessionIdentity: { ownerId: 'user-b', generation: 2, localSessionRevision: 2 } };
    if (change === 'relogin') mockAuth = { ...mockAuth,
      sessionIdentity: { ownerId: 'user-a', generation: 2, localSessionRevision: 2 } };
    view.rerender(<RecipeDetailScreen navigation={navigation} route={{ params: { recipeSource: 'api', recipeId } }} />);
    await view.findByText('Current recipe');
  }
  await act(async () => oldGet.resolve(recipe({ title: 'Old recipe' })));
  if (change !== 'unmount') expect(view.queryByText('Old recipe')).toBeNull();
  expect(navigation.navigate).not.toHaveBeenCalled();
});

it.each([{}, { servings: null }, { updatedAt: undefined }])('uses only supported serving/timestamp values for import %#', async (override) => {
  getRecipe.mockResolvedValue(recipe(override));
  mockAddRecipe.mockResolvedValue({ ok: true });
  const view = renderScreen();
  await view.findByText('Chicken Adobo');
  if (Object.keys(override).length) {
    expect(view.getByLabelText('Add ingredients to grocery list').props.disabled).toBe(true);
    return;
  }
  for (let index = 0; index < 4; index += 1) fireEvent.press(view.getByLabelText('Decrease servings'));
  expect(view.getByLabelText('Decrease servings').props.disabled).toBe(true);
  fireEvent.press(view.getByLabelText('Add ingredients to grocery list'));
  await waitFor(() => expect(mockAddRecipe.mock.calls[0][1].servings).toBe(1));
});

it('keeps authored spice alternatives for Cook Mode while importing the default selection from Detail', async () => {
  const fullRecipe = recipe({
    ingredients: [{ ingredient: { id: 'i1', name: 'Chicken' }, quantity: 1, unit: 'kg', note: null, optional: false }],
    cooking: { schemaVersion: 1, defaultSpiceLevel: 'mild', spiceAlternatives: [{
      spiceLevel: 'hot', ingredients: [
        { ingredient: { id: 'i2', name: 'Chili' }, quantity: 2, unit: 'piece', note: 'chopped', optional: false },
        { ingredient: { id: 'i3', name: 'Garlic' }, quantity: 1, unit: 'clove', note: null, optional: true },
      ],
    }], stepTimers: [] },
  });
  getRecipe.mockResolvedValue(fullRecipe);
  mockAddRecipe.mockResolvedValue({ ok: true });
  const navigation = { goBack: jest.fn(), navigate: jest.fn() };
  const view = renderScreen(navigation);
  await view.findByText('Chicken Adobo');
  expect(view.getByText('Chicken')).toBeTruthy();
  expect(view.queryByLabelText('Spice level hot')).toBeNull();
  fireEvent.press(view.getByLabelText('Nutrition information, per serving'));
  expect(view.getByText('Sourced nutrition per serving')).toBeTruthy();
  expect(view.getByText('320 kcal')).toBeTruthy();
  fireEvent.press(view.getByLabelText('Increase servings'));
    expect(view.getByText('1 1/4 kg')).toBeTruthy();
  fireEvent.press(view.getByLabelText('Start Cooking'));
  expect(navigation.navigate).toHaveBeenCalledWith('CookMode', expect.objectContaining({
    spiceLevel: 'mild', servings: 5, ingredients: expect.arrayContaining(['1.25 kg Chicken']),
  }));
  fireEvent.press(view.getByLabelText('Add ingredients to grocery list'));
  await waitFor(() => expect(mockAddRecipe).toHaveBeenCalledWith(fullRecipe.id, {
    servings: 5, spiceLevel: 'mild', expectedRecipeUpdatedAt: fullRecipe.updatedAt,
  }));
});

it('initializes the authored default when a list snapshot hydrates detail at the same timestamp', async () => {
  const pendingDetail = deferred();
  getRecipe.mockReturnValue(pendingDetail.promise);
  const initialRecipe = recipe();
  const profiled = recipe({ cooking: { schemaVersion: 1, defaultSpiceLevel: 'mild', spiceAlternatives: [], stepTimers: [] } });
  const navigation = { navigate: jest.fn(), goBack: jest.fn() };
  const view = render(<RecipeDetailScreen navigation={navigation} route={{ params: {
    recipeSource: 'api', recipeId: initialRecipe.id, initialRecipe,
  } }} />);
  expect(view.getByLabelText('Add ingredients to grocery list').props.disabled).toBe(true);
  await act(async () => pendingDetail.resolve(profiled));
  expect(view.queryByLabelText('Spice level mild')).toBeNull();
  expect(view.getByText('Chicken')).toBeTruthy();
  fireEvent.press(view.getByLabelText('Start Cooking'));
  expect(navigation.navigate).toHaveBeenCalledWith('CookMode', expect.objectContaining({ spiceLevel: 'mild' }));
});

it('keeps an unavailable Recipe hidden until a later refresh actually succeeds', async () => {
  const refreshed = deferred();
  getRecipe.mockRejectedValueOnce({ code: 'RECIPE_NOT_FOUND' }).mockReturnValueOnce(refreshed.promise);
  const view = render(<RecipeDetailScreen navigation={{ navigate: jest.fn(), goBack: jest.fn() }}
    route={{ params: { recipeSource: 'api', recipeId: recipe().id, initialRecipe: recipe() } }} />);
  await view.findByText("This recipe isn't available anymore.");
  const refreshHook = require('../src/hooks/useRecipeScreenRefresh');
  act(() => refreshHook.mock.calls.at(-1)[0]());
  expect(view.queryByText('Chicken Adobo')).toBeNull();
  expect(view.queryByLabelText('Start Cooking')).toBeNull();
  await act(async () => refreshed.resolve(recipe({ title: 'Available again' })));
  expect(view.getByText('Available again')).toBeTruthy();
});

it('keeps an unprofiled recipe on its default list and omits spice from selected import', async () => {
  getRecipe.mockResolvedValue(recipe());
  mockAddRecipe.mockResolvedValue({ ok: true });
  const view = renderScreen();
  await view.findByText('Chicken Adobo');
  expect(view.queryByLabelText('Spice level mild')).toBeNull();
  fireEvent.press(view.getByLabelText('Add ingredients to grocery list'));
  await waitFor(() => expect(mockAddRecipe).toHaveBeenCalledWith('507f1f77bcf86cd799439099', {
    servings: 4, expectedRecipeUpdatedAt: '2026-10-14T00:00:00.000Z',
  }));
});

it('blocks a stale import until refreshed and hides a recipe removed during import', async () => {
  let resolveRefresh;
  getRecipe.mockResolvedValueOnce(recipe()).mockImplementationOnce(() => new Promise((resolve) => { resolveRefresh = resolve; }));
  mockAddRecipe.mockResolvedValueOnce({ ok: false, error: 'Recipe changed.', err: { code: 'RECIPE_STALE' } })
    .mockResolvedValueOnce({ ok: false, error: 'Recipe unavailable.', err: { code: 'RECIPE_NOT_FOUND' } });
  const view = renderScreen();
  await view.findByText('Chicken Adobo');
  fireEvent.press(view.getByLabelText('Add ingredients to grocery list'));
  await waitFor(() => expect(getRecipe).toHaveBeenCalledTimes(2));
  expect(view.getByLabelText('Add ingredients to grocery list').props.accessibilityState.disabled).toBe(true);
  fireEvent.press(view.getByLabelText('Add ingredients to grocery list'));
  expect(mockAddRecipe).toHaveBeenCalledTimes(1);
  await require('@testing-library/react-native').act(async () => resolveRefresh(recipe({
    updatedAt: '2026-10-14T01:00:00.000Z',
  })));
  fireEvent.press(view.getByLabelText('Add ingredients to grocery list'));
  await waitFor(() => expect(view.getByText("This recipe isn't available anymore.")).toBeTruthy());
  expect(mockAddRecipe.mock.calls[1][1].expectedRecipeUpdatedAt).toBe('2026-10-14T01:00:00.000Z');
});

it('keeps instructions in the Cook Mode handoff without showing them on Detail', async () => {
  const steps = [
    'Heat oil.',
    'Simmer the sauce until deeply flavored while stirring every few minutes so the full instruction remains readable on a narrow screen.',
    'Fold gently.\nRest for ten minutes before serving.',
  ];
  const fullRecipe = recipe({ steps: steps.map((text, index) => ({ order: index + 1, text })) });
  getRecipe.mockResolvedValue(fullRecipe);
  const navigation = { goBack: jest.fn(), navigate: jest.fn() };
  const view = renderScreen(navigation);
  await view.findByText(fullRecipe.title);
  for (const text of steps) {
    expect(view.queryByText(text)).toBeNull();
  }
  expect(view.queryByText('Instructions')).toBeNull();
  fireEvent.press(view.getByLabelText('Start Cooking'));
  expect(navigation.navigate).toHaveBeenCalledWith('CookMode', expect.objectContaining({
    recipe: fullRecipe,
  }));
});

it.each([['light', lightColors], ['dark', darkColors]])('keeps long Detail content and touch targets readable in %s palette', async (_mode, palette) => {
  mockPalette = palette;
  const longTitle = 'A long Filipino recipe title that must wrap on a narrow iPhone screen';
  const longDescription = 'A detailed description that continues across several lines without hiding the Ingredients section or controls.';
  const longName = 'Very long ingredient name with additional preparation details';
  getRecipe.mockResolvedValue(recipe({
    title: longTitle, description: longDescription, category: null,
    ingredients: [{ ingredient: { id: 'i1', name: longName }, quantity: 1, unit: 'kg', note: 'finely chopped', optional: true }],
  }));
  const view = renderScreen();
  await view.findByText(longTitle);

  expect(view.getByText(longDescription).props.style).toEqual(expect.objectContaining({ color: palette.inkSoft, marginTop: 16 }));
  expect(view.getByText('Time').parent.parent.props.style).toEqual(expect.objectContaining({ minWidth: 68, flexShrink: 1 }));
  expect(view.getByText('40 min')).toBeTruthy();
  expect(view.queryByText(/Prep 10 min.*Cook 30 min/)).toBeNull();
  expect(view.getByText(longName).props.style).toEqual(expect.objectContaining({ flexShrink: 1, color: palette.ink }));
  expect(view.getByText('1 kg').props.style).toEqual(expect.objectContaining({ maxWidth: '35%', flexShrink: 1, textAlign: 'right' }));
  expect(view.getByText('finely chopped · optional')).toBeTruthy();
  expect(view.getByText('finely chopped · optional').props.style.color).toBe(palette.inkSoft);
  expect(view.getByText(longName).parent.parent.parent.props.style).toEqual(expect.objectContaining({ flex: 1, minWidth: 0 }));

  for (const label of ['Increase servings', 'Decrease servings']) {
    const control = view.getByLabelText(label);
    expect(control.props.style).toEqual(expect.objectContaining({ width: 40, height: 40 }));
    expect(control.props.hitSlop).toBe(2);
  }
  expect(view.queryByLabelText(`Find substitutes for ${longName}`)).toBeNull();
  expect(view.getByLabelText('Find swaps in Ingredient Studio').props.style).toEqual(expect.objectContaining({ minHeight: 44, backgroundColor: palette.sageLight }));
  expect(view.getByText('Need a substitute? Find swaps').props.style.color).toBe(palette.ink);
  expect(view.getAllByLabelText(/^Rate [1-5] stars?$/)).toHaveLength(5);
  for (const n of [1, 2, 3, 4, 5]) {
    const ratingControl = view.getByLabelText(`Rate ${n} star${n === 1 ? '' : 's'}`);
    expect(ratingControl.props.style).toEqual(expect.objectContaining({ width: 20, height: 48 }));
    expect(ratingControl.props.hitSlop).toBe(4);
    expect(ratingControl.props.accessibilityRole).toBe('button');
    expect(ratingControl.props.accessibilityState).toEqual(expect.objectContaining({ selected: false }));
    expect(ratingControl.props.children.props).toEqual(expect.objectContaining({
      size: 20,
      name: 'star-outline',
    }));
  }
  expect(view.getByLabelText('Start Cooking')).toBeTruthy();
});

it('emphasizes the authoritative rating number and keeps the review count secondary', async () => {
  getRecipeReviews.mockResolvedValue({
    summary: { averageRating: 4.9, ratingCount: 612 }, currentUserReview: null,
  });
  getRecipe.mockResolvedValue(recipe());
  const view = renderScreen();
  await view.findByText('4.9');
  expect(view.getByText('(612 reviews)')).toBeTruthy();
  expect(view.getByText('4.9').props.style).toEqual(expect.objectContaining({
    fontFamily: require('../src/theme/theme').typography.body.semibold,
    fontSize: 14,
  }));
  expect(view.getByText('(612 reviews)').props.style).toEqual(expect.objectContaining({ fontSize: 12.5 }));
});

it('renders all authoritative values per serving and keeps them stable when servings change', async () => {
  getRecipe.mockResolvedValue(recipe());
  const navigation = { goBack: jest.fn(), navigate: jest.fn() };
  const view = renderScreen(navigation);
  await view.findByText('Chicken Adobo');

  const nutritionControl = view.getByLabelText('Nutrition information, per serving');
  expect(nutritionControl.props.accessibilityState).toEqual({ expanded: false });
  fireEvent.press(nutritionControl);
  expect(view.getByText('Sourced nutrition per serving')).toBeTruthy();
  for (const value of ['320 kcal', '28.0 g', '12.0 g', '18.0 g', '3.0 g', '2.0 g']) {
    expect(view.getByText(value)).toBeTruthy();
  }

  fireEvent.press(view.getByLabelText('Increase servings'));
  await waitFor(() => expect(view.getAllByText('5').length).toBeGreaterThan(0));
  expect(view.getByText('1 1/4 kg')).toBeTruthy();
  fireEvent.press(view.getByLabelText('Start Cooking'));
  expect(navigation.navigate).toHaveBeenCalledWith('CookMode', expect.objectContaining({
    servings: 5, ingredients: ['1.25 kg Chicken'],
  }));
  for (const value of ['320 kcal', '28.0 g', '12.0 g', '18.0 g', '3.0 g', '2.0 g']) {
    expect(view.getByText(value)).toBeTruthy();
  }
  expect(view.getByLabelText('Nutrition information, per serving').props.accessibilityState).toEqual({ expanded: true });
});

it('calculates totals for default, increased and decreased servings while keeping sourced values unchanged', async () => {
  const original = recipe(); const before = JSON.stringify(original);
  getRecipe.mockResolvedValue(original);
  const view = renderScreen(); await view.findByText('Chicken Adobo');
  fireEvent.press(view.getByLabelText('Nutrition information, per serving'));
  expect(view.getByLabelText('Nutrition view: Per Serving').props.accessibilityState.checked).toBe(true);
  fireEvent.press(view.getByLabelText('Nutrition view: Total Recipe'));
  expect(view.getByText('Calculated total for 4 servings from sourced per-serving nutrition')).toBeTruthy();
  for (const value of ['1280 kcal', '112.0 g', '48.0 g', '72.0 g', '12.0 g', '8.0 g']) expect(view.getByText(value)).toBeTruthy();
  fireEvent.press(view.getByLabelText('Increase servings'));
  expect(view.getByText('1600 kcal')).toBeTruthy(); expect(view.getByText('140.0 g')).toBeTruthy();
  fireEvent.press(view.getByLabelText('Decrease servings')); fireEvent.press(view.getByLabelText('Decrease servings'));
  expect(view.getByText('960 kcal')).toBeTruthy(); expect(view.getByText('84.0 g')).toBeTruthy();
  fireEvent.press(view.getByLabelText('Nutrition view: Per Serving'));
  expect(view.getByText('320 kcal')).toBeTruthy(); expect(view.getByText('28.0 g')).toBeTruthy();
  expect(JSON.stringify(original)).toBe(before);
  expect(view.getByLabelText('Nutrition information, per serving').props.accessibilityState.expanded).toBe(true);
});

it('rounds only the final display and never multiplies an already-rounded per-serving value', async () => {
  const original = recipe();
  original.nutrition = { ...original.nutrition, caloriesKcal: 0.49, proteinGrams: 0.0625, carbohydrateGrams: 1.125, fatGrams: 2.375, sugarGrams: 0, fiberGrams: 0.25 };
  getRecipe.mockResolvedValue(original);
  const view = renderScreen(); await view.findByText('Chicken Adobo');
  fireEvent.press(view.getByLabelText('Nutrition information, per serving'));
  expect(view.getByText('0 kcal')).toBeTruthy(); expect(view.getByText('0.1 g')).toBeTruthy();
  fireEvent.press(view.getByLabelText('Nutrition view: Total Recipe'));
  for (const value of ['2 kcal', '0.3 g', '4.5 g', '9.5 g', '0.0 g', '1.0 g']) expect(view.getByText(value)).toBeTruthy();
  expect(original.nutrition.caloriesKcal).toBe(0.49); expect(original.nutrition.proteinGrams).toBe(0.0625);
});

it('preserves legitimate sourced zeros in both views', async () => {
  const original = recipe(); for (const field of Object.keys(original.nutrition).filter((field) => !['schemaVersion', 'basis'].includes(field))) original.nutrition[field] = 0;
  getRecipe.mockResolvedValue(original);
  const view = renderScreen(); await view.findByText('Chicken Adobo');
  fireEvent.press(view.getByLabelText('Nutrition information, per serving'));
  expect(view.getByText('0 kcal')).toBeTruthy(); expect(view.getAllByText('0.0 g')).toHaveLength(5);
  fireEvent.press(view.getByLabelText('Nutrition view: Total Recipe')); fireEvent.press(view.getByLabelText('Increase servings'));
  expect(view.getByText('0 kcal')).toBeTruthy(); expect(view.getAllByText('0.0 g')).toHaveLength(5);
});

it.each([null, undefined])('keeps missing/null nutrition unavailable in both views (%s)', async (nutrition) => {
  getRecipe.mockResolvedValue(recipe({ nutrition }));
  const view = renderScreen(); await view.findByText('Chicken Adobo');
  fireEvent.press(view.getByLabelText('Nutrition information, per serving'));
  fireEvent.press(view.getByLabelText('Nutrition view: Total Recipe'));
  expect(view.getByText("Nutrition information isn't available for this recipe yet.")).toBeTruthy();
  expect(view.queryByText('0 kcal')).toBeNull(); expect(view.queryByText('0.0 g')).toBeNull();
});

it.each([
  ['missing field', (n) => { delete n.fiberGrams; return n; }],
  ['null field', (n) => ({ ...n, fiberGrams: null })],
  ['numeric string', (n) => ({ ...n, caloriesKcal: '320' })],
  ['NaN', (n) => ({ ...n, proteinGrams: NaN })],
  ['infinity', (n) => ({ ...n, fatGrams: Infinity })],
  ['negative', (n) => ({ ...n, sugarGrams: -1 })],
  ['extra field', (n) => ({ ...n, total: 100 })],
  ['already total', (n) => ({ ...n, basis: 'totalRecipe' })],
  ['unsupported schema', (n) => ({ ...n, schemaVersion: 2 })],
])('defensively withholds malformed %s without showing partial or zero-filled nutrition', async (_name, change) => {
  getRecipe.mockResolvedValue(recipe({ nutrition: change({ ...recipe().nutrition }) }));
  const view = renderScreen(); await view.findByText('Chicken Adobo');
  fireEvent.press(view.getByLabelText('Nutrition information, per serving'));
  expect(view.getByText('Nutrition information cannot be displayed for this recipe.')).toBeTruthy();
  fireEvent.press(view.getByLabelText('Nutrition view: Total Recipe'));
  expect(view.getByText('Nutrition information cannot be displayed for this recipe.')).toBeTruthy();
  expect(view.queryByText('320 kcal')).toBeNull(); expect(view.queryByText('1280 kcal')).toBeNull(); expect(view.queryByText('0.0 g')).toBeNull();
});

it('keeps valid per-serving data available when selected servings are unknown and withholds totals', async () => {
  getRecipe.mockResolvedValue(recipe({ servings: null }));
  const view = renderScreen(); await view.findByText('Chicken Adobo');
  fireEvent.press(view.getByLabelText('Nutrition information, per serving'));
  expect(view.getByText('320 kcal')).toBeTruthy();
  fireEvent.press(view.getByLabelText('Nutrition view: Total Recipe'));
  expect(view.getByText('Choose a supported serving count to view calculated totals.')).toBeTruthy();
  expect(view.getByLabelText('Increase servings').props.disabled).toBe(true);
  fireEvent.press(view.getByLabelText('Nutrition view: Per Serving')); expect(view.getByText('320 kcal')).toBeTruthy();
});

it.each([1, 100])('uses the existing supported serving bound %s without changing its controls', async (servings) => {
  getRecipe.mockResolvedValue(recipe({ servings }));
  const view = renderScreen(); await view.findByText('Chicken Adobo');
  fireEvent.press(view.getByLabelText('Nutrition information, per serving'));
  fireEvent.press(view.getByLabelText('Nutrition view: Total Recipe'));
  expect(view.getByText(`${320 * servings} kcal`)).toBeTruthy();
  const control = view.getByLabelText(servings === 1 ? 'Decrease servings' : 'Increase servings');
  expect(control.props.disabled).toBe(true);
});

it('stops the servings stepper at 30', async () => {
  getRecipe.mockResolvedValue(recipe({ servings: 29 }));
  const view = renderScreen(); await view.findByText('Chicken Adobo');
  fireEvent.press(view.getByLabelText('Increase servings'));
  expect(view.getByLabelText('Increase servings').props.disabled).toBe(true);
  expect(view.getAllByText('30').length).toBeGreaterThan(0);
});

it('withholds unsafe totals instead of overflowing or displaying scientific notation', async () => {
  getRecipe.mockResolvedValue(recipe({ nutrition: { ...recipe().nutrition, caloriesKcal: Number.MAX_SAFE_INTEGER } }));
  const view = renderScreen(); await view.findByText('Chicken Adobo');
  fireEvent.press(view.getByLabelText('Nutrition information, per serving'));
  expect(view.getByText('9007199254740991 kcal')).toBeTruthy();
  fireEvent.press(view.getByLabelText('Nutrition view: Total Recipe'));
  expect(view.getByText('Nutrition values are unavailable for this selection.')).toBeTruthy();
  expect(view.queryByText(/Infinity|NaN|\d[e+]\d/)).toBeNull();
});

it.each(['perServing', 'totalRecipe'])('withholds default-list nutrition for actual authored spice alternatives or changed composition in %s', (mode) => {
  // Recipe Detail currently keeps spice controls in Cook Mode. Exercise its exact
  // display adapter with the existing authoritative alternative-list resolver.
  const original = recipe({ cooking: { schemaVersion: 1, defaultSpiceLevel: 'mild', spiceAlternatives: [
    { spiceLevel: 'hot', ingredients: [{ ingredient: { id: 'chili', name: 'Chili' }, quantity: 2, unit: 'piece' }] },
  ], stepTimers: [] } });
  const alt = selectedCookingIngredients(original, 'hot');
  expect(recipeNutritionPresentation(original, alt, 'hot', 4, mode).message).toMatch(/unchanged default ingredient list/);
  expect(recipeNutritionPresentation(original, [...original.ingredients], 'mild', 4, mode).message).toMatch(/unchanged default ingredient list/);
  expect(recipeNutritionPresentation(original, original.ingredients, 'mild', 4, mode).rows).toHaveLength(6);
});

it('waits for the real detail before offering totals and resets selection on a new recipe revision', async () => {
  const initial = deferred(); const oldRefresh = deferred(); const freshRefresh = deferred();
  getRecipe.mockReturnValueOnce(initial.promise).mockReturnValueOnce(oldRefresh.promise).mockReturnValueOnce(freshRefresh.promise);
  const view = renderScreen(); expect(view.queryByLabelText('Nutrition view: Total Recipe')).toBeNull();
  expect(view.queryByText('320 kcal')).toBeNull();
  await act(async () => initial.resolve(recipe()));
  fireEvent.press(view.getByLabelText('Nutrition information, per serving'));
  fireEvent.press(view.getByLabelText('Nutrition view: Total Recipe')); fireEvent.press(view.getByLabelText('Increase servings'));
  expect(view.getByText('1600 kcal')).toBeTruthy();
  const refreshHook = require('../src/hooks/useRecipeScreenRefresh');
  act(() => refreshHook.mock.calls.at(-1)[0]()); act(() => refreshHook.mock.calls.at(-1)[0]());
  await act(async () => freshRefresh.resolve(recipe({ updatedAt: '2026-10-17T12:00:00Z', servings: 2,
    nutrition: { ...recipe().nutrition, caloriesKcal: 111.25 },
  })));
  expect(view.queryByText('1600 kcal')).toBeNull();
  expect(view.queryByLabelText('Nutrition view: Total Recipe')).toBeNull();
  fireEvent.press(view.getByLabelText('Nutrition information, per serving'));
  expect(view.getByText('111 kcal')).toBeTruthy();
  await act(async () => oldRefresh.resolve(recipe({ nutrition: { ...recipe().nutrition, caloriesKcal: 999 } })));
  expect(view.queryByText('999 kcal')).toBeNull(); expect(view.getByText('111 kcal')).toBeTruthy();
  fireEvent.press(view.getByLabelText('Nutrition view: Total Recipe')); expect(view.getByText('223 kcal')).toBeTruthy();
});

it('withholds nutrition for a known stale recipe while the existing import refresh gate is pending', async () => {
  getRecipe.mockResolvedValueOnce(recipe()).mockReturnValue(new Promise(() => {}));
  mockAddRecipe.mockResolvedValue({ ok: false, error: 'Recipe changed.', err: { code: 'RECIPE_STALE' } });
  const view = renderScreen(); await view.findByText('Chicken Adobo');
  fireEvent.press(view.getByLabelText('Nutrition information, per serving'));
  fireEvent.press(view.getByLabelText('Nutrition view: Total Recipe'));
  await act(async () => fireEvent.press(view.getByLabelText('Add ingredients to grocery list')));
  expect(view.getByText('Refresh this recipe to view current nutrition.')).toBeTruthy();
  expect(view.queryByText('1280 kcal')).toBeNull();
});

it('formats scaled common and mixed fractions while keeping Cook Mode quantities decimal', async () => {
  const fullRecipe = recipe({ ingredients: [
    { ingredient: { id: 'a', name: 'Fifth pound' }, quantity: 4.16, unit: 'lb' },
    { ingredient: { id: 'b', name: 'Fifth cup' }, quantity: 4.16, unit: 'cup' },
    { ingredient: { id: 'c', name: 'Half kg' }, quantity: 2, unit: 'kg' },
    { ingredient: { id: 'd', name: 'Quarter cup' }, quantity: 1, unit: 'cup' },
    { ingredient: { id: 'e', name: 'Half kg small' }, quantity: 0.4, unit: 'kg' },
    { ingredient: { id: 'f', name: 'Two thirds' }, quantity: 0.53333336, unit: 'cup' },
    { ingredient: { id: 'g', name: 'Not a fifth' }, quantity: 0.1448, unit: 'cup' },
  ] });
  getRecipe.mockResolvedValue(fullRecipe);
  const navigation = { goBack: jest.fn(), navigate: jest.fn() };
  const view = renderScreen(navigation);
  await view.findByText('Chicken Adobo');

  fireEvent.press(view.getByLabelText('Increase servings'));
  for (const quantity of [
    '5 1/5 lb', '5 1/5 cup', '2 1/2 kg', '1 1/4 cup',
    '1/2 kg', '2/3 cup', '0.181 cup',
  ]) {
    expect(view.getByText(quantity)).toBeTruthy();
  }
  fireEvent.press(view.getByLabelText('Start Cooking'));
  expect(navigation.navigate).toHaveBeenCalledWith('CookMode', expect.objectContaining({
    servings: 5,
    ingredients: [
      '5.2 lb Fifth pound', '5.2 cup Fifth cup', '2.5 kg Half kg',
      '1.25 cup Quarter cup', '0.5 kg Half kg small', '0.667 cup Two thirds',
      '0.181 cup Not a fifth',
    ],
  }));
});

it.each([
  ['lb', 0.75, '3/4 lb'],
  ['oz', 8, '8 oz'],
  ['oz', 0.5, '1/2 oz'],
  ['lb', 0.181, '0.181 lb'],
])('keeps %s quantities and units intact through the fraction display and Cook Mode handoff', async (unit, quantity, shown) => {
  const navigation = { goBack: jest.fn(), navigate: jest.fn() };
  getRecipe.mockResolvedValue(recipe({ ingredients: [
    { ingredient: { id: 'unit-ingredient', name: 'Measured ingredient' }, quantity, unit },
  ] }));
  const view = renderScreen(navigation);
  await view.findByText('Chicken Adobo');
  expect(view.getByText(shown)).toBeOnTheScreen();
  fireEvent.press(view.getByLabelText('Start Cooking'));
  expect(navigation.navigate).toHaveBeenCalledWith('CookMode', expect.objectContaining({
    ingredients: [`${quantity} ${unit} Measured ingredient`],
  }));
});

it.each([undefined, null, 0, -1, NaN, Infinity, '4', 1.5, 101])(
  'keeps supplied ingredient quantities unscaled for invalid base servings %#',
  async (base) => {
    const navigation = { goBack: jest.fn(), navigate: jest.fn() };
    getRecipe.mockResolvedValue(recipe({ servings: base }));
    const view = renderScreen(navigation);
    await view.findByText('Chicken Adobo');
    expect(view.getByText('1 kg')).toBeTruthy();
    expect(view.getByLabelText('Increase servings').props.accessibilityState.disabled).toBe(true);
    expect(view.getByLabelText('Decrease servings').props.accessibilityState.disabled).toBe(true);
    fireEvent.press(view.getByLabelText('Increase servings'));
    expect(view.getByText('1 kg')).toBeTruthy();
    fireEvent.press(view.getByLabelText('Start Cooking'));
    expect(navigation.navigate).toHaveBeenCalledWith('CookMode', expect.objectContaining({
      recipeSource: 'api', servings: null, ingredients: ['1 kg Chicken'],
    }));
    expect(require('react-native').Alert.alert).not.toHaveBeenCalledWith('Servings unavailable', expect.any(String));
  }
);

it('renders honest unavailability only for null nutrition', async () => {
  getRecipe.mockResolvedValue(recipe({ nutrition: null }));
  const view = renderScreen();
  await view.findByText('Chicken Adobo');
  fireEvent.press(view.getByLabelText('Nutrition information, per serving'));
  expect(view.getByText("Nutrition information isn't available for this recipe yet.")).toBeTruthy();
  expect(view.queryByText('320 kcal')).toBeNull();
});

it('does not turn missing time or blank ingredient IDs into stats or row controls', async () => {
  getRecipe.mockResolvedValue(recipe({
    prepTimeMinutes: null, cookTimeMinutes: null, difficulty: null, imageUrl: 'https://example.com/detail.jpg',
    ingredients: [{ ingredient: { id: ' ', name: 'Herbs' }, quantity: 1, unit: 'bunch', optional: true, note: 'fresh' }],
  }));
  const view = renderScreen();
  await view.findByText('Chicken Adobo');
  expect(view.UNSAFE_getByType('RecipeImage').props.source).toBe('https://example.com/detail.jpg');
  expect(view.queryByText('0 min')).toBeNull();
  expect(view.getAllByText('—')).toHaveLength(2);
  expect(view.getByText('fresh · optional')).toBeTruthy();
  expect(view.queryByLabelText('Find substitutes for Herbs')).toBeNull();
});

it.each([
  ['canonical', [{ ingredient: { id: 'aaaaaaaaaaaaaaaaaaaaaaaa', name: 'Chicken' }, quantity: 1, unit: 'kg' }]],
  ['unlinked', [{ ingredient: { id: null, name: 'Herbs' }, quantity: 1, unit: 'bunch' }]],
  ['empty', []],
])('places Meal Plan before Find swaps and passes reduced recipe context for %s rows', async (_kind, ingredients) => {
  const navigation = { goBack: jest.fn(), navigate: jest.fn() };
  getRecipe.mockResolvedValue(recipe({ ingredients }));
  const view = renderScreen(navigation);
  await view.findByText('Chicken Adobo');
  const nutrition = view.getByLabelText('Nutrition information, per serving');
  const swaps = view.getByLabelText('Find swaps in Ingredient Studio');
  const mealPlan = view.getByLabelText('Add to meal plan');
  const labels = [nutrition, swaps, mealPlan].map((node) => node.props.accessibilityLabel);
  const findSiblingLabels = (node) => {
    if (!node || typeof node !== 'object') return null;
    const children = node.children || [];
    // Nutrition's header button now sits inside its card so the selector is
    // independently accessible; compare the same sibling cards/actions.
    const childLabels = children.map((child) => labels.includes(child?.props?.accessibilityLabel)
      ? child.props.accessibilityLabel
      : child?.children?.find((entry) => labels.includes(entry?.props?.accessibilityLabel))?.props.accessibilityLabel);
    if (labels.every((label) => childLabels.includes(label))) return childLabels;
    for (const child of children) {
      const found = findSiblingLabels(child);
      if (found) return found;
    }
    return null;
  };
  const siblingLabels = findSiblingLabels(view.toJSON());
  expect(siblingLabels).not.toBeNull();
  expect(siblingLabels.indexOf(labels[0])).toBeLessThan(siblingLabels.indexOf(labels[1]));
  expect(siblingLabels.indexOf(labels[2])).toBeLessThan(siblingLabels.indexOf(labels[1]));
  expect(swaps.props.accessibilityRole).toBe('button');
  expect(swaps.props.style.minHeight).toBeGreaterThanOrEqual(44);
  expect(view.queryByText('Substitutes')).toBeNull();
  expect(view.queryByLabelText('Find substitutes for Chicken')).toBeNull();
  expect(view.UNSAFE_queryAllByType('SubstitutionsSheet')).toHaveLength(0);
  fireEvent.press(swaps);
  expect(navigation.navigate).toHaveBeenCalledWith('IngredientStudio', {
    recipeContext: { recipeId: '507f1f77bcf86cd799439099', ingredients: ingredients.map((entry) => ({
      id: entry.ingredient.id || null, name: entry.ingredient.name, quantity: entry.quantity, unit: entry.unit,
    })) },
  });
  expect(require('react-native').Alert.alert).not.toHaveBeenCalled();
});

it('keeps every existing Recipe Detail action mounted and wired with authoritative nutrition present', async () => {
  const navigation = { goBack: jest.fn(), navigate: jest.fn() };
  mockAddRecipe.mockResolvedValue({ ok: true });
  getRecipe.mockResolvedValue(recipe());
  const view = renderScreen(navigation);
  await view.findByText('Chicken Adobo');

  const favorite = view.getByLabelText('Favorite recipe');
  expect(favorite.props.style).toEqual(expect.objectContaining({ width: 44, height: 44 }));
  expect(favorite.props.variant).toBe('overlay');
  expect(view.getAllByLabelText('Favorite recipe')).toHaveLength(1);
  fireEvent.press(favorite);
  expect(mockFavoritePress).toHaveBeenCalledWith(expect.objectContaining({
    id: '507f1f77bcf86cd799439099', nutrition: expect.objectContaining({ caloriesKcal: 320 }),
  }));

  expect(view.UNSAFE_getByType('CollectionPickerSheet').props.visible).toBe(false);
  fireEvent.press(view.getByLabelText('Add to a collection'));
  expect(view.UNSAFE_getByType('CollectionPickerSheet').props.visible).toBe(true);

  fireEvent.press(view.getByLabelText('Add ingredients to grocery list'));
  await waitFor(() => expect(mockAddRecipe).toHaveBeenCalledWith('507f1f77bcf86cd799439099', {
    servings: 4, expectedRecipeUpdatedAt: '2026-10-14T00:00:00.000Z',
  }));
  expect(navigation.navigate).toHaveBeenCalledWith('List');

  const { Share } = require('react-native');
  fireEvent.press(view.getByLabelText('Share recipe'));
  expect(Share.share).toHaveBeenCalledWith(expect.objectContaining({ title: 'Chicken Adobo' }));

  expect(view.UNSAFE_getByType('MealPlanSheet').props.visible).toBe(false);
  fireEvent.press(view.getByText('Add to meal plan'));
  expect(view.UNSAFE_getByType('MealPlanSheet').props.visible).toBe(true);

  fireEvent.press(view.getByLabelText('Start Cooking'));
  expect(navigation.navigate).toHaveBeenCalledWith('CookMode', expect.objectContaining({
    recipeSource: 'api',
    recipe: expect.objectContaining({ id: '507f1f77bcf86cd799439099' }),
    servings: 4,
  }));
});
