import React, { useMemo, useState } from 'react';
import {
  Area, Bar, CartesianGrid, ComposedChart, Line, ResponsiveContainer, Tooltip, XAxis, YAxis,
} from 'recharts';
import {
  AlertCircle, Download, Flame, Gauge, Link2, RotateCcw, Sparkles, Timer,
} from 'lucide-react';
import { formatUsd, usageFraction, usageLevel } from './aiUsageApi.js';
import {
  PACE_LABELS, costPerRequest, dailySeries, daysUntilReset, downloadUsageCsv,
  featureTotals, pace, relativeTime, requestCount, shortFeatureName,
} from './aiUsageInsights.js';
import { useSharedAiUsage } from './useAiUsage.jsx';
import { Button } from './components/ui/button.jsx';

const number = new Intl.NumberFormat('en-US');
const oneDecimal = new Intl.NumberFormat('en-US', { maximumFractionDigits: 1 });
const monthDay = new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' });
const dateTime = new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });

// Known features keep a fixed icon and colour; anything new takes the next free colour.
const FEATURE_STYLES = Object.freeze({
  'Recipe URL import': { icon: Link2, color: 'var(--aiu-green)' },
  'Spice automation': { icon: Flame, color: 'var(--aiu-clay)' },
  'Time estimate': { icon: Timer, color: 'var(--aiu-gold)' },
});
const FALLBACK_COLORS = ['var(--aiu-sage)', 'var(--aiu-stone)', 'var(--aiu-plum)'];

export function featureStyle(feature, index = 0) {
  return FEATURE_STYLES[feature] || { icon: Sparkles, color: FALLBACK_COLORS[index % FALLBACK_COLORS.length] };
}

const GAUGE_COLORS = { healthy: 'var(--aiu-gold)', 'at-risk': 'var(--aiu-clay)', low: 'var(--aiu-clay)', empty: 'var(--aiu-red)' };

function Donut({ size = 120, stroke = 14, radius = 48, children, segments = [], label }) {
  const circumference = 2 * Math.PI * radius;
  let offset = 0;
  return <div className="wc-aiu-donut" style={{ width: size, height: size }} role="img" aria-label={label}>
    <svg viewBox={`0 0 ${size} ${size}`} width={size} height={size} aria-hidden="true">
      <circle cx={size / 2} cy={size / 2} r={radius} fill="none" stroke="var(--aiu-track)" strokeWidth={stroke} />
      {segments.filter((segment) => segment.fraction > 0).map((segment) => {
        const length = Math.max(0, segment.fraction * circumference - (segments.length > 1 ? 3 : 0));
        const circle = <circle key={segment.key} cx={size / 2} cy={size / 2} r={radius} fill="none" stroke={segment.color}
          strokeWidth={stroke} strokeDasharray={`${length} ${circumference - length}`} strokeDashoffset={-offset}
          strokeLinecap={segments.length > 1 ? 'butt' : 'round'} transform={`rotate(-90 ${size / 2} ${size / 2})`} />;
        offset += segment.fraction * circumference;
        return circle;
      })}
    </svg>
    <div className="wc-aiu-donut-center">{children}</div>
  </div>;
}

