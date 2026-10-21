const React = require('react');
const { render, fireEvent, act, waitFor } = require('@testing-library/react-native');

jest.mock('react-native', () => {
  const React = require('react');
  const host = (name) => React.forwardRef(({ children, ...props }, ref) =>
    React.createElement(name, { ...props, ref }, children));
  return {
    ActivityIndicator: host('ActivityIndicator'),
    Platform: { OS: 'ios', select: (spec) => spec.ios ?? spec.native ?? spec.default },
    FlatList: ({ data, renderItem, ListFooterComponent }) => React.createElement(
      'FlatList', null,
      data.map((item, index) => React.createElement(React.Fragment, { key: index }, renderItem({ item, index }))),
      ListFooterComponent || null
    ),
    Image: host('Image'),
    Modal: ({ visible, children }) => (visible ? React.createElement('Modal', null, children) : null),
    Pressable: host('Pressable'),
    ScrollView: host('ScrollView'),
    StyleSheet: {
      create: (styles) => styles,
      flatten: (style) => Array.isArray(style) ? Object.assign({}, ...style.filter(Boolean)) : style || {},
      hairlineWidth: 1,
    },
    Text: host('Text'),
    TextInput: host('TextInput'),
    View: host('View'),
  };
});

jest.mock('@expo/vector-icons', () => ({ Ionicons: 'Ionicons' }));
jest.mock('react-native-safe-area-context', () => ({ useSafeAreaInsets: () => ({ top: 0, bottom: 0 }) }));
jest.mock('../src/components/RecipeImage', () => 'RecipeImage');
jest.mock('../src/theme/ThemeContext', () => ({
  useTheme: () => ({
    colors: {
      cream: '#fff', creamDeep: '#eee', paper: '#fff', ink: '#111', inkSoft: '#333', inkFaint: '#666',
      hairline: '#ccc', onAccent: '#fff', sagePale: '#efe', sageDeep: '#353', stone: '#da4', overlay: '#0008',
    },
  }),
}));

const mockLeave = jest.fn();
jest.mock('../src/context/GuestContext', () => ({
  useGuest: () => ({ leaveGuestTo: mockLeave, enterGuestBrowsing: jest.fn(), exitGuestBrowsing: jest.fn() }),
}));

const mockService = {
  getOverview: jest.fn(),
  getRecipe: jest.fn(),
  listRecipes: jest.fn(),
  listSubstitutions: jest.fn(),
};
jest.mock('../src/api/publicCatalogService', () => mockService);

const GuestHome = require('../src/screens/guest/GuestHomeScreen').default;
const GuestRecipeDetail = require('../src/screens/guest/GuestRecipeDetailScreen').default;
const GuestSwaps = require('../src/screens/guest/GuestSwapsScreen').default;
const { ApiError } = require('../src/api/client');

const card = {
  id: '507f1f77bcf86cd799439011', title: 'Chicken Adobo', description: 'Braised.', region: null,
  category: 'dinner', difficulty: 'easy', prepTimeMinutes: 10, cookTimeMinutes: 30, servings: 4,
  dietaryTags: [], imageUrl: null, ratingSummary: { averageRating: 4.5, ratingCount: 3 },
};
const detail = {
  ...card,
  ingredients: [{ ingredient: { id: '507f1f77bcf86cd799439012', name: 'Chicken' }, quantity: 1, unit: 'kg', note: null, optional: false }],
  instructions: ['Combine everything.', 'Simmer until cooked.'],
};

beforeEach(() => {
  Object.values(mockService).forEach((fn) => fn.mockReset());
  mockLeave.mockClear();
});

it('Home shows real counts and recipes from the overview, and its CTA opens the gate', async () => {
  mockService.getOverview.mockResolvedValue({ counts: { recipes: 42, substitutions: 17 }, featured: [card], newest: [] });
  const navigation = { navigate: jest.fn() };
  const view = render(<GuestHome navigation={navigation} />);

  await waitFor(() => expect(view.getByText('42')).toBeTruthy());
  expect(view.getByText('17')).toBeTruthy();
  fireEvent.press(view.getByLabelText(/Chicken Adobo/));
  expect(navigation.navigate).toHaveBeenCalledWith('GuestRecipeDetail', { recipeId: card.id });

  fireEvent.press(view.getByLabelText('Create your free account'));
  expect(view.getByText('Create a free account')).toBeTruthy();
});

