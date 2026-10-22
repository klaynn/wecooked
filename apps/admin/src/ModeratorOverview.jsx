import React from 'react';
import {
  Area, AreaChart, Bar, BarChart, CartesianGrid, Cell, Pie, PieChart, ResponsiveContainer, Tooltip, XAxis, YAxis,
} from 'recharts';
import { ArrowRight, CheckCircle2, ChefHat, Carrot, ClipboardList, Replace } from 'lucide-react';

// Chart-first moderator overview pieces. All data comes from the validated catalog-insights payloads;
// every chart has a text equivalent (visible legend values or an aria-label) so nothing is color-only.

const PIPELINE = [
  { key: 'published', label: 'Published', color: 'var(--ov-sage)' },
  { key: 'pendingReview', label: 'Waiting for review', color: 'var(--ov-gold)' },
  { key: 'sentBack', label: 'Sent back', color: 'var(--destructive, #b15a3e)' },
  { key: 'draft', label: 'In progress', color: 'var(--primary)' },
  { key: 'archived', label: 'Archived', color: 'var(--text-muted)' },
];

const percent = (part, whole) => (whole === 0 ? 0 : Math.round((part / whole) * 100));
const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;

function ageLabel(iso, now) {
  if (!iso) return 'age unknown';
  const days = Math.floor((now.getTime() - new Date(iso).getTime()) / 86400000);
  if (days < 1) return 'oldest today';
  return `oldest ${days === 1 ? '1 day' : `${days} days`} old`;
}

function Card({ title, subtitle, action, className = '', children, labelledBy }) {
  return <section className={`wc-ov-card wc-mod-card ${className}`} aria-labelledby={labelledBy}>
    <header className="wc-ov-card-head">
      <div><h2 id={labelledBy}>{title}</h2>{subtitle && <p>{subtitle}</p>}</div>
      {action}
    </header>
    {children}
  </section>;
}

const stateText = (state, loading, failed) => (state.status === 'idle' || state.status === 'loading'
  ? <p className="wc-ov-empty" role="status">{loading}</p>
  : <p className="wc-ov-empty" role="status">{failed}</p>);

function Spark({ buckets, field }) {
  if (!buckets) return <span className="wc-mod-spark" />;
  const data = buckets.map((bucket) => ({ day: bucket.localDate, value: bucket[field] }));
  return <span className="wc-mod-spark" aria-hidden="true">
    <ResponsiveContainer width="100%" height={36}>
      <AreaChart data={data} margin={{ top: 4, right: 0, bottom: 0, left: 0 }}>
        <Area type="monotone" dataKey="value" stroke="var(--ov-sage)" strokeWidth={2} fill="var(--ov-wash)" dot={false} isAnimationActive={false} />
      </AreaChart>
    </ResponsiveContainer>
  </span>;
}

// Headline tiles. Each is a shortcut to the area it summarises.
export function ModeratorKpis({ health, activity, onNavigate, now = new Date() }) {
  const ready = health.status === 'ready';
  const buckets = activity.status === 'ready' ? activity.data.daily.buckets : null;
  const d = ready ? health.data : null;
  const coverage = d ? percent(d.substitutions.ingredientsWithSubstitute, d.substitutions.activeIngredients) : null;
  const tiles = [
    { id: 'recipes', icon: ChefHat, label: 'Published recipes', value: d?.recipes.published,
      note: d && `+${d.recent.days7.recipes} this week`, spark: 'recipes' },
    { id: 'recipes', icon: ClipboardList, label: 'Waiting for review', value: d?.reviewQueue.waiting, attention: d?.reviewQueue.waiting > 0,
      note: d && (d.reviewQueue.waiting === 0 ? 'Queue is clear' : ageLabel(d.reviewQueue.oldestSubmittedAt, now)) },
    { id: 'ingredients', icon: Carrot, label: 'Active ingredients', value: d?.ingredients.active,
      note: d && `+${d.recent.days7.ingredients} this week`, spark: 'ingredients' },
    { id: 'substitutions', icon: Replace, label: 'Substitution coverage', value: d && `${coverage}%`,
      note: d && `${d.substitutions.ingredientsWithSubstitute} of ${d.substitutions.activeIngredients} ingredients`, spark: 'substitutions' },
  ];
  return <div className="wc-mod-kpis">
    {tiles.map((tile) => {
      const Icon = tile.icon;
      return <button type="button" key={tile.label} className={`wc-mod-kpi${tile.attention ? ' attention' : ''}`} onClick={() => onNavigate(tile.id)}>
        <span className="wc-mod-kpi-top"><Icon size={16} aria-hidden="true" /><span>{tile.label}</span><ArrowRight size={14} className="go" aria-hidden="true" /></span>
        <strong>{ready ? tile.value : '—'}</strong>
        <span className="wc-mod-kpi-foot">
          <small>{ready ? tile.note : health.status === 'error' || health.status === 'denied' ? 'Unavailable' : 'Loading…'}</small>
          {tile.spark && <Spark buckets={buckets} field={tile.spark} />}
        </span>
      </button>;
    })}
  </div>;
}

