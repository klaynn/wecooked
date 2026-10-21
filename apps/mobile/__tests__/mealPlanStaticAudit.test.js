const fs = require('fs');
const path = require('path');
const SRC = path.join(__dirname, '../src');
const read = (rel) => fs.readFileSync(path.join(SRC, rel), 'utf8');

const screen = read('screens/MealPlanScreen.js');
const sheet = read('components/MealPlanSheet.js');
const moveSheet = read('components/MealPlanMoveSheet.js');
const reminderSheet = read('components/MealPlanReminderSheet.js');
const service = read('api/mealPlanService.js');
const dates = read('utils/mealPlanDates.js');
const detail = read('screens/RecipeDetailScreen.js');
const shopping = read('utils/mealPlanShopping.js');

describe('MealPlan real backend integration', () => {
  it('keeps the pinned calendar and picker presentation around the real entry model', () => {
    expect(screen).toMatch(/Drag a meal's handle onto another day to move it\./);
    expect(screen).toMatch(/daySection: \{ marginBottom: spacing\.xl, borderRadius: radius\.md \}/);
    expect(screen).toMatch(/header: \{ flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: spacing\.xl, paddingBottom: spacing\.md \}/);
    expect(screen).toMatch(/dayDate: \{ fontFamily: typography\.body\.medium, fontSize: 13/);
    expect(screen).toMatch(/dayHeadLeft: \{ gap: 2 \}/);
    expect(screen).toMatch(/dayHeadActions: \{ flexDirection: 'row', flexWrap: 'nowrap', flexShrink: 0, alignItems: 'center' \}/);
    expect(screen).toMatch(/dayMove: \{[^\n]*marginRight: spacing\.sm/);
    expect(screen).toMatch(/accessibilityLabel=\{`Move meals planned for \$\{day\.label\}`\}/);
    expect(screen).toMatch(/<Text style=\{styles\.dayMoveText\}>Move<\/Text>/);
    expect(screen).toMatch(/onPress=\{\(\) => openDayMove\(day\)\}/);
    expect(screen).not.toMatch(/dayDateBadge/);
    expect(screen).toMatch(/<Text style=\{styles\.title\}>Meal Plan<\/Text>/);
    expect(screen).toMatch(/style=\{\[styles\.reminderChip, entry\.reminder && styles\.reminderChipOn\]\}/);
    expect(screen).toMatch(/entry\.reminder\?\.localTime \? `Cook at \$\{fmtClock\(entry\.reminder\.localTime\)\}` : 'Set a Cook Reminder'/);
    expect(screen).toMatch(/hitSlop=\{\{ top: 9, bottom: 9 \}\}/);
    expect(screen).toMatch(/notifications-outline'\} size=\{12\}/);
    expect(screen).toMatch(/reminderChip:\s*\{[^\n]*paddingHorizontal:\s*10, paddingVertical:\s*5/);
    expect(screen).not.toMatch(/reminderChip:\s*\{[^\n]*flex:\s*1|reminderChip:\s*\{[^\n]*minHeight:\s*32/);
    expect(screen).toMatch(/onPress=\{\(\) => \{ setReminderError\(null\); setReminderEntry\(entry\); \}\}/);
    expect(sheet).toMatch(/maxHeight: '82%'/);
    expect(sheet).not.toMatch(/[^x]height: '82%'/);
    expect(screen).toMatch(/weekButton: \{ width: 32, height: 32, borderRadius: 16, backgroundColor: colors\.creamDeep/);
    expect(screen).toMatch(/Choose meal plan week[\s\S]*Previous week[\s\S]*formatWeekRange\(days\)[\s\S]*Next week/);
    expect(screen).not.toMatch(/weekCopy/);
    expect(screen).not.toMatch(/weekOverline/);
    expect(screen).toMatch(/weekLabel: \{[^\n]*fontSize: 14, color: colors\.ink, minWidth: 160/);
    expect(screen).toMatch(/dayName: \{[^\n]*fontSize: 11\.5, letterSpacing: 1\.1/);
    expect(screen).toMatch(/addBtn: \{ width: 28, height: 28, borderRadius: 14/);
    expect(screen).toMatch(/mealRow: \{ backgroundColor: colors\.creamDeep, borderRadius: 12, padding: 8, marginBottom: 8 \}/);
    expect(screen).toMatch(/thumb: \{ width: 48, height: 48, borderRadius: 10/);
    expect(screen).toMatch(/mealTitle: \{[^\n]*fontSize: 13/);
    expect(screen).toMatch(/emptyDay: \{[^\n]*paddingVertical: 14/);
    expect(screen).toMatch(/mealActions: \{[^\n]*flexDirection: 'row'/);
    expect(screen).toMatch(/mealActions: \{[^\n]*alignItems: 'center', gap: 6/);
    expect(screen).toMatch(/ctaWrap: \{ position: 'absolute', left: 0, right: 0, bottom: 0[^\n]*backgroundColor: colors\.cream/);
    expect(sheet).toMatch(/done: \{[^\n]*height: 48,[^\n]*backgroundColor: colors\.creamDeep/);
    expect(sheet).toMatch(/thumb: \{ width: 46, height: 46, borderRadius: 10/);
    expect(sheet).toMatch(/await createMealPlanEntry/);
  });

  it('styles server-backed reminder sheets with the teammate bottom-sheet treatment', () => {
    expect(reminderSheet).toMatch(/styles\.grabber/);
    expect(reminderSheet).toMatch(/backdrop: \{ \.\.\.StyleSheet\.absoluteFillObject, backgroundColor: colors\.overlay \}/);
    expect(reminderSheet).toMatch(/sheet: \{ position: 'absolute', left: 0, right: 0, bottom: 0, maxHeight: '90%'[^\n]*borderTopLeftRadius: radius\.xl/);
    expect(reminderSheet).toMatch(/<ScrollView style=\{styles\.content\}[^>]*keyboardShouldPersistTaps="handled">/);
    expect(reminderSheet).toMatch(/onSave\(localTime, timeZone\)/);
    expect(reminderSheet).toMatch(/onRequestPermission/);
    expect(reminderSheet).toMatch(/onManualRetry/);
  });
  it('fetches the selected Monday-Sunday range on focus and supports previous/next week', () => {
    expect(screen).toMatch(/useFocusEffect/);
    expect(screen).toMatch(/getMealPlan\(startDate, endDate\)/);
    expect(screen).toMatch(/shiftWeek\(date, -1\)/);
    expect(screen).toMatch(/shiftWeek\(date, 1\)/);
    expect(screen).toMatch(/formatWeekRange\(days\)/);
  });

  it('guards state by authenticated owner and selected range', () => {
    expect(screen).toMatch(/data\.ownerId === ownerId && data\.range === range/);
    expect(screen).toMatch(/generationRef/);
    expect(screen).toMatch(/ownerRef\.current !== ownerId/);
    expect(screen).toMatch(/rangeRef\.current !== requestRange/);
  });

  it('uses pessimistic create/remove/clear calls and honest unavailable cards', () => {
    expect(sheet).toMatch(/await createMealPlanEntry/);
    expect(screen).toMatch(/await removeMealPlanEntry/);
    expect(screen).toMatch(/await clearMealPlanRange/);
    expect(screen).toMatch(/Recipe unavailable/);
    expect(screen).toMatch(/can still be moved or removed/);
  });

  it('wires one conditional PATCH move and reconciles only from its returned entry', () => {
    expect(service).toMatch(/api\s*\.patch\(`\/meal-plan\/\$\{encodeURIComponent\(entryId\)\}`/);
    expect(service).toMatch(/body:\s*\{\s*dateKey,\s*expectedUpdatedAt\s*\}/);
    expect(screen).toMatch(/await moveMealPlanEntry\(submittedEntry\.id/);
    expect(screen).toMatch(/current\.updatedAt !== submittedEntry\.updatedAt/);
    expect(screen).toMatch(/old\.entries\.map\(\(entry\) => entry\.id === submittedEntry\.id \? returnedEntry : entry\)/);
    expect(screen).toMatch(/old\.entries\.filter\(\(entry\) => entry\.id !== submittedEntry\.id\)/);
    expect(screen).not.toMatch(/removeMealPlanEntry[\s\S]{0,300}createMealPlanEntry|createMealPlanEntry[\s\S]{0,300}removeMealPlanEntry/);
  });

  it('keeps Move real-date, accessible, pessimistic, and stale-refetch aware', () => {
    expect(moveSheet).toMatch(/accessibilityViewIsModal/);
    expect(moveSheet).toMatch(/accessibilityState=\{\{ disabled: moveDisabled, busy: pending \}\}/);
    expect(moveSheet).toMatch(/selectedDateKey === entry\.dateKey/);
    expect(moveSheet).toMatch(/Moving from/);
    expect(moveSheet).toMatch(/Selected target/);
    expect(moveSheet).toMatch(/shiftWeek\(date, -1\)/);
    expect(moveSheet).toMatch(/shiftWeek\(date, 1\)/);
    expect(screen).toMatch(/Your meal plan changed\. Reloading the latest plan\./);
    expect(screen).toMatch(/const reloadResult = await loadRef\.current\(\{ preserveOperation: operation \}\)/);
    expect(screen).toMatch(/generationRef\.current === operation\.generation/);
    expect(screen).toMatch(/operation\.attempt === moveAttemptRef\.current/);
  });
});

describe('real recipe picker and RecipeDetail flow', () => {
  it('uses paginated real recipe search and persists only recipeId/dateKey', () => {
    expect(sheet).toMatch(/listRecipes/);
    expect(sheet).toMatch(/pagination\.page \+ 1/);
    expect(sheet).toMatch(/createMealPlanEntry\(\{ dateKey, recipeId: selectedRecipeId \}\)/);
    expect(sheet).not.toMatch(/mockData|cuisine|vibe/i);
  });

  it('RecipeDetail opens the day sheet for the current local week', () => {
    expect(detail).toMatch(/import MealPlanSheet/);
    expect(detail).toMatch(/setMealPlanOpen\(true\)/);
    expect(detail).toMatch(/<MealPlanSheet[\s\S]*?recipeId=\{recipe\.id\}/);
    expect(sheet).toMatch(/weekDays\(startOfLocalWeek\(new Date\(\)\)\)/);
  });
});

describe('shopping-list and deferred boundaries', () => {
  it('deduplicates ids and reuses ShoppingListContext addRecipe sequentially', () => {
    expect(shopping).toMatch(/new Set\(entries\.filter/);
    expect(shopping).toMatch(/for \(const recipeId of recipeIds\)/);
    expect(shopping).toMatch(/await addRecipe\(recipeId\)/);
    expect(screen).toMatch(/Successful earlier additions remain/);
    expect(screen).not.toMatch(/ingredients\.map|mergeItem|addFromRecipe/);
  });

  it('has no mock/local source, meal types, reminders, AI, or global context', () => {
    for (const source of [screen, sheet, moveSheet, reminderSheet]) {
      expect(source).not.toMatch(/AsyncStorage|MealPlanContext|useMealPlan|mockData|TimePickerSheet|expo-notifications/);
      expect(source).not.toMatch(/mealType|breakfast|lunch|dinner|generate plan|auto-plan/i);
    }
  });

  it('date helpers never use duration arithmetic or UTC serialization', () => {
    expect(dates).not.toMatch(/86400000|toISOString|setTime|getTime|Date\.UTC/);
    expect(dates).toMatch(/new Date\(year, monthIndex, day, 12/);
  });

  it('Meal Plan sources keep server authority and avoid local persistence, slots, and mock recipes', () => {
    for (const source of [screen, moveSheet, reminderSheet, service]) {
      expect(source).not.toMatch(/AsyncStorage|mock(?:Recipe|Data)|Date\.UTC|86400000/i);
      expect(source).not.toMatch(/mealType|expo-notifications/i);
    }
    expect(screen).not.toMatch(/toISOString/);
    expect(moveSheet).not.toMatch(/toISOString/);
  });
});

describe('MOBILE-MEAL3 frozen drag contract', () => {
  it('uses only PanResponder and Animated with a deliberate handle-only threshold', () => {
    expect(screen).toMatch(/import \{[^}]*Animated[^}]*PanResponder[^}]*\} from 'react-native'/);
    expect(screen).toMatch(/PanResponder\.create/);
    expect(screen).toMatch(/onMoveShouldSetPanResponderCapture: shouldStartDrag/);
    expect(screen).toMatch(/Math\.hypot\([^)]*dx[^)]*dy[^)]*\) >= DRAG_ACTIVATION_DISTANCE/);
    expect(screen).toMatch(/function MealPlanDragHandle/);
    expect(screen).toMatch(/testID=\{`meal-plan-drag-\$\{entry\.id\}`\}/);
    expect(screen).toMatch(/accessibilityRole="button"/);
    expect(screen).toMatch(/accessibilityState=\{\{ disabled \}\}/);
    expect(screen).toMatch(/dragHandle: \{ width: 32, minHeight: 44/);
    expect(screen).toMatch(/disabled=\{status !== 'ready'/);
    expect(screen).not.toMatch(/GestureHandler|Draggable|Reanimated/);
  });

  it('keeps one shared conditional move path with exact entry id and captured version', () => {
    expect(screen).toMatch(/runConditionalMove\(moveEntry, dateKey, claim, 'sheet'\)/);
    expect(screen).toMatch(/runConditionalMove\(activeDrag\.entry, targetDateKey, activeDrag\.claim, 'drag', activeDrag, activeDrag\.authority\)/);
    expect(screen).toMatch(/moveMealPlanEntry\(submittedEntry\.id, \{\s*dateKey,\s*expectedUpdatedAt: submittedEntry\.updatedAt/);
    expect(screen).toMatch(/operationRef\.current === operation/);
    expect(screen).toMatch(/generationRef\.current === operation\.generation/);
    expect(screen).toMatch(/operation\.expectedUpdatedAt === operation\.submittedEntry\.updatedAt/);
    expect(screen).toMatch(/current\.updatedAt === submittedEntry\.updatedAt/);
    expect(screen).toMatch(/loadRef\.current = load/);
    expect(screen).toMatch(/authority: \{\s*ownerId,\s*range,\s*generation: generationRef\.current/);
  });

  it('keeps drag in-week, pessimistic, and server-response authoritative', () => {
    expect(screen).toMatch(/const target = days\.find/);
    expect(screen).toMatch(/targetDateKey !== activeDrag\.entry\.dateKey/);
    expect(screen).toMatch(/isCompleteMovedEntry\(returnedEntry, submittedEntry, dateKey\)/);
    expect(screen).toMatch(/entry\.id === submittedEntry\.id \? returnedEntry : entry/);
    expect(screen).not.toMatch(/setData[\s\S]{0,300}dateKey:\s*targetDateKey/);
    expect(screen).not.toMatch(/removeMealPlanEntry[\s\S]{0,300}createMealPlanEntry|createMealPlanEntry[\s\S]{0,300}removeMealPlanEntry/);
  });

  it('renders a non-touchable preview, dimmed source, valid target treatment, and accessible fallback', () => {
    expect(screen).toMatch(/pointerEvents="none"/);
    expect(screen).toMatch(/importantForAccessibility="no-hide-descendants"/);
    expect(screen).toMatch(/styles\.dragSource/);
    expect(screen).toMatch(/styles\.dayDropZone/);
    expect(screen).toMatch(/styles\.dayDropTarget/);
    expect(screen).toMatch(/scrollEnabled=\{dragState\?\.phase !== 'dragging'\}/);
    expect(screen).toMatch(/accessibilityHint="Drag to another day in this week\. Use Move to choose another week\."/);
    expect(screen).toMatch(/openDayMove\(day\)/);
    expect(moveSheet).toMatch(/shiftWeek\(date, -1\)/);
    expect(moveSheet).toMatch(/shiftWeek\(date, 1\)/);
  });
});

describe('meal plan drag handle', () => {
  it('is a plain View carrying the pan handlers, because a Pressable overrides them and the drag never starts', () => {
    const handle = screen.slice(screen.indexOf('function MealPlanDragHandle'), screen.indexOf('export default function MealPlanScreen'));
    expect(handle).toMatch(/<View\s+\{\.\.\.responder\.panHandlers\}/);
    expect(handle).not.toMatch(/<Pressable\s+\{\.\.\.responder\.panHandlers\}/);
    expect(handle).toMatch(/collapsable=\{false\}/);
  });
});
