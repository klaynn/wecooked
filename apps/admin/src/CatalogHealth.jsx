// Read-only catalog totals for moderators: recipes, review queue, ingredients, substitutions.
const noun = (n, one, many) => `${n} ${n === 1 ? one : many}`;

function waitingFor(isoString, now) {
  if (!isoString) return 'at an unknown time';
  const days = Math.floor((now.getTime() - new Date(isoString).getTime()) / 86400000);
  if (days < 1) return 'today';
  return days === 1 ? '1 day ago' : `${days} days ago`;
}

export default function CatalogHealth({ state, now = new Date() }) {
  let body;
  if (state.status === 'idle' || state.status === 'loading') {
    body = <div className="wc-dashboard-state" role="status">Loading catalog health…</div>;
  } else if (state.status !== 'ready') {
    body = <div className="wc-dashboard-state" role="status">Catalog health is unavailable.</div>;
  } else {
    const { recipes, reviewQueue, ingredients, substitutions, recent } = state.data;
    const coverage = substitutions.activeIngredients === 0 ? 0
      : Math.round((substitutions.ingredientsWithSubstitute / substitutions.activeIngredients) * 100);
    body = (
      <ul className="wc-dashboard-recipe-list">
        <li>
          <strong>Recipes</strong>
          <small>{recipes.published} published · {recipes.draft} in progress · {recipes.pendingReview} waiting for review · {recipes.sentBack} sent back · {recipes.archived} archived</small>
        </li>
        <li>
          <strong>Review queue</strong>
          <small>{reviewQueue.waiting === 0 ? 'Nothing is waiting.' : `${reviewQueue.waiting} waiting · oldest submitted ${waitingFor(reviewQueue.oldestSubmittedAt, now)}`}</small>
        </li>
        <li>
          <strong>Ingredients</strong>
          <small>{ingredients.active} active · {ingredients.inactive} inactive · {ingredients.activeWithoutAliases} active without aliases</small>
        </li>
        <li>
          <strong>Substitutions</strong>
          <small>{substitutions.active} active · {substitutions.inactive} inactive · {substitutions.ingredientsWithSubstitute} of {noun(substitutions.activeIngredients, 'active ingredient', 'active ingredients')} have a substitute ({coverage}%)</small>
        </li>
        <li>
          <strong>Added recently</strong>
          <small>Last 7 days: {noun(recent.days7.recipes, 'recipe', 'recipes')}, {noun(recent.days7.ingredients, 'ingredient', 'ingredients')}, {noun(recent.days7.substitutions, 'substitution', 'substitutions')} · Last 30 days: {recent.days30.recipes}, {recent.days30.ingredients}, {recent.days30.substitutions}</small>
        </li>
      </ul>
    );
  }
  return (
    <section className="wc-dashboard-section" aria-labelledby="catalog-health-heading">
      <div className="wc-dashboard-section-heading">
        <div>
          <p className="wc-dashboard-section-label">Catalog health</p>
          <h2 id="catalog-health-heading">Where the catalog stands</h2>
        </div>
      </div>
      {body}
    </section>
  );
}
