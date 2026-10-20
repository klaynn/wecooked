const {
  autoStepTimers,
  autoTimerBudget,
  parseStepDurationSeconds,
} = require('../src/utils/autoStepTimer');

const steps = (...texts) => texts.map((text, index) => ({ order: index + 1, text }));

describe('parseStepDurationSeconds', () => {
  it.each([
    ['Simmer for 20 minutes.', 1200],
    ['Bake 1.5 hours', 5400],
    ['Rest 10-15 min', 900],
    ['Sear 30 sec per side', 30],
    ['Cook 2 min, stir, then cook 3 minutes more', 300],
    ['Chop the onions', null],
    ['Add 2 cups of rice', null],
    [undefined, null],
  ])('%s -> %s', (text, expected) => {
    expect(parseStepDurationSeconds(text)).toBe(expected);
  });

  it('caps at the 3 hour timer maximum', () => {
    expect(parseStepDurationSeconds('Braise 8 hours')).toBe(10800);
  });
});

describe('autoTimerBudget', () => {
  it('prefers the backend estimate, else authored prep and cook', () => {
    expect(autoTimerBudget({ prepTimeMinutes: 15, cookTimeMinutes: 40 }, { isEstimated: true, prepTimeMinutes: 23, cookTimeMinutes: 50 }))
      .toEqual({ prep: 23, cook: 50 });
    expect(autoTimerBudget({ prepTimeMinutes: 15, cookTimeMinutes: 40 }, { isEstimated: false, prepTimeMinutes: 15, cookTimeMinutes: 40 }))
      .toEqual({ prep: 15, cook: 40 });
    expect(autoTimerBudget({ prepTimeMinutes: 15, cookTimeMinutes: 40 }, null)).toEqual({ prep: 15, cook: 40 });
  });

  it('is null when time is missing, invalid or zero', () => {
    expect(autoTimerBudget({ prepTimeMinutes: null, cookTimeMinutes: 40 }, null)).toBeNull();
    expect(autoTimerBudget({ prepTimeMinutes: 0, cookTimeMinutes: 0 }, null)).toBeNull();
    expect(autoTimerBudget({}, null)).toBeNull();
  });
});

describe('autoStepTimers', () => {
  it('gives prep minutes to prep steps and cook minutes to cooking steps', () => {
    const result = autoStepTimers(
      steps('Chop the onions and garlic', 'Saute the onions until soft', 'Add the broth and simmer gently until reduced'),
      { prep: 10, cook: 30 }
    );
    expect(result.map((t) => t.source)).toEqual(['estimated', 'estimated', 'estimated']);
    expect(result[0].durationSeconds).toBe(10 * 60);
    expect(result[1].durationSeconds + result[2].durationSeconds).toBe(30 * 60);
    expect(result[2].durationSeconds).toBeGreaterThan(result[1].durationSeconds);
  });

  it('gives step-text durations precedence and removes them from their pool', () => {
    const result = autoStepTimers(
      steps('Chop the onions', 'Simmer for 20 minutes', 'Stir in the cream and cook until thick'),
      { prep: 5, cook: 30 }
    );
    expect(result[1]).toEqual({ order: 2, durationSeconds: 1200, source: 'step_text', kind: 'cook' });
    expect(result[0].durationSeconds).toBe(5 * 60);
    expect(result[2].durationSeconds).toBe(10 * 60); // 30 - 20 left in the cook pool
  });

  it('shares both pools across untimed steps when one side has no matching step', () => {
    const result = autoStepTimers(steps('Boil the pasta', 'Cook the sauce'), { prep: 10, cook: 20 });
    expect(result.reduce((sum, t) => sum + t.durationSeconds, 0)).toBe(30 * 60);
  });

  it('treats unclear steps as prep until the first cooking step, then as cooking', () => {
    const result = autoStepTimers(steps('Get everything ready', 'Fry the garlic', 'Plate and serve'), { prep: 6, cook: 12 });
    expect(result[0].durationSeconds).toBe(6 * 60);
    expect(result[1].durationSeconds + result[2].durationSeconds).toBe(12 * 60);
  });

  it('never goes below one minute even when step text already uses the whole pool', () => {
    const result = autoStepTimers(steps('Chop', 'Bake 90 minutes'), { prep: 0, cook: 30 });
    expect(result[0]).toEqual({ order: 1, durationSeconds: 60, source: 'estimated', kind: 'prep' });
  });

  it('rounds estimates of ten minutes or more to the nearest five and tags the step kind', () => {
    expect(autoStepTimers(steps('Simmer the stew'), { prep: 0, cook: 23 }))
      .toEqual([{ order: 1, durationSeconds: 1500, source: 'estimated', kind: 'cook' }]);
    expect(autoStepTimers(steps('Simmer the stew'), { prep: 0, cook: 7 })[0].durationSeconds).toBe(420);
  });

  it('returns only text-based timers when no time is available', () => {
    expect(autoStepTimers(steps('Chop', 'Boil 5 min'), null)).toEqual([
      { order: 2, durationSeconds: 300, source: 'step_text', kind: 'cook' },
    ]);
  });

  it('returns [] with no steps', () => {
    expect(autoStepTimers([], { prep: 5, cook: 5 })).toEqual([]);
    expect(autoStepTimers(undefined, { prep: 5, cook: 5 })).toEqual([]);
  });
});
