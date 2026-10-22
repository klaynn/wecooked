import React from 'react';
import { flushSync } from 'react-dom';
import { Sun, Moon, Monitor } from 'lucide-react';
import { Button } from './components/ui/button.jsx';

/**
 * Applies a theme change, growing the new theme out from the clicked control with the
 * View Transitions API when the browser supports it and motion is not reduced.
 */
export function applyTheme(theme, event, onChange) {
  const rect = event.currentTarget.getBoundingClientRect();
  const root = document.documentElement;
  root.style.setProperty('--theme-reveal-x', `${rect.left + rect.width / 2}px`);
  root.style.setProperty('--theme-reveal-y', `${rect.top + rect.height / 2}px`);
  const reducedMotion = document.querySelector('.wc-admin')?.classList.contains('wc-reduce-motion')
    || window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
  if (!document.startViewTransition || reducedMotion) {
    onChange?.(theme);
    return;
  }
  document.startViewTransition(() => flushSync(() => onChange?.(theme)));
}

export function ThemeControl({ value = 'system', onChange }) {
  return <div className="wc-theme-control" role="group" aria-label="Color theme">
    {[['light', Sun], ['dark', Moon], ['system', Monitor]].map(([theme, Icon]) => (
      <Button key={theme} variant="ghost" size="icon" aria-label={`${theme[0].toUpperCase()}${theme.slice(1)} theme`}
        aria-pressed={value === theme} onClick={(event) => applyTheme(theme, event, onChange)}><Icon size={15} aria-hidden="true" /></Button>
    ))}
  </div>;
}