function PipelineTip({ active, payload, total }) {
  if (!active || !payload?.length) return null;
  const row = payload[0].payload;
  return <div className="wc-ov-tooltip"><span>{row.label}</span><strong>{row.value} <small>recipes · {percent(row.value, total)}%</small></strong></div>;
}

// Recipe status mix as a donut: where every recipe in the catalog sits in the publishing flow.
export function RecipePipelineChart({ health }) {
  let body;
  if (health.status !== 'ready') {
    body = stateText(health, 'Loading recipe pipeline…', 'Recipe pipeline is unavailable.');
  } else {
    const { recipes } = health.data;
    const rows = PIPELINE.map((item) => ({ ...item, value: recipes[item.key] }));
    const total = rows.reduce((sum, row) => sum + row.value, 0);
    body = total === 0 ? <p className="wc-ov-empty">No recipes in the catalog yet.</p> : <div className="wc-mod-donut">
      <div className="wc-mod-donut-chart" role="img" aria-label={rows.map((r) => `${r.label} ${r.value}`).join(', ')}>
        <ResponsiveContainer width="100%" height={190}>
          <PieChart>
            <Pie data={rows} dataKey="value" nameKey="label" innerRadius={58} outerRadius={84} paddingAngle={rows.filter((r) => r.value > 0).length > 1 ? 2 : 0}
              stroke="var(--surface)" strokeWidth={2} isAnimationActive={false}>
              {rows.map((row) => <Cell key={row.key} fill={row.color} />)}
            </Pie>
            <Tooltip content={<PipelineTip total={total} />} />
          </PieChart>
        </ResponsiveContainer>
        <span className="wc-mod-donut-center"><strong>{total}</strong><small>recipes</small></span>
      </div>
      <ul className="wc-mod-legend">
        {rows.map((row) => <li key={row.key}><i style={{ background: row.color }} /><span>{row.label}</span><b>{row.value}</b></li>)}
      </ul>
    </div>;
  }
  return <Card title="Recipe pipeline" subtitle="Every recipe by publishing status" labelledBy="mod-pipeline-heading" className="wc-mod-pipeline">{body}</Card>;
}

function CoverageTip({ active, payload }) {
  if (!active || !payload?.length) return null;
  const row = payload[0].payload;
  return <div className="wc-ov-tooltip"><span>{row.label}</span>
    <strong>{row.done} <small>of {row.total} · {percent(row.done, row.total)}%</small></strong></div>;
}

