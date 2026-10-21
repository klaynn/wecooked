// GUEST-BROWSE1 source guards. Jest renders nothing here; these pin the
// read-only boundary so a later change cannot quietly turn guest browsing into
// a way to act without an account.

const fs = require('fs');
const path = require('path');

const SRC = path.join(__dirname, '../src');
const read = (rel) => fs.readFileSync(path.join(SRC, rel), 'utf8').replace(/\r\n/g, '\n');
const stripComments = (src) => src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/.*$/gm, '$1');

const GUEST_FILES = {
  service: 'api/publicCatalogService.js',
  context: 'context/GuestContext.js',
  tabs: 'navigation/GuestTabs.js',
  ui: 'screens/guest/guestUi.js',
  home: 'screens/guest/GuestHomeScreen.js',
  recipes: 'screens/guest/GuestRecipesScreen.js',
  detail: 'screens/guest/GuestRecipeDetailScreen.js',
  swaps: 'screens/guest/GuestSwapsScreen.js',
};
const code = Object.fromEntries(Object.entries(GUEST_FILES).map(([k, rel]) => [k, stripComments(read(rel))]));
const screens = ['ui', 'home', 'recipes', 'detail', 'swaps', 'tabs'];

const SIGNED_IN_MODULES = [
  'authService', 'tokenStore', 'favoriteService', 'collectionService', 'shoppingListService',
  'mealPlanService', 'cookHistoryService', 'reviewService', 'communityService', 'assistantService',
  'assistantHistoryService', 'notificationService', 'profileService', 'pushInstallationService',
  'ingredientService', 'substitutionService', 'recipeService',
];

describe('guest files cannot reach signed-in capabilities', () => {
  it.each(Object.keys(GUEST_FILES))('%s imports no signed-in service, token store or storage', (name) => {
    for (const mod of SIGNED_IN_MODULES) {
      expect(code[name]).not.toMatch(new RegExp(`['"/]${mod}['"]`));
    }
    expect(code[name]).not.toMatch(/AsyncStorage|SecureStore|expo-secure-store/);
    expect(code[name]).not.toMatch(/\bfetch\(/);
  });

  it.each(screens)('%s never reads a session or token', (name) => {
    expect(code[name]).not.toMatch(/\buseAuth\b|getAccessToken|accessToken|refreshToken|isLoggedIn/);
  });

  it('the service uses only GET and always opts out of auth', () => {
    expect(code.service).not.toMatch(/api\.(post|patch|del|request)\b|method:\s*'(POST|PATCH|PUT|DELETE)'/);
    const calls = [...code.service.matchAll(/api\.get\(/g)];
    const anonymous = [...code.service.matchAll(/auth:\s*false/g)];
    expect(calls.length).toBeGreaterThan(0);
    expect(anonymous).toHaveLength(calls.length);
  });

  it('the guest context keeps state in memory only and never marks a session', () => {
    expect(code.context).not.toMatch(/AsyncStorage|SecureStore|saveJSON|loadJSON|storage/i);
    expect(code.context).not.toMatch(/setIsLoggedIn|signIn|markLoggedIn|login\(/);
    expect(code.context).toMatch(/browsing && !isLoggedIn/);
    expect(code.context).toMatch(/if \(isLoggedIn\) setBrowsing\(false\)/);
  });
});

describe('the guest surface is overview-only', () => {
  it('has exactly three tabs: Home, Recipes, Swaps', () => {
    const names = [...code.tabs.matchAll(/<Tab\.Screen name="([^"]+)"/g)].map((m) => m[1]);
    expect(names).toEqual(['GuestHome', 'GuestRecipes', 'GuestSwaps']);
  });

  it('every locked action opens the gate sheet instead of acting', () => {
    for (const action of ['save', 'plan', 'shop', 'cook']) {
      expect(code.detail).toMatch(new RegExp(`setGate\\('${action}'\\)`));
    }
    expect(code.detail).not.toMatch(/navigation\.navigate\('(CookMode|MealPlan|List|Saved)'/);
    expect(code.ui).toMatch(/leaveGuestTo\('Register'\)/);
    expect(code.ui).toMatch(/leaveGuestTo\('Login'\)/);
  });

  it('offers no review, post, upload or edit control', () => {
    for (const name of screens) {
      expect(code[name]).not.toMatch(/Share|Post a|Upload|Edit profile|Add to list|Write a review/);
    }
  });

  it('the swaps list never renders a ratio', () => {
    expect(code.swaps).not.toMatch(/ratio|sourceAmount|substituteAmount/);
  });
});

describe('navigation wiring', () => {
  const root = read('navigation/RootNavigator.js');

  it('mounts the guest stack only while signed out', () => {
    expect(root).toMatch(/\{isLoggedIn \? \(/);
    expect(root).toMatch(/\) : isGuestBrowsing \? \(/);
    const authed = root.indexOf('{isLoggedIn ? (');
    const guest = root.indexOf(') : isGuestBrowsing ? (');
    const signedOut = root.indexOf('--- unauthenticated stack ---');
    expect(authed).toBeLessThan(guest);
    expect(guest).toBeLessThan(signedOut);
  });

  it('registers only guest screens inside the guest branch', () => {
    const branch = root.slice(root.indexOf(') : isGuestBrowsing ? ('), root.indexOf('--- unauthenticated stack ---'));
    const names = [...branch.matchAll(/<Stack\.Screen\s+name="([^"]+)"/g)].map((m) => m[1]);
    expect(names).toEqual(['GuestTabs', 'GuestRecipeDetail', 'GuestSwapsFor']);
  });

  it('GuestProvider sits inside AuthProvider so it can see the session', () => {
    const app = fs.readFileSync(path.join(__dirname, '../App.js'), 'utf8');
    expect(app.indexOf('<AuthProvider>')).toBeLessThan(app.indexOf('<GuestProvider>'));
    expect(app.indexOf('</GuestProvider>')).toBeLessThan(app.indexOf('</AuthProvider>'));
  });
});

describe('entry points', () => {
  it('Landing and Login only enter read-only guest browsing', () => {
    for (const rel of ['screens/LandingScreen.js', 'screens/LoginScreen.js']) {
      const src = stripComments(read(rel));
      expect(src).toMatch(/enterGuestBrowsing/);
      expect(src).not.toMatch(/setIsGuest|isGuest\b|continueAsGuest/);
    }
  });

  it('Register offers no guest path', () => {
    expect(stripComments(read('screens/RegisterScreen.js'))).not.toMatch(/guest/i);
  });
});
