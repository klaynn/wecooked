const React = require('react');
let mockScrollTo = jest.fn();
let mockIsReduceMotionEnabled = jest.fn(() => Promise.resolve(false));
let mockIsScreenReaderEnabled = jest.fn(() => Promise.resolve(false));
let mockAccessibilityListeners;
let mockAppStateListener;
let mockNavigationListeners;
let mockNavigation;

jest.mock('react-native', () => {
  const React = require('react');
  const host = (name) => React.forwardRef(({ children, ...props }, ref) =>
    React.createElement(name, { ...props, ref }, children));
  return {
    AccessibilityInfo: {
      isReduceMotionEnabled: (...args) => mockIsReduceMotionEnabled(...args),
      isScreenReaderEnabled: (...args) => mockIsScreenReaderEnabled(...args),
      addEventListener: jest.fn((event, listener) => {
        mockAccessibilityListeners[event] = listener;
        return { remove: jest.fn() };
      }),
    },
    AppState: {
      currentState: 'active',
      addEventListener: jest.fn((_event, listener) => {
        mockAppStateListener = listener;
        return { remove: jest.fn() };
      }),
    },
    Image: host('Image'),
    Pressable: host('Pressable'),
    ScrollView: React.forwardRef(({ children, ...props }, ref) => {
      React.useImperativeHandle(ref, () => ({ scrollTo: mockScrollTo }), []);
      return React.createElement('ScrollView', props, children);
    }),
    StyleSheet: {
      absoluteFillObject: { position: 'absolute', left: 0, right: 0, top: 0, bottom: 0 },
      create: (styles) => styles,
      flatten: (style) => (Array.isArray(style) ? Object.assign({}, ...style.filter(Boolean)) : style || {}),
    },
    Text: host('Text'),
    View: host('View'),
  };
});

jest.mock('@expo/vector-icons', () => ({ Ionicons: 'Ionicons' }));
jest.mock('../assets/leaf-deco.jpg', () => 'leaf-placeholder');
jest.mock('react-native-svg', () => ({
  __esModule: true,
  default: 'Svg',
  Defs: 'Defs',
  LinearGradient: 'SvgLinearGradient',
  Rect: 'Rect',
  Stop: 'Stop',
}));
jest.mock('expo-linear-gradient', () => ({ LinearGradient: 'LinearGradient' }));
jest.mock('../src/theme/ThemeContext', () => ({
  useTheme: () => ({ colors: {
    cream: '#fff', creamDeep: '#eee', onAccent: '#fff', stone: '#ddd', inkSoft: '#333',
    inkFaint: '#888', sageDeep: '#353',
  } }),
}));
jest.mock('../src/components/RecipeImage', () => 'RecipeImage');

const { act, cleanup, fireEvent, render, within } = require('@testing-library/react-native');
const HomeFeaturedCarousel = require('../src/components/HomeFeaturedCarousel').default;
const RecipeImageWithFallback = jest.requireActual('../src/components/RecipeImage').default;
const recipes = (count) => Array.from({ length: count }, (_unused, index) => ({
  id: `recipe-${index}`,
  title: `Recipe ${index}`,
  imageUrl: null,
  difficulty: 'easy',
  cookTimeMinutes: 15,
}));

async function flushAccessibilityRead() {
  await act(async () => {
    await Promise.resolve();
    await Promise.resolve();
  });
}

function layoutCarousel(view, width = 360) {
  fireEvent(view.getByTestId('home-featured-carousel'), 'layout', {
    nativeEvent: { layout: { x: 0, y: 180, width, height: 234 } },
  });
}

function renderedText(container, value) {
  return container.UNSAFE_getAllByType('Text').some((node) => node.props.children === value);
}

beforeEach(() => {
  jest.useFakeTimers();
  mockScrollTo = jest.fn();
  mockIsReduceMotionEnabled = jest.fn(() => Promise.resolve(false));
  mockIsScreenReaderEnabled = jest.fn(() => Promise.resolve(false));
  mockAccessibilityListeners = {};
  mockAppStateListener = undefined;
  mockNavigationListeners = {};
  mockNavigation = {
    isFocused: () => true,
    addListener: jest.fn((event, listener) => {
      mockNavigationListeners[event] = listener;
      return jest.fn();
    }),
  };
});