// Three completeness measures as 100% horizontal bars: finished part vs. still missing.
export function CatalogCoverageChart({ health }) {
  let body;
  if (health.status !== 'ready') {
    body = stateText(health, 'Loading coverage…', 'Catalog coverage is unavailable.');
  } else {
    const { recipes, ingredients, substitutions } = health.data;
    const live = recipes.published + recipes.draft + recipes.pendingReview + recipes.sentBack;
    const rows = [
      { label: 'Recipes published', done: recipes.published, total: live },
      { label: 'Ingredients with aliases', done: ingredients.active - ingredients.activeWithoutAliases, total: ingredients.active },
      { label: 'Ingredients with a substitute', done: substitutions.ingredientsWithSubstitute, total: substitutions.activeIngredients },
    ].map((row) => {
      const pct = percent(row.done, row.total);
      return { ...row, name: `${row.label} · ${pct}%`, pct, rest: 100 - pct };
    });
    body = <>
      <div className="wc-mod-coverage" role="img" aria-label={rows.map((r) => `${r.label} ${r.pct} percent`).join(', ')}>
        <ResponsiveContainer width="100%" height={168}>
          <BarChart data={rows} layout="vertical" margin={{ top: 4, right: 8, bottom: 0, left: 0 }} barCategoryGap="38%">
            <XAxis type="number" domain={[0, 100]} hide />
            <YAxis type="category" dataKey="name" width={220} tickLine={false} axisLine={false} />
            <Tooltip content={<CoverageTip />} cursor={{ fill: 'var(--ov-wash)' }} />
            <Bar dataKey="pct" stackId="c" fill="var(--ov-sage)" radius={[6, 0, 0, 6]} isAnimationActive={false} />
            <Bar dataKey="rest" stackId="c" fill="var(--surface-strong)" radius={[0, 6, 6, 0]} isAnimationActive={false} />
          </BarChart>
        </ResponsiveContainer>
      </div>
      <div className="wc-ov-legend" aria-hidden="true">
        <span><i className="bar" style={{ background: 'var(--ov-sage)' }} /> Done</span>
        <span><i className="bar" style={{ background: 'var(--surface-strong)', border: '1px solid var(--border)' }} /> Still missing</span>
      </div>
    </>;
  }
  return <Card title="Catalog coverage" subtitle="How complete the records are" labelledBy="mod-coverage-heading" className="wc-mod-coverage-card">{body}</Card>;
}

function GapTip({ active, payload }) {
  if (!active || !payload?.length) return null;
  const row = payload[0].payload;
  return <div className="wc-ov-tooltip"><span>{row.name} · {row.category}</span>
    <strong>{row.used} <small>published {row.used === 1 ? 'recipe' : 'recipes'}</small></strong>
    {row.misses !== null && <em>{row.misses} lookups found no substitute in 30 days</em>}</div>;
}

// Ingredients with no substitution, ranked by how many published recipes use them.
export function SubstitutionGapChart({ state, onOpenSubstitutions }) {
  let body;
  if (state.status !== 'ready') {
    body = stateText(state, 'Loading ingredient gaps…', 'Ingredient gaps are unavailable.');
  } else if (state.data.items.length === 0) {
    body = <p className="wc-ov-empty"><CheckCircle2 size={16} aria-hidden="true" /> Every active ingredient has a substitution.</p>;
  } else {
    const rows = [...state.data.items].sort((a, b) => b.publishedRecipeCount - a.publishedRecipeCount).slice(0, 8)
      .map((item) => ({ name: item.name, category: item.category, used: item.publishedRecipeCount, misses: item.missesLast30Days }));
    body = <>
      <p className="wc-mod-note">{plural(state.data.totalGaps, 'active ingredient has', 'active ingredients have')} no substitution. Top {rows.length} by recipe use.</p>
      <div className="wc-mod-gaps" role="img" aria-label={`Ingredients without substitutions: ${rows.map((r) => `${r.name} used in ${r.used}`).join(', ')}`}>
        <ResponsiveContainer width="100%" height={Math.max(120, rows.length * 34 + 20)}>
          <BarChart data={rows} layout="vertical" margin={{ top: 0, right: 28, bottom: 0, left: 0 }} barCategoryGap="30%">
            <CartesianGrid horizontal={false} stroke="var(--border)" strokeDasharray="3 5" />
            <XAxis type="number" allowDecimals={false} tickLine={false} axisLine={false} />
            <YAxis type="category" dataKey="name" width={120} tickLine={false} axisLine={false} />
            <Tooltip content={<GapTip />} cursor={{ fill: 'var(--ov-wash)' }} />
            <Bar dataKey="used" fill="var(--ov-gold)" radius={[0, 6, 6, 0]} isAnimationActive={false} label={{ position: 'right', fill: 'var(--text-secondary)', fontSize: 11 }} />
          </BarChart>
        </ResponsiveContainer>
      </div>
    </>;
  }
  return <Card title="Substitution gaps" subtitle="Ingredients still without a substitute" labelledBy="mod-gaps-heading" className="wc-mod-gaps-card"
    action={<button type="button" className="wc-ov-link" onClick={onOpenSubstitutions}>Open substitutions <ArrowRight size={14} /></button>}>{body}</Card>;
}

