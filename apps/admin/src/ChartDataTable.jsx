import React from 'react';

const dayFormat = new Intl.DateTimeFormat('en-US', { timeZone: 'UTC', weekday: 'short', month: 'short', day: 'numeric' });

// "2026-09-24" -> "Thu, Sep 24". Dates are Manila calendar days, formatted without a timezone shift.
export const tableDay = (localDate) => dayFormat.format(new Date(`${localDate}T00:00:00.000Z`));

// The text version of a daily chart: one row per day with a small bar so the busy days stand out.
// rows: [{ key, label, value, bar?, estimate?, today? }]. `bar` is the number the bar is sized by.
export default function ChartDataTable({ caption, rows, valueLabel = 'Count' }) {
  const max = Math.max(1, ...rows.map((row) => row.bar ?? 0));
  return <div className="wc-ov-data-wrap"><table className="wc-ov-table">
    <caption>{caption}</caption>
    <thead><tr><th scope="col">Date</th><th scope="col">{valueLabel}</th></tr></thead>
    <tbody>{rows.map((row) => <tr key={row.key} className={[row.estimate && 'estimate', row.today && 'today'].filter(Boolean).join(' ') || undefined}>
      <th scope="row">{row.label}</th>
      <td style={{ '--w': `${Math.round(((row.bar ?? 0) / max) * 100)}%` }}>{row.value}</td>
    </tr>)}</tbody>
  </table></div>;
}
