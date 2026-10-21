import { useCallback, useEffect, useRef, useState } from 'react';
import {
  listStaffNotifications, markAllStaffNotificationsRead, markStaffNotificationRead,
} from './staffNotificationsApi.js';
import { withRead } from './staffNotifications.js';

// Admin and moderator notifications for the header bell. Polls while the portal is open and
// again whenever the window regains focus; a failed poll keeps the last good list.
export default function useStaffNotifications({ enabled = true, intervalMs = 60000 } = {}) {
  const [state, setState] = useState({ items: [], unread: 0, status: 'idle' });
  const alive = useRef(true);

  const refresh = useCallback(async () => {
    try {
      const data = await listStaffNotifications();
      if (alive.current) setState({ items: data.notifications || [], unread: data.unreadCount || 0, status: 'ready' });
    } catch {
      if (alive.current) setState((current) => ({ ...current, status: current.items.length ? 'ready' : 'error' }));
    }
  }, []);

  useEffect(() => {
    alive.current = true;
    if (!enabled) return undefined;
    refresh();
    const timer = setInterval(refresh, intervalMs);
    const onFocus = () => refresh();
    window.addEventListener('focus', onFocus);
    return () => { alive.current = false; clearInterval(timer); window.removeEventListener('focus', onFocus); };
  }, [enabled, intervalMs, refresh]);

  const markRead = useCallback(async (id) => {
    setState((current) => {
      const target = current.items.find((item) => item.id === id);
      if (!target || target.readAt) return current;
      return { ...current, items: withRead(current.items, id), unread: Math.max(0, current.unread - 1) };
    });
    try { await markStaffNotificationRead(id); } catch { refresh(); }
  }, [refresh]);

  const markAllRead = useCallback(async () => {
    setState((current) => ({
      ...current, unread: 0, items: current.items.map((item) => (item.readAt ? item : { ...item, readAt: new Date().toISOString() })),
    }));
    try { await markAllStaffNotificationsRead(); } catch { refresh(); }
  }, [refresh]);

  return { ...state, refresh, markRead, markAllRead };
}
