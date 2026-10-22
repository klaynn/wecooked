const fs = require('fs');
const path = require('path');

const source = fs.readFileSync(path.join(__dirname, '../src/screens/DashboardScreen.js'), 'utf8');
const carousel = fs.readFileSync(path.join(__dirname, '../src/components/HomeFeaturedCarousel.js'), 'utf8');
const topBar = fs.readFileSync(path.join(__dirname, '../src/components/TopBar.js'), 'utf8');

describe('Dashboard production authority and shared recent searches', () => {
  it('keeps the pinned hero and search hierarchy with accessible API recipe actions', () => {
    expect(carousel).toMatch(/const HERO_HEIGHT = 190/);
    expect(carousel).toMatch(/borderRadius: 20/);
    expect(carousel).toMatch(/heroImage: \{ \.\.\.StyleSheet\.absoluteFillObject, width: '100%', height: '100%' \}/);
    expect(carousel).toMatch(/heroScrim: \{ \.\.\.StyleSheet\.absoluteFillObject \}/);
    expect(carousel).toMatch(/heroTextWrap: \{ position: 'absolute', zIndex: 1, left: spacing\.lg, right: 70, bottom: 14 \}/);
    expect(carousel).toMatch(/accessibilityLabel=\{isTodayPick\s*\?\s*`Today's Pick\. \$\{recipe\.title\}\. \$\{meta\}\. Open Recipe Details\.`/);
    expect(source).toMatch(/accessibilityLabel=\{`Browse \$\{shortcut\.label\} recipes`\}/);
    expect(source).toMatch(/accessibilityLabel="Retry loading recipes"/);
  });
  it('uses a Home-only left wordmark and a graded hero scrim', () => {
    expect(source).toMatch(/mode="brand"\s+variant="home"\s+transparent/);
    expect(topBar).toMatch(/brandRowLeft: \{ justifyContent: 'flex-start' \}/);
    expect(topBar).toMatch(/fontFamily: typography\.display\.fontFamilyItalic, fontSize: 22/);
    expect(topBar).toMatch(/transparent && \{ backgroundColor: 'transparent', borderBottomWidth: 0 \}/);
    expect(carousel).toMatch(/<LinearGradient\s+colors=\{\['rgba\(18,22,14,0\)', 'rgba\(18,22,14,0\.92\)'\]\}\s+style=\{styles\.heroScrim\}/);
    expect(carousel).not.toMatch(/backgroundColor: 'rgba\(18,22,14,0\.42\)'/);
  });

  it('keeps Today’s Pick on the daily-selected first slide and removes decorative Play', () => {
    expect(source).toMatch(/const feature = useMemo/);
    expect(carousel).toMatch(/const isTodayPick = true/);
    expect(carousel).toMatch(/TODAY'S PICK/);
    expect(carousel).toMatch(/Recipe Details/);
    expect(carousel).not.toMatch(/name="play"/);
    expect(source).toMatch(/<Text style=\{styles\.eyebrow\}>Browse Recipes<\/Text>/);
    expect(source).toMatch(/<Text style=\{styles\.eyebrow\}>Trending Meals<\/Text>/);
    expect(source).toMatch(/<Text style=\{styles\.eyebrow\}>Latest recipes<\/Text>/);
    expect(source).toMatch(/eyebrowRow: \{[\s\S]*?marginBottom: spacing\.md/);
  });
  it('keeps real Recipe service, image, favorites, and Recipe Detail navigation', () => {
    expect(source).toMatch(/import \{ listRecipes \} from '\.\.\/api\/recipeService'/);
    expect(source).toMatch(/<RecipeImage\b/);
    expect(source).toMatch(/<FavoriteHeart\b/);
    expect(source).toMatch(/navigation\.navigate\('RecipeDetail', \{/);
    expect(source).toMatch(/recipeSource: 'api'/);
  });

  it('consumes the single shared history provider and owns no storage writer', () => {
    expect(source).toMatch(/useSearchHistory\(\)/);
    expect(source).toMatch(/recentSearches: recent/);
    expect(source).toMatch(/recordSearch/);
    expect(source).toMatch(/clearSearchHistory/);
    expect(source).not.toMatch(/loadJSON|saveJSON|removeItem|AsyncStorage|RECENT_SEARCH_KEY/);
  });

  it('records only keyboard submission, recent selection, and result opening', () => {
    expect(source).toMatch(/onSubmitEditing=\{\(\) => recordSearch\(trimmed\)\}/);
    expect(source).toMatch(/setQuery\(term\);\s*recordSearch\(term\)/);
    expect(source).toMatch(/if \(searching\) recordSearch\(trimmed\)/);
    expect(source).not.toMatch(/onBlur=\{[^}]*recordSearch|onEndEditing=\{[^}]*recordSearch/);
  });

  it('retains immediate query invalidation and authenticated API search', () => {
    expect(source).toMatch(/searchGenRef\.current \+= 1/);
    expect(source).toMatch(/listRecipes\(\{ search: trimmed, page: 1, limit: SEARCH_LIMIT \}\)/);
    expect(source).toMatch(/gen !== searchGenRef\.current/);
  });

  it('retains the exact Dashboard to Search preset handoff', () => {
    expect(source).toMatch(/navigation\.navigate\('Discover', \{ initialFilter: filterKey \|\| 'all' \}\)/);
  });

  it('uses owner-provided square Browse images for canonical categories', () => {
    expect(source).toMatch(/RECIPE_CATEGORIES\.map\(\(key\) => \(\{/);
    expect(source).toMatch(/label: categoryLabel\(key\)/);
    expect(source).toMatch(/navigation\.navigate\('Discover', \{ initialCategory: category \}\)/);
    expect(source).toMatch(/onPress=\{\(\) => openCategory\(''\)\}/);
    for (const category of ['breakfast', 'lunch', 'dinner', 'snack', 'dessert', 'ulam', 'soup']) {
      expect(source).toContain(`require('../assets/categories/${category}.jpg')`);
    }
    expect(source).toMatch(/<RecipeImage source=\{shortcut\.image\} style=\{styles\.browseImage\} resizeMode="cover"\s*\/>/);
    expect(source).not.toMatch(/<Text[^>]*>(?:Vibe|Cuisine)<\/Text>|browseKeys|https?:\/\/[^'"`]*\.(?:jpg|png|webp)/i);
  });

  it('matches the teammate Browse and Trending image geometry and preserves the Latest rail', () => {
    const browseStyle = source.match(/browseImage:\s*\{([^}]+)\}/)?.[1];
    const railStyle = source.match(/railImage:\s*\{([^}]+)\}/)?.[1];
    const browseCard = source.match(/browseChip:\s*\{([^}]+)\}/)?.[1];
    const railCard = source.match(/railCard:\s*\{([^}]+)\}/)?.[1];
    expect(browseStyle).toMatch(/width:\s*64/);
    expect(browseStyle).toMatch(/height:\s*64/);
    expect(browseStyle).toMatch(/borderRadius:\s*32/);
    expect(browseCard).toMatch(/width:\s*64/);
    expect(browseCard).toMatch(/gap:\s*8/);
    expect(railStyle).toMatch(/width:\s*76/);
    expect(railStyle).toMatch(/height:\s*76/);
    expect(railStyle).toMatch(/borderRadius:\s*38/);
    expect(railCard).toMatch(/width:\s*84/);
    expect(source).toMatch(/railRow:\s*\{\s*gap:\s*18/);
    expect(source).toMatch(/railTitle:[\s\S]*?fontSize:\s*typography\.sizes\.sm/);
    expect(source).toMatch(/railMeta:[\s\S]*?fontSize:\s*10\.5/);
    const railRenderers = source.slice(source.indexOf('const renderRailCard'), source.indexOf('const renderSearchRow'));
    expect(railRenderers.match(/<RecipeImage source=\{recipe\.imageUrl\} style=\{styles\.railImage\} resizeMode="cover" \/>/g)).toHaveLength(2);
  });

  it('keeps autoplay indicators inside the hero instead of adding blank space before Browse', () => {
    expect(carousel).toMatch(/carousel:\s*\{\s*position:\s*'relative',\s*marginBottom:\s*spacing\.xxl\s*\}/);
    expect(carousel).toMatch(/controls:\s*\{[\s\S]*?position:\s*'absolute'[\s\S]*?top:\s*0[\s\S]*?right:\s*spacing\.xs[\s\S]*?zIndex:\s*3/);
    expect(carousel).toMatch(/indicatorTarget:\s*\{[\s\S]*?minHeight:\s*44/);
    expect(carousel).not.toMatch(/Resume featured recipe rotation|Pause featured recipe rotation|Play featured recipe/);
  });

  it('keeps real hero image geometry and all overlay layers above the photo', () => {
    expect(carousel).toMatch(/<Pressable\s+testID="home-featured-hero"\s+style=\{styles\.hero\}[\s\S]*?onPress=\{\(\) => !isSentinel && onOpenRecipe\(recipe\)\}/);
    expect(carousel).toMatch(/<RecipeImage\s+testID="home-featured-image"\s+source=\{recipe\.imageUrl\}\s+style=\{styles\.heroImage\}\s+resizeMode="cover"/);
    expect(carousel).toMatch(/hero:\s*\{[\s\S]*?borderRadius:\s*20[\s\S]*?overflow:\s*'hidden'/);
    expect(carousel).toMatch(/heroImage:\s*\{\s*\.\.\.StyleSheet\.absoluteFillObject/);
    expect(carousel).toMatch(/heroScrim:\s*\{\s*\.\.\.StyleSheet\.absoluteFillObject\s*\}/);
    expect(carousel).toMatch(/heroTextWrap:\s*\{[^}]*zIndex:\s*1, left: spacing\.lg, right: 70, bottom: 14/);
    expect(carousel).toMatch(/heroTitle\}\s+numberOfLines=\{2\}/);
  });

  it('places Browse before Trending and removes floating hearts from Home meal cards', () => {
    const homeStart = source.indexOf('{searching ? (');
    const homeContent = source.slice(homeStart, source.indexOf('</ScrollView>', homeStart));
    expect(homeContent.indexOf('{renderBrowse()}')).toBeGreaterThanOrEqual(0);
    expect(homeContent.indexOf('{renderBrowse()}')).toBeLessThan(homeContent.indexOf('{renderTrending()}'));
    expect(source).toMatch(/const renderTrending = \(\) => \([\s\S]*?Trending Meals[\s\S]*?trending\.map\(renderTrendingCard\)/);
    const railCard = source.slice(source.indexOf('const renderRailCard'), source.indexOf('const renderSearchRow'));
    expect(railCard).not.toMatch(/FavoriteHeart|variant="overlay"/);
    expect(railCard).toMatch(/accessibilityLabel=\{`Open \$\{recipe\.title\}`\}/);
    expect(source).toMatch(/<FavoriteHeart recipe=\{recipe\} size=\{16\} variant="plain" style=\{styles\.resultHeart\} \/>/);
  });

  it('consumes only the existing Shopping provider and derives a ready unchecked-entry count', () => {
    expect(source).toMatch(/import \{ useShoppingList \} from '\.\.\/context\/ShoppingListContext'/);
    expect(source).toMatch(/items: shoppingItems, status: shoppingStatus/);
    expect(source).toMatch(/shoppingStatus === 'ready'/);
    expect(source).toMatch(/shoppingItems\.reduce\(\(count, item\) => count \+ \(item\.isChecked \? 0 : 1\), 0\)/);
    expect(source).not.toMatch(/shoppingListService|AsyncStorage|loadJSON|saveJSON/);
    expect(source).not.toMatch(/useState\([^)]*shopping|setShopping|useEffect\([^]*shoppingListService/);
  });

  it('opts only Dashboard into one caller-owned List navigation action', () => {
    expect(source).toMatch(/onShoppingPress=\{\(\) => navigation\.navigate\('List'\)\}/);
    expect(source).toMatch(/shoppingCount=\{uncheckedShoppingCount\}/);
    expect(topBar).not.toMatch(/navigate\('List'\)|route\.name|useRoute\(/);
  });

  it('keeps shared TopBar Shopping support explicit, capped only visually, and hidden by default', () => {
    expect(topBar).toMatch(/onShoppingPress,/);
    expect(topBar).toMatch(/\{onShoppingPress && \(/);
    expect(topBar).toMatch(/shoppingCount >= 100 \? '99\+' : shoppingCount/);
    expect(topBar).toMatch(/Shopping list, \$\{shoppingCount\} unchecked/);
    expect(topBar).toMatch(/accessibilityElementsHidden/);
    expect(topBar).toMatch(/importantForAccessibility="no-hide-descendants"/);
  });

  it('introduces no Shopping request, storage, mutation, backend, or async owner', () => {
    const combined = `${source}\n${topBar}`;
    expect(combined).not.toMatch(/getShoppingList|reloadShopping|addItem|setChecked|removeItem|clearItems/);
    expect(combined).not.toMatch(/shoppingListService|AsyncStorage|SecureStore/);
    expect(combined).not.toMatch(/shoppingGen|shoppingLoading|shoppingError|setShopping/);
  });

  it('adds only the server-authoritative six-item Top Rated Trending prefix', () => {
    expect(source).toMatch(/listRecipes\(\{\s*sort: 'topRated', page: 1, limit: TRENDING_LIMIT/);
    expect(source).toMatch(/const TRENDING_LIMIT = 6/);
    expect(source).toMatch(/trending\.map\(renderTrendingCard\)/);
    expect(source).toMatch(/recipe\.ratingSummary\.averageRating/);
    expect(source).toMatch(/recipe\.ratingSummary\.ratingCount/);
    expect(source).toMatch(/navigation\.navigate\('Trending'\)/);
    expect(source).not.toMatch(/trending\.sort\(|mockTrending|trendingScore|popularity|AsyncStorage/);
  });
});
