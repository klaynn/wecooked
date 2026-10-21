const fs = require('fs');
const path = require('path');

const SRC = path.join(__dirname, '../src');
const read = (relativePath) => fs.readFileSync(path.join(SRC, relativePath), 'utf8');
const stripComments = (source) => source
  .replace(/\/\*[\s\S]*?\*\//g, '')
  .replace(/(^|[^:])\/\/.*$/gm, '$1');

const raw = read('screens/ShoppingListScreen.js');
const code = stripComments(raw);
const pickerRaw = read('components/IngredientPickerModal.js');
const pickerCode = stripComments(pickerRaw);
const contextCode = stripComments(read('context/ShoppingListContext.js'));
const serviceCode = stripComments(read('api/shoppingListService.js'));
const errorsCode = stripComments(read('api/shoppingListErrors.js'));
const swipeCode = stripComments(read('components/SwipeToDelete.js'));
const editModalRaw = read('components/ShoppingItemEditModal.js');
const editModalCode = stripComments(editModalRaw);
const groupingRaw = read('utils/shoppingListGrouping.js');
const groupingCode = stripComments(groupingRaw);

function occurrences(source, anchor) {
  return source.split(anchor).length - 1;
}

function uniqueRegion(source, start, end) {
  expect(occurrences(source, start)).toBe(1);
  const from = source.indexOf(start);
  const to = source.indexOf(end, from + start.length);
  expect(to).toBeGreaterThan(from);
  return source.slice(from, to + end.length);
}

function region(start, end) {
  return uniqueRegion(code, start, end);
}

describe('Shopping List authoritative bindings', () => {
  it('uses the pinned grocery labels while retaining SHOP5 actions and canonical grouping', () => {
    expect(code).toMatch(/accessibilityRole="header">Grocery List<\/Text>/);
    expect(code).toMatch(/>Clear all<\/Text>/);
    expect(code).toMatch(/groupShoppingListItems\(items\)/);
    expect(code).toMatch(/<IngredientPickerModal/);
    expect(code).toMatch(/addCustomItem/);
    expect(code).toMatch(/clearChecked/);
  });
  it('uses the real context and wires every supported screen mutation', () => {
    expect(raw).toMatch(/useShoppingList.*ShoppingListContext/);
    const bindings = region('    items,', '} = useShoppingList();');
    for (const name of [
      'items', 'reload', 'addItem', 'updateItem', 'setChecked', 'removeItem', 'clearChecked', 'clear',
    ]) {
      expect(bindings).toMatch(new RegExp(`\\b${name}\\b`));
    }
    expect(code).toMatch(/setChecked\(item\.id, !item\.isChecked, item\.type\)/);
    expect(code).toMatch(/removeItem\(item\.id\)/);
  });

  it('routes quantity/unit edits through the existing authoritative mutation path', () => {
    const updateItem = uniqueRegion(contextCode, 'const updateItem = useCallback(', 'const removeItem = useCallback(');
    expect(updateItem).toMatch(/\(itemId, \{ quantity, unit \}\) =>/);
    expect(updateItem).toMatch(/runMutation\(\{ type: 'updateItem', itemId \}/);
    expect(updateItem).toMatch(/shoppingListService\.updateItem\(itemId, \{ type: 'ingredient', quantity, unit \}\)/);
    expect(updateItem).not.toMatch(/setList|ingredientId|category|isChecked/);
  });

  it('keeps custom entry on the authoritative context without local list authority', () => {
    expect(code).toMatch(/<TextInput[\s\S]*?accessibilityLabel="Custom item name"/);
    expect(code).toMatch(/await addCustomItem\(label\)/);
    expect(code).not.toMatch(/setItems|AsyncStorage|mockData|ShoppingListProvider/);
    expect(code).not.toMatch(/ingredientId:\s*(name|genId)|\bgenId\(/);
    expect(groupingCode).not.toMatch(/ingredient\?*\.name|ingredientId|mockData|CAT_HINTS|\bother\b/);
  });
});

describe('Shopping List destructive clear flow', () => {
  const clearHandler = uniqueRegion(
    code,
    'const confirmClear = useCallback(() => {',
    '}, [clear]);'
  );

  it('requires confirmation and keeps clear exclusively inside the destructive confirm callback', () => {
    expect(clearHandler).toMatch(/Alert\.alert\('Clear shopping list\?'/);
    expect(clearHandler).toMatch(/\{ text: 'Cancel', style: 'cancel' \}/);
    const cancelPath = clearHandler.slice(
      clearHandler.indexOf("{ text: 'Cancel'"),
      clearHandler.indexOf("text: 'Clear List'")
    );
    const confirmPath = clearHandler.slice(clearHandler.indexOf("text: 'Clear List'"));
    expect(cancelPath).not.toMatch(/\bclear\(\)/);
    expect(confirmPath).toMatch(/onPress: async \(\) => \{[\s\S]*?const result = await clear\(\)/);
    expect(clearHandler.match(/\bclear\(\)/g)).toHaveLength(1);
  });

  it('keeps duplicate protection and truthful failure handling', () => {
    const clearControl = region('{editing ? (', ') : null}');
    expect(clearControl).toMatch(/onPress=\{confirmClear\}/);
    expect(clearControl).toMatch(/disabled=\{isMutating\}/);
    expect(clearControl).toMatch(/accessibilityState=\{\{ disabled: isMutating \}\}/);
    expect(clearHandler).toMatch(/!result\.ok && result\.error/);
    expect(clearHandler).toMatch(/toast\.show\(`Could not clear list\. \$\{result\.error\}`, \{ tone: 'error' \}\)/);
    expect(contextCode).toMatch(/if \(mutatingRef\.current\) return \{ ok: false, busy: true \}/);
  });

  it('never clears local list state from the screen', () => {
    expect(clearHandler).not.toMatch(/setItems|filter\(|splice\(|AsyncStorage/);
    const contextClear = uniqueRegion(
      contextCode,
      'const clear = useCallback(',
      '[runMutation]'
    );
    expect(contextClear).toMatch(/\{ type: 'clear' \}[\s\S]*shoppingListService\.clearItems\(\)[\s\S]*\{ destructive: true \}/);
  });
});

describe('Canonical picker add authority chain', () => {
  it('derives the real payload from the selected canonical id, unit, and parsed quantity', () => {
    const submit = uniqueRegion(
      pickerCode,
      'const submit = useCallback(async () => {',
      '}, [submitting, selected, unit, qty, onAdd, onClose]);'
    );
    expect(submit).toMatch(/if \(!selected\)/);
    expect(submit).toMatch(/if \(!unit\)/);
    expect(submit).toMatch(/const checked = validateQuantity\(qty, unit\)/);
    expect(submit).toMatch(/quantity = checked\.value/);
    expect(submit).toMatch(/result = await onAdd\(\{ ingredientId: selected\.id, unit, quantity \}\)/);
    expect(submit).not.toMatch(/ingredientId:\s*(query|name)|setItems|shoppingListService/);
  });

  it('mounts that picker with context addItem and preserves the provider/service mutation path', () => {
    const picker = region('<IngredientPickerModal', '/>');
    expect(picker).toMatch(/visible=\{pickerVisible\}/);
    expect(picker).toMatch(/onClose=\{\(\) => setPickerVisible\(false\)\}/);
    expect(picker).toMatch(/onAdd=\{addItem\}/);

    const addItem = uniqueRegion(contextCode, 'const addItem = useCallback(', 'const addRecipe = useCallback(');
    expect(addItem).toMatch(/\(\{ ingredientId, unit, quantity \}\) =>/);
    expect(addItem).toMatch(/runMutation\(\{ type: 'addItem' \}/);
    expect(addItem).toMatch(/shoppingListService\.addItem\(\{ ingredientId, unit, quantity \}\)/);
  });
});

describe('Ingredient picker accessibility follows real UI state', () => {
  it('labels the heading and existing close action', () => {
    const header = uniqueRegion(pickerCode, '<View style={styles.header}>', '</View>');
    expect(header).toMatch(/<Text style=\{styles\.title\} accessibilityRole="header">Add Item<\/Text>/);
    expect(header).toMatch(/onPress=\{onClose\}[\s\S]*?accessibilityRole="button"[\s\S]*?accessibilityLabel="Close add item"/);
  });

  it('identifies every ingredient result using its real name', () => {
    const results = uniqueRegion(pickerCode, '{results.map((ing) => (', '))}');
    expect(results).toMatch(/key=\{ing\.id\}/);
    expect(results).toMatch(/onPress=\{\(\) => pickIngredient\(ing\)\}/);
    expect(results).toMatch(/accessibilityRole="button"/);
    expect(results).toMatch(/accessibilityLabel=\{`Select \$\{ing\.name\}`\}/);
    expect(results).not.toMatch(/selected: true|disabled: true/);
  });

  it('ties unit labels and selected state to the rendered unit and active predicate', () => {
    const units = uniqueRegion(pickerCode, '{units.map((u) => {', '})}');
    expect(units).toMatch(/const active = unit === u/);
    expect(units).toMatch(/onPress=\{\(\) => pickUnit\(u\)\}/);
    expect(units).toMatch(/accessibilityRole="button"/);
    expect(units).toMatch(/accessibilityLabel=\{`\$\{unitLabel\(u\)\} unit`\}/);
    expect(units).toMatch(/accessibilityState=\{\{ selected: active \}\}/);
    expect(units).not.toMatch(/selected: true/);
  });

  it('exposes search busy state from the real searchLoading value', () => {
    const busyBinding = uniqueRegion(
      pickerCode,
      'searchLoading && results.length === 0',
      '/>'
    );
    expect(busyBinding).toMatch(/<ActivityIndicator[\s\S]*?accessible/);
    expect(busyBinding).toMatch(/accessibilityLabel="Searching ingredients"/);
    expect(busyBinding).toMatch(/accessibilityState=\{\{ busy: searchLoading \}\}/);
    expect(pickerCode).toMatch(/searchLoading && results\.length === 0/);
    expect(pickerCode).not.toMatch(/busy: true/);
  });

  it('ties submit semantics to the same submit, canSubmit, and submitting values as Button', () => {
    const footer = uniqueRegion(pickerCode, '<View style={styles.footer}>', '</Modal>');
    expect(footer).toMatch(/accessible[\s\S]*?accessibilityRole="button"/);
    expect(footer).toMatch(/accessibilityLabel="Add item to shopping list"/);
    expect(footer).toMatch(/accessibilityState=\{\{ disabled: !canSubmit, busy: submitting \}\}/);
    expect(footer).toMatch(/onAccessibilityTap=\{submit\}/);
    expect(footer).toMatch(/onPress=\{submit\}/);
    expect(footer).toMatch(/disabled=\{!canSubmit\}/);
    expect(footer).toMatch(/loading=\{submitting\}/);
    expect(footer).not.toMatch(/disabled: (true|false)|busy: (true|false)/);
  });
});

describe('Shopping List identity, states, and navigation', () => {
  it('keys and mutates rows with the real item id and separated control state', () => {
    const rows = region('rows.map((item)', '              })}');
    expect(rows).toMatch(/key=\{item\.id\}/);
    expect(rows).toMatch(/pending=\{isItemPending\(item\.id\)\}/);
    expect(rows).toMatch(/onToggle=\{\(\) => onToggle\(item\)\}/);
    expect(rows).toMatch(/onRemove=\{\(\) => onRemove\(item\)\}/);
    expect(rows).toMatch(/onEdit=\{\(\) => setSelectedEditItem\(item\)\}/);
    const row = region('function ItemRow', 'export default function ShoppingListScreen');
    expect(row).toMatch(/accessibilityRole=\{editing \? 'button' : 'checkbox'\}/);
    expect(row).toMatch(/checked: !!item\.isChecked/);
    expect(row).toMatch(/disabled,[\s\S]*busy: pending/);
  });

  it('keeps truthful load, error, refresh, empty, and grouping states', () => {
    expect(code).toMatch(/useFocusEffect\([\s\S]*?reload\(\)/);
    expect(code).toMatch(/<RefreshControl[\s\S]*?onRefresh=\{onRefresh\}/);
    expect(code).toMatch(/isInitializing && items\.length === 0/);
    expect(code).toMatch(/status === 'error' && items\.length === 0/);
    expect(code).toMatch(/error && items\.length > 0/);
    expect(code).toMatch(/Your shopping list is empty/);
    expect(code).toMatch(/import \{ groupShoppingListItems, showsShoppingAmount \} from '\.\.\/utils\/shoppingListGrouping'/);
    expect(code).toMatch(/const sections = groupShoppingListItems\(items\)/);
    const groups = region('sections.map(({ category, label, rows }) => (', '          ))');
    expect(groups).toMatch(/key=\{category \?\? 'category-unavailable'\}/);
    expect(groups).toMatch(/<Text style=\{styles\.groupLabel\} accessibilityRole="header">\{label\}<\/Text>/);
    expect(groups).toMatch(/rows\.map\(\(item\)/);
    expect(groupingCode).toMatch(/INGREDIENT_CATEGORIES[\s\S]*INGREDIENT_CATEGORY_LABELS/);
    expect(groupingCode).toMatch(/rowsByCategory\.get\(item\?\.category\)/);
    expect(groupingCode).not.toMatch(/sort\(|ingredient\?*\.name|ingredientId|CAT_HINTS/);
  });

  it('keeps the existing List route and recipe-add integration', () => {
    const nav = read('navigation/RootNavigator.js');
    const recipe = read('screens/RecipeDetailScreen.js');
    expect(code).toMatch(/navigation\.goBack\(\)/);
    expect(code).not.toMatch(/navigation\.(navigate|reset|replace)\(/);
    expect(nav).toMatch(/<Stack\.Screen name="List" component=\{ShoppingListScreen\} \/>/);
    expect(recipe).toMatch(/const selection = \{ servings, expectedRecipeUpdatedAt: recipe\.updatedAt \}/);
    expect(recipe).toMatch(/if \(spiceLevels\.length > 0\) selection\.spiceLevel = spiceLevel/);
    expect(recipe).toMatch(/await addRecipe\(recipe\.id, selection\)/);
    expect(serviceCode).toMatch(/selection === undefined \? api\.post\(path\) : api\.post\(path, selection\)/);
  });
});

describe('SHOP3 bounded edit wiring and invariants', () => {
  it('opens only available rows by embedded item id and keeps checkbox/remove controls separate', () => {
    const row = region('function ItemRow', 'export default function ShoppingListScreen');
    const editControl = uniqueRegion(row, "{!editing && available && item.type === 'ingredient' && showsShoppingAmount(item) ? (",') : null}');
    expect(editControl).toMatch(/onPress=\{onEdit\}/);
    expect(editControl).toMatch(/Edit quantity and unit for \$\{primary\}/);
    expect(row).toMatch(/onPress=\{editing \? onRemove : onToggle\}/);
    expect(row).not.toMatch(/onPress=\{onEdit\}[\s\S]*?accessibilityRole=\{editing \? 'button' : 'checkbox'\}/);
    expect(code).toMatch(/const \[selectedEditItem, setSelectedEditItem\] = useState\(null\)/);
    expect(code).toMatch(/items\.find\(\(item\) => item\.id === selectedEditItem\.id\)/);
  });

  it('passes the exact selected item and context update action to the modal', () => {
    const modal = region('<ShoppingItemEditModal', '/>');
    expect(modal).toMatch(/visible=\{!!selectedEditItem\}/);
    expect(modal).toMatch(/item=\{selectedEditItem\}/);
    expect(modal).toMatch(/onSave=\{updateItem\}/);
    expect(modal).toMatch(/onClose=\{\(\) => setSelectedEditItem\(null\)\}/);
  });

  it('uses only canonical units and sends only quantity/unit for the captured item id', () => {
    expect(editModalRaw).toMatch(/RECIPE_UNITS, RECIPE_UNIT_GROUPS, unitLabel.*recipeOptions/);
    const submit = uniqueRegion(editModalCode, 'const submit = useCallback(async () => {', '}, [item, unit, quantity, onSave, onClose]);');
    expect(submit).toMatch(/onSave\(item\.id, \{ quantity: parsedQuantity, unit \}\)/);
    expect(editModalCode).toMatch(/validateQuantity\(quantity, unit\)/);
    expect(editModalCode).toMatch(/sanitizeQuantityInput\(value\)/);
    expect(submit).toMatch(/unit !== TO_TASTE/);
    expect(submit).not.toMatch(/ingredientId|ingredient:|category|isChecked|setItems|splice|merge|convert/);
  });

  it('clears quantity across toTaste transitions and protects duplicate/stale submissions', () => {
    const pickUnit = uniqueRegion(editModalCode, 'const pickUnit = useCallback((value) => {', '}, []);');
    expect(pickUnit).toMatch(/value === TO_TASTE \|\| previous === TO_TASTE/);
    expect(pickUnit).toMatch(/setQuantity\(''\)/);
    expect(editModalCode).toMatch(/if \(submitLockRef\.current \|\| !item\) return/);
    expect(editModalCode).toMatch(/session !== modalSessionRef\.current/);
    expect(editModalCode).toMatch(/result && result\.superseded/);
  });

  it('renders Ingredient and canonical category as read-only projected text', () => {
    const identity = uniqueRegion(editModalCode, '<View style={styles.identityCard}>', '</View>');
    expect(identity).toMatch(/item\.ingredient\.name/);
    expect(identity).toMatch(/Category: \{category\}/);
    expect(identity).not.toMatch(/TextInput|onChange|Pressable/);
    expect(editModalCode).toMatch(/INGREDIENT_CATEGORY_LABELS\[item\.category\]/);
  });

  it('rejects out-of-scope Shopping authority and feature additions in bounded production files', () => {
    const bounded = `${code}\n${contextCode}\n${editModalCode}`;
    expect(bounded).not.toMatch(/AsyncStorage|CAT_HINTS|clearCompleted|drag|reorder|barcode|pricing|budget/);
    expect(editModalCode).not.toMatch(/shoppingListService|ingredientService|setList|setItems/);
    expect(editModalCode).not.toMatch(/ingredientId\s*:|category\s*:|isChecked\s*:/);
  });
});

describe('SHOP4 strict authority, concurrency, and gesture boundaries', () => {
  it('strictly validates every successful list before returning the untouched authoritative object', () => {
    expect(serviceCode).toMatch(/function parseShoppingListResponse\(data\)/);
    expect(serviceCode).toMatch(/Object\.keys\(value\)\.sort\(\)\.join/);
    expect(serviceCode).toMatch(/throw invalidResponse\(\)/);
    expect(serviceCode).not.toMatch(/Array\.isArray\(r\.items\) \? r\.items : \[\]/);
    expect(serviceCode.match(/\.then\(parseShoppingListResponse\)/g)).toHaveLength(8);
  });

  it('uses exact delete idempotency and guarded stale or ambiguous reconciliation without replay', () => {
    expect(errorsCode).toMatch(/err\.code === 'SHOPPING_LIST_ITEM_NOT_FOUND'/);
    expect(errorsCode).not.toMatch(/err\.status === 404/);
    const mutation = uniqueRegion(contextCode, 'const runMutation = useCallback(', 'const addItem = useCallback(');
    expect(mutation).toMatch(/isShoppingListStale\(err\)/);
    expect(mutation).toMatch(/\(destructive \|\| reconcileAmbiguous\) && isAmbiguousShoppingMutationOutcome\(err\)/);
    expect(contextCode).toMatch(/\{ reconcileAmbiguous: true \}/);
    expect(mutation).toMatch(/await reconcileAfterMutation\(session\)/);
    expect(mutation).not.toMatch(/await fn\(\)[\s\S]*?await fn\(\)/);
  });

  it('keeps Clear Checked distinct from confirmed Clear All and derives the exact count label', () => {
    expect(code).toMatch(/items\.filter\(\(item\) => item\.isChecked === true\)\.length/);
    expect(code).toMatch(/`Clear \$\{checkedCount\} checked \$\{checkedCount === 1 \? 'item' : 'items'\}`/);
    const clearChecked = uniqueRegion(code, 'const onClearChecked = useCallback(', '}, [clearChecked, toast]);');
    expect(clearChecked).toMatch(/await clearChecked\(\)/);
    expect(clearChecked).not.toMatch(/Alert\.alert\([^)]*\[[\s\S]*style: 'destructive'/);
    expect(code).toMatch(/Alert\.alert\('Clear shopping list\?'/);
  });

  it('claims only horizontal core gestures and requires explicit Delete activation', () => {
    expect(swipeCode).toMatch(/PanResponder\.create/);
    expect(swipeCode).toMatch(/Math\.abs\(gesture\.dx\) > Math\.abs\(gesture\.dy\) \* 1\.5/);
    expect(swipeCode).toMatch(/onStartShouldSetPanResponder: \(\) => false/);
    expect(swipeCode).toMatch(/accessibilityLabel=\{`Delete \$\{itemName\}`\}/);
    expect(swipeCode).toMatch(/onPress=\{activateDelete\}/);
    expect(swipeCode).toMatch(/const DELETE_WIDTH = 76/);
    expect(swipeCode).toMatch(/<Ionicons name="trash-outline" size=\{18\}/);
    expect(swipeCode).toMatch(/backgroundColor: colors\.error/);
    expect(code).toMatch(/accessibilityRole=\{editing \? 'button' : 'checkbox'\}/);
    expect(code).toMatch(/`Remove \$\{primary\}`/);
  });

  it('does not introduce SHOP5 row authority or new local persistence', () => {
    const bounded = `${code}\n${contextCode}\n${serviceCode}\n${swipeCode}`;
    expect(bounded).not.toMatch(/AsyncStorage|customItem|provenance|rowType|discriminator|freeText/);
  });
});

describe('shopping list error text meets WCAG AA', () => {
  const { lightColors, darkColors } = require('../src/theme/theme');
  const luminance = (hex) => {
    const [r, g, b] = hex.slice(1).match(/../g).map((v) => parseInt(v, 16) / 255)
      .map((v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
  };
  const ratio = (a, b) => (Math.max(luminance(a), luminance(b)) + 0.05) / (Math.min(luminance(a), luminance(b)) + 0.05);

  it('renders small error text with the AA error-text token', () => {
    for (const name of ['clear', 'inlineBannerText', 'customError']) {
      expect(raw).toMatch(new RegExp(`${name}: \{[^}]*color: colors\.errorText`));
    }
  });
  it('keeps errorText at 4.5:1 on paper and the error banner in both palettes', () => {
    for (const palette of [lightColors, darkColors]) {
      expect(ratio(palette.errorText, palette.paper)).toBeGreaterThanOrEqual(4.5);
      expect(ratio(palette.errorText, palette.errorBg)).toBeGreaterThanOrEqual(4.5);
    }
  });
});
