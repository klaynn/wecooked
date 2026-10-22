jest.mock('react-native', () => {
  const React = require('react');
  const host = (name) => React.forwardRef(({ children, ...props }, ref) =>
    React.createElement(name, { ...props, ref }, children));
  return {
    ActivityIndicator: host('ActivityIndicator'),
    Image: host('Image'),
    Pressable: host('Pressable'),
    RefreshControl: host('RefreshControl'),
    ScrollView: host('ScrollView'),
    StyleSheet: {
      create: (styles) => styles,
      flatten: (style) => Array.isArray(style) ? Object.assign({}, ...style.filter(Boolean)) : style || {},
    },
    Text: host('Text'),
    TextInput: host('TextInput'),
    View: host('View'),
  };
});

jest.mock('@expo/vector-icons', () => ({ Ionicons: 'Ionicons' }));
jest.mock('react-native-safe-area-context', () => ({ useSafeAreaInsets: () => ({ top: 0, bottom: 0 }) }));
jest.mock('../src/theme/ThemeContext', () => ({
  useTheme: () => ({
    colors: {
      cream: '#fff', creamDeep: '#eee', paper: '#fff', ink: '#111', inkSoft: '#333',
      inkFaint: '#666', hairline: '#ccc', onAccent: '#fff', sagePale: '#efe',
      sageDeep: '#353', error: '#900',
    },
    shadow: { soft: {} },
  }),
}));

let mockAuth = { user: { id: 'user-a', name: 'User A' } };
jest.mock('../src/context/AuthContext', () => ({ useAuth: () => mockAuth }));
jest.mock('../src/components/TopBar', () => 'TopBar');
jest.mock('../src/components/RecipeImage', () => 'RecipeImage');
jest.mock('../src/components/ReportReasonModal', () => ({ __esModule: true, default: () => null }));
jest.mock('../src/api/recipeService', () => ({ listRecipes: jest.fn() }));
jest.mock('../src/api/communityService', () => ({
  createCommunityComment: jest.fn(),
  createCommunityPost: jest.fn(),
  deleteCommunityComment: jest.fn(),
  deleteCommunityPost: jest.fn(),
  reportCommunityComment: jest.fn(),
  reportCommunityPost: jest.fn(),
  listCommunityComments: jest.fn(),
  listFollowingCommunityPosts: jest.fn(),
  listForYouCommunityPosts: jest.fn(),
  listSavedCommunityPosts: jest.fn(),
  listCommunityPosts: jest.fn(),
  listTrendingCommunityPosts: jest.fn(),
  setCommunityAuthorFollowed: jest.fn(),
  setCommunityPostBookmarked: jest.fn(),
  setCommunityPostLiked: jest.fn(),
  getCommunityPost: jest.fn(),
}));
jest.mock('../src/api/communityErrors', () => ({
  getCommunityErrorMessage: (error) => error?.message || 'Community request failed.',
}));
jest.mock('../src/utils/communityTime', () => ({ formatCommunityTime: () => 'now' }));
jest.mock('../src/utils/alert', () => ({ notify: jest.fn() }));

const React = require('react');
const { cleanup, render, waitFor } = require('@testing-library/react-native');
const { listRecipes } = require('../src/api/recipeService');
const communityService = require('../src/api/communityService');
const CommunityScreen = require('../src/screens/CommunityScreen').default;

function post(id, overrides = {}) {
  return {
    id,
    caption: `Post ${id}`,
    createdAt: '2026-10-01T00:00:00.000Z',
    author: { id: 'user-a', name: 'User A', avatarUrl: null },
    recipeAttachment: null,
    likeCount: 0,
    likedByCurrentUser: false,
    commentCount: 0,
    isOwner: true,
    isFollowingAuthor: false,
    bookmarkedByCurrentUser: false,
    ...overrides,
  };
}

const feed = (posts) => ({ posts, pagination: { page: 1, limit: 20, total: posts.length, totalPages: 1 } });
const empty = { posts: [], pagination: { page: 1, limit: 20, total: 0, totalPages: 0 } };
const captions = (view) => view.getAllByText(/^Post /).map((node) => node.props.children);

beforeEach(() => {
  jest.resetAllMocks();
  mockAuth = { user: { id: 'user-a', name: 'User A' } };
  listRecipes.mockResolvedValue({ recipes: [], pagination: { page: 1, totalPages: 1 } });
  communityService.listCommunityPosts.mockResolvedValue(feed([post('p1'), post('p2')]));
  communityService.listFollowingCommunityPosts.mockResolvedValue(empty);
  communityService.listTrendingCommunityPosts.mockResolvedValue({ ...empty, nextCursor: null });
  communityService.listForYouCommunityPosts.mockResolvedValue({ ...empty, nextCursor: null });
  communityService.listSavedCommunityPosts.mockResolvedValue(empty);
});

afterEach(() => cleanup());

it('opens a notification-linked post at the top of the feed once and consumes the route param', async () => {
  communityService.getCommunityPost.mockResolvedValue(post('linked'));
  const navigation = { navigate: jest.fn(), setParams: jest.fn() };
  const view = render(<CommunityScreen navigation={navigation} route={{ params: { postId: 'linked' } }} />);

  await view.findByText('Post linked');
  expect(captions(view)).toEqual(['Post linked', 'Post p1', 'Post p2']);
  expect(communityService.getCommunityPost).toHaveBeenCalledTimes(1);
  expect(communityService.getCommunityPost).toHaveBeenCalledWith('linked');
  expect(navigation.setParams).toHaveBeenCalledWith({ postId: undefined });
});

it('moves a linked post that is already in the feed to the top without duplicating it', async () => {
  communityService.getCommunityPost.mockResolvedValue(post('p2', { likeCount: 5 }));
  const view = render(
    <CommunityScreen navigation={{ navigate: jest.fn(), setParams: jest.fn() }} route={{ params: { postId: 'p2' } }} />
  );

  await waitFor(() => expect(captions(view)).toEqual(['Post p2', 'Post p1']));
});

it('explains a missing linked post instead of failing silently', async () => {
  communityService.getCommunityPost.mockRejectedValue(new Error('This post is no longer available.'));
  const navigation = { navigate: jest.fn(), setParams: jest.fn() };
  const view = render(<CommunityScreen navigation={navigation} route={{ params: { postId: 'gone' } }} />);

  await view.findByText('This post is no longer available.');
  expect(captions(view)).toEqual(['Post p1', 'Post p2']);
  expect(navigation.setParams).toHaveBeenCalledWith({ postId: undefined });
});

it('never fetches a post when there is no linked postId', async () => {
  const withParams = render(
    <CommunityScreen navigation={{ navigate: jest.fn(), setParams: jest.fn() }} route={{ params: {} }} />
  );
  await withParams.findByText('Post p1');
  const bare = render(<CommunityScreen navigation={{ navigate: jest.fn() }} />);
  await bare.findAllByText('Post p1');

  expect(communityService.getCommunityPost).not.toHaveBeenCalled();
});
