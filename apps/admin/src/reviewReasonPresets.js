import { RECIPE_REVIEW_REJECTION_MAX_CHARS } from '@wecooked/contracts';

// One-click starting points for the feedback an author gets; the admin can edit or add to them.
export const REVIEW_REASON_PRESETS = Object.freeze([
  'Please add a clear photo of the finished dish.',
  'The ingredient amounts or units need correcting.',
  'The instructions are unclear or missing steps.',
  'The description is too short or off-topic.',
  'This looks like a duplicate of an existing recipe.',
]);

export function appendPreset(current, preset, max = RECIPE_REVIEW_REJECTION_MAX_CHARS) {
  const base = String(current ?? '').trim();
  if (base.includes(preset)) return current;
  const next = base ? `${base} ${preset}` : preset;
  return next.length > max ? current : next;
}