function AddedTip({ active, payload }) {
  if (!active || !payload?.length) return null;
  return <div className="wc-ov-tooltip"><span>{payload[0].payload.label}</span>
    {payload.map((p) => <strong key={p.dataKey}>{p.value} <small>{p.dataKey === 'week' ? 'last 7 days' : 'last 30 days'}</small></strong>)}</div>;
}

// Recent additions: last 7 vs last 30 days per record type.
export function RecentAdditionsChart({ health }) {
  let body;
  if (health.status !== 'ready') {
    body = stateText(health, 'Loading recent additions…', 'Recent additions are unavailable.');
  } else {
    const { recent } = health.data;
    const rows = [['Recipes', 'recipes'], ['Ingredients', 'ingredients'], ['Substitutions', 'substitutions']]
      .map(([label, key]) => ({ label, week: recent.days7[key], month: recent.days30[key] }));
    body = <>
      <div className="wc-mod-added" role="img" aria-label={rows.map((r) => `${r.label}: ${r.week} in 7 days, ${r.month} in 30 days`).join('; ')}>
        <ResponsiveContainer width="100%" height={190}>
          <BarChart data={rows} margin={{ top: 14, right: 6, bottom: 0, left: -26 }} barGap={4} barCategoryGap="28%">
            <CartesianGrid vertical={false} stroke="var(--border)" strokeDasharray="3 5" />
            <XAxis dataKey="label" tickLine={false} axisLine={false} tickMargin={8} />
            <YAxis allowDecimals={false} tickLine={false} axisLine={false} width={44} tickCount={4} />
            <Tooltip content={<AddedTip />} cursor={{ fill: 'var(--ov-wash)', radius: 6 }} />
            <Bar dataKey="week" fill="var(--ov-gold)" radius={[6, 6, 0, 0]} isAnimationActive={false} label={{ position: 'top', fill: 'var(--text-secondary)', fontSize: 11 }} />
            <Bar dataKey="month" fill="var(--ov-sage)" radius={[6, 6, 0, 0]} isAnimationActive={false} label={{ position: 'top', fill: 'var(--text-secondary)', fontSize: 11 }} />
          </BarChart>
        </ResponsiveContainer>
      </div>
      <div className="wc-ov-legend" aria-hidden="true">
        <span><i className="bar" style={{ background: 'var(--ov-gold)' }} /> Last 7 days</span>
        <span><i className="bar" style={{ background: 'var(--ov-sage)' }} /> Last 30 days</span>
      </div>
    </>;
  }
  return <Card title="Recent additions" subtitle="New records, 7 vs 30 days" labelledBy="mod-added-heading" className="wc-mod-added-card">{body}</Card>;
}

// The moderator's own recipe workload as one proportional bar.
export function OwnWorkload({ summary, onOpenRecipes }) {
  const parts = [
    { label: 'Need changes', value: summary.changesRequested, color: 'var(--destructive, #b15a3e)' },
    { label: 'Waiting for review', value: summary.pending, color: 'var(--ov-gold)' },
    { label: 'In progress', value: summary.drafts, color: 'var(--primary)' },
  ];
  const total = parts.reduce((sum, part) => sum + part.value, 0);
  if (total === 0) return null;
  return <Card title="Your recipes" subtitle={`${plural(total, 'recipe', 'recipes')} not yet published`} labelledBy="own-recipes-heading" className="wc-own-recipes"
    action={<button type="button" className="wc-ov-link" onClick={onOpenRecipes}>Open recipes <ArrowRight size={14} /></button>}>
    <div className="wc-mod-stack" role="img" aria-label={parts.map((p) => `${p.label} ${p.value}`).join(', ')}>
      {parts.filter((p) => p.value > 0).map((p) => <span key={p.label} style={{ flexGrow: p.value, background: p.color }} title={`${p.label}: ${p.value}`} />)}
    </div>
    <ul className="wc-mod-legend inline">
      {parts.map((p) => <li key={p.label}><i style={{ background: p.color }} /><span>{p.label}</span><b>{p.value}</b></li>)}
    </ul>
    {summary.attention.length > 0 && (
      <ul className="wc-dashboard-recipe-list">{summary.attention.map((item) => <li key={item.id}><strong>{item.title}</strong><small>{item.detail}</small></li>)}</ul>
    )}
  </Card>;
}
