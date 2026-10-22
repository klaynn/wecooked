// Monochrome icon choice for an ingredient. Keyword on the name wins (most
// specific first), then the catalog category, then a generic fallback. Pure so
// it can be tested without rendering. Names are MaterialCommunityIcons glyphs.

const KEYWORDS = [
  [/buttermilk|milk|cream|yogurt|yoghurt|kefir/, 'cup-water'],
  [/butter(?!nut|scotch)|margarine|ghee/, 'cheese'],
  [/cheese|parmes|mozzarella|cheddar|feta|ricotta/, 'cheese'],
  [/\begg|egg\b|eggs/, 'egg-outline'],
  [/flour|oat|wheat|rice|grain|barley|quinoa|cornmeal|semolina/, 'grain'],
  [/bread|crumb|toast|bun\b|baguette/, 'bread-slice-outline'],
  [/pasta|spaghetti|noodle|macaroni/, 'noodles'],
  [/sugar|honey|syrup|molasses|agave|sweetener|stevia/, 'spoon-sugar'],
  [/salt|baking (soda|powder)|yeast|cornstarch|starch/, 'shaker-outline'],
  [/pepper|chili|chilli|paprika|cayenne/, 'chili-mild-outline'],
  [/olive|vegetable oil|canola|coconut oil|\boil\b|lard|shortening/, 'bottle-tonic-outline'],
  [/vinegar|soy sauce|sauce|ketchup|mustard|mayo/, 'soy-sauce'],
  [/chicken|turkey|duck/, 'food-drumstick-outline'],
  [/beef|steak|pork|lamb|bacon|ham\b|sausage|meat/, 'food-steak'],
  [/fish|salmon|tuna|cod|shrimp|prawn|seafood|anchov/, 'fish'],
  [/apple|applesauce|pear|peach|plum/, 'food-apple-outline'],
  [/lemon|lime|orange|citrus|grapefruit/, 'fruit-citrus'],
  [/berry|berries|cherry|grape|raisin/, 'fruit-cherries'],
  [/banana|avocado|mango|pineapple|coconut|fruit/, 'fruit-pineapple'],
  [/carrot/, 'carrot'],
  [/corn/, 'corn'],
  [/mushroom/, 'mushroom-outline'],
  [/peanut|almond|walnut|cashew|pecan|nut\b|nuts\b/, 'peanut-outline'],
  [/seed|sesame|flax|chia/, 'seed-outline'],
  [/tofu|bean|lentil|chickpea|pea\b|peas\b|legume/, 'sprout-outline'],
  [/basil|parsley|cilantro|mint|thyme|rosemary|oregano|herb|sage|dill|garlic|onion|leek|chive/, 'leaf'],
  [/water|juice|wine|beer|coffee|tea\b|stock|broth/, 'cup-water'],
  [/chocolate|cocoa|cookie|vanilla|candy/, 'cookie-outline'],
];

const CATEGORY_ICONS = {
  produce: 'carrot', meat: 'food-steak', seafood: 'fish', dairy: 'cup-water', egg: 'egg-outline',
  grain: 'grain', legume: 'sprout-outline', nutSeed: 'peanut-outline', herb: 'leaf',
  spice: 'chili-mild-outline', oilFat: 'bottle-tonic-outline', sweetener: 'spoon-sugar',
  baking: 'shaker-outline', condiment: 'soy-sauce', beverage: 'cup-water', protein: 'food-drumstick-outline',
  pantry: 'sack', soy: 'sprout-outline',
};

export const FALLBACK_INGREDIENT_ICON = 'food-variant';

export function ingredientIconName(name, category) {
  const text = typeof name === 'string' ? name.toLowerCase() : '';
  for (const [pattern, icon] of KEYWORDS) if (text && pattern.test(text)) return icon;
  return CATEGORY_ICONS[category] || FALLBACK_INGREDIENT_ICON;
}
