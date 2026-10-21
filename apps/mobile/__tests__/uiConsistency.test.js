const fs = require('fs');
const path = require('path');

const read = (rel) => fs.readFileSync(path.join(__dirname, '..', 'src', rel), 'utf8');
const walk = (dir) => fs.readdirSync(path.join(__dirname, '..', 'src', dir)).filter((n) => n.endsWith('.js')).map((n) => `${dir}/${n}`);
// The style object assigned to `key:` in a StyleSheet (first match, up to its closing brace).
const styleBlock = (code, key) => code.match(new RegExp('\\b' + key + ': \\{[^}]*\\}'));

// One title size: the theme's xl (20) on normal screens.
describe('screen titles use the theme scale', () => {
  test.each([
    ['screens/AssistantScreen.js', 'headerTitle'],
    ['screens/ProfileScreen.js', 'headerTitle'],
    ['screens/ShoppingListScreen.js', 'title'],
    ['screens/SavedScreen.js', 'title'],
    ['screens/CollectionDetailScreen.js', 'title'],
    ['screens/MealPlanScreen.js', 'title'],
  ])('%s %s', (file, key) => {
    const style = styleBlock(read(file), key);
    expect(style).not.toBeNull();
    expect(style[0]).toMatch(/fontSize: typography\.sizes\.xl\b/);
  });
});

// One button height: 48 for primary buttons (44 stays for compact ones).
describe('primary buttons are 48 high', () => {
  test.each([
    ['screens/CookModeScreen.js', ['checkAllBtn', 'startBtn', 'secondaryBtn', 'primaryBtn']],
    ['screens/MealPlanScreen.js', ['cta']],
    ['screens/ProfileScreen.js', ['logout']],
    ['screens/SettingsScreen.js', ['logoutBtn']],
    ['screens/ShoppingListScreen.js', ['cta']],
    ['components/MealPlanSheet.js', ['done']],
    ['components/MealPlanMoveSheet.js', ['moveButton']],
    ['components/MealPlanReminderSheet.js', ['primary']],
    ['components/ReportReasonModal.js', ['send']],
  ])('%s', (file, keys) => {
    const code = read(file);
    for (const key of keys) {
      const block = styleBlock(code, key);
      expect(block).not.toBeNull();
      expect(block[0]).toMatch(/(?:minHeight|height): 48\b/);
    }
  });
});

// Blocking popups are for choices only; failures and notes go through the toast.
describe('Alert.alert is not used for failure or info messages', () => {
  const FILES = [...walk('screens'), ...walk('components')];
  test.each(FILES)('%s', (file) => {
    expect(read(file)).not.toMatch(
      /Alert\.alert\(\s*['"`](?:Could not|Couldn[’']t|Review refreshed|Rating refreshed|Complete this recipe)/
    );
  });
});
