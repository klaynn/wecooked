import React, { useMemo, useState } from 'react';
import {
  Bar, CartesianGrid, Cell, ComposedChart, Line, ResponsiveContainer, Tooltip, XAxis, YAxis,
} from 'recharts';

// Moderator chart: records added to the catalog per day (last 30 Manila days), in the same style as the
// admin analytics chart. Descriptive only; no estimate is drawn for moderators.
const SERIES = {
  recipes: { label: 'Recipes', unit: 'recipes' },
  ingredients: { label: 'Ingredients', unit: 'ingredients' },
  substitutions: { label: 'Substitutions', unit: 'substitutions' },
};
const TREND_WINDOW = 7;
const dayFormat = new Intl.DateTimeFormat('en-US', { timeZone: 'UTC', month: 'short', day: 'numeric' });
const longDayFormat = new Intl.DateTimeFormat('en-US', { timeZone: 'UTC', weekday: 'long', month: 'short', day: 'numeric' });
const parse = (localDate) => new Date(`${localDate}T00:00:00.000Z`);
const round1 = (value) => Math.round(value * 10) / 10;

function Tip({ active, payload, series }) {
  if (!active || !payload?.length) return null;
  const row = payload[0].payload;
  return <div className="wc-ov-tooltip">
    <span>{longDayFormat.format(parse(row.localDate))}</span>
    <strong>{row[series]} <small>{SERIES[series].unit}</small></strong>
    <em>{TREND_WINDOW}-day average {row.trend}</em>
  </div>;
}

export default function CatalogActivityChart({ state }) {
  const [series, setSeries] = useState('recipes');
  const buckets = state.status === 'ready' ? state.data.daily.buckets : null;
  const chartData = useMemo(() => (buckets ? buckets.map((bucket, index) => {
    const slice = buckets.slice(Math.max(0, index - TREND_WINDOW + 1), index + 1);
    return { ...bucket, trend: round1(slice.reduce((total, row) => total + row[series], 0) / slice.length) };
  }) : []), [buckets, series]);

  let body;
  if (state.status === 'idle' || state.status === 'loading') {
    body = <p className="wc-ov-empty" role="status">Loading catalog activity…</p>;
  } else if (state.status !== 'ready') {
    body = <p className="wc-ov-empty" role="status">Catalog activity is unavailable.</p>;
  } else {
    const total = buckets.reduce((sum, bucket) => sum + bucket[series], 0);
    const lastIndex = buckets.length - 1;
    body = <>
      <div className="wc-ov-series-tabs" role="group" aria-label="Catalog series">
        {Object.entries(SERIES).map(([key, meta]) => <button key={key} type="button" aria-pressed={series === key}
          onClick={() => setSeries(key)}>{meta.label}</button>)}
      </div>
      <div className="wc-ov-bignum"><strong>{total}</strong><span>{SERIES[series].unit} added in the last 30 days</span></div>
      <div className="wc-ov-chart" aria-hidden="true">
        <ResponsiveContainer width="100%" height={180}>
          <ComposedChart data={chartData} margin={{ top: 12, right: 6, bottom: 0, left: -26 }} barCategoryGap="30%">
            <CartesianGrid vertical={false} stroke="var(--border)" strokeDasharray="3 5" />
            <XAxis dataKey="localDate" tickLine={false} axisLine={false} interval="preserveStartEnd" minTickGap={40}
              tickMargin={10} tickFormatter={(value) => dayFormat.format(parse(value))} />
            <YAxis allowDecimals={false} tickLine={false} axisLine={false} width={44}
              domain={[0, (max) => Math.max(max, 3)]} tickCount={4} />
            <Tooltip content={<Tip series={series} />} cursor={{ fill: 'var(--ov-wash)', radius: 6 }} />
            <Bar dataKey={series} radius={[6, 6, 0, 0]} isAnimationActive={false}>
              {chartData.map((bucket, index) => <Cell key={bucket.localDate}
                fill={index === lastIndex ? 'var(--ov-gold)' : 'var(--ov-bar)'} />)}
            </Bar>
            <Line type="monotone" dataKey="trend" stroke="var(--primary)" strokeWidth={2.75} dot={false}
              activeDot={{ r: 5, stroke: 'var(--surface)', strokeWidth: 2, fill: 'var(--primary)' }} isAnimationActive={false} />
          </ComposedChart>
        </ResponsiveContainer>
      </div>
      <div className="wc-ov-legend" aria-hidden="true">
        <span><i className="bar" /> Added per day</span>
        <span><i className="trend" /> {TREND_WINDOW}-day average</span>
        <span><i className="today" /> Today (partial day)</span>
      </div>
      <details className="wc-ov-data">
        <summary>View data table (30 days)</summary>
        <div className="wc-ov-data-wrap"><table>
          <caption>{SERIES[series].label} added, last 30 Manila calendar days</caption>
          <thead><tr><th scope="col">Manila date</th><th scope="col">Count</th></tr></thead>
          <tbody>{buckets.map((bucket) => <tr key={bucket.localDate}><th scope="row">{bucket.localDate}</th><td>{bucket[series]}</td></tr>)}</tbody>
        </table></div>
      </details>
    </>;
  }
  return <section className="wc-ov-card wc-ov-analytics wc-moderator-activity" aria-labelledby="catalog-activity-heading">
    <header className="wc-ov-card-head">
      <div><h2 id="catalog-activity-heading">Catalog activity</h2><p>Records added per day · Asia/Manila · counts are retained records; the current day is partial.</p></div>
    </header>
    {body}
  </section>;
}
