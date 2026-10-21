import React, { useMemo, useState } from 'react';
import {
  Area, Bar, CartesianGrid, Cell, ComposedChart, Line, Pie, PieChart, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis,
} from 'recharts';
import { ArrowDownRight, ArrowUpRight, Minus } from 'lucide-react';
import { validOverview } from './AnalyticsOverview.jsx';
import { forecastSeries } from './simpleForecast.js';
import { ACTIVITY_KEYS } from './activityApi.js';

const PERIODS = [7, 30, 90];
const SERIES = {
  postsCreated: { label: 'Community posts', unit: 'posts' },
  accountsRegistered: { label: 'New accounts', unit: 'accounts' },
  // Admin-only activity series (separate endpoint); shown once that data has loaded.
  firstPublications: { label: 'First publications', unit: 'recipes published' },
  favoriteAdds: { label: 'Favorite adds', unit: 'favorites' },
  cookFinishAccountDays: { label: 'Cook Finish account-days', unit: 'account-days' },
};
const TREND_WINDOW = 7;

const dayFormat = new Intl.DateTimeFormat('en-US', { timeZone: 'UTC', month: 'short', day: 'numeric' });
const longDayFormat = new Intl.DateTimeFormat('en-US', { timeZone: 'UTC', weekday: 'long', month: 'short', day: 'numeric' });
const weekdayFormat = new Intl.DateTimeFormat('en-US', { timeZone: 'UTC', weekday: 'short' });

const parseLocalDate = (localDate) => new Date(`${localDate}T00:00:00.000Z`);
const tickLabel = (localDate, days) => (days <= 7 ? weekdayFormat : dayFormat).format(parseLocalDate(localDate));
const sum = (buckets, field) => buckets.reduce((total, bucket) => total + bucket[field], 0);
const round1 = (value) => Math.round(value * 10) / 10;
const addDays = (localDate, count) => {
  const next = parseLocalDate(localDate);
  next.setUTCDate(next.getUTCDate() + count);
  return next.toISOString().slice(0, 10);
};

function Delta({ current, previous }) {
  if (previous == null) return <span className="wc-ov-delta flat">No earlier window to compare</span>;
  if (previous === 0) {
    return <span className={`wc-ov-delta ${current > 0 ? 'up' : 'flat'}`}>
      {current > 0 ? <ArrowUpRight size={13} /> : <Minus size={13} />}{current > 0 ? 'New activity' : 'No change'}
    </span>;
  }
  const change = Math.round(((current - previous) / previous) * 100);
  const direction = change > 0 ? 'up' : change < 0 ? 'down' : 'flat';
  const Icon = change > 0 ? ArrowUpRight : change < 0 ? ArrowDownRight : Minus;
  return <span className={`wc-ov-delta ${direction}`}><Icon size={13} />{Math.abs(change)}% vs prior period</span>;
}

function ChartTooltip({ active, payload, series }) {
  if (!active || !payload?.length) return null;
  const row = payload[0].payload;
  if (row.isProjected) {
    return <div className="wc-ov-tooltip">
      <span>{longDayFormat.format(parseLocalDate(row.localDate))} · estimate</span>
      <strong>≈ {row.projected} <small>{SERIES[series].unit}</small></strong>
      <em>likely {row.low}–{row.high}</em>
    </div>;
  }
  return <div className="wc-ov-tooltip">
    <span>{longDayFormat.format(parseLocalDate(row.localDate))}</span>
    <strong>{row[series]} <small>{SERIES[series].unit}</small></strong>
    <em>{TREND_WINDOW}-day average {row.trend}</em>
  </div>;
}

function Placeholder({ message }) {
  return <section className="wc-ov-card wc-ov-analytics" aria-label="Analytics">
    <header className="wc-ov-card-head"><div><h2>Analytics</h2><p>Retained accounts and community posts</p></div></header>
    <p className="wc-ov-empty" role="status">{message}</p>
  </section>;
}