afterEach(() => {
  cleanup();
  jest.clearAllTimers();
  jest.useRealTimers();
});

it('keeps one recipe static and autoplays two swipeable recipes without pause controls', async () => {
  const single = render(<HomeFeaturedCarousel recipes={recipes(1)} onOpenRecipe={jest.fn()} />);
  await flushAccessibilityRead();
  expect(single.queryByLabelText('Pause featured recipe rotation')).toBeNull();
  single.unmount();

  mockScrollTo.mockClear();
  const pair = render(<HomeFeaturedCarousel recipes={recipes(2)} onOpenRecipe={jest.fn()} />);
  layoutCarousel(pair);
  await flushAccessibilityRead();
  expect(pair.getByLabelText('Show recipe 1 of 2: Recipe 0')).toBeOnTheScreen();
  expect(pair.getByLabelText('Show recipe 2 of 2: Recipe 1')).toBeOnTheScreen();
  expect(pair.queryByLabelText('Pause featured recipe rotation')).toBeNull();
  expect(pair.queryByLabelText('Resume featured recipe rotation')).toBeNull();
  mockScrollTo.mockClear();
  await act(async () => { jest.advanceTimersByTime(6499); });
  expect(mockScrollTo).not.toHaveBeenCalled();
  await act(async () => { jest.advanceTimersByTime(1); });
  expect(mockScrollTo).toHaveBeenLastCalledWith({ x: 360, y: 0, animated: true });
  expect(pair.UNSAFE_getAllByType('Text').filter((node) => node.props.children === "TODAY'S PICK").length).toBeGreaterThan(1);
  expect(pair.getByLabelText("Today's Pick. Recipe 1. 15 min \u00b7 Easy. Open Recipe Details.")).toBeOnTheScreen();
  const heroImages = pair.UNSAFE_getAllByType('RecipeImage').filter((image) => image.props.testID === 'home-featured-image');
  expect(heroImages).toHaveLength(3);
  expect(heroImages.every((image) => image.props.resizeMode === 'cover' && image.props.pointerEvents === 'none')).toBe(true);
  const hero = pair.getAllByTestId('home-featured-hero')[0];
  expect(hero.props.accessibilityRole).toBe('button');
  const heroChildren = React.Children.toArray(hero.props.children);
  expect(heroChildren[0].props.testID).toBe('home-featured-image');
  expect(heroChildren[0].props.pointerEvents).toBe('none');
  expect(heroChildren[1].type).toBe('LinearGradient');
  expect(heroChildren[1].props.pointerEvents).toBe('none');
  expect(heroChildren[2].props.testID).toBe('home-featured-eyebrow');
  expect(heroChildren[2].props.pointerEvents).toBe('none');
  expect(heroChildren[3].props.pointerEvents).toBe('none');
  expect(React.Children.toArray(heroChildren[3].props.children).map((child) => child.props.testID)).toEqual([
    'home-featured-title', 'home-featured-meta',
  ]);
});

it('autoplays after 6.5 seconds and restarts the interval after a completed swipe', async () => {
  const view = render(<HomeFeaturedCarousel recipes={recipes(3)} onOpenRecipe={jest.fn()} />);
  layoutCarousel(view);
  await flushAccessibilityRead();
  mockScrollTo.mockClear();

  await act(async () => { jest.advanceTimersByTime(6499); });
  expect(mockScrollTo).not.toHaveBeenCalled();
  await act(async () => { jest.advanceTimersByTime(1); });
  expect(mockScrollTo).toHaveBeenLastCalledWith({ x: 360, y: 0, animated: true });

  fireEvent(view.getByTestId('home-featured-pages'), 'scrollBeginDrag');
  mockScrollTo.mockClear();
  await act(async () => { jest.advanceTimersByTime(13000); });
  expect(mockScrollTo).not.toHaveBeenCalled();

  fireEvent(view.getByTestId('home-featured-pages'), 'scrollEndDrag');
  fireEvent(view.getByTestId('home-featured-pages'), 'momentumScrollEnd', {
    nativeEvent: { contentOffset: { x: 720, y: 0 } },
  });
  await act(async () => { jest.advanceTimersByTime(6499); });
  expect(mockScrollTo).not.toHaveBeenCalled();
  await act(async () => { jest.advanceTimersByTime(1); });
  expect(mockScrollTo).toHaveBeenLastCalledWith({ x: 1080, y: 0, animated: true });
});

