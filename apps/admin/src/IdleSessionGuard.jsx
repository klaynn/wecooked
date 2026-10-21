import React, { useEffect, useRef, useState } from 'react';
import { createIdleMonitor } from './idleTimeout.js';

const ACTIVITY_EVENTS = ['pointerdown', 'keydown', 'wheel', 'touchstart'];
const CHECK_EVERY_MS = 5000;

function minutesAndSeconds(ms) {
  const total = Math.max(0, Math.ceil(ms / 1000));
  const minutes = Math.floor(total / 60);
  const seconds = String(total % 60).padStart(2, '0');
  return `${minutes}:${seconds}`;
}

/**
 * Renders nothing while the person is active. Two minutes before the idle
 * limit it shows a countdown with "Stay signed in"; at the limit it calls
 * onTimeout (the parent signs the tab out).
 */
export default function IdleSessionGuard({ onTimeout, onKeepAlive }) {
  const [warning, setWarning] = useState(null);
  const monitor = useRef(null);
  const dialog = useRef(null);
  const timeoutRef = useRef(onTimeout);
  const keepAliveRef = useRef(onKeepAlive);
  timeoutRef.current = onTimeout;
  keepAliveRef.current = onKeepAlive;

  useEffect(() => {
    let storage = null;
    try { storage = window.localStorage; } catch { /* blocked */ }
    const idle = createIdleMonitor({ storage, onKeepAlive: () => keepAliveRef.current?.() });
    monitor.current = idle;
    const onActivity = () => idle.markActivity();
    for (const name of ACTIVITY_EVENTS) window.addEventListener(name, onActivity, { passive: true });

    function tick() {
      const status = idle.check();
      if (status.phase === 'expired') {
        setWarning(null);
        timeoutRef.current?.();
      } else if (status.phase === 'warning') {
        setWarning(status.remainingMs);
      } else {
        setWarning(null);
      }
    }
    const timer = window.setInterval(tick, CHECK_EVERY_MS);
    // A sleeping laptop wakes with a stale clock: re-check as soon as it is visible.
    const onVisible = () => { if (document.visibilityState === 'visible') tick(); };
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', onVisible);
      for (const name of ACTIVITY_EVENTS) window.removeEventListener(name, onActivity);
    };
  }, []);

  // Count down smoothly once the warning is up.
  useEffect(() => {
    if (warning === null) return undefined;
    const timer = window.setInterval(() => setWarning((ms) => (ms === null ? null : Math.max(0, ms - 1000))), 1000);
    return () => window.clearInterval(timer);
  }, [warning === null]);

  useEffect(() => {
    const current = dialog.current;
    if (!current) return undefined;
    if (warning !== null && !current.open) current.showModal();
    if (warning === null && current.open) current.close();
    return undefined;
  }, [warning === null]);

  if (warning === null) return <dialog ref={dialog} className="wc-modal-overlay wc-account-dialog" aria-label="Session timeout" />;
  return (
    <dialog
      ref={dialog}
      className="wc-modal-overlay wc-account-dialog"
      aria-label="Session timeout"
      onCancel={(event) => { event.preventDefault(); monitor.current?.stayActive(); setWarning(null); }}
    >
      <div className="wc-modal wc-modal-sm" role="alertdialog" aria-live="assertive">
        <h2 className="wc-serif">Still there?</h2>
        <p className="wc-delete-desc">
          For your security you’ll be signed out in <strong>{minutesAndSeconds(warning)}</strong> because there has been no activity.
        </p>
        <div className="wc-modal-actions">
          <button type="button" className="wc-btn-secondary" onClick={() => timeoutRef.current?.()}>Sign out now</button>
          <button
            type="button"
            className="wc-btn-primary"
            autoFocus
            onClick={() => { monitor.current?.stayActive(); setWarning(null); }}
          >
            Stay signed in
          </button>
        </div>
      </div>
    </dialog>
  );
}