it('Home shows a retryable error instead of crashing when the API is unreachable', async () => {
  mockService.getOverview.mockRejectedValue(new ApiError('x', { kind: 'network', status: 0 }));
  const view = render(<GuestHome navigation={{ navigate: jest.fn() }} />);
  await waitFor(() => expect(view.getByText(/Unable to reach WeCooked/)).toBeTruthy());

  mockService.getOverview.mockResolvedValue({ counts: { recipes: 1, substitutions: 0 }, featured: [], newest: [] });
  fireEvent.press(view.getByText('Try again'));
  await waitFor(() => expect(view.getByText('Recipes')).toBeTruthy());
});

describe('recipe detail is readable but not actionable', () => {
  const open = async () => {
    mockService.getRecipe.mockResolvedValue(detail);
    const navigation = { navigate: jest.fn(), goBack: jest.fn() };
    const view = render(<GuestRecipeDetail navigation={navigation} route={{ params: { recipeId: card.id } }} />);
    await waitFor(() => expect(view.getByText('Combine everything.')).toBeTruthy());
    return { view, navigation };
  };

  it('renders ingredients and steps from the public recipe', async () => {
    const { view } = await open();
    expect(view.getByText('Simmer until cooked.')).toBeTruthy();
    expect(view.getByLabelText('Chicken, see swaps')).toBeTruthy();
    expect(mockService.getRecipe).toHaveBeenCalledWith(card.id);
  });

  it.each([
    ['Save', 'Save this recipe'],
    ['Plan', 'Plan this meal'],
    ['Shop', 'Build a grocery list'],
    ['Start Cook Mode', 'Start Cook Mode'],
  ])('%s opens the account gate and starts nothing', async (label, title) => {
    const { view, navigation } = await open();
    fireEvent.press(view.getByLabelText(label));
    expect(view.getAllByText(title).length).toBeGreaterThan(0);
    expect(navigation.navigate).not.toHaveBeenCalled();
    expect(mockService.getRecipe).toHaveBeenCalledTimes(1);
  });

  it('the gate sends Create Account to Register and the login link to Login', async () => {
    const { view } = await open();
    fireEvent.press(view.getByLabelText('Save'));
    fireEvent.press(view.getByLabelText('Create account'));
    expect(mockLeave).toHaveBeenCalledWith('Register');

    fireEvent.press(view.getByLabelText('Save'));
    fireEvent.press(view.getByLabelText('Log in'));
    expect(mockLeave).toHaveBeenLastCalledWith('Login');
  });

  it('"Keep browsing" closes the gate without leaving guest mode', async () => {
    const { view } = await open();
    fireEvent.press(view.getByLabelText('Plan'));
    fireEvent.press(view.getByLabelText('Keep browsing'));
    expect(view.queryByLabelText('Create account')).toBeNull();
    expect(mockLeave).not.toHaveBeenCalled();
  });

  it('an ingredient opens the read-only swaps for it', async () => {
    const { view, navigation } = await open();
    fireEvent.press(view.getByLabelText('Chicken, see swaps'));
    expect(navigation.navigate).toHaveBeenCalledWith('GuestSwapsFor', {
      ingredientId: '507f1f77bcf86cd799439012', ingredientName: 'Chicken',
    });
  });

  it('a missing recipe shows a calm message', async () => {
    mockService.getRecipe.mockRejectedValue(new ApiError('nf', { status: 404 }));
    const view = render(<GuestRecipeDetail navigation={{ goBack: jest.fn() }} route={{ params: { recipeId: card.id } }} />);
    await waitFor(() => expect(view.getByText('That recipe is not available.')).toBeTruthy());
  });
});

it('Swaps lists real swaps and passes the ingredient filter through', async () => {
  mockService.listSubstitutions.mockResolvedValue({
    substitutions: [{
      id: 's1', source: { id: 'a', name: 'Butter' }, substitute: { id: 'b', name: 'Coconut oil' },
      contexts: ['baking'], notes: 'Use the refined kind.',
    }],
    pagination: { page: 1, total: 1, totalPages: 1 },
  });
  const view = render(
    <GuestSwaps navigation={{ goBack: jest.fn() }} route={{ params: { ingredientId: '507f1f77bcf86cd799439012', ingredientName: 'Butter' } }} />
  );
  await waitFor(() => expect(view.getByText('Coconut oil')).toBeTruthy());
  expect(view.getByText('Instead of Butter')).toBeTruthy();
  expect(view.getByText('Use the refined kind.')).toBeTruthy();
  expect(mockService.listSubstitutions).toHaveBeenCalledWith({ sourceIngredientId: '507f1f77bcf86cd799439012' });
});