it('keeps the hero metadata visible without intercepting Recipe Details navigation', async () => {
  const onOpenRecipe = jest.fn();
  const view = render(<HomeFeaturedCarousel recipes={recipes(3)} onOpenRecipe={onOpenRecipe} />);
  layoutCarousel(view);
  await flushAccessibilityRead();

  const recipeAction = view.getByLabelText("Today's Pick. Recipe 0. 15 min \u00b7 Easy. Open Recipe Details.");
  const hero = within(view.getAllByTestId('home-featured-hero')[0]);
  expect(hero.getByLabelText("Today's Pick. Recipe 0. 15 min \u00b7 Easy. Open Recipe Details.")).toBeOnTheScreen();
  expect(renderedText(hero, "TODAY'S PICK")).toBe(true);
  expect(renderedText(hero, 'Recipe Details')).toBe(false);
  expect(view.queryByLabelText(/featured recipe rotation/)).toBeNull();
  expect(onOpenRecipe).not.toHaveBeenCalled();

  fireEvent.press(recipeAction);
  expect(onOpenRecipe).toHaveBeenCalledWith(expect.objectContaining({ id: 'recipe-0' }));
});

it('fills the same hero bounds for landscape, square, and portrait sources', async () => {
  const imageShapes = [
    ['landscape', 'https://images.example/landscape.jpg'],
    ['square', 'https://images.example/square.jpg'],
    ['portrait', 'https://images.example/portrait.jpg'],
  ];
  const slides = imageShapes.map(([title, imageUrl], index) => ({
    ...recipes(1)[0], id: `shape-${index}`, title, imageUrl,
  }));
  const view = render(<HomeFeaturedCarousel recipes={slides} onOpenRecipe={jest.fn()} />);
  layoutCarousel(view);
  await flushAccessibilityRead();

  expect(view.getAllByTestId('home-featured-hero')).toHaveLength(3);
  slides.forEach((recipe, index) => {
    const hero = view.getAllByTestId('home-featured-hero')[index];
    expect(within(hero).getByLabelText(
      `Today's Pick. ${recipe.title}. 15 min · Easy. Open Recipe Details.`
    )).toBeOnTheScreen();
    const heroImage = within(hero).UNSAFE_getAllByType('RecipeImage').find((image) => image.props.testID === 'home-featured-image');
    expect(heroImage.props.source).toBe(recipe.imageUrl);
    expect(heroImage.props.resizeMode).toBe('cover');
    expect(heroImage.props.style).toEqual(expect.objectContaining({
      position: 'absolute', left: 0, right: 0, top: 0, bottom: 0,
      width: '100%', height: '100%',
    }));
    expect(renderedText(within(hero), recipe.title)).toBe(true);
    expect(renderedText(within(hero), '15 min · Easy')).toBe(true);
  });
});

it('keeps the full-bleed hero on the existing fallback after a photo load failure', () => {
  const view = render(
    <RecipeImageWithFallback testID="failed-recipe-image" source="https://images.example/broken.jpg" />
  );
  const image = view.getByTestId('failed-recipe-image');
  expect(image.props.source).toEqual({ uri: 'https://images.example/broken.jpg' });
  fireEvent(image, 'error');
  expect(view.getByTestId('failed-recipe-image').props.source).toBe('leaf-placeholder');
});

