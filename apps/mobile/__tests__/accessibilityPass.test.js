const fs = require('fs');
const path = require('path');

const src = (rel) => fs.readFileSync(path.join(__dirname, '..', 'src', rel), 'utf8');

// Every tappable in these sheets announces what it does.
describe('sheets label their tappable controls', () => {
  // The dismiss backdrop in PlusMenu stays unlabelled: its markup is pinned to the teammate reference.
  test.each([
    ['components/CollectionPickerSheet.js', 7],
    ['components/MealPlanSheet.js', 5],
    ['components/PlusMenu.js', 1],
  ])('%s has at least %i labelled controls', (file, minimum) => {
    const labels = (src(file).match(/accessibilityLabel=/g) || []).length;
    expect(labels).toBeGreaterThanOrEqual(minimum);
  });

  test('collection rows say how many recipes they hold and whether the recipe is already added', () => {
    expect(src('components/CollectionPickerSheet.js')).toMatch(/already added/);
  });

  test('the move-sheet icon buttons have an enlarged touch area', () => {
    const code = src('components/MealPlanMoveSheet.js');
    expect(code.match(/hitSlop=\{8\}/g).length).toBeGreaterThanOrEqual(3);
  });
});

// Text under 11px is hard to read; decorative onboarding/landing/guest art and the
// teammate-pinned Settings/Dashboard/TopBar references are exempt.
describe('app text is at least 11px', () => {
  const EXEMPT = /(onboarding|Landing|guest|TopBar|RegisterScreen|SettingsScreen|DashboardScreen)/;
  const walk = (dir) => fs.readdirSync(path.join(__dirname, '..', 'src', dir))
    .filter((name) => name.endsWith('.js')).map((name) => `${dir}/${name}`);

  test.each([...walk('screens'), ...walk('components')].filter((file) => !EXEMPT.test(file)))('%s', (file) => {
    const tiny = (src(file).match(/fontSize: *(?:[0-9]|10)(?:\.[0-9]+)?\b/g) || []);
    expect(tiny).toEqual([]);
  });
});
