// What the shopping list already holds for one canonical ingredient. The list
// merges by ingredient + exact unit, so a repeat add simply increases the total.
// `quantity` is the total in `unit` (null when only other units are listed);
// `listed` is true if the ingredient is on the list in any unit.
export function listedAmount(items, ingredientId, unit) {
  const id = typeof ingredientId === 'string' ? ingredientId.toLowerCase() : '';
  const rows = (Array.isArray(items) ? items : []).filter(
    (item) => id && typeof item?.ingredientId === 'string' && item.ingredientId.toLowerCase() === id
  );
  const sameUnit = rows.filter((item) => item.unit === unit && Number.isFinite(item.quantity));
  const quantity = sameUnit.length ? Math.round(sameUnit.reduce((sum, item) => sum + item.quantity, 0) * 1000) / 1000 : null;
  return { listed: rows.length > 0, quantity, unit };
}