it('routes taps to the displayed real slide after swipe, autoplay, and seamless loop', async () => {
  const onOpenRecipe = jest.fn();
  const view = render(<HomeFeaturedCarousel recipes={recipes(3)} onOpenRecipe={onOpenRecipe} />);
  layoutCarousel(view);
  await flushAccessibilityRead();

  fireEvent.press(view.getByLabelText("Today's Pick. Recipe 0. 15 min · Easy. Open Recipe Details."));
  expect(onOpenRecipe).toHaveBeenLastCalledWith(expect.objectContaining({ id: 'recipe-0' }));
  onOpenRecipe.mockClear();

  fireEvent(view.getByTestId('home-featured-pages'), 'scrollBeginDrag');
  fireEvent(view.getByTestId('home-featured-pages'), 'scrollEndDrag');
  fireEvent(view.getByTestId('home-featured-pages'), 'momentumScrollEnd', {
    nativeEvent: { contentOffset: { x: 360, y: 0 } },
  });
  expect(onOpenRecipe).not.toHaveBeenCalled();
  const afterSwipe = view.getByLabelText("Today's Pick. Recipe 1. 15 min · Easy. Open Recipe Details.");
  fireEvent.press(afterSwipe);
  expect(onOpenRecipe).toHaveBeenLastCalledWith(expect.objectContaining({ id: 'recipe-1' }));
  onOpenRecipe.mockClear();

  await act(async () => { jest.advanceTimersByTime(6500); });
  const afterAutoplay = view.getByLabelText("Today's Pick. Recipe 2. 15 min · Easy. Open Recipe Details.");
  fireEvent.press(afterAutoplay);
  expect(onOpenRecipe).toHaveBeenLastCalledWith(expect.objectContaining({ id: 'recipe-2' }));
  onOpenRecipe.mockClear();

  fireEvent.press(view.getByLabelText('Show recipe 3 of 3: Recipe 2'));
  fireEvent(view.getByTestId('home-featured-pages'), 'momentumScrollEnd', {
    nativeEvent: { contentOffset: { x: 1080, y: 0 } },
  });
  const afterLoop = view.getByLabelText("Today's Pick. Recipe 0. 15 min · Easy. Open Recipe Details.");
  fireEvent.press(afterLoop);
  expect(onOpenRecipe).toHaveBeenLastCalledWith(expect.objectContaining({ id: 'recipe-0' }));
});

it('renders each real slide title, time, and difficulty and handles missing metadata honestly', async () => {
  const slides = [
    { ...recipes(1)[0], title: 'Quick rice', cookTimeMinutes: 15, difficulty: 'easy' },
    { ...recipes(1)[0], id: 'recipe-1', title: 'Slow stew', cookTimeMinutes: 95, difficulty: 'hard' },
    { ...recipes(1)[0], id: 'recipe-2', title: 'Simple soup', cookTimeMinutes: 42, difficulty: 'medium' },
    { ...recipes(1)[0], id: 'recipe-3', title: 'Metadata pending', cookTimeMinutes: null, difficulty: null },
  ];
  const view = render(<HomeFeaturedCarousel recipes={slides} onOpenRecipe={jest.fn()} />);
  layoutCarousel(view);
  await flushAccessibilityRead();

  const expectedMetadata = [
    ['Quick rice', '15 min · Easy'],
    ['Slow stew', '1 hr 35 min · Hard'],
    ['Simple soup', '42 min · Medium'],
    ['Metadata pending', 'Time unavailable · Difficulty unavailable'],
  ];
  const renderedHeroes = view.getAllByTestId('home-featured-hero');
  expect(renderedHeroes).toHaveLength(slides.length);
  expectedMetadata.forEach(([title, metadata], index) => {
    const hero = within(renderedHeroes[index]);
    expect(renderedText(hero, title)).toBe(true);
    expect(renderedText(hero, metadata)).toBe(true);
  });
  const titlesIncludingSentinel = view.UNSAFE_getAllByType('Text').filter((node) => node.props.testID === 'home-featured-title');
  expect(titlesIncludingSentinel).toHaveLength(slides.length + 1);
  expect(titlesIncludingSentinel.some((node) => node.props.children === 'Quick rice')).toBe(true);
});

