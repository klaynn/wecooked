// Sensible shopping unit for ONE of an ingredient when no recipe amount exists
// (browsing swaps outside a recipe). Keyword on the name, most specific first;
// the cook can still edit the amount on the shopping list afterwards.
const UNITS = [
  [/garlic/, 'clove'],
  [/egg/, 'piece'],
  [/butter|margarine|ghee|oil|lard|shortening|vinegar|sauce|honey|syrup|mayo|mustard|ketchup/, 'tbsp'],
  [/milk|cream|yogurt|yoghurt|flour|sugar|rice|oat|water|juice|stock|broth|breadcrumb|cornmeal/, 'cup'],
  [/salt|pepper|spice|paprika|cumin|cinnamon|powder|baking soda|yeast|vanilla|extract|cayenne|turmeric|oregano|thyme/, 'tsp'],
  [/basil|parsley|cilantro|mint|rosemary|dill|chive|herb|scallion|spinach|kale/, 'bunch'],
  [/slice|bread|bacon|cheese/, 'slice'],
  [/tofu|butter ?beans?|beans?|lentil|chickpea|tuna|tomato paste|coconut milk/, 'can'],
];

export function defaultShoppingAmount(name) {
  const text = typeof name === 'string' ? name.toLowerCase() : '';
  const hit = UNITS.find(([pattern]) => pattern.test(text));
  return { quantity: '1', unit: hit ? hit[1] : 'piece' };
}
