import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { AI_USAGE_EVENT, getAiUsage, usageLevel } from './aiUsageApi.js';

const REFRESH_MS = 60000;
const LOADING = Object.freeze({ status: 'loading', usage: null });

/**
 * Fetches AI credit usage once and keeps it fresh: every minute, whenever an AI
 * action fires AI_USAGE_EVENT, and when the tab regains focus. A failed refresh
 * keeps the last good numbers instead of blanking the UI.
 */
export function useAiUsage({ enabled = true } = {}) {
  const [state, setState] = useState(LOADING);

  const refresh = useCallback(() => getAiUsage()
    .then((usage) => setState({ status: 'ready', usage }))
    .catch(() => setState((current) => (current.usage ? current : { status: 'error', usage: null }))), []);

  useEffect(() => {
    if (!enabled) return undefined;
    refresh();
    const timer = window.setInterval(refresh, REFRESH_MS);
    const onVisible = () => { if (document.visibilityState === 'visible') refresh(); };
    window.addEventListener(AI_USAGE_EVENT, refresh);
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener(AI_USAGE_EVENT, refresh);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [enabled, refresh]);

  const level = state.usage ? usageLevel(state.usage) : null;
  return useMemo(() => ({ ...state, level, refresh }), [state, level, refresh]);
}

const AiUsageContext = createContext(null);

/** The shell calls useAiUsage() once and provides the result to everything below it. */
export function AiUsageProvider({ value, children }) {
  return <AiUsageContext.Provider value={value}>{children}</AiUsageContext.Provider>;
}

/** Shared usage state from the nearest AiUsageProvider (null outside the shell). */
export function useSharedAiUsage() {
  return useContext(AiUsageContext);
}
