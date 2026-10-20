// Automatic Cook Mode step-timer suggestions. Pure and display-only: every
// duration here is an ESTIMATE derived from the recipe's prep/cook time and the
// step text. Moderator-authored exact timers (matchingCookingTimer) always win.
import { MAX_COOK_TIMER_MS } from './cookTimer';

const UNIT_SECONDS = { '': 1, h: 3600, hr: 3600, hour: 3600, m: 60, min: 60, minute: 60, s: 1, sec: 1, second: 1 };
// "20 minutes", "1.5 hours", "10-15 min", "30 sec". Ranges use the upper bound.
const DURATION = /(\d+(?:\.\d+)?)(?:\s*(?:-|–|to)\s*(\d+(?:\.\d+)?))?\s*(hours?|hrs?|h|minutes?|mins?|m|seconds?|secs?|s)\b/gi;
const MAX_SECONDS = MAX_COOK_TIMER_MS / 1000;

const COOK_VERBS = /\b(boil|simmer|bake|fry|saut[eé]|roast|grill|cook|stew|steam|sear|braise|heat|brown|reduce|broil|toast|poach|bring|cover|pressure)\b/i;
const PREP_VERBS = /\b(chop|dice|slice|mince|peel|wash|rinse|cut|trim|grate|mix|combine|whisk|marinate|season|prepare|prep|measure|gather|soak|crush|pound|mash|knead|toss|preheat|set aside|drain)\b/i;

export function parseStepDurationSeconds(text) {
  if (typeof text !== 'string') return null;
  let total = 0;
  for (const match of text.matchAll(DURATION)) {
    const amount = Number(match[2] ?? match[1]);
    const unit = UNIT_SECONDS[match[3].toLowerCase().replace(/s$/, '')];
    if (Number.isFinite(amount) && unit) total += amount * unit;
  }
  const seconds = Math.round(total);
  return seconds >= 1 ? Math.min(seconds, MAX_SECONDS) : null;
}

// Prep and cook minutes for the selected servings: the backend estimate when
// one is available, else the authored values. Null when no explicit time exists.
export function autoTimerBudget(recipe, estimate) {
  const source = estimate?.isEstimated && Number.isSafeInteger(estimate.prepTimeMinutes)
    && Number.isSafeInteger(estimate.cookTimeMinutes) ? estimate : recipe;
  const prep = source?.prepTimeMinutes;
  const cook = source?.cookTimeMinutes;
  if (![prep, cook].every((value) => Number.isSafeInteger(value) && value >= 0 && value <= 2880)) return null;
  return prep + cook > 0 ? { prep, cook } : null;
}

// 'cook' | 'prep' | null (unclear). Cooking verbs win: "Heat oil and saute onions" is cooking.
function stepKind(text) {
  const value = String(text || '');
  if (COOK_VERBS.test(value)) return 'cook';
  if (PREP_VERBS.test(value)) return 'prep';
  return null;
}

// One entry per step: { order, durationSeconds, source }.
//   source 'step_text'  - a duration written in the step itself
//   source 'estimated'  - share of the prep or cook pool, weighted by step length
// Prep minutes go to prep-like steps and cook minutes to cooking steps; steps that
// say neither count as prep until the first cooking step, then as cooking. If one
// side has no steps to receive it, both pools are shared by all untimed steps.
export function autoStepTimers(steps, budget) {
  const list = Array.isArray(steps) ? steps : [];
  const parsed = list.map((step) => parseStepDurationSeconds(step?.text));
  let seenCook = false;
  const kinds = list.map((step) => {
    const kind = stepKind(step?.text) || (seenCook ? 'cook' : 'prep');
    if (kind === 'cook') seenCook = true;
    return kind;
  });

  const hasBudget = !!budget && Number.isFinite(budget.prep) && Number.isFinite(budget.cook);
  const pools = { prep: hasBudget ? budget.prep * 60 : 0, cook: hasBudget ? budget.cook * 60 : 0 };
  list.forEach((_, index) => {
    if (parsed[index]) pools[kinds[index]] = Math.max(0, pools[kinds[index]] - parsed[index]);
  });

  const untimed = (kind) => list.filter((_, index) => !parsed[index] && kinds[index] === kind);
  let group = (index) => kinds[index];
  if (untimed('prep').length === 0 || untimed('cook').length === 0) {
    pools.cook += pools.prep; pools.prep = 0;
    group = () => 'cook';
  }
  const weight = (step) => Math.max(1, String(step?.text || '').trim().split(/\s+/).length);
  const weightTotal = { prep: 0, cook: 0 };
  list.forEach((step, index) => { if (!parsed[index]) weightTotal[group(index)] += weight(step); });

  return list.map((step, index) => {
    if (parsed[index]) return { order: step.order, durationSeconds: parsed[index], source: 'step_text', kind: kinds[index] };
    const kind = group(index);
    if (!hasBudget || weightTotal[kind] === 0) return null;
    // Whole minutes, never below one; estimates of 10+ minutes round to 5 so
    // they read as a sensible cooking time rather than false precision.
    const raw = Math.max(1, Math.round((pools[kind] * weight(step) / weightTotal[kind]) / 60));
    const minutes = raw >= 10 ? Math.round(raw / 5) * 5 : raw;
    return { order: step.order, durationSeconds: Math.min(minutes * 60, MAX_SECONDS), source: 'estimated', kind: kinds[index] };
  }).filter(Boolean);
}