export function SummaryCards({ usage, now }) {
  const { perDay, projected, status } = pace(usage, now);
  const percent = Math.round(usageFraction(usage) * 100);
  const features = featureTotals(usage);
  const requests = requestCount(usage);
  const top = features[0];
  const TopIcon = top ? featureStyle(top.feature, 0).icon : Sparkles;
  const resetIn = daysUntilReset(usage, now);
  return <div className="wc-aiu-summary">
    <article className={`wc-aiu-card wc-aiu-remaining wc-aiu-${status}`} aria-label="Budget remaining">
      <Donut label={`${percent}% of budget used`} segments={[{ key: 'used', fraction: usageFraction(usage), color: GAUGE_COLORS[status] }]}>
        <b>{percent}%</b><span>used</span>
      </Donut>
      <div className="wc-aiu-remaining-copy">
        <p className="wc-aiu-eyebrow">Budget remaining</p>
        <p className="wc-aiu-big"><strong>{formatUsd(usage.creditsRemaining)}</strong> <span>of {formatUsd(usage.creditsTotal)}</span></p>
        <p className={`wc-aiu-pill wc-aiu-pill-${status}`}><i aria-hidden="true" /> {PACE_LABELS[status]}</p>
        <p className="wc-aiu-muted">Resets <b>{monthDay.format(new Date(usage.periodEnd))}</b> · in {resetIn} {resetIn === 1 ? 'day' : 'days'}</p>
      </div>
    </article>

    <article className="wc-aiu-card wc-aiu-stat">
      <span className="wc-aiu-tile" style={{ '--c': 'var(--aiu-green)' }} aria-hidden="true"><Sparkles size={17} /></span>
      <p className="wc-aiu-label">Spent this month</p>
      <p className="wc-aiu-value"><strong>{formatUsd(usage.creditsUsed)}</strong> <span>estimated</span></p>
      <p className="wc-aiu-muted">{number.format(requests)} {requests === 1 ? 'request' : 'requests'}{requests > 0 && <> · avg <b>{formatUsd(usage.creditsUsed / requests)}</b> per request</>}{(usage.tokens.input + usage.tokens.output) > 0 && <> · {number.format(usage.tokens.input + usage.tokens.output)} tokens</>}</p>
    </article>

    <article className="wc-aiu-card wc-aiu-stat">
      <span className="wc-aiu-tile" style={{ '--c': 'var(--aiu-gold)' }} aria-hidden="true"><Gauge size={17} /></span>
      <p className="wc-aiu-label">Daily burn rate</p>
      <p className="wc-aiu-value"><strong>{formatUsd(perDay)}</strong> <span>/ day</span></p>
      <p className="wc-aiu-muted">Projected ≈ <b>{formatUsd(projected)}</b> by {monthDay.format(new Date(usage.periodEnd))}</p>
    </article>

    <article className="wc-aiu-card wc-aiu-stat">
      <span className="wc-aiu-tile" style={{ '--c': 'var(--aiu-clay)' }} aria-hidden="true"><TopIcon size={17} /></span>
      <p className="wc-aiu-label">Top feature</p>
      <p className="wc-aiu-value wc-aiu-value-text"><strong>{top ? top.feature : '—'}</strong></p>
      <p className="wc-aiu-muted">{top && usage.creditsUsed
        ? <><b>{Math.round((top.credits / usage.creditsUsed) * 100)}%</b> of spend · {formatUsd(costPerRequest(top))} per request</>
        : 'No usage yet'}</p>
    </article>
  </div>;
}

function ChartTooltip({ active, payload, label }) {
  if (!active || !payload?.length) return null;
  const row = payload[0].payload;
  return <div className="wc-aiu-tooltip">
    <strong>{monthDay.format(new Date(`${row.date}T00:00:00Z`))}</strong>
    {row.credits !== undefined && <span>{formatUsd(row.credits)} that day</span>}
    {row.cumulative !== undefined && <span>{formatUsd(row.cumulative)} spent so far</span>}
    {row.cumulative === undefined && row.projected !== undefined && <span>≈ {formatUsd(row.projected)} projected</span>}
  </div>;
}

/** Three equal steps from 0 that cover `max`, using round step sizes (1, 2, 2.5, 3, 5 × a power of ten). */
export function niceTicks(max) {
  const needed = Math.max(max, 3) / 3;
  const magnitude = 10 ** Math.floor(Math.log10(needed));
  const step = [1, 2, 2.5, 3, 5, 10].map((multiplier) => multiplier * magnitude).find((candidate) => candidate >= needed);
  return [0, step, step * 2, step * 3];
}

