// RecipeDetail final-frontend port — static source validation.
//
// This slice ports the teammate RecipeDetail *visual shell* (hero, rating/
// review summary, rate-this-recipe, metadata, ingredients, nutrition,
// actions, CTA) onto our real Recipe API + Favorites + Shopping List +
// CookMode + IngredientStudio wiring, with ONE approved product extension
// (the M3 category/region + dietary badge row). The mobile workspace has no
// RN renderer (see jest.config.js / [[wecooked-frontend-reconciliation]]),
// so the invariants below are encoded as source assertions against
// `apps/mobile/src/screens/RecipeDetailScreen.js`.
//
// "Forbidden" checks run against a comment-stripped copy so a phrase that
// only appears in an explanatory comment does not trip them; "must contain"
// checks run against the raw source. Checks scoped to the real API path
// (`ApiRecipeDetailContainer` / `ApiRecipeDetail`) are sliced out of the
// full file so an unrelated helper cannot satisfy a component assertion.

const fs = require('fs');
const path = require('path');

const SRC = path.join(__dirname, '../src');
const read = (rel) => fs.readFileSync(path.join(SRC, rel), 'utf8');

function stripComments(src) {
  return src
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/(^|[^:])\/\/.*$/gm, '$1');
}

const raw = read('screens/RecipeDetailScreen.js');
const code = stripComments(raw);

// The real-API render path only: from the container through the end of
// ApiRecipeDetail, stopping before RecipeDetailNotice.
const apiStart = code.indexOf('function ApiRecipeDetailContainer');
const apiEnd = code.indexOf('function RecipeDetailNotice');
if (apiStart === -1 || apiEnd === -1 || apiEnd <= apiStart) {
  throw new Error('recipeDetailStaticAudit: could not locate the ApiRecipeDetail* source slice');
}
const apiCode = code.slice(apiStart, apiEnd);

