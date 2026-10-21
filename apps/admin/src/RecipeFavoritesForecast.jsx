import { useMemo } from 'react';
import { forecastSeries } from './simpleForecast.js';

// Expected favorite adds per recipe for the next 7 days, from the same weekday-average estimate as the
// main chart. Only recipes with enough favorite history and a reliable estimate are ranked.
export function rankRecipeEstimates(data) {
  const ranked = [];
  let skipped = 0;
  for (const recipe of data.recipes) {
    const buckets = data.localDates.map((localDate, index) => ({ localDate, favorites: recipe.daily[index] }));
    const estimate = forecastSeries(buckets, 'favorites').next7;
    if (estimate.status === 'ok') {
      ranked.push({ recipeId: recipe.recipeId, title: recipe.title, last90: recipe.total, expected: estimate.expected, low: estimate.low, high: estimate.high });
    } else {
      skipped += 1;
    }
  }
  ranked.sort((a, b) => b.expected - a.expected || b.last90 - a.last90 || a.title.localeCompare(b.title));
  return { ranked, skipped };
}

export default function RecipeFavoritesForecast({ state }) {
  const result = useMemo(() => (state.status === 'ready' ? rankRecipeEstimates(state.data) : null), [state]);
  let body;
  if (state.status === 'idle' || state.status === 'loading') {
    body = <p className="wc-ov-empty" role="status">Loading recipe favorites…</p>;
  } else if (state.status !== 'ready') {
    body = <p className="wc-ov-empty" role="status">Recipe favorites are unavailable.</p>;
  } else if (result.ranked.length === 0) {
    body = <p className="wc-ov-empty">
      {state.data.recipes.length === 0
        ? 'No recipe has 20 or more favorites in the last 90 days yet.'
        : 'Not enough history yet to estimate favorites per recipe.'}
    </p>;
  } else {
    body = <>
      <ol className="wc-ov-ranked">
        {result.ranked.map((recipe) => <li key={recipe.recipeId}>
          <strong>{recipe.title}</strong>
          <span>≈ {recipe.expected} <small>(likely {recipe.low}–{recipe.high})</small></span>
          <small>{recipe.last90} favorites in 90 days</small>
        </li>)}
      </ol>
      {result.skipped > 0 && <p className="wc-ov-empty">{result.skipped} more {result.skipped === 1 ? 'recipe has' : 'recipes have'} 20+ favorites but no reliable estimate yet.</p>}
    </>;
  }
  return <section className="wc-ov-card" aria-labelledby="recipe-favorites-heading">
    <header className="wc-ov-card-head">
      <div>
        <h2 id="recipe-favorites-heading">Recipes likely to be favorited</h2>
        <p>Expected favorites per recipe over the next 7 days. Recipes with 20+ favorites in 90 days; retained records only.</p>
      </div>
    </header>
    {body}
  </section>;
}
