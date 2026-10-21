const Ingredient = require('../ingredients/ingredient.model');
const LookupMiss = require('./lookup-miss.model');

const DAY_MS = 24 * 60 * 60 * 1000;
const MANILA_OFFSET_MS = 8 * 60 * 60 * 1000;

function manilaDay(now = new Date()) {
  return new Date(Math.floor((now.getTime() + MANILA_OFFSET_MS) / DAY_MS) * DAY_MS - MANILA_OFFSET_MS);
}

// Best-effort: never throws, and only counts real, active ingredients so a caller
// cannot grow the collection with made-up ids.
async function recordMiss(ingredientId, now = new Date()) {
  try {
    if (!(await Ingredient.exists({ _id: ingredientId, isActive: true }))) return false;
    await LookupMiss.updateOne({ ingredientId, day: manilaDay(now) }, { $inc: { missCount: 1 } }, { upsert: true });
    return true;
  } catch {
    return false;
  }
}

module.exports = { recordMiss, manilaDay, DAY_MS };