export default function OverviewAnalytics({ state, activity = { status: 'idle', data: null }, initialSeries = 'postsCreated' }) {
  const [days, setDays] = useState(30);
  const [selectedSeries, setSeries] = useState(initialSeries);

  const ready = state.status === 'ready' && validOverview(state.data);
  const baseBuckets = ready ? state.data.daily.buckets : [];
  // Merge the activity series only when it covers exactly the same 90 Manila days.
  const activityBuckets = activity.status === 'ready' ? activity.data.daily.buckets : null;
  const merged = ready && activityBuckets && activityBuckets.length === baseBuckets.length
    && activityBuckets.every((bucket, index) => bucket.localDate === baseBuckets[index].localDate);
  const all = useMemo(() => (merged
    ? baseBuckets.map((bucket, index) => ({ ...bucket, ...Object.fromEntries(ACTIVITY_KEYS.map((key) => [key, activityBuckets[index][key]])) }))
    : baseBuckets), [merged, baseBuckets, activityBuckets]);
  const available = Object.keys(SERIES).filter((key) => key === 'postsCreated' || key === 'accountsRegistered' || merged);
  const series = available.includes(selectedSeries) ? selectedSeries : 'postsCreated';

  // Trailing 7-day average over the full 90-day history, so the trend line is
  // already warmed up on the first visible day of every window.
  const withTrend = useMemo(() => all.map((bucket, index) => {
    const slice = all.slice(Math.max(0, index - TREND_WINDOW + 1), index + 1);
    return {
      ...bucket,
      trend: Object.fromEntries(available.map((key) => [key, round1(sum(slice, key) / slice.length)])),
    };
  }), [all, available.length]);

  const forecast = useMemo(() => forecastSeries(all, series), [all, series]);

  if (!ready) {
    return <Placeholder message={{
      idle: 'Analytics has not loaded yet.',
      loading: 'Loading analytics…',
      denied: 'Analytics access is no longer available.',
      unsupported: 'Analytics is unavailable because source data coverage is unsupported.',
      error: 'Analytics could not be loaded.',
    }[state.status] || 'Analytics could not be loaded.'} />;
  }

  const { accounts, communityPosts, generatedAtUtc } = state.data;
  // Totals come from the merged buckets so the activity series (not in the overview payload) are counted too.
  const selected = PERIODS.includes(days) ? all.slice(-days) : [];
  const history = withTrend.slice(-days).map((bucket) => ({ ...bucket, trend: bucket.trend[series] }));
  // Projected days continue the chart to the right: next 7 days in the 7-day view, next 30 otherwise.
  const horizon = days === 7 ? 'next7' : 'next30';
  const estimate = forecast[horizon];
  const projected = estimate.status === 'ok'
    ? estimate.daily.map((day, index) => ({
      localDate: addDays(all[all.length - 1].localDate, index + 1),
      isProjected: true, projected: day.expected, low: day.low, high: day.high, range: [day.low, day.high],
    }))
    : [];
  const chartData = [...history, ...projected];
  const previous = days * 2 <= all.length ? all.slice(-days * 2, -days) : null;
  const total = sum(selected, series);
  const average = total / selected.length;
  const peak = selected.reduce((best, bucket) => (bucket[series] > best[series] ? bucket : best), selected[0]);
  const hasData = total > 0;
  const lastIndex = history.length - 1;
  const other = series === 'accountsRegistered' ? 'postsCreated' : 'accountsRegistered';
  const roles = [
    ['User', accounts.byRole.user, 'user'],
    ['Moderator', accounts.byRole.moderator, 'moderator'],
    ['Admin', accounts.byRole.admin, 'admin'],
  ];
  const roleColors = { user: 'var(--ov-sage)', moderator: 'var(--ov-gold)', admin: 'var(--primary)' };
  const updated = new Intl.DateTimeFormat('en-US', { timeZone: 'Asia/Manila', hour: 'numeric', minute: '2-digit' }).format(new Date(generatedAtUtc));

  return <section className="wc-ov-card wc-ov-analytics" aria-label="Analytics">
    <header className="wc-ov-card-head">
      <div><h2>Analytics</h2><p>Retained accounts, posts and catalog activity · Asia/Manila · updated {updated}. Counts are retained records, not usage; the current day is partial.</p></div>
      <div className="wc-ov-segment" role="group" aria-label="Reporting period">
        {PERIODS.map((value) => <button key={value} type="button" aria-pressed={days === value}
          onClick={() => setDays(value)}>{value} days</button>)}
      </div>
    </header>

    <div className="wc-ov-analytics-body">
      <div className="wc-ov-analytics-main">
        <div className="wc-ov-series-tabs" role="group" aria-label="Chart series">
          {available.map((key) => [key, SERIES[key]]).map(([key, meta]) => <button key={key} type="button" aria-pressed={series === key}
            onClick={() => setSeries(key)}>{meta.label}</button>)}
        </div>
        <div className="wc-ov-bignum">
          <strong>{total}</strong>
          <span>{SERIES[series].unit} in the last {days} days</span>
          <Delta current={total} previous={previous ? sum(previous, series) : null} />
        </div>

        <div className="wc-ov-chart" aria-hidden="true">
          <ResponsiveContainer width="100%" height={200}>
            <ComposedChart data={chartData} margin={{ top: 12, right: 6, bottom: 0, left: -26 }} barCategoryGap={days > 30 ? '18%' : '30%'}>
              <CartesianGrid vertical={false} stroke="var(--border)" strokeDasharray="3 5" />
              <XAxis dataKey="localDate" tickLine={false} axisLine={false} interval="preserveStartEnd"
                minTickGap={days <= 7 ? 4 : 40} tickMargin={10} tickFormatter={(value) => tickLabel(value, days)} />
              <YAxis allowDecimals={false} tickLine={false} axisLine={false} width={44}
                domain={[0, (max) => Math.max(max, 3)]} tickCount={4} />
              {projected.length > 0 && <ReferenceLine x={history[lastIndex].localDate} stroke="var(--text-muted)" strokeDasharray="2 4"
                label={{ value: 'Estimate →', position: 'insideTopRight', fill: 'var(--text-muted)', fontSize: 11 }} />}
              <Tooltip content={<ChartTooltip series={series} />} cursor={{ fill: 'var(--ov-wash)', radius: 6 }} />
              {projected.length > 0 && <Area type="monotone" dataKey="range" stroke="none" fill="var(--ov-sage)" fillOpacity={0.1} isAnimationActive={false} />}
              <Bar dataKey={series} stackId="day" radius={[6, 6, 0, 0]} isAnimationActive={false}>
                {chartData.map((bucket, index) => <Cell key={bucket.localDate}
                  fill={index === lastIndex ? 'var(--ov-gold)' : 'var(--ov-bar)'} />)}
              </Bar>
              {projected.length > 0 && <Bar dataKey="projected" stackId="day" radius={[6, 6, 0, 0]} isAnimationActive={false}
                fill="var(--ov-sage)" fillOpacity={0.45} />}
              <Line type="monotone" dataKey="trend" stroke="var(--primary)" strokeWidth={2.75} dot={false}
                activeDot={{ r: 5, stroke: 'var(--surface)', strokeWidth: 2, fill: 'var(--primary)' }} isAnimationActive={false} />
            </ComposedChart>
          </ResponsiveContainer>
        </div>
        <div className="wc-ov-legend" aria-hidden="true">
          <span><i className="bar" /> Daily {SERIES[series].unit}</span>
          <span><i className="trend" /> {TREND_WINDOW}-day average</span>
          <span><i className="today" /> Today (partial day)</span>
          {projected.length > 0 && <span><i className="projected" /> Estimate, next {projected.length} days (shaded: likely range)</span>}
        </div>

        <details className="wc-ov-data">
          <summary>View data table ({days} days)</summary>
          <div className="wc-ov-data-wrap"><table>
            <caption>{SERIES[series].label}, last {days} Manila calendar days</caption>
            <thead><tr><th scope="col">Manila date</th><th scope="col">Count</th></tr></thead>
            <tbody>{selected.map((bucket) => <tr key={bucket.localDate}><th scope="row">{bucket.localDate}</th><td>{bucket[series]}</td></tr>)}
              {projected.map((day) => <tr key={day.localDate}><th scope="row">{day.localDate} (estimate)</th><td>≈ {day.projected} (likely {day.low}–{day.high})</td></tr>)}</tbody>
          </table></div>
        </details>
      </div>

      <aside className="wc-ov-rail" aria-label="Analytics highlights">
        <div className="wc-ov-rail-card">
          <span className="wc-ov-rail-label">Daily average</span>
          <strong>{average >= 10 ? Math.round(average) : average.toFixed(1)}</strong>
          <small>{hasData ? `Best day: ${peak[series]} on ${dayFormat.format(parseLocalDate(peak.localDate))}` : 'No activity in this window'}</small>
        </div>
        <div className="wc-ov-rail-card" aria-label="Estimate">
          <span className="wc-ov-rail-label">Estimate · {SERIES[series].label}</span>
          {[['next7', 'Next 7 days'], ['next30', 'Next 30 days']].map(([key, label]) => {
            const result = forecast[key];
            return <p key={key}><small>{label}</small>{' '}
              {result.status === 'ok'
                ? <><strong>≈ {result.expected}</strong> <small>(likely {result.low}–{result.high})</small></>
                : <small>{result.status === 'insufficient_history' ? 'Not enough history yet' : 'No reliable estimate'}</small>}
            </p>;
          })}
          <small>Based on retained records; shown only when the weekly estimate is at least as good as “same as last week” over the last 4 weeks. The 30-day figure reuses that check.</small>
        </div>
        <div className="wc-ov-rail-card">
          <span className="wc-ov-rail-label">{SERIES[other].label}</span>
          <strong>{sum(selected, other)}</strong>
          <Delta current={sum(selected, other)} previous={previous ? sum(previous, other) : null} />
        </div>
        <div className="wc-ov-rail-card donut">
          <span className="wc-ov-rail-label">Accounts by role</span>
          <div className="wc-ov-donut">
            <div className="wc-ov-donut-chart" role="img" aria-label={roles.map(([name, value]) => `${value} ${name.toLowerCase()}`).join(', ')}>
              <PieChart width={92} height={92}>
                <Pie data={accounts.total ? roles.map(([name, value]) => ({ name, value })) : [{ name: 'None', value: 1 }]}
                  dataKey="value" innerRadius={30} outerRadius={44} paddingAngle={accounts.total ? 3 : 0} stroke="none" isAnimationActive={false}>
                  {(accounts.total ? roles : [['None', 1, 'none']]).map(([name, , key]) => <Cell key={name} fill={roleColors[key] || 'var(--surface-strong)'} />)}
                </Pie>
              </PieChart>
              <span><strong>{accounts.total}</strong></span>
            </div>
            <ul>{roles.map(([name, value, key]) => <li key={key}><i style={{ background: roleColors[key] }} />{name}<b>{value}</b></li>)}</ul>
          </div>
        </div>
        <dl className="wc-ov-facts">
          <div><dt>Active status</dt><dd>{accounts.byStatus.active}</dd></div>
          <div><dt>Suspended</dt><dd>{accounts.byStatus.suspended}</dd></div>
          <div><dt>Retained posts</dt><dd>{communityPosts.retainedTotal}</dd></div>
        </dl>
      </aside>
    </div>
  </section>;
}
