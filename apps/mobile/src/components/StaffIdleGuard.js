import { useEffect } from 'react';
import { AppState } from 'react-native';
import { useAuth } from '../context/AuthContext';
import { useToast } from '../context/ToastContext';
import { api } from '../api/client';
import { staffActivity } from '../session/staffIdleMonitor';

const CHECK_EVERY_MS = 15 * 1000;
const WARNING_TEXT = 'You will be signed out in about 2 minutes because of inactivity. Touch the screen to stay signed in.';

/**
 * Renders nothing. For moderator and admin accounts only: keeps the server session
 * alive while the person is touching the app, and shows a toast shortly before the
 * 30 minute idle limit. Members are unaffected.
 */
export default function StaffIdleGuard() {
  const { user } = useAuth();
  const toast = useToast();
  const isStaff = user?.role === 'moderator' || user?.role === 'admin';
  const userId = user?.id;

  useEffect(() => {
    if (!isStaff) return undefined;
    staffActivity.reset();
    // GET /users/me is the lightest authenticated read; a rejected one is handled by the
    // client's normal refresh-or-sign-out path, which raises the sign-in notice.
    staffActivity.setKeepAlive(() => { void api.get('/users/me').catch(() => {}); });

    let warned = false;
    let pinged = false;
    const tick = () => {
      const { phase } = staffActivity.check();
      if (phase === 'warning' && !warned) {
        warned = true;
        toast.show(WARNING_TEXT, { tone: 'info' });
      } else if (phase === 'active') {
        warned = false;
        pinged = false;
      } else if (phase === 'expired' && !pinged) {
        // The server has (or is about to) end the session: one request makes the app notice now.
        pinged = true;
        void api.get('/users/me').catch(() => {});
      }
    };
    const timer = setInterval(tick, CHECK_EVERY_MS);
    // A phone that slept wakes with a stale clock; look again as soon as the app is back.
    const sub = AppState.addEventListener('change', (next) => { if (next === 'active') tick(); });
    return () => {
      clearInterval(timer);
      sub.remove();
      staffActivity.setKeepAlive(null);
    };
  }, [isStaff, userId, toast]);

  return null;
}