it('loops from the last slide to the sentinel and snaps directly to the first slide', async () => {
  const view = render(<HomeFeaturedCarousel recipes={recipes(3)} onOpenRecipe={jest.fn()} />);
  layoutCarousel(view);
  await flushAccessibilityRead();
  fireEvent.press(view.getByLabelText('Show recipe 3 of 3: Recipe 2'));
  fireEvent(view.getByTestId('home-featured-pages'), 'momentumScrollEnd', {
    nativeEvent: { contentOffset: { x: 720, y: 0 } },
  });
  mockScrollTo.mockClear();

  await act(async () => { jest.advanceTimersByTime(6500); });
  expect(mockScrollTo).toHaveBeenLastCalledWith({ x: 1080, y: 0, animated: true });
  fireEvent(view.getByTestId('home-featured-pages'), 'momentumScrollEnd', {
    nativeEvent: { contentOffset: { x: 1080, y: 0 } },
  });
  expect(mockScrollTo).toHaveBeenLastCalledWith({ x: 0, y: 0, animated: false });
});

it.each([
  ['Reduce Motion', () => { mockIsReduceMotionEnabled = jest.fn(() => Promise.resolve(true)); }],
  ['screen reader', () => { mockIsScreenReaderEnabled = jest.fn(() => Promise.resolve(true)); }],
])('does not autoplay when %s is active', async (_preference, enablePreference) => {
  enablePreference();
  const view = render(<HomeFeaturedCarousel recipes={recipes(3)} onOpenRecipe={jest.fn()} />);
  layoutCarousel(view);
  await flushAccessibilityRead();
  expect(view.queryByLabelText(/featured recipe rotation/)).toBeNull();
  await act(async () => { jest.advanceTimersByTime(13000); });
  expect(mockScrollTo).not.toHaveBeenCalledWith(expect.objectContaining({ animated: true }));
});

it('keeps a newer accessibility event when the initial preference read resolves late', async () => {
  let resolveReduceMotion;
  mockIsReduceMotionEnabled = jest.fn(() => new Promise((resolve) => { resolveReduceMotion = resolve; }));
  const view = render(<HomeFeaturedCarousel recipes={recipes(3)} onOpenRecipe={jest.fn()} />);
  layoutCarousel(view);
  act(() => mockAccessibilityListeners.reduceMotionChanged(true));
  await act(async () => {
    resolveReduceMotion(false);
    await Promise.resolve();
    await Promise.resolve();
  });
  expect(view.queryByLabelText(/featured recipe rotation/)).toBeNull();
  mockScrollTo.mockClear();
  await act(async () => { jest.advanceTimersByTime(13000); });
  expect(mockScrollTo).not.toHaveBeenCalledWith(expect.objectContaining({ animated: true }));
});

it('clears autoplay on backgrounding, invisibility, and unmount', async () => {
  let setVisible;
  const registerVisibilityHandler = jest.fn((handler) => { setVisible = handler; });
  const view = render(
    <HomeFeaturedCarousel recipes={recipes(3)} onOpenRecipe={jest.fn()} registerVisibilityHandler={registerVisibilityHandler} />
  );
  layoutCarousel(view);
  await flushAccessibilityRead();
  mockScrollTo.mockClear();

  act(() => mockAppStateListener('background'));
  expect(view.queryByLabelText(/featured recipe rotation/)).toBeNull();
  await act(async () => { jest.advanceTimersByTime(6500); });
  expect(mockScrollTo).not.toHaveBeenCalled();

  act(() => mockAppStateListener('active'));
  act(() => setVisible(false));
  await act(async () => { jest.advanceTimersByTime(6500); });
  expect(mockScrollTo).not.toHaveBeenCalled();

  view.unmount();
  expect(registerVisibilityHandler).toHaveBeenLastCalledWith(null);
});

it('clears the pending timeout on navigation blur and unmount', async () => {
  const props = { recipes: recipes(3), onOpenRecipe: jest.fn(), navigation: mockNavigation };
  const view = render(<HomeFeaturedCarousel {...props} />);
  layoutCarousel(view);
  await flushAccessibilityRead();
  mockScrollTo.mockClear();

  act(() => mockNavigationListeners.blur());
  await act(async () => { jest.advanceTimersByTime(6500); });
  expect(mockScrollTo).not.toHaveBeenCalled();

  act(() => mockNavigationListeners.focus());
  view.unmount();
  await act(async () => { jest.advanceTimersByTime(6500); });
  expect(mockScrollTo).not.toHaveBeenCalledWith(expect.objectContaining({ animated: true }));
});