export function DailyChart({ usage, now }) {
  const series = useMemo(() => dailySeries(usage, now), [usage, now]);
  const today = series.filter((row) => row.cumulative !== undefined);
  // Weekly labels; the final day only gets one when it is not crowding the previous label.
  const ticks = series.filter((row, index) => index % 7 === 0 || (index === series.length - 1 && index % 7 >= 5)).map((row) => row.date);
  const lastDay = today.at(-1);
  const yTicks = niceTicks(Math.max(...series.map((row) => row.projected ?? row.cumulative ?? 0)));
  return <section className="wc-aiu-card wc-aiu-chart" aria-labelledby="aiu-chart-title">
    <header className="wc-aiu-card-head">
      <div>
        <h2 id="aiu-chart-title">Daily spend</h2>
        <p>{monthDay.format(new Date(usage.periodStart))} – {lastDay ? monthDay.format(new Date(`${lastDay.date}T00:00:00Z`)) : monthDay.format(new Date(usage.periodStart))}, with projection to {monthDay.format(new Date(usage.periodEnd))}</p>
      </div>
      <div className="wc-aiu-legend" aria-hidden="true">
        <span><i className="line" /> Cumulative</span><span><i className="dash" /> Projected</span><span><i className="bar" /> Per day</span>
      </div>
    </header>
    <div className="wc-aiu-plot" aria-hidden="true">
      <ResponsiveContainer width="100%" height={270}>
        <ComposedChart data={series} margin={{ top: 12, right: 12, bottom: 0, left: 0 }}>
          <defs>
            <linearGradient id="aiu-fill" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="var(--aiu-green)" stopOpacity="0.28" />
              <stop offset="100%" stopColor="var(--aiu-green)" stopOpacity="0" />
            </linearGradient>
          </defs>
          <CartesianGrid vertical={false} stroke="var(--border)" strokeDasharray="3 5" />
          <XAxis dataKey="date" ticks={ticks} tickLine={false} axisLine={false} tickMargin={10}
            tickFormatter={(date) => monthDay.format(new Date(`${date}T00:00:00Z`))} />
          <YAxis allowDecimals={false} tickLine={false} axisLine={false} width={60} domain={[0, yTicks[3]]} ticks={yTicks} tickFormatter={formatUsd} />
          <Tooltip content={<ChartTooltip />} cursor={{ stroke: 'var(--border-strong)' }} />
          <Bar dataKey="credits" fill="var(--aiu-bar)" radius={[4, 4, 0, 0]} barSize={9} isAnimationActive={false} />
          <Area type="monotone" dataKey="cumulative" stroke="var(--aiu-line)" strokeWidth={2.5} fill="url(#aiu-fill)"
            dot={false} activeDot={{ r: 5, fill: 'var(--aiu-line)', stroke: 'var(--surface)', strokeWidth: 2 }} isAnimationActive={false} />
          <Line type="linear" dataKey="projected" stroke="var(--aiu-gold)" strokeWidth={2} strokeDasharray="5 5" dot={false} isAnimationActive={false} />
        </ComposedChart>
      </ResponsiveContainer>
    </div>
    <details className="wc-aiu-data">
      <summary>View data table</summary>
      <table>
        <caption>Estimated spend per day this period (UTC)</caption>
        <thead><tr><th scope="col">Date</th><th scope="col">Spend</th><th scope="col">Total so far</th></tr></thead>
        <tbody>{today.map((row) => <tr key={row.date}><td>{row.date}</td><td>{formatUsd(row.credits)}</td><td>{formatUsd(row.cumulative)}</td></tr>)}</tbody>
      </table>
    </details>
  </section>;
}

const PAGE_SIZE = 8;

