import { ArrowRight } from 'lucide-react';

// Ingredients with no active substitution, most-used-in-recipes first.
export default function SubstitutionGaps({ state, onOpenSubstitutions }) {
  const heading = (
    <div className="wc-dashboard-section-heading">
      <div>
        <p className="wc-dashboard-section-label">Catalog gaps</p>
        <h2 id="substitution-gaps-heading">Ingredients without substitutions</h2>
      </div>
      <button type="button" className="wc-dashboard-text-action" onClick={onOpenSubstitutions}>
        Open substitutions <ArrowRight size={15} />
      </button>
    </div>
  );
  let body;
  if (state.status === 'idle' || state.status === 'loading') {
    body = <div className="wc-dashboard-state" role="status">Loading ingredient gaps…</div>;
  } else if (state.status !== 'ready') {
    body = <div className="wc-dashboard-state" role="status">Ingredient gaps are unavailable.</div>;
  } else if (state.data.items.length === 0) {
    body = <div className="wc-dashboard-state">Every active ingredient has a substitution.</div>;
  } else {
    const { items, totalGaps } = state.data;
    body = (
      <>
        <p className="wc-dashboard-state">
          {totalGaps} active {totalGaps === 1 ? 'ingredient has' : 'ingredients have'} no substitution.
          Showing the top {items.length}: most-requested first, then most used in published recipes.
        </p>
        <ul className="wc-dashboard-recipe-list">
          {items.map((item) => (
            <li key={item.ingredientId}>
              <strong>{item.name}</strong>
              <small>{item.missesLast30Days === null ? '' : `${item.missesLast30Days} lookups found no substitute in 30 days · `}{item.category} · used in {item.publishedRecipeCount} published {item.publishedRecipeCount === 1 ? 'recipe' : 'recipes'}</small>
            </li>
          ))}
        </ul>
      </>
    );
  }
  return (
    <section className="wc-dashboard-section" aria-labelledby="substitution-gaps-heading">
      {heading}
      {body}
    </section>
  );
}