describe('RecipeDetail (API mode) keeps our real recipe data architecture', () => {
  it('fetches the real recipe from the REST service, never a mock', () => {
    expect(raw).toMatch(/import \{ getRecipe, getRecipeTimeEstimate, parseRecipeNutrition \} from '\.\.\/api\/recipeService'/);
    expect(apiCode).toMatch(/await getRecipe\(recipeId\)/);
    expect(apiCode).not.toMatch(/data\/mockData/);
    expect(apiCode).not.toMatch(/\bmockData\b/);
    expect(apiCode).not.toMatch(/\bingredientSwaps\b/);
    expect(code).not.toMatch(/data\/mockData|LegacyRecipeDetail|useSavedRecipes|SavedRecipesContext/);
  });

  it('treats recipeId as authoritative and remounts on change', () => {
    expect(code).toMatch(/params\.recipeSource === 'api'/);
    expect(code).toMatch(/key=\{`\$\{sessionKey\}:\$\{params\.recipeId\}`\}/);
    expect(code).toMatch(/recipeId=\{params\.recipeId\}/);
    expect(apiCode).toMatch(/useEffect\(\(\) => \{/);
    expect(apiCode).toMatch(/gen !== genRef\.current/);
  });

  it('preserves loading / error / retry / not-found handling', () => {
    expect(apiCode).toMatch(/ActivityIndicator/);
    expect(apiCode).toMatch(/setNotFound\(true\)/);
    expect(apiCode).toMatch(/classifyRecipeDetailFailure\(err,/);
    expect(apiCode).toMatch(/failure === 'unavailable'/);
    expect(apiCode).toMatch(/onRetry=\{retry\}/);
    expect(apiCode).toMatch(/let cancelled = false;/);
    expect(apiCode).toMatch(/if \(cancelled \|\| gen !== genRef\.current\) return;/);
  });

  it('never renders a Favorites summary as full detail before hydration', () => {
    expect(apiCode).toMatch(/hasRecipeDetailData\(initialRecipe\) \? initialRecipe : null/);
  });

  it('renders recipe photography from the real backend imageUrl only', () => {
    expect(apiCode).toMatch(/<RecipeImage source=\{recipe\.imageUrl\}/);
    expect(apiCode).not.toMatch(/https?:\/\//);
    expect(apiCode).not.toMatch(/unsplash|picsum|pravatar/i);
  });

  it('never reintroduces cuisine or vibe anywhere in the screen', () => {
    expect(code).not.toMatch(/cuisine/i);
    expect(code).not.toMatch(/\bvibe\b/i);
  });
});

describe('RecipeDetail (API mode) final visible structure matches teammate order', () => {
  it('keeps the pinned hero and accessible hero controls', () => {
    expect(raw).toMatch(/ddHero: \{ position: 'relative', height: 280/);
    expect(raw).toMatch(/ddCircleBtn: \{[\s\S]*?width: 44,[\s\S]*?height: 44/);
    expect(apiCode).toMatch(/accessibilityLabel="Share recipe"/);
  });
  it('renders the sections in teammate order, with the approved badge extension after meta', () => {
    const order = [
      'ddHero',
      'ddTitle',
      'ddRatingRow',
      'ddRateRow',
      'ddMetaRow',
      'tagRow', // approved WeCooked extension: category/region + dietary badges
      'ddDescription',
      'ddSectionHeader', // Ingredients eyebrow + stepper
      'ddIngredientRow',
      'ddNutritionCard',
      'ddActionRow', // meal plan
      'ddCtaWrap',
    ];
    const positions = order.map((key) => apiCode.indexOf(`styles.${key}`));
    for (const [i, pos] of positions.entries()) {
      expect(pos).toBeGreaterThan(-1);
      if (i > 0) expect(pos).toBeGreaterThan(positions[i - 1]);
    }
  });

  it('keeps compact, wrapping stats and divider rows without shrinking active targets', () => {
    expect(apiCode).toMatch(/<View key=\{m\.label\} style=\{styles\.ddMetaItem\}>/);
    expect(raw).toMatch(/ddMetaRow: \{[^}]*flexDirection: 'row',[^}]*justifyContent: 'flex-start'/);
    expect(raw).toMatch(/ddMetaRow: \{[^}]*flexWrap: 'wrap'/);
    expect(raw).toMatch(/ddMetaItem: \{[^}]*minWidth: 68/);
    expect(raw).toMatch(/ddMetaValue: \{[\s\S]*?fontFamily: typography\.body\.bold/);
    expect(raw).toMatch(/ddRatingValue: \{ fontFamily: typography\.body\.semibold/);
    expect(apiCode).toMatch(/>\{reviewState\.summary\.averageRating\}</);
    expect(apiCode).toMatch(/>\(\{reviewState\.summary\.ratingCount\} reviews\)</);
    expect(raw).toMatch(/ddRatingRow: \{ flexDirection: 'row', flexWrap: 'wrap'/);
    expect(raw).toMatch(/ddRateRow: \{[\s\S]*?flexWrap: 'wrap'/);
    expect(raw).toMatch(/ddDescription: \{[\s\S]*?marginTop: 16/);
    expect(raw).toMatch(/ddIngredientRow: \{[\s\S]*?paddingVertical: 11[\s\S]*?borderBottomWidth: 1/);
    expect(raw).toMatch(/ddIngredientContent: \{ flex: 1, minWidth: 0 \}/);
    expect(raw).toMatch(/ddIngredientQty: \{[\s\S]*?maxWidth: '35%'[\s\S]*?textAlign: 'right'/);
    expect(raw).toMatch(/ddStarBtn: \{ width: 20, height: 48/);
    expect(raw).toMatch(/ddStepperBtn: \{\s*width: 40,\s*height: 40/);
    expect(raw).toMatch(/ddActionRow: \{[\s\S]*?minHeight: 44/);
    expect(raw).not.toMatch(/ddTitleRow|ddFavoriteTitleButton/);
    expect(apiCode).toMatch(/<FavoriteHeart[\s\S]*?variant="overlay"[\s\S]*?style=\{styles\.ddCircleBtn\}[\s\S]*?hitSlop=\{0\}/);
    expect(apiCode).toMatch(/<Text style=\{styles\.ddEyebrow\}>Ingredients<\/Text>/);
    expect(apiCode).not.toMatch(/<SubstitutionsSheet/);
  });

  it('hero controls are back, favorite, Collections, cart, share — in that order', () => {
    const heroStart = apiCode.indexOf('ddHero');
    const heroEnd = apiCode.indexOf('ddBody');
    const hero = apiCode.slice(heroStart, heroEnd);
    const order = ['chevron-back', 'FavoriteHeart', 'albums-outline', 'share-social-outline'];
    const positions = order.map((token) => hero.indexOf(token));
    for (const [i, pos] of positions.entries()) {
      expect(pos).toBeGreaterThan(-1);
      if (i > 0) expect(pos).toBeGreaterThan(positions[i - 1]);
    }
    expect(hero.match(/<FavoriteHeart\b/g)).toHaveLength(1);
    expect(apiCode.slice(apiCode.indexOf('<Text style={styles.ddTitle}>'), apiCode.indexOf('styles.ddRatingRow'))).not.toMatch(/FavoriteHeart/);
    expect(apiCode.match(/<FavoriteHeart\b/g)).toHaveLength(1);
    const ingredientHeader = apiCode.slice(apiCode.indexOf('styles.ddSectionHeader'), apiCode.indexOf('styles.ddIngredientRow'));
    expect(ingredientHeader).toMatch(/Add ingredients to grocery list/);
    expect(ingredientHeader).toMatch(/cart-outline/);
    expect(ingredientHeader).toMatch(/styles\.ddStepper/);
  });
});

describe('RecipeDetail (API mode) keeps selection and controls in their approved locations', () => {
  it('moves visible spice selection to Gather Ingredients and uses a static plus marker', () => {
    expect(apiCode).not.toMatch(/accessibilityLabel=\{`Spice level/);
    expect(apiCode).toMatch(/<Text style=\{styles\.ddPlus\}>\+<\/Text>/);
    expect(raw).toMatch(/ddPlus: \{[^}]*fontSize:/);
  });

  it('keeps rating and serving controls compact while preserving touch targets', () => {
    expect(raw).toMatch(/ddRateRow: \{[\s\S]*?minHeight: 48,[\s\S]*?paddingHorizontal: spacing\.md/);
    expect(raw).toMatch(/ddRateSurface: \{[\s\S]*?top: 6,[\s\S]*?height: 36,[\s\S]*?borderRadius: radius\.md,[\s\S]*?backgroundColor: colors\.sageLight/);
    expect(apiCode).toMatch(/<View\s+pointerEvents="none"[\s\S]*?style=\{styles\.ddRateSurface\}/);
    expect(raw).toMatch(/ddRateRow: \{[\s\S]*?justifyContent: 'flex-start'/);
    expect(raw).not.toMatch(/ddRateRow: \{[^}]*justifyContent: 'space-(?:between|around)'/);
    expect(raw).toMatch(/ddStarRow: \{[^}]*gap: 4[^}]*marginLeft: 'auto'/);
    expect(raw).not.toMatch(/ddStarRow: \{[^}]*justifyContent: 'space-(?:between|around)'/);
    expect(raw).not.toMatch(/ddStarBtn: \{[^}]*flex: 1/);
    expect(apiCode).toMatch(/\[1, 2, 3, 4, 5\]\.map/);
    expect(apiCode).toMatch(/name=\{n <= myRating \? 'star' : 'star-outline'\}[\s\S]*?size=\{20\}/);
    expect(raw).toMatch(/ddStarBtn: \{ width: 20, height: 48/);
    expect(apiCode).toMatch(/style=\{styles\.ddStarBtn\}\s+hitSlop=\{4\}/);
    expect(raw).toMatch(/ddStepperBtn: \{\s*width: 40,\s*height: 40/);
    expect(apiCode).toMatch(/style=\{styles\.ddStepperBtn\}\s+hitSlop=\{2\}/);
    expect(raw).toMatch(/ddShoppingButton: \{[\s\S]*?height: 40/);
    expect(raw).toMatch(/ddShoppingButton: \{[\s\S]*?borderRadius: radius\.pill/);
    expect(apiCode).toMatch(/style=\{styles\.ddShoppingButton\}\s+hitSlop=\{2\}/);
    expect(raw).toMatch(/ddStepperBtn: \{[\s\S]*?borderRadius: radius\.pill/);
    const util = fs.readFileSync(path.join(__dirname, '../src/utils/recipe.js'), 'utf8');
    expect(raw).toMatch(/formatFriendlyQuantity\(quantity\)/);
    expect(util).toMatch(/export function formatFriendlyQuantity\(value\)/);
    expect(util).toMatch(/const tolerance = 0\.005/);
    expect(util).toMatch(/const supportedDenominators = \[2, 3, 4, 5, 6, 8\]/);
    expect(util).toMatch(/closest\.difference > tolerance/);
  });
});

describe('RecipeDetail (API mode) never fabricates backend-pending data', () => {
  it('rating/review summary is real (M5B): fetched from the Reviews API, never the old fake/local aggregate', () => {
    // The teammate local-blend aggregate (`shown.rating`/`shown.reviews`/
    // `useReviews`) must never come back — M5B replaces it with a real
    // fetch, not a revival of the mock-blended local rating.
    expect(apiCode).not.toMatch(/shown\.rating|shown\.reviews|useReviews/);
    expect(apiCode).not.toMatch(/AsyncStorage/);
    expect(raw).toMatch(
      /import \{ getRecipeReviews, createRecipeReview, updateReview \} from '\.\.\/api\/reviewService'/
    );
    expect(apiCode).toMatch(/await getRecipeReviews\(recipe\.id, \{ limit: 1 \}\)/);
    // Real, confirmed states only — "No ratings yet" is a real zero the
    // backend attested to, never a fabricated non-zero summary.
    expect(apiCode).toMatch(/No ratings yet/);
    expect(apiCode).not.toMatch(/\b5\.0\b/);
  });

  it('the teammate "Cooked" pill (c1c86ed) is real, M5C server-backed, boolean existence only', () => {
    // Real data path: a focused GET status call, never the teammate's mock
    // CookedRecipesContext, never a fabricated per-user fact.
    expect(raw).toMatch(/import \{ getRecipeStatus \} from '\.\.\/api\/cookHistoryService'/);
    expect(apiCode).not.toMatch(/useCookedRecipes|CookedRecipesContext|markCooked/);
    expect(apiCode).toMatch(/await getRecipeStatus\(recipe\.id\)/);

    // Rendered only when the server confirms it — exactly the teammate's
    // `{cooked && <View>...}` guard, never an unconditional/"unavailable"
    // placeholder pill.
    expect(apiCode).toMatch(/const cooked = cookedState\.hasCooked/);
    expect(apiCode).toMatch(/\{cooked && \(/);
    expect(apiCode).toMatch(/>Cooked</);
    expect(apiCode).not.toMatch(/Cook history/);
    expect(apiCode).not.toMatch(/Not cooked yet/);
  });

  it('the Cooked pill refetches status on every screen focus, so returning from CookMode refreshes it', () => {
    expect(raw).toMatch(/import \{ useFocusEffect \} from '@react-navigation\/native'/);
    expect(apiCode).toMatch(/useFocusEffect\(\s*useCallback\(\(\) => \{\s*loadCookedStatus\(\);/);
  });

  it('a failed refresh means UNKNOWN, not false — a previously confirmed hasCooked:true survives a later failed refresh', () => {
    const loadFnMatch = apiCode.match(/const loadCookedStatus = useCallback\(async \(\) => \{([\s\S]*?)\}, \[recipe\.id\]\)/);
    expect(loadFnMatch).toBeTruthy();
    const body = loadFnMatch[1];
    expect(body).toMatch(/catch \{/);
    // The catch block must carry the PREVIOUS hasCooked forward via a
    // functional update — never hardcode `hasCooked: false`, which would
    // erase a prior true.
    expect(body).toMatch(/setCookedState\(\(s\) => \(\{ status: 'error', hasCooked: s\.hasCooked \}\)\)/);
    expect(body).not.toMatch(/setCookedState\(\{ status: 'error', hasCooked: false \}\)/);
  });

  it('the pill derivation is not gated on status === \'ready\', so an error after a success still shows it', () => {
    // Cold load default is still `hasCooked: false` — an error with nothing
    // ever confirmed still renders no pill (see the initial useState below).
    expect(apiCode).toMatch(/useState\(\{ status: 'loading', hasCooked: false \}\)/);
    expect(apiCode).toMatch(/const cooked = cookedState\.hasCooked/);
    expect(apiCode).not.toMatch(/const cooked = cookedState\.status === 'ready'/);
  });

  it('a legitimate successful hasCooked:false response still clears a stale pill (only failure is preserved, not every non-true response)', () => {
    // The success branch always installs the server's own value verbatim —
    // never merged with the previous state — so a real false overwrites a
    // stale true exactly as a real true overwrites a stale false.
    expect(apiCode).toMatch(/setCookedState\(\{ status: 'ready', hasCooked \}\)/);
  });

  it('cannot leak cooked state across a recipe or account change — cookedState is local, unpersisted component state', () => {
    // No AsyncStorage, no module-level cache, no global variable: the only
    // place `hasCooked` lives is this component instance's own useState, so
    // it cannot outlive that instance. A recipe change remounts this whole
    // component via `key={params.recipeId}` (asserted in "treats recipeId as
    // authoritative and remounts on change" above); an account change
    // remounts the entire authenticated stack via RootNavigator's
    // `{isLoggedIn ? (...) : (...)}` swap (see
    // navigationShellStaticAudit.test.js's "auth architecture untouched").
    // Neither boundary leaves this component instance — or its cookedState —
    // alive to leak into the next recipe or the next signed-in user.
    expect(apiCode).toMatch(/const \[cookedState, setCookedState\] = useState\(\{ status: 'loading', hasCooked: false \}\)/);
    expect(apiCode).not.toMatch(/AsyncStorage|loadJSON|saveJSON/);
    expect(code).not.toMatch(/globalThis\.|global\.__|moduleCookedCache|let\s+cachedCooked/);
  });

  it('does not cache cooked ids globally — no CookHistoryContext import, just a screen-local focused fetch', () => {
    // Checked against comment-stripped `code`: the surrounding source has an
    // explanatory comment that names CookHistoryContext by way of explaining
    // why it is deliberately NOT used here — that mention alone must not
    // trip this assertion.
    expect(code).not.toMatch(/CookHistoryContext/);
    expect(code).not.toMatch(/useCookHistory/);
  });

  it('the five-star row submits a real rating (M5B): POST first-time, PATCH thereafter, never a fake success', () => {
    expect(apiCode).toMatch(/Rate this recipe/);
    expect(apiCode).toMatch(/Your rating/);
    expect(apiCode).toMatch(/\[1, 2, 3, 4, 5\]\.map/);
    expect(apiCode).toMatch(/onPress=\{\(\) => submitRating\(n\)\}/);
    expect(apiCode).toMatch(/await createRecipeReview\(recipe\.id, \{ rating: n \}\)/);
    expect(apiCode).toMatch(/await updateReview\(previousReview\.id, \{ rating: n \}\)/);
    // No synthetic review/id is installed while the mutation is in flight.
    expect(apiCode).not.toMatch(/id:\s*null,\s*rating:\s*n/);
    expect(apiCode).toMatch(/getReviewErrorMessage\(err\)/);
    expect(apiCode).not.toMatch(/setRating\(|AsyncStorage/);
  });

  it('serializes the actual direct-rating handler with a synchronous ref while retaining visible pending state', () => {
    expect(apiCode).toMatch(/const ratingMutationBusyRef = useRef\(false\)/);
    const handler = apiCode.slice(
      apiCode.indexOf('const submitRating = async (n) => {'),
      apiCode.indexOf('const ratingSummaryText = (() => {')
    );
    const guard = 'if (ratingMutationBusyRef.current) return;';
    const acquire = 'ratingMutationBusyRef.current = true;';
    const visiblePending = 'setRatingPending(true);';
    const hasSynchronousGuard = (source) => {
      const firstServiceCall = Math.min(
        source.indexOf('await updateReview('),
        source.indexOf('await createRecipeReview(')
      );
      return source.indexOf(guard) >= 0
        && source.indexOf(guard) < source.indexOf(acquire)
        && source.indexOf(acquire) < source.indexOf(visiblePending)
        && source.indexOf(acquire) < firstServiceCall;
    };

    expect(hasSynchronousGuard(handler)).toBe(true);
    expect(handler).toMatch(/finally \{\s*ratingMutationBusyRef\.current = false;\s*if \(reviewMountedRef\.current\) setRatingPending\(false\)/);
    expect(apiCode).toMatch(/const ratingMutationDisabled = ratingPending \|\|/);
    expect(apiCode).toMatch(/accessibilityState=\{\{ selected: n <= myRating, disabled: ratingMutationDisabled, busy: ratingPending \}\}/);

    const stateOnlyMutant = handler.replace(guard, '');
    expect(stateOnlyMutant).toMatch(/if \(ratingPending \|\| reviewState\.status !== 'ready'\) return/);
    expect(hasSynchronousGuard(stateOnlyMutant)).toBe(false);
  });

  it('opens written reviews with exact recipe identity and refreshes review authority on focus', () => {
    expect(apiCode).toMatch(/navigation\.navigate\('RecipeReviews', \{\s*recipeId: recipe\.id,\s*recipeTitle: recipe\.title/);
    expect(apiCode).toMatch(/accessibilityLabel=\{`Read and write reviews for \$\{recipe\.title\}`\}/);
    expect(apiCode).toMatch(/const loadReviewState = useCallback\(async \(\) =>/);
    expect(apiCode).toMatch(/useFocusEffect\(\s*useCallback\(\(\) => \{\s*loadReviewState\(\)/);
    expect(apiCode).toMatch(/setReviewState\(\{ status: 'ready', summary, myReview: currentUserReview \}\)/);
  });

  it('never guesses POST versus PATCH while current-review ownership is unknown', () => {
    expect(apiCode).toMatch(/if \(ratingPending \|\| reviewState\.status !== 'ready'\) return/);
    expect(apiCode).toMatch(/const ratingMutationDisabled = ratingPending \|\| !\(canCreateFirstReview \|\| canUpdateExistingReview\)/);
    expect(apiCode).toMatch(/disabled=\{ratingMutationDisabled\}/);
    expect(apiCode).toMatch(/if \(previousReview && previousReview\.id\)[\s\S]*updateReview\(previousReview\.id[\s\S]*else \{\s*await createRecipeReview/);
    const mutant = apiCode.replace("reviewState.status !== 'ready'", "reviewState.status === 'loading'");
    expect(mutant).not.toMatch(/if \(ratingPending \|\| reviewState\.status !== 'ready'\) return/);
  });

  it('fails first-review creation closed until authoritative cook completion is known true', () => {
    expect(apiCode).toMatch(/const canCreateFirstReview = reviewState\.status === 'ready'[\s\S]*!reviewState\.myReview[\s\S]*cookedState\.status === 'ready'[\s\S]*cookedState\.hasCooked/);
    expect(apiCode).toMatch(/if \(!previousReview && !\(cookedState\.status === 'ready' && cookedState\.hasCooked\)\) return/);
    expect(apiCode).toMatch(/ratingMutationDisabled = ratingPending \|\| !\(canCreateFirstReview \|\| canUpdateExistingReview\)/);
    expect(apiCode).toMatch(/Complete this recipe in WeCooked before rating or reviewing it\./);
    const eligibility = apiCode.match(/const canCreateFirstReview = ([\s\S]*?);/)[0];
    const mutant = eligibility.replace("cookedState.status === 'ready'", "cookedState.status !== 'loading'");
    expect(mutant).not.toMatch(/cookedState\.status === 'ready'[\s\S]*cookedState\.hasCooked/);
  });

  it('allows a known existing review to PATCH regardless of cook status', () => {
    expect(apiCode).toMatch(/const canUpdateExistingReview = reviewState\.status === 'ready' && !!reviewState\.myReview/);
    expect(apiCode).toMatch(/if \(previousReview && previousReview\.id\) \{\s*await updateReview/);
    const existingBranch = apiCode.slice(apiCode.indexOf('if (previousReview && previousReview.id)'), apiCode.indexOf('} else {', apiCode.indexOf('if (previousReview && previousReview.id)')));
    expect(existingBranch).not.toMatch(/cookedState|hasCooked/);
  });

  it('refreshes both review ownership and cook eligibility after backend REVIEW_COOK_REQUIRED', () => {
    expect(apiCode).toMatch(/err\?\.code === 'REVIEW_COOK_REQUIRED'/);
    expect(apiCode).toMatch(/Promise\.all\(\[loadReviewState\(\), loadCookedStatus\(\)\]\)/);
    const conflict = apiCode.slice(apiCode.indexOf("REVIEW_COOK_REQUIRED"));
    expect(conflict).not.toMatch(/createRecipeReview/);
  });

  it('refreshes cook eligibility on focus and uses no verification or proof claim', () => {
    expect(apiCode).toMatch(/useFocusEffect\(\s*useCallback\(\(\) => \{\s*loadCookedStatus\(\)/);
    expect(apiCode).toMatch(/const generation = \+\+cookedGenerationRef\.current/);
    expect(apiCode).toMatch(/generation !== cookedGenerationRef\.current/);
    expect(apiCode).not.toMatch(/Verified cook|Verified reviewer|Proof of cooking|Confirmed real cook/i);
  });

  it('distinguishes confirmed ineligibility from loading or failed cook-status checks', () => {
    expect(apiCode).toMatch(/cookedState\.status === 'ready'[\s\S]*Complete this recipe in WeCooked/);
    expect(apiCode).toMatch(/Checking your WeCooked cooking status/);
    expect(apiCode).toMatch(/couldn’t confirm your WeCooked cooking status/);
  });

  it('never sends a client-computed rating aggregate — averageRating/ratingCount are read-only from the server', () => {
    expect(apiCode).not.toMatch(/averageRating\s*:\s*(?!refreshed|reviewState|summary)/);
    expect(apiCode).not.toMatch(/ratingCount\s*:\s*(?!refreshed|reviewState|summary)/);
  });

  it('Collections is real (M5A): opens the real CollectionPickerSheet, no local/mock state', () => {
    expect(apiCode).toMatch(/name="albums-outline"/);
    expect(apiCode).toMatch(/openCollections = \(\) => setCollectionsOpen\(true\)/);
    expect(raw).toMatch(/import CollectionPickerSheet from '\.\.\/components\/CollectionPickerSheet'/);
    expect(apiCode).toMatch(/<CollectionPickerSheet/);
    expect(apiCode).toMatch(/recipeId=\{recipe\.id\}/);
    expect(apiCode).not.toMatch(/AsyncStorage/);
    expect(apiCode).not.toMatch(/useSavedCollections|mockCollections/);
  });

  it('Collections is NOT repurposed to open Saved/CollectionDetail — it opens an in-place picker', () => {
    // Saved's teammate-authoritative entry point is the Dashboard header
    // bookmark (see dashboardStaticAudit.test.js), not this icon — the
    // teammate's own albums-outline control opens an in-place add-to-collection
    // sheet (CollectionPickerSheet), never a navigation to a Saved/collections
    // screen. Confirmed by reading `c1c86ed`.
    expect(apiCode).not.toMatch(/openCollections[\s\S]{0,80}navigate\(\s*['"`](Saved|CollectionDetail)/);
    expect(apiCode).not.toMatch(/onPress=\{openCollections\}[\s\S]{0,200}navigate\(\s*['"`](Saved|CollectionDetail)/);
    expect(apiCode).not.toMatch(/CollectionDetail/);
  });

  it('Nutrition Info distinguishes sourced per-serving values from the approved calculated total view', () => {
    expect(apiCode).toMatch(/Nutrition Info/);
    expect(code).toMatch(/isn't available for this recipe yet/);
    expect(raw).toMatch(/\['caloriesKcal', 'Calories', 'kcal'\]/);
    expect(raw).toMatch(/\['proteinGrams', 'Protein', 'g'\]/);
    expect(raw).toMatch(/\['carbohydrateGrams', 'Carbohydrate', 'g'\]/);
    expect(raw).toMatch(/\['fatGrams', 'Fat', 'g'\]/);
    expect(raw).toMatch(/\['sugarGrams', 'Sugar', 'g'\]/);
    expect(raw).toMatch(/\['fiberGrams', 'Fiber', 'g'\]/);
    expect(code).toMatch(/parseRecipeNutrition\(recipe\.nutrition\)/);
    expect(code).toMatch(/nutrition\[field\] \* multiplier/);
    expect(apiCode).toMatch(/recipeNutritionPresentation\(recipe, selectedIngredients, spiceLevel, servings, nutritionView\)/);
    expect(apiCode).toMatch(/accessibilityLabel=\{`Nutrition information,/);
    expect(apiCode).toMatch(/accessibilityState=\{\{ expanded: nutritionOpen \}\}/);
    const nutritionCard = apiCode.slice(apiCode.indexOf('style={styles.ddNutritionCard}'), apiCode.indexOf('style={styles.ddActionRow}'));
    expect(nutritionCard).toMatch(/Per Serving/);
    expect(nutritionCard).toMatch(/Total Recipe/);
    expect(nutritionCard).toMatch(/accessibilityRole="radio"/);
    expect(nutritionCard).not.toMatch(/scaleQuantity|estimateNutrition|estimateMacros/);
    expect(code).toMatch(/selectedIngredients !== recipe\.ingredients \|\| spiceLevel !== defaultSpice/);
    expect(code).toMatch(/values\[index\]\.toFixed\(1\)/);
    expect(code).toMatch(/Number\.MAX_SAFE_INTEGER/);
  });
});

describe('RecipeDetail (API mode) keeps cooking instructions in Cook Mode', () => {
  it('omits the Detail instruction section while retaining the full Cook Mode handoff', () => {
    expect(apiCode).not.toMatch(/ddInstructionsSection|instructionSteps|No instructions listed\./);
    expect(apiCode).not.toMatch(/<Text style=\{styles\.ddEyebrow\}>Instructions<\/Text>/);
    expect(apiCode).toMatch(/navigation\.navigate\('CookMode',\s*\{[\s\S]*?recipe,/);
  });

  it('places the catalog card immediately after Nutrition without row controls or local swaps', () => {
    const nutrition = apiCode.indexOf('style={styles.ddNutritionCard}');
    const swaps = apiCode.indexOf('accessibilityLabel="Find swaps in Ingredient Studio"');
    const mealPlan = apiCode.indexOf('accessibilityLabel="Add to meal plan"');
    expect(nutrition).toBeGreaterThan(-1);
    expect(swaps).toBeGreaterThan(nutrition);
    expect(mealPlan).toBeLessThan(swaps);
    expect(apiCode.indexOf('style={styles.ddActionRow}', nutrition)).toBeLessThan(swaps);
    expect(apiCode.slice(nutrition, swaps).match(/style=\{styles\.ddActionRow\}/g)).toHaveLength(2);
    expect(apiCode).toMatch(/Need a substitute\? Find swaps/);
    expect(apiCode).not.toMatch(/Find substitutes for|ddSubstituteBtn|SubstitutionsSheet|swapIngredient|substitutesCacheRef|ingredientSwaps|molecularSwap/);
  });

  it('ingredient rows use separate left (identity) / right (scaled qty+unit) presentation', () => {
    expect(code).toMatch(/function ingredientDisplayRow\(entry, opts\)/);
    expect(apiCode).toMatch(/\.map\(\(entry\) => ingredientDisplayRow\(entry,/);
    expect(apiCode).toMatch(/row\.qtyText/);
    expect(apiCode).toMatch(/row\.name/);
    // still merged for CookMode, via the untouched shared formatter:
    expect(apiCode).toMatch(/ingredientDisplayText\(entry, \{ selectedServings: servings, baseServings \}\)/);
  });

  it('never invents base servings, disables adjustment, and preserves Cook Mode handoff', () => {
    expect(apiCode).toMatch(/Number\.isSafeInteger\(recipe\.servings\) && recipe\.servings > 0/);
    expect(apiCode).toMatch(/hasBaseServings \? recipe\.servings : null/);
    expect(apiCode).toMatch(/useEffect\(\(\) => setServings\(baseServings\), \[baseServings\]\)/);
    expect(apiCode).toMatch(/disabled=\{!hasBaseServings \|\| servings >= maxServings\}/);
    expect(apiCode).toMatch(/const startCooking = \(\) => \{\s*if \(recipeBlocked \|\| selectedIngredients === null\) return;\s*navigation\.navigate\('CookMode'/);
  });

  it('uses only present timing fields and preserves fetched ingredient rows', () => {
    expect(apiCode).toMatch(/const hasPrep = recipe\.prepTimeMinutes != null/);
    expect(apiCode).toMatch(/const hasCook = recipe\.cookTimeMinutes != null/);
    expect(raw).not.toContain('const timeParts');
    expect(raw).not.toMatch(/ESTIMATED for|Selected-serving estimate unavailable|Loading selected-serving/);
    expect(apiCode).not.toMatch(/<Text style=\{styles\.ddSubStat\}>\{timeParts\.join/);
    expect(apiCode).toMatch(/label: 'Time' \}/);
    expect(code).toMatch(/String\(entry\.ingredient\.id\)\.trim\(\) \|\| null/);
    expect(apiCode).toMatch(/ingredientRows\.map\(\(row, i\) =>/);
  });
});

describe('RecipeDetail (API mode) keeps the approved category/region badge extension', () => {
  it('still calls the real recipeBadges() with no fabricated classifier', () => {
    expect(apiCode).toMatch(/const badges = recipeBadges\(recipe\);/);
    expect(raw).toMatch(/import \{[\s\S]*?recipeBadges[\s\S]*?\} from '\.\.\/utils\/recipe'/);
  });

  it('recipeBadges prefers category, falls back to region, never fabricates a value', () => {
    const recipeUtilCode = stripComments(read('utils/recipe.js'));
    expect(recipeUtilCode).toMatch(/categoryLabel\(recipe && recipe\.category\) \|\| regionLabel\(recipe && recipe\.region\)/);
    // Retirement is documented in a comment (already covered by
    // recipeCuisineRetired.test.js) — the code itself never reads it.
    expect(recipeUtilCode).not.toMatch(/recipe\.cuisine/);
  });
});

describe('RecipeDetail (API mode) keeps real Favorites / Shopping List / CookMode / swap routing', () => {
  it('uses the real shared FavoritesProvider heart, not a second local favorites state', () => {
    expect(raw).toMatch(/import FavoriteHeart from '\.\.\/components\/FavoriteHeart'/);
    expect(apiCode).toMatch(/<FavoriteHeart[\s\S]*?recipe=\{recipe\}/);
    expect(apiCode).not.toMatch(/useSavedRecipes|SavedRecipesContext/);
  });

  it('adds the real selected Recipe snapshot through Shopping List v2 without local dual-write', () => {
    expect(apiCode).toMatch(/const \{ addRecipe, isMutating, pendingAction \} = useShoppingList\(\);/);
    expect(apiCode).toMatch(/await addRecipe\(recipe\.id, selection\)/);
    expect(apiCode).toMatch(/expectedRecipeUpdatedAt: recipe\.updatedAt/);
    expect(apiCode).not.toMatch(/addFromRecipe/);
    expect(apiCode).not.toMatch(/Add All to Shopping List/);
  });

  it('preserves the CookMode route contract exactly, with the full recipe object (steps/instructions intact)', () => {
    expect(apiCode).toMatch(
      /navigation\.navigate\('CookMode', \{\s*recipeSource: 'api',\s*recipe,\s*ingredients: ingredientLines,\s*servings,\s*spiceLevel,\s*\}\);/
    );
  });

  it('CookMode still reads real instruction data off the recipe it receives', () => {
    const cookModeSrc = read('screens/CookModeScreen.js');
    expect(cookModeSrc).toMatch(/cookModeSteps\(recipe\)/);
  });

  it('MealPlan keeps its picker while the swap card opens the existing catalog route without params', () => {
    expect(apiCode).toMatch(/setMealPlanOpen\(true\)/);
    expect(apiCode).toMatch(/<MealPlanSheet[\s\S]*?recipeId=\{recipe\.id\}/);
    expect(apiCode).toMatch(/navigation\.navigate\('IngredientStudio', \{ recipeContext: canPassRecipeContext \? recipeContext : null \}\)/);
    expect(apiCode).toMatch(/const candidateId = typeof entry\?\.ingredient\?\.id/);
    expect(apiCode).toMatch(/existing\.quantity \+= scaled/);
    expect(apiCode).not.toMatch(/Choose an ingredient|Tap Substitutes beside/);
  });
});

describe('RecipeDetail (API mode) does not cross security / navigation boundaries', () => {
  it('holds no authentication, session, or local-storage state of its own', () => {
    expect(apiCode).not.toMatch(/SecureStore|expo-secure-store|tokenStore/);
    expect(apiCode).not.toMatch(/accessToken|refreshToken|idToken/);
    expect(apiCode).not.toMatch(/AsyncStorage/);
    expect(apiCode).not.toMatch(/useAuth\(/);
  });

  it('never resets or replaces the navigation stack', () => {
    expect(apiCode).not.toMatch(/navigation\s*\.\s*reset\s*\(/);
    expect(apiCode).not.toMatch(/navigation\s*\.\s*replace\s*\(/);
  });

  it('carries no client/provider secrets or token material', () => {
    expect(apiCode).not.toMatch(/clientId|CLIENT_ID|apiKey|API_KEY|secret|Bearer /i);
  });
});

describe('RecipeDetail rejects legacy/mock route payloads', () => {
  it('renders an honest unavailable notice unless recipeSource and recipeId identify API data', () => {
    expect(code).toMatch(/params\.recipeSource === 'api' && typeof params\.recipeId === 'string'/);
    expect(code).toMatch(/RECIPE_ID\.test\(params\.recipeId\)/);
    expect(code).toMatch(/return <InvalidRecipeDetail navigation=\{navigation\}/);
    expect(code).toMatch(/message = "This recipe isn't available\."/);
    expect(code).not.toMatch(/params\.recipe\b|function LegacyRecipeDetail\(/);
  });

  it("no current screen caller of RecipeDetail omits recipeSource: 'api'", () => {
    const callers = [
      'screens/DashboardScreen.js',
      'screens/DiscoverScreen.js',
      'screens/MealPlanScreen.js',
      'screens/CommunityScreen.js',
      // Saved itself no longer opens RecipeDetail directly — it only
      // navigates into CollectionDetail, which owns the real recipe rows.
      'screens/CollectionDetailScreen.js',
    ].map(read);
    for (const src of callers) {
      const calls = [...src.matchAll(/navigation\.navigate\(\s*'RecipeDetail',\s*\{([\s\S]{0,200}?)\}\s*\)/g)];
      expect(calls.length).toBeGreaterThan(0);
      for (const [, args] of calls) {
        expect(args).toMatch(/recipeSource:\s*'api'/);
      }
    }
  });

  it('Community uses only the frozen two-field RecipeDetail navigation payload', () => {
    const community = read('screens/CommunityScreen.js');
    const calls = [...community.matchAll(/navigation\.navigate\(\s*'RecipeDetail',\s*\{([\s\S]{0,200}?)\}\s*\)/g)];
    expect(calls).toHaveLength(1);
    const fields = calls[0][1]
      .split(',')
      .map((field) => field.trim())
      .filter(Boolean);
    expect(fields).toEqual([
      "recipeSource: 'api'",
      'recipeId: attachment.recipe.id',
    ]);
    expect(calls[0][1]).not.toMatch(/initialRecipe|\brecipe\s*:|ingredients|attachment\s*:/);
  });
});
