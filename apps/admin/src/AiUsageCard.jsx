import React from 'react';
import { ArrowRight, Sparkles, TriangleAlert } from 'lucide-react';
import { usageFraction, usageLevel } from './aiUsageApi.js';
import { useSharedAiUsage } from './useAiUsage.jsx';

const number = new Intl.NumberFormat('en-US');
const resetFormat = new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' });

export function AiUsageMeter({ usage }) {
  const level = usageLevel(usage);
  const percent = Math.round(usageFraction(usage) * 100);
  return <>
    <div className="wc-ai-figures">
      <span><b>{number.format(usage.creditsUsed)}</b> used</span>
      <span><b>{number.format(usage.creditsRemaining)}</b> left</span>
    </div>
    <div className={`wc-ai-meter wc-ai-${level}`} role="progressbar" aria-label="AI credits used"
      aria-valuemin={0} aria-valuemax={usage.creditsTotal} aria-valuenow={usage.creditsUsed}
      aria-valuetext={`${number.format(usage.creditsUsed)} of ${number.format(usage.creditsTotal)} credits used`}>
      <span style={{ width: `${percent}%` }} />
    </div>
    <p className="wc-ai-note">
      {level === 'empty' && 'No credits left. AI features are paused until the allowance resets.'}
      {level === 'low' && 'Running low on credits. '}
      {level !== 'empty' && `${number.format(usage.creditsTotal)} credits this period · resets ${resetFormat.format(new Date(usage.periodEnd))}`}
    </p>
  </>;
}

/** Sidebar card. Reads the shared usage state owned by the shell. */
export default function AiUsageCard({ state: stateProp }) {
  const shared = useSharedAiUsage();
  const state = stateProp || shared || { status: 'loading', usage: null };
  return <div className="wc-assistant-card" aria-label="AI assistant credits">
    <strong><Sparkles size={14} aria-hidden="true" /> AI credits</strong>
    {state.status === 'ready' && <AiUsageMeter usage={state.usage} />}
    {state.status === 'loading' && <p>Loading usage…</p>}
    {state.status === 'error' && <p>Usage is unavailable right now.</p>}
  </div>;
}

/** Warning banner for the Overview page; renders nothing while credits are healthy. */
export function AiUsageAlert({ onNavigate }) {
  const shared = useSharedAiUsage();
  if (!shared || shared.status !== 'ready' || shared.level === 'ok') return null;
  const empty = shared.level === 'empty';
  return <div className={`wc-ai-alert wc-ai-alert-${shared.level}`} role={empty ? 'alert' : 'status'}>
    <TriangleAlert size={16} aria-hidden="true" />
    <span>{empty
      ? 'AI credits are used up. AI features are paused until the allowance resets.'
      : `AI credits are running low — ${number.format(shared.usage.creditsRemaining)} of ${number.format(shared.usage.creditsTotal)} left.`}</span>
    {onNavigate && <button type="button" onClick={() => onNavigate('ai-usage')}>View usage <ArrowRight size={13} aria-hidden="true" /></button>}
  </div>;
}