export function RecentUsage({ usage, now, selected = null, onSelect = () => {} }) {
  const [showAll, setShowAll] = useState(false);
  const features = featureTotals(usage);
  const rows = selected ? usage.recent.filter((entry) => entry.feature === selected) : usage.recent;
  const visible = showAll ? rows : rows.slice(0, PAGE_SIZE);
  const costs = new Map(features.map((row) => [row.feature, costPerRequest(row)]));
  return <section className="wc-aiu-card wc-aiu-activity" aria-labelledby="aiu-activity-title">
    <header className="wc-aiu-card-head">
      <div><h2 id="aiu-activity-title">Recent activity</h2><p>{number.format(rows.length)} {rows.length === 1 ? 'request' : 'requests'}</p></div>
      <div className="wc-aiu-chips" role="group" aria-label="Filter activity by feature">
        <button type="button" aria-pressed={selected === null} onClick={() => onSelect(null)}>All</button>
        {features.map((row) => <button key={row.feature} type="button" aria-pressed={selected === row.feature}
          onClick={() => onSelect(selected === row.feature ? null : row.feature)}>{shortFeatureName(row.feature)}</button>)}
      </div>
    </header>
    {rows.length === 0 ? <p className="wc-aiu-empty">No recent activity{selected ? ` for ${selected}` : ''}.</p> : <>
      <table className="wc-aiu-table">
        <thead><tr><th scope="col">Feature</th><th scope="col">When</th><th scope="col">Avg cost</th><th scope="col">Spend</th></tr></thead>
        <tbody>{visible.map((entry, index) => {
          const { icon: Icon, color } = featureStyle(entry.feature, features.findIndex((row) => row.feature === entry.feature));
          return <tr key={entry.id} style={{ '--c': color }}>
            <td><span className="wc-aiu-tile" aria-hidden="true"><Icon size={15} /></span>{entry.feature}</td>
            <td><strong>{relativeTime(entry.createdAt, now)}</strong><small>{dateTime.format(new Date(entry.createdAt))}</small></td>
            <td>{formatUsd(costs.get(entry.feature) ?? entry.credits)} per request</td>
            <td><span className="wc-aiu-credit">−{formatUsd(entry.credits)}</span></td>
          </tr>;
        })}</tbody>
      </table>
      {rows.length > PAGE_SIZE && <button type="button" className="wc-aiu-more" onClick={() => setShowAll((open) => !open)}>
        {showAll ? 'Show fewer' : `Show all ${rows.length}`}
      </button>}
    </>}
  </section>;
}

/** The whole page body for a loaded usage response. Pure: all inputs are props. */
export function AiUsageView({ usage, now, onRefresh = () => {}, onExport = (data) => downloadUsageCsv(data) }) {
  const [selected, setSelected] = useState(null);
  const level = usageLevel(usage);
  return <>
    <header className="wc-page-head wc-aiu-head">
      <div className="wc-page-head-copy">
        <p className="wc-page-eyebrow">Monitoring</p>
        <h1 id="ai-usage-title">AI usage</h1>
        <p>{monthDay.format(new Date(usage.periodStart))} – {monthDay.format(new Date(Date.parse(usage.periodEnd) - 1))} · Estimated OpenAI spend, from the token counts OpenAI reports for each request.</p>
      </div>
      <div className="wc-page-head-actions wc-aiu-actions">
        <Button variant="outline" size="sm" onClick={() => onExport(usage)} disabled={usage.recent.length === 0}><Download size={14} aria-hidden="true" /> Export CSV</Button>
        <Button size="sm" onClick={onRefresh}><RotateCcw size={14} aria-hidden="true" /> Refresh</Button>
      </div>
    </header>
    <SummaryCards usage={usage} now={now} />
    <div className="wc-aiu-row wc-aiu-row-main">
      <DailyChart usage={usage} now={now} />
    </div>
    <RecentUsage usage={usage} now={now} selected={selected} onSelect={setSelected} />
    {level === 'empty' && <span className="wc-visually-hidden" role="alert">Monthly AI budget reached.</span>}
  </>;
}

export default function AiUsageTab() {
  const state = useSharedAiUsage() || { status: 'loading', usage: null, refresh() {} };
  const now = useMemo(() => Date.now(), [state.usage]); // eslint-disable-line react-hooks/exhaustive-deps

  return <section className="wc-aiu" aria-labelledby="ai-usage-title">
    {state.status === 'loading' && <>
      <header className="wc-page-head wc-aiu-head"><div className="wc-page-head-copy"><p className="wc-page-eyebrow">Monitoring</p><h1 id="ai-usage-title">AI usage</h1></div></header>
      <p role="status">Loading AI usage…</p>
    </>}
    {state.status === 'error' && <>
      <header className="wc-page-head wc-aiu-head"><div className="wc-page-head-copy"><p className="wc-page-eyebrow">Monitoring</p><h1 id="ai-usage-title">AI usage</h1></div>
        <div className="wc-page-head-actions wc-aiu-actions"><Button size="sm" onClick={() => state.refresh()}><RotateCcw size={14} aria-hidden="true" /> Refresh</Button></div></header>
      <p className="wc-ai-error" role="alert"><AlertCircle size={15} aria-hidden="true" /> AI usage could not be loaded. Try refreshing.</p>
    </>}
    {state.status === 'ready' && <AiUsageView usage={state.usage} now={now} onRefresh={() => state.refresh()} />}
  </section>;
}
