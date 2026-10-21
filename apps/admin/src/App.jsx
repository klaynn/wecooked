import React, { Suspense, lazy, useState, useEffect } from 'react';
import {
  LayoutDashboard, ChefHat, Users, X, Menu, Search, Bell, Sun, Moon, Monitor,
  Leaf, Check, CheckCircle2, LogOut, Mail, Lock, Eye, EyeOff,
  AlertCircle, ArrowRight, User, Settings, HelpCircle,
  Accessibility, ChevronDown, Carrot, ShieldAlert, Replace, ShieldCheck, UserCog, ScrollText, MessagesSquare,
  ArrowUpRight, Download, CalendarDays, ChevronRight,
} from 'lucide-react';
import { useCallback, useRef } from 'react';
import { flushSync } from 'react-dom';
import { useBackendAuth } from './backendAuth.js';
import IdleSessionGuard from './IdleSessionGuard.jsx';
import { listRecipes } from './recipeApi.js';
import { loadAnalyticsOverview, validOverview, selectedDailyBuckets } from './AnalyticsOverview.jsx';
import OverviewAnalytics from './OverviewAnalytics.jsx';
import RecipeFavoritesForecast from './RecipeFavoritesForecast.jsx';
import { loadActivity, loadRecipeFavorites } from './activityApi.js';
import { loadOverviewCounts, loadLatestSubstitutions } from './overviewData.js';
import { categoryLabel, regionLabel } from './recipeOptions.js';
import IngredientsTab from './IngredientsTab.jsx';
import SubstitutionsTab from './SubstitutionsTab.jsx';
import SubstitutionGaps from './SubstitutionGaps.jsx';
import CatalogHealth from './CatalogHealth.jsx';
import CatalogActivityChart from './CatalogActivityChart.jsx';
import { loadSubstitutionGaps, loadCatalogOverview, loadCatalogActivity } from './catalogInsightsApi.js';
import RecipesTab from './RecipesTab.jsx';
const UsersTab = lazy(() => import('./UsersTab.jsx'));
const StaffManagementTab = lazy(() => import('./StaffManagementTab.jsx'));
const CommunityTab = lazy(() => import('./CommunityTab.jsx'));
import useStaffNotifications from './useStaffNotifications.js';
import { notificationTab, relativeTime, repeatLabel, unreadBadge } from './staffNotifications.js';
const AuditLogsTab = lazy(() => import('./AuditLogsTab.jsx'));
import {
  ConsumerScreen,
  FieldErrors,
  PendingState,
  PasswordRequirements,
  RejectedState,
  StaffBootstrapError,
  StaffPortalAuthScreen,
  StaffPortalScreenStyles,
  SupportingAuthFrame,
  VerifyEmailState,
} from './StaffPortalScreens.jsx';
import {
  applyAsModerator,
  changeBackendPassword,
  getStaffState,
  requestBackendPasswordReset,
  resetBackendPassword,
  resendBackendVerification,
  updateBackendName,
} from './staffApi.js';
import { getCatalogPolicy, getPortalDestination, getSafeNavigation } from './portalPolicy.js';
import { staffErrorMessage, staffFieldErrors } from './staffErrorMessage.js';
import { retryModeratorApplication } from './staffOnboarding.js';
import { MfaRecoveryCodesScreen, MfaRequiredScreen, MfaSettingsSection } from './StaffMfaScreens.jsx';
import { mfaGateRequired } from './staffMfa.js';
const RecipeReviewQueue = lazy(() => import('./RecipeReviewQueue.jsx'));
import { listRecipeReviewQueue } from './recipeApi.js';
import { ProbationContext, describeProbation, summarizeOwnRecipes, useProbation } from './moderatorProbation.js';
import {
  backendStaffIdentity,
  hasStaffAuthErrors,
  passwordRequirementState,
  resetTokenFromHash,
  validateCurrentPassword,
  validateStaffName,
} from './staffContracts.js';
import { completeStaffPasswordChange, updateStaffName } from './staffAccountActions.js';
import { Button } from './components/ui/button.jsx';
import { Card } from './components/ui/card.jsx';

const DISPLAY_PREFS_KEY = 'wecooked-admin-display-prefs';

export function ThemeControl({ value = 'system', onChange }) {
  function changeTheme(theme, event) {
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

  return <div className="wc-theme-control" role="group" aria-label="Color theme">
    {[['light', Sun], ['dark', Moon], ['system', Monitor]].map(([theme, Icon]) => (
      <Button key={theme} variant="ghost" size="icon" aria-label={`${theme[0].toUpperCase()}${theme.slice(1)} theme`}
        aria-pressed={value === theme} onClick={(event) => changeTheme(theme, event)}><Icon size={15} aria-hidden="true" /></Button>
    ))}
  </div>;
}

export function containDialogTab(event) {
  if (event.key !== 'Tab') return;
  const dialog = event.currentTarget;
  const controls = Array.from(dialog.querySelectorAll('button, a[href], input, select, textarea, [tabindex]'))
    .filter((node) => !node.disabled && node.tabIndex >= 0 && node.getClientRects().length);
  const first = controls[0];
  const last = controls[controls.length - 1];
  const active = dialog.ownerDocument.activeElement;
  if (controls.length && ((!event.shiftKey && active === last) || (event.shiftKey && active === first))) {
    event.preventDefault();
    (event.shiftKey ? last : first).focus();
  }
}

export function StaffShell({ identity, navigation, account, theme, onThemeChange, activeTab, onNavigate = () => {}, children }) {
  const [narrow, setNarrow] = useState(false);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [notice, setNotice] = useState('');
  const [searchOpen, setSearchOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [notificationsOpen, setNotificationsOpen] = useState(false);
  const staffNotifications = useStaffNotifications({ enabled: identity?.role === 'admin' || identity?.role === 'moderator' });
  const drawer = useRef(null);
  const menuTrigger = useRef(null);
  const role = identity?.role === 'admin' ? 'ADMIN' : identity?.role === 'moderator' ? 'MODERATOR' : 'STAFF';
  const searchablePages = role === 'ADMIN'
    ? [['overview', 'Overview'], ['recipes', 'Recipes'], ['ingredients', 'Ingredients'], ['substitutions', 'Substitutions'], ['users', 'Users'], ['staff', 'Staff management'], ['community', 'Community'], ['audit-logs', 'Audit logs']]
    : [['moderator-home', 'Overview'], ['recipes', 'Recipes'], ['ingredients', 'Ingredients'], ['substitutions', 'Substitutions']];
  const currentPage = (searchablePages.find(([id]) => id === activeTab) || searchablePages[0])[1];
  const todayLabel = new Intl.DateTimeFormat('en-US', { weekday: 'short', month: 'short', day: 'numeric' }).format(new Date());
  const searchResults = searchablePages.filter(([, label]) => label.toLowerCase().includes(searchQuery.trim().toLowerCase()));
  useEffect(() => {
    const media = window.matchMedia('(max-width: 900px)');
    const change = () => { setNarrow(media.matches); setDrawerOpen(false); };
    change();
    media.addEventListener('change', change);
    return () => media.removeEventListener('change', change);
  }, []);
  useEffect(() => {
    const handleShortcut = (event) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k') {
        event.preventDefault();
        setSearchOpen(true);
        setNotificationsOpen(false);
      } else if (event.key === 'Escape') {
        setSearchOpen(false);
        setNotificationsOpen(false);
      }
    };
    window.addEventListener('keydown', handleShortcut);
    return () => window.removeEventListener('keydown', handleShortcut);
  }, []);
  useEffect(() => {
    const dialog = drawer.current;
    if (!dialog) return;
    if (drawerOpen && !dialog.open) dialog.showModal();
    if (!drawerOpen && dialog.open) dialog.close();
  }, [drawerOpen, narrow]);
  const sidebar = <aside className="wc-sidebar wc-staff-sidebar">
    <div className="wc-brand">
      <span className="wc-brand-badge"><img className="wc-brand-image" src="/brand/wecooked-pan-icon.png" alt="" /></span>
      <span className="wc-brand-copy">
        <span className="wc-brand-name">WeCooked</span>
        <span className="wc-brand-subtitle">{role === 'ADMIN' ? 'ADMIN CONSOLE' : `${role} CONSOLE`}</span>
      </span>
    </div>
    {narrow && <Button className="wc-drawer-close" variant="ghost" size="icon" aria-label="Close navigation" onClick={() => setDrawerOpen(false)}><X size={17} /></Button>}
    <div className="wc-shell-navigation" onClick={(event) => { if (event.target.closest('button')) setDrawerOpen(false); }}>{navigation}</div>
    <div className="wc-sidebar-footer" onClick={(event) => {
      if (event.target.closest('.wc-dropdown-item, .wc-signout-item')) setDrawerOpen(false);
    }}>{account}</div>
  </aside>;
  return <div className="wc-shell-layout">
    {narrow ? <dialog ref={drawer} className="wc-nav-drawer" aria-label={`${role} navigation`} onKeyDown={containDialogTab}
      onCancel={(event) => { event.preventDefault(); setDrawerOpen(false); }}
      onClose={() => {
        setDrawerOpen(false);
        if (!document.querySelector('.wc-account-dialog[open]')) menuTrigger.current?.focus();
      }}
      onClick={(event) => { if (event.target === event.currentTarget) setDrawerOpen(false); }}>{sidebar}</dialog> : sidebar}
    <div className="wc-shell-body">
      <header className="wc-shell-header">
        <Button ref={menuTrigger} className="wc-mobile-menu" variant="ghost" size="icon" aria-label="Open navigation"
          aria-haspopup="dialog" aria-expanded={drawerOpen} onClick={() => setDrawerOpen(true)}><Menu size={18} /></Button>
        <span className="wc-mobile-role">{role}</span>
        <nav className="wc-breadcrumb" aria-label="Breadcrumb"><span>{role === 'ADMIN' ? 'Admin' : 'Staff'}</span><ChevronRight size={12} aria-hidden="true" /><strong aria-current="page">{currentPage}</strong></nav>
        <Button className="wc-shell-search" variant="outline" size="sm" aria-label="Search dashboard sections" aria-expanded={searchOpen}
          onClick={() => { setSearchOpen((open) => !open); setNotificationsOpen(false); }}><Search size={15} /><span>Search recipes, ingredients, users…</span><kbd>⌘ K</kbd></Button>
        <div className="wc-shell-header-actions">
          <span className="wc-date-chip"><CalendarDays size={14} aria-hidden="true" />{todayLabel}</span>
          <Button className="wc-notifications-trigger" variant="ghost" size="icon" aria-label={unreadBadge(staffNotifications.unread) ? `Notifications, ${staffNotifications.unread} unread` : 'Notifications'} aria-expanded={notificationsOpen}
            onClick={() => { setNotificationsOpen((open) => !open); setSearchOpen(false); if (!notificationsOpen) staffNotifications.refresh(); }}><Bell size={16} />{unreadBadge(staffNotifications.unread) && <span className="wc-bell-badge" aria-hidden="true">{unreadBadge(staffNotifications.unread)}</span>}</Button>
          <ThemeControl value={theme} onChange={onThemeChange} />
        </div>
      </header>
      {searchOpen && <div className="wc-shell-popover wc-shell-search-popover" role="dialog" aria-label="Search dashboard sections">
        <label className="wc-shell-popover-search"><Search size={16} /><input autoFocus value={searchQuery} onChange={(event) => setSearchQuery(event.target.value)} placeholder="Find a workspace…" /></label>
        <div className="wc-shell-search-results">{searchResults.length ? searchResults.map(([tab, label]) => <button key={tab} type="button" onClick={() => { onNavigate(tab); setSearchOpen(false); setSearchQuery(''); }}>{label}<ArrowRight size={14} /></button>) : <p>No matching workspace.</p>}</div>
        <button className="wc-shell-popover-close" type="button" onClick={() => setSearchOpen(false)}>Close</button>
      </div>}
      {notificationsOpen && <div className="wc-shell-popover wc-shell-notifications" role="dialog" aria-label="Notifications">
        <div className="wc-notif-head">
          <strong>Notifications</strong>
          {staffNotifications.unread > 0 && <button type="button" className="wc-notif-markall" onClick={staffNotifications.markAllRead}>Mark all read</button>}
        </div>
        {staffNotifications.status === 'error' && <p>Notifications couldn’t load. <button type="button" className="wc-notif-markall" onClick={staffNotifications.refresh}>Try again</button></p>}
        {staffNotifications.status !== 'error' && staffNotifications.items.length === 0 && <p>{staffNotifications.status === 'ready' ? 'You’re all caught up.' : 'Loading…'}</p>}
        {staffNotifications.items.length > 0 && <ul className="wc-notif-list">
          {staffNotifications.items.map((item) => <li key={item.id}>
            <button type="button" className={item.readAt ? 'read' : 'unread'} onClick={() => {
              staffNotifications.markRead(item.id);
              onNavigate(notificationTab(item, identity?.role));
              setNotificationsOpen(false);
            }}>
              {!item.readAt && <span className="wc-notif-dot" aria-label="Unread" />}
              <span className="wc-notif-text">
                <strong>{item.title}{repeatLabel(item) && <em> {repeatLabel(item)}</em>}</strong>
                <span>{item.body}</span>
                <small>{relativeTime(item.createdAt)}</small>
              </span>
            </button>
          </li>)}
        </ul>}
      </div>}
      {notice && <div className="wc-shell-notice" role="status"><span>{notice}</span><Button variant="ghost" size="icon" aria-label="Dismiss message" onClick={() => setNotice('')}><X size={15} /></Button></div>}
      <main className="wc-main wc-staff-main" id="staff-main">{children}</main>
    </div>
  </div>;
}

const ADMIN_NAV = [
  ['Main', [['overview', 'Overview', LayoutDashboard]]],
  ['Catalog', [['recipes', 'Recipes', ChefHat, 'recipes'], ['ingredients', 'Ingredients', Carrot, 'ingredients'], ['substitutions', 'Substitutions', Replace, 'substitutions']]],
  ['Management', [['users', 'Users', Users, 'users'], ['staff', 'Staff management', UserCog], ['community', 'Community', MessagesSquare]]],
  ['Monitoring', [['audit-logs', 'Audit logs', ScrollText]]],
];

export function AdminNavigation({ tab, setTab, counts, pendingReviewCount = 0 }) {
  return (
    <nav className="wc-nav" aria-label="Admin workspace">
      {ADMIN_NAV.map(([section, items]) => (
        <div className="wc-nav-group" key={section}>
          <p className="wc-nav-section-label">{section}</p>
          {items.map(([id, label, Icon, countKey]) => (
            <button key={id} className={`wc-nav-item ${tab === id ? 'active' : ''}`}
              onClick={() => setTab(id)} aria-current={tab === id ? 'page' : undefined}>
              <Icon size={17} /> <span className="wc-nav-label">{label}</span>
              {countKey && counts?.[countKey] != null && <span className="wc-nav-badge">{counts[countKey]}</span>}
              {id === 'recipes' && pendingReviewCount > 0 && <span className="wc-nav-badge" aria-label={`${pendingReviewCount} recipes awaiting review`}>{pendingReviewCount} to review</span>}
            </button>
          ))}
        </div>
      ))}
    </nav>
  );
}

function authoritativePaginationTotal(pagination) {
  const total = pagination?.total;
  if (!Number.isSafeInteger(total) || total < 0) {
    throw new Error('Dashboard response has an invalid pagination total.');
  }
  return total;
}

export async function loadRecipeDashboardData(request = listRecipes) {
  try {
    const { recipes, pagination } = await request({
      status: 'all', sort: 'newest', page: 1, limit: 100,
    });
    return {
      status: 'ready',
      total: authoritativePaginationTotal(pagination),
      latest: recipes.slice(0, 4),
    };
  } catch {
    return { status: 'error', total: 0, latest: [] };
  }
}

// Thin wrappers around window.storage that NEVER throw synchronously and never
// reject -- window.storage itself may be missing in some rendering contexts,
// and a raw `window.storage.set(...)` call would throw before `.catch()` can
// even attach. Falling back to "do nothing" here means the app keeps working
// for the current session even if persistence isn't available.
async function safeGet(key, shared = false) {
  try {
    if (!window.storage) return { value: window.localStorage.getItem(key) };
    const r = await window.storage.get(key, shared);
    return r || null;
  } catch (e) {
    return null;
  }
}
async function safeSet(key, value, shared = false) {
  try {
    if (!window.storage) { window.localStorage.setItem(key, value); return true; }
    await window.storage.set(key, value, shared);
    return true;
  } catch (e) {
    return false;
  }
}
async function safeDelete(key, shared = false) {
  try {
    if (!window.storage) return false;
    await window.storage.delete(key, shared);
    return true;
  } catch (e) {
    return false;
  }
}

// Shown while a lazily loaded area (charts, admin-only tabs) downloads.
function LazyArea({ children }) {
  return (
    <Suspense fallback={<div className="wc-loading" role="status" aria-live="polite">Loading…</div>}>
      {children}
    </Suspense>
  );
}

function WeCookedAdminApp() {
  // Backend local auth is the authoritative gate for this dashboard and for
  // every WeCooked REST API call.
  const backend = useBackendAuth();

  const [tab, setTab] = useState('overview');
  const [staffState, setStaffState] = useState({ status: 'idle', data: null, error: '' });
  const [applicationNotice, setApplicationNotice] = useState('');
  const staffRequestRef = useRef(0);
  // Recipe inventory remains on the catalog API. Fixed account and post
  // aggregates come from one server-authoritative analytics response.
  //
  // The "Cuisines" breakdown widget was removed in M3 when `cuisine` left the
  // Recipe domain. A replacement region/category visualization waits on a
  // content-classification milestone — showing one now would be misleading
  // (no existing recipe is classified yet).
  const [recipeStats, setRecipeStats] = useState({ status: 'idle', total: 0, latest: [] });
  const [analyticsState, setAnalyticsState] = useState({ status: 'idle', data: null });
  const [activityState, setActivityState] = useState({ status: 'idle', data: null });
  const [recipeFavoritesState, setRecipeFavoritesState] = useState({ status: 'idle', data: null });
  const [overviewCounts, setOverviewCounts] = useState(null);
  const navCounts = {
    recipes: recipeStats.status === 'ready' ? recipeStats.total : null,
    ingredients: overviewCounts?.ingredients ?? null,
    substitutions: overviewCounts?.substitutions ?? null,
    users: overviewCounts?.users ?? null,
  };
  const [latestSubstitutions, setLatestSubstitutions] = useState({ status: 'idle', items: [] });

  const [authNotice, setAuthNotice] = useState('');
  const [confirmLogout, setConfirmLogout] = useState(false);
  const [profileMenuOpen, setProfileMenuOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [pendingReviewCount, setPendingReviewCount] = useState(0);
  const [helpOpen, setHelpOpen] = useState(false);
  const [displayOpen, setDisplayOpen] = useState(false);
  const [displayPrefs, setDisplayPrefs] = useState({ theme: 'system', reduceMotion: false });
  const [systemDark, setSystemDark] = useState(false);
  useEffect(() => {
    const media = window.matchMedia?.('(prefers-color-scheme: dark)');
    if (!media) return undefined;
    const change = () => setSystemDark(media.matches);
    change();
    media.addEventListener('change', change);
    return () => media.removeEventListener('change', change);
  }, []);
  const [prefsLoaded, setPrefsLoaded] = useState(false);

  const [resetToken, setResetToken] = useState(() => resetTokenFromHash(window.location.hash));

  function removeResetTokenFromUrl() {
    const url = new URL(window.location.href);
    url.hash = '';
    window.history.replaceState({}, '', url.pathname + url.search);
  }

  function clearResetLink() {
    setResetToken(null);
    removeResetTokenFromUrl();
  }

  const refreshStaffState = useCallback(async ({ showLoading = true } = {}) => {
    const requestId = ++staffRequestRef.current;
    if (showLoading) setStaffState((current) => ({ ...current, status: 'loading', error: '' }));
    try {
      const data = await getStaffState();
      if (requestId === staffRequestRef.current) setStaffState({ status: 'ready', data, error: '' });
      return data;
    } catch (error) {
      if (requestId === staffRequestRef.current) {
        setStaffState({ status: 'error', data: null, error: staffErrorMessage(error) });
      }
      throw error;
    }
  }, []);

  useEffect(() => {
    if (backend.status !== 'authenticated') {
      staffRequestRef.current += 1;
      setStaffState({ status: 'idle', data: null, error: '' });
      return undefined;
    }
    let cancelled = false;
    const requestId = ++staffRequestRef.current;
    setStaffState((current) => ({ ...current, status: 'loading', error: '' }));
    getStaffState()
      .then((data) => {
        if (!cancelled && requestId === staffRequestRef.current) {
          setStaffState({ status: 'ready', data, error: '' });
        }
      })
      .catch((error) => {
        if (!cancelled && requestId === staffRequestRef.current) {
          setStaffState({ status: 'error', data: null, error: staffErrorMessage(error) });
        }
      });
    return () => { cancelled = true; };
  }, [backend.status, backend.user?.id]);

  useEffect(() => {
    const mode = staffState.data?.mode;
    if (mode !== 'admin' && mode !== 'moderator') return;
    setTab((current) => getSafeNavigation(mode, current));
  }, [staffState.data?.mode]);

  useEffect(() => {
    // Recipe stats for the Overview tab, straight from the REST API — no
    // Firestore. The Overview keeps loading and failure distinct from real zero values.
    if (backend.status !== 'authenticated' || backend.user?.role !== 'admin') return undefined;
    let cancelled = false;
    setRecipeStats((current) => ({ ...current, status: 'loading' }));
    (async () => {
      const nextState = await loadRecipeDashboardData();
      if (!cancelled) setRecipeStats(nextState);
    })();
    return () => { cancelled = true; };
  }, [backend.status, backend.user?.role]);

  useEffect(() => {
    if (tab !== 'overview' || backend.status !== 'authenticated' || backend.user?.role !== 'admin') {
      setAnalyticsState({ status: 'idle', data: null });
      setActivityState({ status: 'idle', data: null });
      setRecipeFavoritesState({ status: 'idle', data: null });
      return undefined;
    }
    let cancelled = false;
    setAnalyticsState({ status: 'loading', data: null });
    setActivityState({ status: 'loading', data: null });
    setRecipeFavoritesState({ status: 'loading', data: null });
    (async () => {
      const nextState = await loadAnalyticsOverview();
      if (!cancelled) setAnalyticsState(nextState);
    })();
    // The extra series and per-recipe favorites load independently: a failure there never hides the overview.
    loadActivity().then((next) => { if (!cancelled) setActivityState(next); });
    loadRecipeFavorites().then((next) => { if (!cancelled) setRecipeFavoritesState(next); });
    return () => { cancelled = true; };
  }, [tab, backend.status, backend.user?.role, backend.user?.id]);

  useEffect(() => {
    // Read-only totals for the Overview tiles and sidebar badges (existing REST lists, one row each).
    // Refreshed on every tab change so badges reflect edits; each total fails independently.
    if (backend.status !== 'authenticated' || backend.user?.role !== 'admin') return undefined;
    let cancelled = false;
    loadOverviewCounts().then((counts) => { if (!cancelled) setOverviewCounts(counts); });
    return () => { cancelled = true; };
  }, [tab, backend.status, backend.user?.role, backend.user?.id]);

  useEffect(() => {
    if (tab !== 'overview' || backend.status !== 'authenticated' || backend.user?.role !== 'admin') return undefined;
    let cancelled = false;
    setLatestSubstitutions((current) => (current.status === 'ready' ? current : { status: 'loading', items: [] }));
    loadLatestSubstitutions().then((result) => { if (!cancelled) setLatestSubstitutions(result); });
    return () => { cancelled = true; };
  }, [tab, backend.status, backend.user?.role, backend.user?.id]);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      const p = await safeGet(DISPLAY_PREFS_KEY, false);
      if (p && p.value && !cancelled) {
        try {
          const parsed = JSON.parse(p.value);
          setDisplayPrefs({ theme: ['light', 'dark', 'system'].includes(parsed.theme) ? parsed.theme : 'system', reduceMotion: parsed.reduceMotion === true });
        } catch (e) { /* corrupt data, keep defaults */ }
      }
      if (!cancelled) setPrefsLoaded(true);
    })();
    return () => { cancelled = true; };
  }, []);

  useEffect(() => {
    if (!prefsLoaded) return;
    safeSet(DISPLAY_PREFS_KEY, JSON.stringify(displayPrefs), false);
  }, [displayPrefs, prefsLoaded]);

  async function registerAndApply({ name, email, password }) {
    setApplicationNotice('');
    // Registration issues no session. The applicant verifies their email, signs
    // in, and submits the Moderator application from the signed-in state.
    await backend.register({ name, email, password });
    setAuthNotice(
      'Account created. Verify your email using the link we sent, then sign in to submit your Moderator application.',
    );
    return { registered: true };
  }

  async function signIn({ email, password }) {
    // Backend login is authoritative — it throws on bad credentials, a
    // suspended account, or the API being unreachable, and the sign-in form
    // surfaces that message.
    setAuthNotice('');
    const outcome = await backend.login(email, password);
    // An enrolled account must answer an MFA challenge before any session exists.
    return outcome?.mfaRequired === true ? { mfaRequired: true } : true;
  }

  async function forgotStaffPassword(email) {
    await requestBackendPasswordReset(email);
  }

  // The server ends staff sessions after 30 idle minutes; sign this tab out first, with a reason.
  async function signOutIdle() {
    await backend.logout();
    setProfileMenuOpen(false);
    setApplicationNotice('');
    setStaffState({ status: 'idle', data: null, error: '' });
    setAuthNotice('You were signed out after 30 minutes of inactivity. Sign in again to continue.');
  }

  async function signOut() {
    await backend.logout();
    setProfileMenuOpen(false);
    setApplicationNotice('');
    setStaffState({ status: 'idle', data: null, error: '' });
  }

  async function submitModeratorApplication(details) {
    const state = await retryModeratorApplication({
      apply: () => applyAsModerator(details),
      refresh: () => refreshStaffState({ showLoading: false }),
    });
    setApplicationNotice('');
    return state;
  }

  async function resendModeratorVerification() {
    if (!backend.user?.email) throw new Error('The current account email is unavailable.');
    return resendBackendVerification(backend.user.email);
  }

  const refreshAuthority = useCallback(() => {
    backend.refreshUser().catch(() => {});
    refreshStaffState({ showLoading: false }).catch(() => {});
  }, [backend.refreshUser, refreshStaffState]);

  async function updateProfile({ name }) {
    return updateStaffName({
      requestUpdate: updateBackendName,
      refreshUser: backend.refreshUser,
    }, name);
  }

  async function changePassword({ currentPassword, newPassword }) {
    await completeStaffPasswordChange({
      requestChange: changeBackendPassword,
      clearSession: backend.clearSession,
    }, { currentPassword, newPassword });
    setSettingsOpen(false);
    setAuthNotice('Your password was updated. Sign in again with your new password.');
  }

  function updateDisplayPrefs(patch) {
    setDisplayPrefs((prev) => ({ ...prev, ...patch }));
  }

  // The REST-hydrated backend user is the sole displayed Staff identity.
  const identity = backend.user ? { ...backendStaffIdentity(backend.user), role: backend.user.role } : null;

  const portalDestination = getPortalDestination(staffState.data?.mode);
  const catalogPolicy = getCatalogPolicy(staffState.data?.mode);

  // The nav badge and Overview callout need the pending count before the Recipes tab is opened.
  useEffect(() => {
    if (portalDestination !== 'admin') { setPendingReviewCount(0); return undefined; }
    let cancelled = false;
    listRecipeReviewQueue({ page: 1, limit: 1 })
      .then(({ pagination }) => { if (!cancelled) setPendingReviewCount(pagination?.total ?? 0); })
      .catch(() => { /* the queue itself reports load errors; the badge just stays hidden */ });
    return () => { cancelled = true; };
  }, [portalDestination]);

  return (
    <div className={`wc-admin ${['admin', 'moderator'].includes(portalDestination) ? 'wc-staff-authenticated' : ''} ${displayPrefs.theme === 'dark' || (displayPrefs.theme === 'system' && systemDark) ? 'wc-dark' : ''} ${displayPrefs.reduceMotion ? 'wc-reduce-motion' : ''}`}>
      <style>{`
        .wc-admin {
          --cream: #FAF9F6;
          --parchment: #F1ECE1;
          --sage-deep: #4A5D4E;
          --sage-mid: #6B8069;
          --sage-light: #C0D5C2;
          --ink: #2A2F28;
          --stone: #8C8577;
          --stone-light: #DAD3C4;
          --saffron: #C9962E;
          --clay: #B15A3E;
          --field-bg: #FFFFFF;
          font-family: 'Inter', -apple-system, sans-serif;
          color: var(--ink);
          background: var(--cream);
          min-height: 100vh;
          display: flex;
          width: 100%;
        }
        .wc-admin.wc-dark {
          --cream: #1E211D;
          --parchment: #262B24;
          --sage-mid: #7C9478;
          --sage-light: #9DBB9C;
          --ink: #EDEAE0;
          --stone: #A39C8C;
          --stone-light: #3A392F;
          --saffron: #D9A64B;
          --clay: #C97558;
          --field-bg: #2F342B;
        }
        .wc-admin.wc-dark .wc-nav-item.active { background: rgba(240,236,225,0.14); color: var(--cream); }
        .wc-admin.wc-dark .wc-auth-panel { background: rgba(38,43,36,0.65); border-color: rgba(255,255,255,0.08); }
        .wc-admin.wc-dark .wc-auth-input-wrap { background: rgba(255,255,255,0.06); border-color: rgba(255,255,255,0.14); }
        .wc-admin.wc-dark .wc-auth-badge { background: var(--sage-light); }
        .wc-admin.wc-dark .wc-auth-switch button { color: var(--sage-light); }
        .wc-admin.wc-reduce-motion *,
        .wc-admin.wc-reduce-motion *::before,
        .wc-admin.wc-reduce-motion *::after {
          transition: none !important;
          animation: none !important;
        }
        .wc-admin * { box-sizing: border-box; }
        .wc-admin h1, .wc-admin h2, .wc-admin .wc-serif {
          font-family: Inter, -apple-system, sans-serif;
        }
        .wc-admin button { font-family: inherit; cursor: pointer; }
        .wc-admin input, .wc-admin select, .wc-admin textarea {
          font-family: inherit;
          font-size: 14px;
        }
        .wc-sidebar {
          width: 220px;
          flex-shrink: 0;
          background: var(--sage-deep);
          color: var(--cream);
          display: flex;
          flex-direction: column;
          padding: 24px 16px;
          min-height: 100vh;
        }
        .wc-brand {
          display: flex;
          align-items: center;
          gap: 10px;
          padding: 0 8px 28px 8px;
        }
        .wc-brand-badge {
          width: 34px; height: 34px;
          border-radius: 50%;
          background: var(--sage-light);
          display: flex; align-items: center; justify-content: center;
          flex-shrink: 0;
        }
        .wc-brand-name {
          font-size: 17px;
          letter-spacing: 0.02em;
        }
        .wc-brand-sub {
          font-size: 10.5px;
          color: var(--sage-light);
          letter-spacing: 0.08em;
          text-transform: uppercase;
          margin-top: 1px;
        }
        .wc-nav {
          display: flex;
          flex-direction: column;
          gap: 2px;
        }
        .wc-nav-item {
          display: flex;
          align-items: center;
          gap: 11px;
          padding: 10px 12px;
          border-radius: 8px;
          background: transparent;
          border: none;
          color: var(--sage-light);
          font-size: 14px;
          font-weight: 500;
          text-align: left;
          transition: background 0.15s ease, color 0.15s ease;
        }
        .wc-nav-item:hover { background: rgba(250,249,246,0.08); color: var(--cream); }
        .wc-nav-item.active { background: var(--cream); color: var(--sage-deep); font-weight: 600; }
        .wc-sidebar-footer {
          margin-top: auto;
          padding-top: 16px;
          border-top: 1px solid rgba(250,249,246,0.15);
          display: flex;
          flex-direction: column;
          gap: 2px;
        }
        .wc-profile {
          position: relative;
          margin-bottom: 6px;
        }
        .wc-profile-btn {
          display: flex;
          align-items: center;
          gap: 9px;
          width: 100%;
          background: none;
          border: none;
          padding: 6px 8px;
          border-radius: 8px;
          text-align: left;
        }
        .wc-profile-btn:hover { background: rgba(250,249,246,0.08); }
        .wc-profile-avatar {
          width: 30px; height: 30px;
          flex-shrink: 0;
          border-radius: 50%;
          background: var(--saffron);
          color: white;
          display: flex; align-items: center; justify-content: center;
          font-size: 11.5px;
          font-weight: 700;
          letter-spacing: 0.02em;
        }
        .wc-profile-info {
          display: flex;
          flex-direction: column;
          min-width: 0;
          flex: 1;
        }
        .wc-profile-name {
          font-size: 12.5px;
          font-weight: 600;
          color: var(--cream);
          white-space: nowrap;
          overflow: hidden;
          text-overflow: ellipsis;
        }
        .wc-profile-email {
          font-size: 11px;
          color: var(--sage-light);
          opacity: 0.85;
          white-space: nowrap;
          overflow: hidden;
          text-overflow: ellipsis;
        }
        .wc-profile-chevron { color: var(--sage-light); flex-shrink: 0; transition: transform 0.15s ease; }
        .wc-profile-chevron.open { transform: rotate(180deg); }
        .wc-profile-backdrop { position: fixed; inset: 0; z-index: 59; }
        .wc-profile-dropdown {
          position: absolute;
          bottom: calc(100% + 6px);
          left: 0;
          width: 236px;
          background: var(--cream);
          border-radius: 12px;
          box-shadow: 0 12px 32px rgba(42,47,40,0.25);
          padding: 6px;
          z-index: 60;
          display: flex;
          flex-direction: column;
        }
        .wc-dropdown-item {
          display: flex;
          align-items: center;
          gap: 10px;
          width: 100%;
          background: none;
          border: none;
          padding: 9px 10px;
          border-radius: 8px;
          font-size: 13px;
          font-weight: 500;
          color: var(--ink);
          text-align: left;
        }
        .wc-dropdown-item:hover { background: var(--parchment); }
        .wc-dropdown-item.danger { color: var(--clay); }
        .wc-dropdown-item.danger:hover { background: #E9D3CB; }
        .wc-dropdown-divider { height: 1px; background: var(--stone-light); margin: 5px 4px; }
        .wc-dropdown-hint {
          font-size: 11.5px;
          color: var(--stone);
          padding: 6px 10px 4px;
          line-height: 1.4;
        }
        .wc-reset-btn {
          background: none; border: none;
          color: var(--sage-light);
          font-size: 12px;
          padding: 6px 8px;
          text-decoration: underline;
          text-underline-offset: 2px;
        }
        .wc-reset-btn:hover { color: var(--cream); }

        .wc-main {
          flex: 1;
          padding: 32px 40px 60px;
          min-width: 0;
        }
        .wc-topbar {
          display: flex;
          align-items: center;
          justify-content: space-between;
          margin-bottom: 28px;
          gap: 16px;
          flex-wrap: wrap;
        }
        .wc-topbar h1 {
          font-size: 26px;
          font-weight: 700;
          margin: 0;
        }
        .wc-topbar-actions { display: flex; gap: 10px; align-items: center; }
        .wc-search {
          position: relative;
        }
        .wc-search input {
          padding: 9px 12px 9px 34px;
          border-radius: 8px;
          border: 1px solid var(--stone-light);
          background: var(--parchment);
          width: 220px;
          color: var(--ink);
        }
        .wc-search input::placeholder { color: var(--stone); }
        .wc-search svg {
          position: absolute; left: 11px; top: 50%; transform: translateY(-50%);
          color: var(--stone);
        }
        .wc-btn-primary {
          display: flex; align-items: center; gap: 6px;
          background: var(--sage-deep);
          color: var(--cream);
          border: none;
          padding: 9px 16px;
          border-radius: 8px;
          font-size: 14px;
          font-weight: 600;
        }
        .wc-btn-primary:hover { background: var(--sage-mid); }

        .wc-metric-grid {
          display: grid;
          grid-template-columns: repeat(4, 1fr);
          gap: 16px;
          margin-bottom: 24px;
        }
        .wc-metric-card {
          background: var(--parchment);
          border-radius: 12px;
          padding: 18px 20px;
          border: 1px solid var(--stone-light);
        }
        .wc-metric-label {
          font-size: 12px;
          color: var(--stone);
          text-transform: uppercase;
          letter-spacing: 0.06em;
          margin-bottom: 8px;
        }
        .wc-metric-value {
          font-size: 30px;
          font-weight: 700;
          line-height: 1;
        }
        .wc-metric-delta {
          font-size: 12px;
          color: var(--sage-mid);
          margin-top: 8px;
          display: flex; align-items: center; gap: 4px;
        }

        .wc-panels {
          display: grid;
          grid-template-columns: 1.6fr 1fr;
          gap: 20px;
        }
        .wc-panels-secondary { margin-top: 20px; }
        .wc-card {
          background: var(--parchment);
          border-radius: 12px;
          border: 1px solid var(--stone-light);
          padding: 20px 22px;
        }
        .wc-card h2 {
          font-size: 17px;
          font-weight: 700;
          margin: 0 0 16px 0;
        }
        .wc-activity-list { list-style: none; margin: 0; padding: 0; }
        .wc-activity-list li {
          display: flex; gap: 10px;
          padding: 10px 0;
          border-bottom: 1px solid var(--stone-light);
          font-size: 13.5px;
        }
        .wc-activity-list li:last-child { border-bottom: none; }
        .wc-activity-list .wc-leaf-dot { color: var(--sage-mid); flex-shrink: 0; margin-top: 2px; }
        .wc-activity-time { color: var(--stone); font-size: 12px; white-space: nowrap; margin-left: auto; padding-left: 8px; }

        .wc-empty-inline { color: var(--stone); font-size: 13.5px; padding: 8px 0; }
        .wc-toprecipe-list { list-style: none; margin: 0; padding: 0; }
        .wc-toprecipe-list li {
          display: flex; align-items: center; justify-content: space-between; gap: 12px;
          padding: 10px 0;
          border-bottom: 1px solid var(--stone-light);
          font-size: 13.5px;
        }
        .wc-toprecipe-list li:last-child { border-bottom: none; }
        .wc-toprecipe-title { font-weight: 600; color: var(--ink); }
        .wc-toprecipe-saves { color: var(--stone); font-size: 12.5px; white-space: nowrap; flex-shrink: 0; }
        .wc-donut-wrap { margin: 0 -8px; }
        .wc-donut-legend {
          display: flex; flex-wrap: wrap; gap: 8px 16px;
          justify-content: center;
          margin-top: 4px;
          font-size: 12.5px; color: var(--ink);
        }
        .wc-donut-legend-item { display: flex; align-items: center; gap: 6px; }
        .wc-donut-dot { width: 9px; height: 9px; border-radius: 50%; flex-shrink: 0; }

        .wc-table-wrap {
          background: var(--parchment);
          border-radius: 12px;
          border: 1px solid var(--stone-light);
          overflow: hidden;
        }
        table.wc-table { width: 100%; border-collapse: collapse; }
        .wc-table th {
          text-align: left;
          font-size: 11.5px;
          text-transform: uppercase;
          letter-spacing: 0.05em;
          color: var(--stone);
          padding: 12px 18px;
          border-bottom: 1px solid var(--stone-light);
          font-weight: 600;
        }
        .wc-table td {
          padding: 13px 18px;
          border-bottom: 1px solid var(--stone-light);
          font-size: 14px;
        }
        .wc-table tr:last-child td { border-bottom: none; }
        .wc-table tr:hover td { background: rgba(74,93,78,0.04); }
        .wc-pill {
          display: inline-block;
          padding: 3px 10px;
          border-radius: 999px;
          font-size: 12px;
          font-weight: 600;
        }
        .wc-pill.easy, .wc-pill.active { background: var(--sage-light); color: var(--sage-deep); }
        .wc-pill.medium { background: #EFE0B8; color: #8A6A16; }
        .wc-pill.hard, .wc-pill.inactive { background: #E9D3CB; color: var(--clay); }
        .wc-tag {
          display: inline-block;
          padding: 2px 8px;
          border-radius: 999px;
          font-size: 11px;
          background: var(--sage-light);
          color: var(--sage-deep);
          margin: 2px 4px 2px 0;
        }
        .wc-row-actions { display: flex; gap: 6px; justify-content: flex-end; }
        .wc-icon-btn {
          background: none; border: none;
          padding: 6px;
          border-radius: 6px;
          color: var(--stone);
          display: flex;
        }
        .wc-icon-btn:hover { background: var(--sage-light); color: var(--sage-deep); }
        .wc-icon-btn.danger:hover { background: #E9D3CB; color: var(--clay); }
        .wc-confirm-row { display: flex; gap: 8px; align-items: center; justify-content: flex-end; font-size: 12.5px; }
        .wc-confirm-row button {
          border: none; border-radius: 6px; padding: 5px 10px; font-size: 12px; font-weight: 600;
        }
        .wc-confirm-yes { background: var(--clay); color: white; }
        .wc-confirm-no { background: var(--stone-light); color: var(--ink); }

        .wc-empty {
          padding: 48px 20px;
          text-align: center;
          color: var(--stone);
        }
        .wc-empty svg { margin-bottom: 10px; color: var(--sage-mid); }

        .wc-modal-overlay {
          position: fixed; inset: 0;
          background: rgba(42,47,40,0.45);
          display: flex; align-items: center; justify-content: center;
          z-index: 50;
          padding: 20px;
        }
        .wc-modal {
          background: var(--cream);
          border-radius: 14px;
          width: 100%;
          max-width: 440px;
          padding: 26px 26px 22px;
          max-height: 88vh;
          overflow-y: auto;
        }
        .wc-modal-sm { max-width: 380px; }
        .wc-delete-desc { font-size: 13.5px; color: var(--stone); line-height: 1.5; margin: 10px 0 22px; }
        .wc-modal-header {
          display: flex; align-items: center; justify-content: space-between;
          margin-bottom: 18px;
        }
        .wc-modal-header h2 { font-size: 19px; margin: 0; }
        .wc-modal-close { background: none; border: none; color: var(--stone); padding: 4px; }
        .wc-field { margin-bottom: 14px; }
        .wc-field label {
          display: block; font-size: 12.5px; font-weight: 600;
          color: var(--sage-deep); margin-bottom: 5px;
        }
        .wc-field input, .wc-field select {
          width: 100%;
          padding: 9px 11px;
          border-radius: 8px;
          border: 1px solid var(--stone-light);
          background: var(--field-bg);
          color: var(--ink);
        }
        .wc-field-row { display: flex; gap: 12px; }
        .wc-field-row .wc-field { flex: 1; }
        .wc-chip-group { display: flex; flex-wrap: wrap; gap: 6px; }
        .wc-chip {
          border: 1px solid var(--stone-light);
          background: var(--field-bg);
          padding: 5px 11px;
          border-radius: 999px;
          font-size: 12.5px;
          color: var(--stone);
        }
        .wc-chip.selected {
          background: var(--sage-deep);
          color: var(--cream);
          border-color: var(--sage-deep);
        }
        .wc-status-toggle { display: flex; gap: 8px; }
        .wc-status-toggle button {
          flex: 1;
          padding: 9px;
          border-radius: 8px;
          border: 1px solid var(--stone-light);
          background: var(--field-bg);
          color: var(--stone);
          font-size: 13px;
          font-weight: 600;
        }
        .wc-status-toggle button.selected.active-opt { background: var(--sage-light); color: var(--sage-deep); border-color: var(--sage-light); }
        .wc-status-toggle button.selected.inactive-opt { background: #E9D3CB; color: var(--clay); border-color: #E9D3CB; }
        .wc-modal-actions {
          display: flex; justify-content: flex-end; gap: 10px; margin-top: 18px;
        }
        .wc-btn-secondary {
          background: none; border: 1px solid var(--stone-light);
          padding: 9px 16px; border-radius: 8px; font-size: 14px; color: var(--ink);
        }
        .wc-btn-danger {
          display: flex; align-items: center; gap: 6px;
          background: var(--clay); color: white; border: none;
          padding: 9px 16px; border-radius: 8px; font-size: 14px; font-weight: 600;
        }
        .wc-btn-danger:hover { opacity: 0.9; }

        .wc-settings-divider { height: 1px; background: var(--stone-light); margin: 22px 0 16px; }
        .wc-settings-subhead { font-size: 15px; font-weight: 700; margin: 0 0 12px; }
        .wc-settings-success {
          display: flex; align-items: center; gap: 6px;
          color: var(--sage-deep); font-size: 12.5px; margin-bottom: 12px; font-weight: 600;
        }

        .wc-help-list { display: flex; flex-direction: column; gap: 16px; margin-bottom: 4px; }
        .wc-help-q { font-size: 13.5px; font-weight: 700; color: var(--sage-deep); margin-bottom: 4px; }
        .wc-help-a { font-size: 13px; color: var(--ink); opacity: 0.85; line-height: 1.5; }

        .wc-textarea {
          width: 100%;
          padding: 9px 11px;
          border-radius: 8px;
          border: 1px solid var(--stone-light);
          background: var(--field-bg);
          color: var(--ink);
          font-family: inherit;
          font-size: 14px;
          resize: vertical;
        }

        .wc-display-row {
          display: flex; align-items: center; justify-content: space-between; gap: 16px;
          padding: 14px 0; border-bottom: 1px solid var(--stone-light);
        }
        .wc-display-row:last-of-type { border-bottom: none; }
        .wc-display-label { font-size: 14px; font-weight: 600; color: var(--ink); }
        .wc-display-sub { font-size: 12.5px; color: var(--stone); margin-top: 2px; }
        .wc-toggle {
          width: 42px; height: 24px; border-radius: 999px;
          background: var(--stone-light); border: none; position: relative; flex-shrink: 0; padding: 0;
        }
        .wc-toggle.on { background: var(--sage-deep); }
        .wc-toggle-knob {
          position: absolute; top: 2px; left: 2px;
          width: 20px; height: 20px; border-radius: 50%; background: white;
          transition: transform 0.15s ease;
          box-shadow: 0 1px 3px rgba(0,0,0,0.25);
        }
        .wc-toggle.on .wc-toggle-knob { transform: translateX(18px); }

        .wc-loading {
          display: flex; flex-direction: column; align-items: center; justify-content: center;
          min-height: 100vh; width: 100%; color: var(--stone); gap: 10px;
        }

        .wc-auth-wrap {
          position: relative;
          width: 100%;
          min-height: 100vh;
          display: flex;
          align-items: center;
          justify-content: center;
          overflow: hidden;
          padding: 24px;
        }
        .wc-auth-bg {
          position: absolute; inset: 0;
          background: url('/hero-vegetables.png') center/cover no-repeat;
        }
        .wc-auth-bg::after {
          content: '';
          position: absolute; inset: 0;
          background: linear-gradient(160deg, rgba(20,23,15,0.35) 0%, rgba(15,17,11,0.6) 100%);
        }
        .wc-auth-tagline {
          position: absolute;
          left: 40px; bottom: 32px;
          z-index: 1;
          max-width: 380px;
        }
        .wc-auth-visual-title { font-size: 27px; font-weight: 700; color: #FAF9F6; margin-bottom: 8px; }
        .wc-auth-visual-sub { font-size: 13.5px; color: rgba(250,249,246,0.82); line-height: 1.5; }
        .wc-auth-panel {
          position: relative;
          z-index: 1;
          width: 100%;
          max-width: 380px;
          background: rgba(192, 213, 194, 0.42);
          backdrop-filter: blur(18px);
          -webkit-backdrop-filter: blur(18px);
          border: 1px solid rgba(255,255,255,0.5);
          border-radius: 20px;
          padding: 34px 30px 28px;
          box-shadow: 0 20px 50px rgba(42,47,40,0.14);
        }
        .wc-auth-badge {
          width: 42px; height: 42px;
          border-radius: 50%;
          background: var(--cream);
          display: flex; align-items: center; justify-content: center;
          margin-bottom: 16px;
        }
        .wc-auth-title { font-size: 24px; font-weight: 700; margin-bottom: 4px; }
        .wc-auth-sub { font-size: 13.5px; color: var(--ink); opacity: 0.75; margin-bottom: 22px; line-height: 1.4; }
        .wc-auth-field { margin-bottom: 14px; }
        .wc-auth-field label {
          display: block; font-size: 12px; font-weight: 600; color: var(--sage-deep); margin-bottom: 5px;
        }
        .wc-auth-input-wrap {
          display: flex; align-items: center; gap: 8px;
          background: rgba(255,255,255,0.75);
          border: 1px solid rgba(74,93,78,0.25);
          border-radius: 9px;
          padding: 0 11px;
        }
        .wc-auth-input-wrap svg:first-child { color: var(--sage-deep); flex-shrink: 0; }
        .wc-auth-input-wrap input {
          border: none; background: transparent; outline: none;
          padding: 10px 0; flex: 1; color: var(--ink); font-size: 14px;
        }
        .wc-auth-eye { background: none; border: none; color: var(--stone); display: flex; padding: 4px; }
        .wc-auth-error {
          display: flex; align-items: center; gap: 6px;
          color: var(--clay); font-size: 12.5px; margin-bottom: 12px;
        }
        .wc-auth-submit { width: 100%; justify-content: center; margin-top: 6px; }
        .wc-auth-submit:disabled { opacity: 0.7; cursor: default; }
        .wc-pw-checklist {
          list-style: none; margin: -4px 0 14px; padding: 0;
          display: flex; flex-direction: column; gap: 4px;
        }
        .wc-pw-checklist li {
          display: flex; align-items: center; gap: 7px;
          font-size: 12px; color: var(--ink); opacity: 0.65;
        }
        .wc-pw-checklist li.ok { color: var(--sage-deep); opacity: 1; font-weight: 600; }
        .wc-pw-checklist li svg { flex-shrink: 0; color: var(--sage-deep); }
        .wc-pw-dot {
          width: 13px; height: 13px; flex-shrink: 0;
          border-radius: 50%; border: 1.5px solid var(--stone);
        }
        .wc-auth-switch {
          text-align: center; font-size: 13px; color: var(--ink); opacity: 0.8;
          margin-top: 18px;
        }
        .wc-auth-note {
          font-size: 11.5px; color: var(--stone); text-align: center;
          margin-top: 10px; line-height: 1.4;
        }
        .wc-auth-switch button {
          background: none; border: none; padding: 0;
          color: var(--sage-deep); font-weight: 700; font-size: 13px;
          text-decoration: underline; text-underline-offset: 2px;
        }
        .wc-auth-footnote { text-align: center; font-size: 11.5px; color: var(--stone); margin-top: 16px; }

        @media (max-width: 640px) {
          .wc-auth-tagline { display: none; }
        }

        @media (max-width: 760px) {
          .wc-admin { flex-direction: column; }
          .wc-sidebar { width: 100%; min-height: auto; flex-direction: row; align-items: center; padding: 12px 16px; flex-wrap: wrap; }
          .wc-brand { padding: 0 12px 0 0; }
          .wc-nav { flex-direction: row; }
          .wc-sidebar-footer { flex-direction: row; align-items: center; width: 100%; margin-top: 8px; border-top: none; padding-top: 0; gap: 10px; flex-wrap: wrap; }
          .wc-profile { width: auto; }
          .wc-profile-info { display: none; }
          .wc-main { padding: 22px 18px 40px; }
          .wc-metric-grid { grid-template-columns: 1fr 1fr; }
          .wc-panels { grid-template-columns: 1fr; }
          .wc-table-wrap { overflow-x: auto; }
        }
      `}</style>

      <StaffPortalScreenStyles />

      {backend.recoveryCodes ? (
        <MfaRecoveryCodesScreen codes={backend.recoveryCodes} onDone={backend.dismissRecoveryCodes} />
      ) : resetToken ? (
        <ResetPasswordScreen token={resetToken} onClearToken={removeResetTokenFromUrl} onDone={clearResetLink} />
      ) : backend.status === 'checking' || (backend.status === 'authenticated' && ['idle', 'loading'].includes(staffState.status)) ? (
        <div className="wc-loading">
          <Leaf size={26} />
          <span>Loading Staff Portal…</span>
        </div>
      ) : backend.status !== 'authenticated' ? (
        <StaffPortalAuthScreen
          onRegisterAndApply={registerAndApply}
          onSignIn={signIn}
          onVerifyMfa={backend.completeMfa}
          onForgotPassword={forgotStaffPassword}
          notice={authNotice}
        />
      ) : staffState.status === 'error' ? (
        <StaffBootstrapError message={staffState.error} onRetry={refreshStaffState} onSignOut={signOut} />
      ) : mfaGateRequired(staffState.data) ? (
        <MfaRequiredScreen user={backend.user} mfa={staffState.data.mfa} onStart={backend.startMfa} onConfirm={backend.confirmMfa} onSignOut={signOut} />
      ) : portalDestination === 'consumer' ? (
        <ConsumerScreen user={backend.user} notice={applicationNotice} onApply={submitModeratorApplication} onSignOut={signOut} />
      ) : portalDestination === 'verify-email' ? (
        <VerifyEmailState user={backend.user} onResend={resendModeratorVerification} onRefresh={() => refreshStaffState({ showLoading: false })} onSignOut={signOut} />
      ) : portalDestination === 'pending' ? (
        <PendingState onRefresh={() => refreshStaffState({ showLoading: false })} onSignOut={signOut} />
      ) : portalDestination === 'rejected' ? (
        <RejectedState reason={staffState.data?.application?.rejectionReason} onApplyAgain={submitModeratorApplication} onSignOut={signOut} />
      ) : portalDestination === 'moderator' ? (
        <ProbationContext.Provider value={staffState.data?.probation ?? null}>
          <ModeratorWorkspace
            tab={tab}
            setTab={setTab}
            identity={identity}
            currentUserId={backend.user?.id}
            catalogPolicy={catalogPolicy}
            onSignOut={signOut}
            onAuthorityLost={refreshAuthority}
            theme={displayPrefs.theme}
            onThemeChange={(theme) => updateDisplayPrefs({ theme })}
          />
        </ProbationContext.Provider>
      ) : portalDestination !== 'admin' ? (
        <StaffBootstrapError message="The Staff Portal returned an unsupported access state." onRetry={() => refreshStaffState()} onSignOut={signOut} />
      ) : (
        <>
          <StaffShell identity={identity} theme={displayPrefs.theme} onNavigate={setTab} activeTab={tab}
            onThemeChange={(theme) => updateDisplayPrefs({ theme })}
            navigation={<AdminNavigation tab={tab} setTab={setTab} counts={navCounts} pendingReviewCount={pendingReviewCount} />}
            account={<ProfileMenu
                account={identity}
                open={profileMenuOpen}
                onToggle={() => setProfileMenuOpen((o) => !o)}
                onClose={() => setProfileMenuOpen(false)}
                onSignOut={() => { setConfirmLogout(true); setProfileMenuOpen(false); }}
                onOpenSettings={() => { setSettingsOpen(true); setProfileMenuOpen(false); }}
                onOpenHelp={() => { setHelpOpen(true); setProfileMenuOpen(false); }}
                onOpenDisplay={() => { setDisplayOpen(true); setProfileMenuOpen(false); }}
              />}>
            {tab === 'overview' && (
              <OverviewTab
                totalRecipes={recipeStats.total}
                latestRecipes={recipeStats.latest}
                recipeStatus={recipeStats.status}
                counts={overviewCounts}
                adminName={identity?.name}
                substitutions={latestSubstitutions}
                analyticsState={analyticsState}
                activityState={activityState}
                recipeFavoritesState={recipeFavoritesState}
                pendingReviewCount={pendingReviewCount}
                onNavigate={setTab}
              />
            )}

            {tab === 'recipes' && (
              <>
                <LazyArea><RecipeReviewQueue onCountChange={setPendingReviewCount} onAuthorityLost={refreshAuthority} /></LazyArea>
                <RecipesTab
                  canWrite={catalogPolicy.canWriteCatalog}
                  canUploadRecipeImage={catalogPolicy.canUploadRecipeImage}
                  onAuthorityLost={refreshAuthority}
                />
              </>
            )}

            {tab === 'ingredients' && (
              <IngredientsTab
                canWrite={catalogPolicy.canWriteCatalog}
                onAuthorityLost={refreshAuthority}
              />
            )}

            {tab === 'substitutions' && (
              <SubstitutionsTab
                canWrite={catalogPolicy.canWriteCatalog}
                onAuthorityLost={refreshAuthority}
                onNavigate={setTab}
              />
            )}

            {tab === 'users' && (
              <LazyArea>
                <UsersTab
                  currentUserId={backend.user?.id}
                  onAuthorityLost={refreshAuthority}
                  onNavigate={setTab}
                />
              </LazyArea>
            )}

            {tab === 'staff' && <LazyArea><StaffManagementTab onAuthorityLost={refreshAuthority} onNavigate={setTab} /></LazyArea>}

            {tab === 'community' && <LazyArea><CommunityTab onAuthorityLost={refreshAuthority} /></LazyArea>}

            {tab === 'audit-logs' && <LazyArea><AuditLogsTab onAuthorityLost={refreshAuthority} /></LazyArea>}
          </StaffShell>

          {settingsOpen && (
            <SettingsModal
              account={identity}
              onClose={() => setSettingsOpen(false)}
              onUpdateProfile={updateProfile}
              onChangePassword={changePassword}
              mfa={staffState.data?.mfa}
              onStartMfa={backend.startMfa}
              onConfirmMfa={backend.confirmMfa}
            />
          )}
          {helpOpen && <HelpModal onClose={() => setHelpOpen(false)} />}
          {displayOpen && (
            <DisplayModal
              prefs={displayPrefs}
              onChange={updateDisplayPrefs}
              onClose={() => setDisplayOpen(false)}
            />
          )}
          <IdleSessionGuard onTimeout={signOutIdle} onKeepAlive={() => { backend.refreshUser().catch(() => {}); }} />
          {confirmLogout && (
            <LogoutConfirmModal
              onCancel={() => setConfirmLogout(false)}
              onConfirm={() => { setConfirmLogout(false); signOut(); }}
            />
          )}
        </>
      )}
    </div>
  );
}

export function ModeratorWorkspace({
  tab,
  setTab,
  identity,
  currentUserId,
  catalogPolicy,
  onSignOut,
  onAuthorityLost,
  theme,
  onThemeChange,
}) {
  const areas = [
    { id: 'recipes', label: 'Recipes', description: 'Author, review, and publish recipes for the shared catalog.', icon: ChefHat },
    { id: 'ingredients', label: 'Ingredients', description: 'Maintain ingredient records and catalog consistency.', icon: Carrot },
    { id: 'substitutions', label: 'Substitutions', description: 'Maintain approved ingredient substitutions.', icon: Replace },
  ];
  const probation = useProbation();
  const [catalog, setCatalog] = useState({ status: 'idle', total: 0, latest: [] });
  const [ownDrafts, setOwnDrafts] = useState({ status: 'idle', summary: null });
  useEffect(() => {
    if (tab !== 'moderator-home' || identity?.role !== 'moderator') return undefined;
    let cancelled = false;
    setOwnDrafts({ status: 'loading', summary: null });
    listRecipes({ publicationStatus: 'draft', limit: 100, sort: 'newest' })
      .then(({ recipes }) => { if (!cancelled) setOwnDrafts({ status: 'ready', summary: summarizeOwnRecipes(recipes, currentUserId) }); })
      .catch(() => { if (!cancelled) setOwnDrafts({ status: 'error', summary: null }); });
    return () => { cancelled = true; };
  }, [tab, identity?.role, currentUserId]);
  useEffect(() => {
    if (tab !== 'moderator-home' || identity?.role !== 'moderator') return undefined;
    let cancelled = false;
    setCatalog({ status: 'loading', total: 0, latest: [] });
    loadRecipeDashboardData().then((result) => { if (!cancelled) setCatalog(result); });
    return () => { cancelled = true; };
  }, [tab, identity?.role, identity?.email]);
  const [health, setHealth] = useState({ status: 'idle', data: null });
  const [catalogActivity, setCatalogActivity] = useState({ status: 'idle', data: null });
  const [gaps, setGaps] = useState({ status: 'idle', data: null });
  useEffect(() => {
    if (tab !== 'moderator-home' || identity?.role !== 'moderator') return undefined;
    let cancelled = false;
    setHealth({ status: 'loading', data: null });
    setCatalogActivity({ status: 'loading', data: null });
    loadCatalogActivity().then((result) => { if (!cancelled) setCatalogActivity(result); });
    loadCatalogOverview().then((result) => { if (!cancelled) setHealth(result); });
    setGaps({ status: 'loading', data: null });
    loadSubstitutionGaps().then((result) => { if (!cancelled) setGaps(result); });
    return () => { cancelled = true; };
  }, [tab, identity?.role, identity?.email]);

  return (
    <StaffShell identity={identity} theme={theme} onThemeChange={onThemeChange} onNavigate={setTab} activeTab={tab}
      navigation={<nav className="wc-nav" aria-label="Moderator workspace">
          <div className="wc-nav-group">
            <p className="wc-nav-section-label">Main</p>
            <button className={`wc-nav-item ${tab === 'moderator-home' ? 'active' : ''}`} onClick={() => setTab('moderator-home')} aria-current={tab === 'moderator-home' ? 'page' : undefined}><LayoutDashboard size={17} /> Overview</button>
          </div>
          <div className="wc-nav-group">
            <p className="wc-nav-section-label">Catalog</p>
            {areas.map(({ id, label, icon: Icon }) => (
              <button key={id} className={`wc-nav-item ${tab === id ? 'active' : ''}`} onClick={() => setTab(id)} aria-current={tab === id ? 'page' : undefined}><Icon size={17} /> {label}</button>
            ))}
          </div>
        </nav>}
      account={<><div className="wc-staff-identity">
            <span className="wc-profile-avatar" aria-hidden="true">{initials(identity?.name, identity?.email)}</span>
            <span className="wc-profile-info">
              <span className="wc-profile-name">{identity?.name || 'Moderator'}</span>
              <span className="wc-profile-email">{identity?.email}</span>
            </span>
          </div>
          <button className="wc-nav-item wc-signout-item" onClick={onSignOut}><LogOut size={17} /> Sign Out</button></>}>
        {tab === 'recipes' && (
          <RecipesTab
            canWrite={catalogPolicy.canWriteCatalog}
            canUploadRecipeImage={catalogPolicy.canUploadRecipeImage}
            onAuthorityLost={onAuthorityLost}
          />
        )}
        {tab === 'ingredients' && (
          <IngredientsTab
            canWrite={catalogPolicy.canWriteCatalog}
            onAuthorityLost={onAuthorityLost}
          />
        )}
        {tab === 'substitutions' && (
          <SubstitutionsTab
            canWrite={catalogPolicy.canWriteCatalog}
            onAuthorityLost={onAuthorityLost}
            onNavigate={setTab}
          />
        )}
        {tab === 'moderator-home' && (
          <div className="wc-dashboard wc-moderator-dashboard">
            <header className="wc-dashboard-header">
              <div>
                <div className="wc-dashboard-eyebrow"><ShieldCheck size={15} /> Catalog operations</div>
                <h1>Moderator Overview</h1>
                <p>Manage the recipe, ingredient, and substitution records that power the shared catalog.</p>
              </div>
            </header>
            {describeProbation(probation) && (
              <div className="wc-dashboard-notice wc-probation-banner" role="status">
                <strong>You&rsquo;re on probation: {describeProbation(probation)}.</strong>{' '}
                New recipes are submitted for an admin to review before they are published. Ingredients and substitutions are read-only for now, and you can only change your own drafts.
              </div>
            )}
            <Card className="wc-moderator-summary">
              <ChefHat size={18} aria-hidden="true" /><span>Recipes in catalog</span>
              <strong>{catalog.status === 'ready' ? catalog.total : '—'}</strong>
              <small>{catalog.status === 'error' ? 'Catalog total unavailable' : catalog.status === 'ready' ? 'Current server total' : 'Loading catalog…'}</small>
            </Card>
            {ownDrafts.status === 'ready' && ownDrafts.summary && (ownDrafts.summary.drafts + ownDrafts.summary.pending + ownDrafts.summary.changesRequested > 0) && (
              <section className="wc-dashboard-section wc-own-recipes" aria-labelledby="own-recipes-heading">
                <div className="wc-dashboard-section-heading"><h2 id="own-recipes-heading">Your recipes</h2>
                  <button className="wc-dashboard-text-action" onClick={() => setTab('recipes')}>Open recipes <ArrowRight size={15} /></button>
                </div>
                <p>
                  {ownDrafts.summary.changesRequested} need changes · {ownDrafts.summary.pending} waiting for review · {ownDrafts.summary.drafts} in progress
                </p>
                {ownDrafts.summary.attention.length > 0 && (
                  <ul className="wc-dashboard-recipe-list">{ownDrafts.summary.attention.map((item) => <li key={item.id}><strong>{item.title}</strong><small>{item.detail}</small></li>)}</ul>
                )}
              </section>
            )}
            <section className="wc-dashboard-section" aria-labelledby="moderator-work-areas">
              <div className="wc-dashboard-section-heading">
                <div>
                  <p className="wc-dashboard-section-label">Work areas</p>
                  <h2 id="moderator-work-areas">Catalog management</h2>
                </div>
                <p>Choose an area to continue.</p>
              </div>
              <div className="wc-moderator-areas">
                {areas.map(({ id, label, description, icon: Icon }) => (
                  <button
                    type="button"
                    className="wc-moderator-area"
                    key={id}
                    onClick={() => setTab(id)}
                  >
                    <span className="wc-moderator-area-icon"><Icon size={20} /></span>
                    <span className="wc-moderator-area-copy"><strong>{label}</strong><span>{description}</span></span>
                    <ArrowRight size={18} aria-hidden="true" />
                  </button>
                ))}
              </div>
            </section>
            <CatalogHealth state={health} />
            <CatalogActivityChart state={catalogActivity} />
            <SubstitutionGaps state={gaps} onOpenSubstitutions={() => setTab('substitutions')} />
            <section className="wc-dashboard-section wc-moderator-latest" aria-labelledby="moderator-latest-heading">
              <div className="wc-dashboard-section-heading"><h2 id="moderator-latest-heading">Latest recipes</h2>
                <button className="wc-dashboard-text-action" onClick={() => setTab('recipes')}>Open recipes <ArrowRight size={15} /></button>
              </div>
              {catalog.status !== 'ready' ? <div className="wc-dashboard-state" role="status">{catalog.status === 'error' ? 'Recipe data is unavailable.' : 'Loading recipe data…'}</div>
                : catalog.latest.length === 0 ? <div className="wc-dashboard-state">No recipes are currently in the catalog.</div>
                  : <ul className="wc-dashboard-recipe-list">{catalog.latest.map((recipe) => <li key={recipe.id}><strong>{recipe.title}</strong><small>{categoryLabel(recipe.category) || regionLabel(recipe.region) || 'Recipe'}</small></li>)}</ul>}
            </section>
          </div>
        )}
    </StaffShell>
  );
}

function initials(name, email) {
  const source = (name || '').trim();
  if (source) {
    const parts = source.split(/\s+/);
    if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
    return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
  }
  return (email || '?').trim().slice(0, 2).toUpperCase();
}

export function ProfileMenu({
  account, open, onToggle, onClose, onSignOut,
  onOpenSettings, onOpenHelp, onOpenDisplay,
}) {
  const container = useRef(null);
  const trigger = useRef(null);
  useEffect(() => {
    if (!open) return undefined;
    const outside = (event) => { if (!container.current?.contains(event.target)) onClose(); };
    const escape = (event) => {
      if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); onClose(); trigger.current?.focus(); }
    };
    document.addEventListener('pointerdown', outside);
    const current = container.current;
    current?.addEventListener('keydown', escape);
    return () => { document.removeEventListener('pointerdown', outside); current?.removeEventListener('keydown', escape); };
  }, [open, onClose]);
  if (!account) return null;

  return (
    <div className="wc-profile" ref={container} onBlur={(event) => {
      if (open && !event.currentTarget.contains(event.relatedTarget)) onClose();
    }}>
      <button
        ref={trigger}
        className="wc-profile-btn"
        onClick={onToggle}
        aria-label={open ? 'Close account menu' : 'Open account menu'}
        aria-expanded={open}
        aria-controls={open ? 'wc-account-menu' : undefined}
      >
        <span className="wc-profile-avatar">{initials(account.name, account.email)}</span>
        <span className="wc-profile-info">
          <span className="wc-profile-name">{account.name || 'Admin'}</span>
          <span className="wc-profile-email">{account.email}</span>
        </span>
        <ChevronDown size={15} className={`wc-profile-chevron ${open ? 'open' : ''}`} />
      </button>

      {open && (
        <>
          <div className="wc-profile-dropdown" id="wc-account-menu">
            <button className="wc-dropdown-item" onClick={onOpenSettings}>
              <Settings size={15} /> Settings &amp; privacy
            </button>
            <button className="wc-dropdown-item" onClick={onOpenHelp}>
              <HelpCircle size={15} /> Help &amp; support
            </button>
            <button className="wc-dropdown-item" onClick={onOpenDisplay}>
              <Accessibility size={15} /> Display &amp; accessibility
            </button>
            <div className="wc-dropdown-divider" />
            <button className="wc-dropdown-item danger" onClick={onSignOut}>
              <LogOut size={15} /> Log out
            </button>
          </div>
        </>
      )}
    </div>
  );
}

function AccountDialog({ onClose, label, children }) {
  const dialog = useRef(null);
  useEffect(() => {
    const current = dialog.current;
    const restore = document.querySelector('.wc-profile-btn') || document.querySelector('.wc-mobile-menu');
    current.showModal();
    return () => {
      current.close();
      if (restore?.isConnected && restore.getClientRects().length) restore.focus();
      else document.querySelector('.wc-mobile-menu')?.focus();
    };
  }, []);
  return <dialog ref={dialog} className="wc-modal-overlay wc-account-dialog" aria-label={label} onKeyDown={containDialogTab}
    onCancel={(event) => { event.preventDefault(); onClose(); }}
    onClick={(event) => { if (event.target === event.currentTarget) onClose(); }}>{children}</dialog>;
}

function SettingsModal({
  account,
  onClose,
  onUpdateProfile,
  onChangePassword,
  mfa,
  onStartMfa,
  onConfirmMfa,
}) {
  const [name, setName] = useState(account.name || '');
  const [profileFieldErrors, setProfileFieldErrors] = useState({});
  const [profileError, setProfileError] = useState('');
  const [profileSaved, setProfileSaved] = useState(false);
  const [savingProfile, setSavingProfile] = useState(false);

  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmNewPassword, setConfirmNewPassword] = useState('');
  const [passwordFieldErrors, setPasswordFieldErrors] = useState({});
  const [passwordError, setPasswordError] = useState('');
  const [savingPassword, setSavingPassword] = useState(false);

  async function submitProfile(e) {
    e.preventDefault();
    const fieldErrors = { name: validateStaffName(name) };
    setProfileFieldErrors(fieldErrors);
    setProfileError('');
    setProfileSaved(false);
    if (hasStaffAuthErrors(fieldErrors)) return;
    setSavingProfile(true);
    try {
      await onUpdateProfile({ name });
      setName(name.trim());
      setProfileSaved(true);
    } catch (err) {
      const apiFieldErrors = staffFieldErrors(err, ['name']);
      setProfileFieldErrors(apiFieldErrors);
      if (!hasStaffAuthErrors(apiFieldErrors)) {
        setProfileError(staffErrorMessage(err, 'Unable to update your name.'));
      }
    } finally {
      setSavingProfile(false);
    }
  }

  async function submitPassword(e) {
    e.preventDefault();
    const fieldErrors = {
      currentPassword: validateCurrentPassword(currentPassword),
      newPassword: passwordRequirementState(newPassword).errors,
      confirmNewPassword: newPassword === confirmNewPassword ? [] : ['New passwords don’t match.'],
    };
    setPasswordFieldErrors(fieldErrors);
    setPasswordError('');
    if (hasStaffAuthErrors(fieldErrors)) return;
    setSavingPassword(true);
    try {
      await onChangePassword({ currentPassword, newPassword });
    } catch (err) {
      const apiFieldErrors = staffFieldErrors(err, ['currentPassword', 'newPassword']);
      setPasswordFieldErrors(apiFieldErrors);
      if (!hasStaffAuthErrors(apiFieldErrors)) {
        setPasswordError(staffErrorMessage(err, 'Unable to update your password.'));
      }
    } finally {
      setSavingPassword(false);
    }
  }

  return (
    <AccountDialog onClose={onClose} label="Settings and privacy">
      <div className="wc-modal" onClick={(e) => e.stopPropagation()}>
        <div className="wc-modal-header">
          <h2 className="wc-serif">Settings &amp; privacy</h2>
          <button className="wc-modal-close" onClick={onClose} aria-label="Close"><X size={18} /></button>
        </div>

        <form onSubmit={submitProfile}>
          <div className="wc-field">
            <label>Name</label>
            <input
              value={name}
              onChange={(e) => {
                setName(e.target.value);
                setProfileFieldErrors({});
              }}
              required
              aria-invalid={Boolean(profileFieldErrors.name?.length)}
              aria-describedby={profileFieldErrors.name?.length ? 'settings-name-error' : undefined}
            />
          </div>
          <FieldErrors id="settings-name-error" messages={profileFieldErrors.name} />
          {profileError && (
            <div className="wc-auth-error"><AlertCircle size={14} /> {profileError}</div>
          )}
          {profileSaved && (
            <div className="wc-settings-success"><Check size={14} /> Name updated.</div>
          )}
          <div className="wc-modal-actions">
            <button type="submit" className="wc-btn-primary" disabled={savingProfile}>
              {savingProfile ? 'Saving…' : 'Save changes'}
            </button>
          </div>
        </form>

        <div className="wc-settings-divider" />

        <h3 className="wc-settings-subhead">Change password</h3>
        <form onSubmit={submitPassword}>
          <div className="wc-field">
            <label>Current password</label>
            <input
              type="password"
              value={currentPassword}
              onChange={(e) => { setCurrentPassword(e.target.value); setPasswordFieldErrors({}); }}
              autoComplete="current-password"
              required
              aria-invalid={Boolean(passwordFieldErrors.currentPassword?.length)}
              aria-describedby={passwordFieldErrors.currentPassword?.length ? 'settings-current-password-error' : undefined}
            />
          </div>
          <FieldErrors id="settings-current-password-error" messages={passwordFieldErrors.currentPassword} />
          <div className="wc-field">
            <label>New password</label>
            <input
              type="password"
              value={newPassword}
              onChange={(e) => { setNewPassword(e.target.value); setPasswordFieldErrors({}); }}
              autoComplete="new-password"
              required
              aria-invalid={Boolean(passwordFieldErrors.newPassword?.length)}
              aria-describedby="staff-password-requirements settings-new-password-error"
            />
          </div>
          <FieldErrors id="settings-new-password-error" messages={passwordFieldErrors.newPassword} />
          <PasswordRequirements password={newPassword} />
          <div className="wc-field">
            <label>Confirm new password</label>
            <input
              type="password"
              value={confirmNewPassword}
              onChange={(e) => { setConfirmNewPassword(e.target.value); setPasswordFieldErrors({}); }}
              autoComplete="new-password"
              required
              aria-invalid={Boolean(passwordFieldErrors.confirmNewPassword?.length)}
              aria-describedby={passwordFieldErrors.confirmNewPassword?.length ? 'settings-confirm-password-error' : undefined}
            />
          </div>
          <FieldErrors id="settings-confirm-password-error" messages={passwordFieldErrors.confirmNewPassword} />
          {passwordError && (
            <div className="wc-auth-error"><AlertCircle size={14} /> {passwordError}</div>
          )}
          <div className="wc-modal-actions">
            <button type="submit" className="wc-btn-primary" disabled={savingPassword}>
              {savingPassword ? 'Updating…' : 'Update password'}
            </button>
          </div>
        </form>

        <MfaSettingsSection mfa={mfa} onStart={onStartMfa} onConfirm={onConfirmMfa} />
      </div>
    </AccountDialog>
  );
}

const HELP_FAQS = [
  {
    q: 'Where is my data stored?',
    a: 'Ingredients, substitutions, recipes, users, and staff applications live in the WeCooked backend (REST API + MongoDB). The backend also determines Staff Portal access and displayed identity.',
  },
  {
    q: 'How do I add another admin?',
    a: 'There is no public Admin signup or in-app Admin promotion. Admin provisioning remains an out-of-band operational process. The public Staff Portal application creates only a normal user account and a Moderator application.',
  },
  {
    q: 'I lost my password — now what?',
    a: 'Click “Forgot password?” on the sign-in screen and follow the reset link sent to your email.',
  },
];

function HelpModal({ onClose }) {
  return (
    <AccountDialog onClose={onClose} label="Help and support">
      <div className="wc-modal" onClick={(e) => e.stopPropagation()}>
        <div className="wc-modal-header">
          <h2 className="wc-serif">Help &amp; support</h2>
          <button className="wc-modal-close" onClick={onClose} aria-label="Close"><X size={18} /></button>
        </div>
        <div className="wc-help-list">
          {HELP_FAQS.map((item) => (
            <div className="wc-help-item" key={item.q}>
              <div className="wc-help-q">{item.q}</div>
              <div className="wc-help-a">{item.a}</div>
            </div>
          ))}
        </div>
        <div className="wc-modal-actions">
          <button type="button" className="wc-btn-primary" onClick={onClose}>Got it</button>
        </div>
      </div>
    </AccountDialog>
  );
}

function DisplayModal({ prefs, onChange, onClose }) {
  return (
    <AccountDialog onClose={onClose} label="Display and accessibility">
      <div className="wc-modal" onClick={(e) => e.stopPropagation()}>
        <div className="wc-modal-header">
          <h2 className="wc-serif">Display &amp; accessibility</h2>
          <button className="wc-modal-close" onClick={onClose} aria-label="Close"><X size={18} /></button>
        </div>

        <div className="wc-display-row">
          <div>
            <div className="wc-display-label">Color theme</div>
            <div className="wc-display-sub">Choose Light, Dark, or follow your system.</div>
          </div>
          <ThemeControl value={prefs.theme} onChange={(theme) => onChange({ theme })} />
        </div>

        <div className="wc-display-row">
          <div>
            <div className="wc-display-label">Reduce motion</div>
            <div className="wc-display-sub">Turn off hover and transition animations.</div>
          </div>
          <button
            type="button"
            className={`wc-toggle ${prefs.reduceMotion ? 'on' : ''}`}
            role="switch"
            aria-checked={prefs.reduceMotion}
            onClick={() => onChange({ reduceMotion: !prefs.reduceMotion })}
          >
            <span className="wc-toggle-knob" />
          </button>
        </div>

        <div className="wc-modal-actions">
          <button type="button" className="wc-btn-primary" onClick={onClose}>Done</button>
        </div>
      </div>
    </AccountDialog>
  );
}

function LogoutConfirmModal({ onCancel, onConfirm }) {
  return (
    <AccountDialog onClose={onCancel} label="Confirm logout">
      <div className="wc-modal wc-modal-sm" onClick={(e) => e.stopPropagation()}>
        <h2 className="wc-serif">Log out?</h2>
        <p className="wc-delete-desc">
          You’ll need to sign in again to get back into the dashboard.
        </p>
        <div className="wc-modal-actions">
          <button type="button" className="wc-btn-secondary" onClick={onCancel}>Cancel</button>
          <button type="button" className="wc-btn-primary" onClick={onConfirm}>Log out</button>
        </div>
      </div>
    </AccountDialog>
  );
}

function greetingFor(date = new Date()) {
  const hour = date.getHours();
  return hour < 12 ? 'Good morning' : hour < 18 ? 'Good afternoon' : 'Good evening';
}

function plural(count, noun) {
  return `${count} ${noun}${count === 1 ? '' : 's'}`;
}

export function exportAnalyticsCsv(state) {
  if (state?.status !== 'ready' || !validOverview(state.data)) return;
  const rows = ['manila_date,accounts_registered,posts_created',
    ...state.data.daily.buckets.map((b) => `${b.localDate},${b.accountsRegistered},${b.postsCreated}`)];
  const url = URL.createObjectURL(new Blob([rows.join('\n')], { type: 'text/csv' }));
  const link = Object.assign(document.createElement('a'), { href: url, download: 'wecooked-analytics.csv' });
  document.body.appendChild(link);
  link.click();
  link.remove();
  URL.revokeObjectURL(url);
}

function Sparkline({ values }) {
  const max = Math.max(...values, 1);
  const points = values.map((v, i) => `${(i / Math.max(values.length - 1, 1)) * 100},${34 - (v / max) * 28}`);
  return <svg className="wc-ov-spark" viewBox="0 0 100 36" preserveAspectRatio="none" aria-hidden="true">
    <polygon points={`0,36 ${points.join(' ')} 100,36`} className="fill" />
    <polyline points={points.join(' ')} className="line" />
  </svg>;
}

function formatRatio(ratio) {
  if (!ratio) return '';
  return `${ratio.sourceAmount} : ${ratio.substituteAmount}`;
}

export function OverviewTab({
  totalRecipes, latestRecipes = [], recipeStatus, counts, onNavigate, adminName = '', pendingReviewCount = 0,
  analyticsState = { status: 'idle', data: null }, substitutions = { status: 'idle', items: [] },
  activityState = { status: 'idle', data: null }, recipeFavoritesState = { status: 'idle', data: null },
}) {
  const firstName = (adminName || '').trim().split(/\s+/)[0];
  const recipeCount = recipeStatus === 'ready' ? totalRecipes : null;
  const analyticsReady = analyticsState.status === 'ready' && validOverview(analyticsState.data);
  const weekSignups = analyticsReady ? analyticsState.data.periods.days7.accountsRegistered : null;
  const signupSeries = analyticsReady
    ? selectedDailyBuckets(analyticsState.data, 7).map((b) => b.accountsRegistered) : null;
  const shown = (value) => (value == null ? '—' : value);
  const stats = [
    { key: 'recipes', label: 'Recipes', value: shown(recipeCount), note: 'In the catalog', icon: <ChefHat /> },
    { key: 'ingredients', label: 'Ingredients', value: shown(counts?.ingredients), note: 'Active ingredients', icon: <Carrot /> },
    { key: 'substitutions', label: 'Substitutions', value: shown(counts?.substitutions), note: 'Active swaps', icon: <Replace /> },
    { key: 'users', label: 'Users', value: shown(counts?.users), note: weekSignups == null ? 'All accounts' : `${weekSignups} new in 7 days`, icon: <Users />, series: signupSeries },
  ];
  const allLoaded = recipeCount != null && counts?.ingredients != null && counts?.substitutions != null;
  const summary = allLoaded
    ? `${plural(recipeCount, 'recipe')}, ${plural(counts.ingredients, 'ingredient')} and ${plural(counts.substitutions, 'substitution')} are live in the catalog.`
    : 'Catalog totals will appear here once they load.';

  return <div className="wc-dashboard wc-ov">
    <header className="wc-ov-hero">
      <div>
        <p className="wc-ov-eyebrow">{greetingFor()}{firstName ? `, ${firstName}` : ''}</p>
        <h1>What’s cooking in the <em>kitchen</em> today?</h1>
        <p className="wc-ov-lede">{summary}</p>
      </div>
      <div className="wc-ov-hero-actions">
        <button type="button" className="wc-ov-btn ghost" disabled={!analyticsReady}
          onClick={() => exportAnalyticsCsv(analyticsState)}><Download size={15} /> Export</button>
      </div>
    </header>

    {pendingReviewCount > 0 && (
      <div className="wc-dashboard-notice wc-review-callout" role="status">
        {pendingReviewCount} {pendingReviewCount === 1 ? 'recipe is' : 'recipes are'} waiting for your review.{' '}
        <button type="button" className="wc-dashboard-text-action" onClick={() => onNavigate('recipes')}>Open review queue</button>
      </div>
    )}

    <section className="wc-ov-stats" aria-label="Workspace totals">
      {stats.map((stat) => <button type="button" className="wc-ov-stat" key={stat.key} onClick={() => onNavigate(stat.key)}>
        <span className="wc-ov-stat-top"><span className="wc-ov-stat-icon" aria-hidden="true">{stat.icon}</span><span className="wc-ov-stat-label">{stat.label}</span><ArrowUpRight size={14} className="wc-ov-stat-go" aria-hidden="true" /></span>
        <span className="wc-ov-stat-bottom">
          <span><strong>{stat.value}</strong><small>{stat.note}</small></span>
          {stat.series && <Sparkline values={stat.series} />}
        </span>
      </button>)}
    </section>

    <OverviewAnalytics state={analyticsState} activity={activityState} />

    <RecipeFavoritesForecast state={recipeFavoritesState} />

    <div className="wc-ov-row">
      <section className="wc-ov-card wc-ov-recipes" aria-labelledby="latest-recipes-heading">
        <header className="wc-ov-card-head"><h2 id="latest-recipes-heading">Latest recipes</h2><button type="button" className="wc-ov-link" onClick={() => onNavigate('recipes')}>View catalog <ArrowRight size={13} /></button></header>
        {recipeStatus === 'loading' || recipeStatus === 'idle' ? (
          <p className="wc-ov-empty" role="status">Loading recipe data…</p>
        ) : recipeStatus === 'error' ? (
          <p className="wc-ov-empty">Recipe data is unavailable.</p>
        ) : latestRecipes.length === 0 ? (
          <p className="wc-ov-empty">No recipes are currently in the catalog.</p>
        ) : (
          <ul>
            {latestRecipes.map((recipe) => (
              <li key={recipe.id}>
                <span className="wc-ov-act-icon" aria-hidden="true"><ChefHat size={15} /></span>
                <span><strong>{recipe.title}</strong><small>{categoryLabel(recipe.category) || regionLabel(recipe.region) || 'Recipe'}</small></span>
              </li>
            ))}
          </ul>
        )}
      </section>

      <section className="wc-ov-card wc-ov-subs" aria-labelledby="ov-subs-heading">
        <header className="wc-ov-card-head">
          <div><h2 id="ov-subs-heading">Substitutions</h2><p>Latest active swaps</p></div>
          <button type="button" className="wc-ov-link" onClick={() => onNavigate('substitutions')}>Manage</button>
        </header>
        {substitutions.status === 'loading' || substitutions.status === 'idle'
          ? <p className="wc-ov-empty" role="status">Loading substitutions…</p>
          : substitutions.status === 'error'
            ? <p className="wc-ov-empty">Substitutions are unavailable.</p>
            : substitutions.items.length === 0
              ? <p className="wc-ov-empty">No substitutions to show yet.</p>
              : <ul>
                {substitutions.items.slice(0, 5).map((sub) => <li key={sub.id}>
                  <span><strong>{sub.substituteIngredient?.name}</strong> <small>for {sub.sourceIngredient?.name?.toLowerCase()}</small></span>
                  <b>{formatRatio(sub.ratio)}</b>
                </li>)}
              </ul>}
      </section>
    </div>
  </div>;
}

function checkPasswordRules(password, name, email) {
  const lower = password.toLowerCase();
  const namePart = name.trim().toLowerCase();
  const emailPart = email.trim().toLowerCase().split('@')[0];
  return {
    length: password.length >= 8,
    mixedCase: /[a-z]/.test(password) && /[A-Z]/.test(password),
    number: /[0-9]/.test(password),
    symbol: /[^A-Za-z0-9]/.test(password),
    noNameOrEmail:
      (!namePart || !lower.includes(namePart)) &&
      (!emailPart || !lower.includes(emailPart)),
  };
}

function AuthScreen({ onCreateAccount, onSignIn, onForgotPassword }) {
  const [mode, setMode] = useState('signin');
  const isSignUp = mode === 'signup';

  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [error, setError] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [resetStatus, setResetStatus] = useState('');
  const [resetting, setResetting] = useState(false);

  const passwordRules = checkPasswordRules(password, name, email);
  const passwordValid = Object.values(passwordRules).every(Boolean);

  function switchMode(next) {
    setMode(next);
    setError('');
    setConfirmPassword('');
  }

  async function handleSignUpSubmit(e) {
    e.preventDefault();
    setError('');
    if (!name.trim() || !email.trim() || !password) {
      setError('Fill in your name, email, and password.');
      return;
    }
    if (!passwordValid) {
      setError('Your password doesn\u2019t meet all the requirements below.');
      return;
    }
    if (password !== confirmPassword) {
      setError('Passwords don\u2019t match.');
      return;
    }
    setSubmitting(true);
    try {
      await onCreateAccount({ name: name.trim(), email: email.trim(), password });
    } catch (err) {
      setError(err && err.message ? err.message : String(err));
    } finally {
      setSubmitting(false);
    }
  }

  async function handleSignInSubmit(e) {
    e.preventDefault();
    setError('');
    if (!email.trim() || !password) {
      setError('Enter your email and password.');
      return;
    }
    setSubmitting(true);
    try {
      const ok = await onSignIn({ email, password });
      if (!ok) setError('That email or password doesn\u2019t match our records.');
    } catch (err) {
      setError('Error: ' + (err && err.message ? err.message : String(err)));
    } finally {
      setSubmitting(false);
    }
  }

  async function handleForgotPassword() {
    if (!email.trim()) {
      setResetStatus('Enter your email above first, then click "Forgot password?".');
      return;
    }
    setResetting(true);
    setResetStatus('');
    try {
      await onForgotPassword(email.trim());
      setResetStatus('Password reset email sent to ' + email.trim() + '.');
    } catch (err) {
      setResetStatus(err && err.message ? err.message : String(err));
    } finally {
      setResetting(false);
    }
  }

  return (
    <div className="wc-auth-wrap">
      <div className="wc-auth-bg" />

      <div className="wc-auth-tagline">
        <div className="wc-auth-visual-title wc-serif">Good food, well organized.</div>
        <div className="wc-auth-visual-sub">Manage WeCooked&rsquo;s recipes and members from one place.</div>
      </div>

      <div className="wc-auth-panel">
        <div className="wc-auth-badge">
          <Leaf size={20} color="#4A5D4E" />
        </div>
        <div className="wc-auth-title wc-serif">
          {isSignUp ? 'Create an account' : 'WeCooked'}
        </div>
        <div className="wc-auth-sub">
          {isSignUp
            ? 'Create the sign-in for this admin dashboard.'
            : 'Sign in to manage WeCooked recipes and users.'}
        </div>

        <form onSubmit={isSignUp ? handleSignUpSubmit : handleSignInSubmit}>
          {isSignUp && (
            <div className="wc-auth-field">
              <label>Name</label>
              <div className="wc-auth-input-wrap">
                <User size={15} />
                <input
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="Your name"
                  autoComplete="name"
                  required
                />
              </div>
            </div>
          )}

          <div className="wc-auth-field">
            <label>Email</label>
            <div className="wc-auth-input-wrap">
              <Mail size={15} />
              <input
                type="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="you@example.com"
                autoComplete="username"
                required
              />
            </div>
          </div>

          <div className="wc-auth-field">
            <label>Password</label>
            <div className="wc-auth-input-wrap">
              <Lock size={15} />
              <input
                type={showPassword ? 'text' : 'password'}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder={isSignUp ? 'Create a password' : 'Your password'}
                autoComplete={isSignUp ? 'new-password' : 'current-password'}
                required
              />
              <button
                type="button"
                className="wc-auth-eye"
                onClick={() => setShowPassword((s) => !s)}
                aria-label={showPassword ? 'Hide password' : 'Show password'}
              >
                {showPassword ? <EyeOff size={15} /> : <Eye size={15} />}
              </button>
            </div>
          </div>

          {!isSignUp && (
            <div className="wc-auth-switch" style={{ textAlign: 'right', marginTop: -6 }}>
              <button type="button" onClick={handleForgotPassword} disabled={resetting}>
                {resetting ? 'Sending…' : 'Forgot password?'}
              </button>
            </div>
          )}
          {!isSignUp && resetStatus && (
            <div className="wc-auth-note">{resetStatus}</div>
          )}

          {isSignUp && (
            <>
              <ul className="wc-pw-checklist">
                <li className={passwordRules.length ? 'ok' : ''}>
                  {passwordRules.length ? <Check size={13} /> : <span className="wc-pw-dot" />}
                  Contains at least 8 characters
                </li>
                <li className={passwordRules.mixedCase ? 'ok' : ''}>
                  {passwordRules.mixedCase ? <Check size={13} /> : <span className="wc-pw-dot" />}
                  Contains both lower (a-z) and upper case letters (A-Z)
                </li>
                <li className={passwordRules.number ? 'ok' : ''}>
                  {passwordRules.number ? <Check size={13} /> : <span className="wc-pw-dot" />}
                  Contains at least one number (0-9)
                </li>
                <li className={passwordRules.symbol ? 'ok' : ''}>
                  {passwordRules.symbol ? <Check size={13} /> : <span className="wc-pw-dot" />}
                  Contains at least one special symbol (!@#$%^&*…)
                </li>
                <li className={passwordRules.noNameOrEmail ? 'ok' : ''}>
                  {passwordRules.noNameOrEmail ? <Check size={13} /> : <span className="wc-pw-dot" />}
                  Does not contain your name or email address
                </li>
              </ul>

              <div className="wc-auth-field">
                <label>Confirm password</label>
                <div className="wc-auth-input-wrap">
                  <Lock size={15} />
                  <input
                    type={showPassword ? 'text' : 'password'}
                    value={confirmPassword}
                    onChange={(e) => setConfirmPassword(e.target.value)}
                    placeholder="Repeat password"
                    autoComplete="new-password"
                    required
                  />
                </div>
              </div>
            </>
          )}

          {error && (
            <div className="wc-auth-error"><AlertCircle size={14} /> {error}</div>
          )}

          <button type="submit" className="wc-btn-primary wc-auth-submit" disabled={submitting}>
          {submitting ? 'Please wait…' : isSignUp ? 'Create account' : 'Sign in'}
            <ArrowRight size={15} />
          </button>
        </form>

        <div className="wc-auth-switch">
          {isSignUp ? (
            <>Already have an account? <button type="button" onClick={() => switchMode('signin')}>Sign in</button></>
          ) : (
            <>Don't have an account? <button type="button" onClick={() => switchMode('signup')}>Sign Up</button></>
          )}
        </div>

      </div>
    </div>
  );
}

// Shown when the backend sign-in succeeded but the account's current DB role
// is not "admin". Admin access is derived entirely from backend user data —
// never from a client-supplied value.
function AccessDeniedScreen({ user, onSignOut }) {
  return (
    <div className="wc-auth-wrap">
      <div className="wc-auth-bg" />
      <div className="wc-auth-tagline">
        <div className="wc-auth-visual-title wc-serif">Good food, well organized.</div>
        <div className="wc-auth-visual-sub">Manage WeCooked&rsquo;s catalog and members from one place.</div>
      </div>
      <div className="wc-auth-panel">
        <div className="wc-auth-badge">
          <ShieldAlert size={20} color="#4A5D4E" />
        </div>
        <div className="wc-auth-title wc-serif">Admin access only</div>
        <div className="wc-auth-sub">
          You&rsquo;re signed in as <strong>{user?.email}</strong>, but this dashboard is
          limited to WeCooked administrators. Ask an existing admin to upgrade this
          account, then sign in again.
        </div>
        <button type="button" className="wc-btn-primary wc-auth-submit" onClick={onSignOut}>
          Sign out
        </button>
      </div>
    </div>
  );
}

function VerifyEmailScreen({ account, onResend, onCheckAgain, onSignOut }) {
  const [status, setStatus] = useState('');
  const [checking, setChecking] = useState(false);
  const [resending, setResending] = useState(false);

  async function handleCheckAgain() {
    setChecking(true);
    setStatus('');
    try {
      const verified = await onCheckAgain();
      setStatus(verified ? '' : 'Still not verified — check your inbox and click the link, then try again.');
    } catch (err) {
      setStatus(err && err.message ? err.message : String(err));
    } finally {
      setChecking(false);
    }
  }

  async function handleResend() {
    setResending(true);
    setStatus('');
    try {
      await onResend();
      setStatus('Verification email sent to ' + account.email + '.');
    } catch (err) {
      setStatus(err && err.message ? err.message : String(err));
    } finally {
      setResending(false);
    }
  }

  return (
    <div className="wc-auth-wrap">
      <div className="wc-auth-bg" />
      <div className="wc-auth-tagline">
        <div className="wc-auth-visual-title wc-serif">Good food, well organized.</div>
        <div className="wc-auth-visual-sub">Manage WeCooked&rsquo;s recipes and members from one place.</div>
      </div>
      <div className="wc-auth-panel">
        <div className="wc-auth-badge">
          <Mail size={20} color="#4A5D4E" />
        </div>
        <div className="wc-auth-title wc-serif">Verify your email</div>
        <div className="wc-auth-sub">
          We sent a verification link to <strong>{account.email}</strong>. Click it, then come back here.
        </div>
        {status && <div className="wc-auth-error"><AlertCircle size={14} /> {status}</div>}
        <button type="button" className="wc-btn-primary wc-auth-submit" onClick={handleCheckAgain} disabled={checking}>
          {checking ? 'Checking…' : "I've verified, continue"}
        </button>
        <div className="wc-auth-switch">
          Didn&rsquo;t get it?{' '}
          <button type="button" onClick={handleResend} disabled={resending}>
            {resending ? 'Sending…' : 'Resend email'}
          </button>
        </div>
        <div className="wc-auth-switch">
          <button type="button" onClick={onSignOut}>Sign out</button>
        </div>
      </div>
    </div>
  );
}

export function ResetPasswordScreen({ token, onClearToken, onDone, initialStatus = 'ready' }) {
  const [status, setStatus] = useState(initialStatus); // ready | invalid | done
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [fieldErrors, setFieldErrors] = useState({});
  const [error, setError] = useState('');
  const [submitting, setSubmitting] = useState(false);

  async function handleSubmit(e) {
    e.preventDefault();
    const validationErrors = {
      newPassword: passwordRequirementState(newPassword).errors,
      confirmPassword: newPassword === confirmPassword ? [] : ['Passwords don’t match.'],
    };
    setFieldErrors(validationErrors);
    setError('');
    if (hasStaffAuthErrors(validationErrors)) return;
    setSubmitting(true);
    try {
      await resetBackendPassword(token, newPassword);
      onClearToken();
      setStatus('done');
    } catch (err) {
      const apiFieldErrors = staffFieldErrors(err, ['token', 'newPassword']);
      if (err?.code === 'AUTH_PASSWORD_RESET_TOKEN_INVALID' || apiFieldErrors.token?.length) {
        onClearToken();
        setError('This reset link is invalid, expired, or has already been used.');
        setStatus('invalid');
      } else {
        setFieldErrors(apiFieldErrors);
        if (!hasStaffAuthErrors(apiFieldErrors)) {
          setError(staffErrorMessage(err, 'Unable to reset your password.'));
        }
      }
    } finally {
      setSubmitting(false);
    }
  }

  const presentation = status === 'invalid'
    ? {
        icon: <AlertCircle size={20} />,
        title: 'Reset link unavailable',
        subtitle: error || 'This reset link is invalid, expired, or has already been used.',
      }
    : status === 'done'
      ? {
          icon: <CheckCircle2 size={20} />,
          title: 'Password updated',
          subtitle: 'Your password has been updated. You can now sign in with your new password.',
        }
      : {
          icon: <Lock size={20} />,
          title: 'Reset your password',
          subtitle: 'Choose a new password for your WeCooked account.',
        };

  return (
    <SupportingAuthFrame
      icon={presentation.icon}
      eyebrow="Account recovery"
      title={presentation.title}
      subtitle={presentation.subtitle}
    >

        {status === 'invalid' && (
          <>
            <span className="wc-visually-hidden" role="alert">{presentation.subtitle}</span>
            <button type="button" className="wc-btn-primary wc-auth-submit" onClick={onDone}>
              Back to Sign In
            </button>
          </>
        )}

        {status === 'done' && (
          <>
            <span className="wc-visually-hidden" role="status">Password updated successfully.</span>
            <button type="button" className="wc-btn-primary wc-auth-submit" onClick={onDone}>
              Continue to Sign In
            </button>
          </>
        )}

        {status === 'ready' && (
          <>
            <form onSubmit={handleSubmit} aria-busy={submitting}>
              <div className="wc-auth-field">
                <label htmlFor="reset-new-password">New Password <span aria-hidden="true">*</span></label>
                <div className="wc-auth-input-wrap">
                  <Lock size={15} />
                  <input
                    id="reset-new-password"
                    type={showPassword ? 'text' : 'password'}
                    value={newPassword}
                    onChange={(e) => { setNewPassword(e.target.value); setFieldErrors({}); }}
                    placeholder="Create a password"
                    autoComplete="new-password"
                    required
                    aria-invalid={Boolean(fieldErrors.newPassword?.length)}
                    aria-describedby="staff-password-requirements reset-new-password-error"
                  />
                  <button
                    type="button"
                    className="wc-auth-eye"
                    onClick={() => setShowPassword((s) => !s)}
                    aria-label={showPassword ? 'Hide password' : 'Show password'}
                    aria-pressed={showPassword}
                  >
                    {showPassword ? <EyeOff size={15} /> : <Eye size={15} />}
                  </button>
                </div>
              </div>
              <FieldErrors id="reset-new-password-error" messages={fieldErrors.newPassword} />
              <PasswordRequirements password={newPassword} />

              <div className="wc-auth-field">
                <label htmlFor="reset-confirm-password">Confirm Password <span aria-hidden="true">*</span></label>
                <div className="wc-auth-input-wrap">
                  <Lock size={15} />
                  <input
                    id="reset-confirm-password"
                    type={showPassword ? 'text' : 'password'}
                    value={confirmPassword}
                    onChange={(e) => { setConfirmPassword(e.target.value); setFieldErrors({}); }}
                    placeholder="Repeat password"
                    autoComplete="new-password"
                    required
                    aria-invalid={Boolean(fieldErrors.confirmPassword?.length)}
                    aria-describedby={fieldErrors.confirmPassword?.length ? 'reset-confirm-password-error' : undefined}
                  />
                </div>
              </div>
              <FieldErrors id="reset-confirm-password-error" messages={fieldErrors.confirmPassword} />

              {error && <div className="wc-auth-error" role="alert"><AlertCircle size={14} /> {error}</div>}

              <button type="submit" className="wc-btn-primary wc-auth-submit" disabled={submitting}>
                {submitting ? 'Saving…' : 'Save new password'}
              </button>
            </form>
          </>
        )}
    </SupportingAuthFrame>
  );
}

class WeCookedErrorBoundary extends React.Component {
  constructor(props) {
    super(props);
    this.state = { hasError: false, message: '' };
  }
  static getDerivedStateFromError(error) {
    return { hasError: true, message: error && error.message ? error.message : String(error) };
  }
  componentDidCatch(error, info) {
    console.error('WeCooked Staff Portal crashed:', error, info);
  }
  render() {
    if (this.state.hasError) {
      return (
        <div className="wc-admin">
          <style>{`
            .wc-crash-wrap {
              min-height: 100vh; width: 100%;
              display: flex; flex-direction: column; align-items: center; justify-content: center;
              gap: 12px; background: #FAF9F6; color: #2A2F28;
              font-family: 'Inter', -apple-system, sans-serif; text-align: center; padding: 24px;
            }
            .wc-crash-wrap button {
              background: #4A5D4E; color: #FAF9F6; border: none;
              padding: 9px 18px; border-radius: 8px; font-size: 14px; font-weight: 600; cursor: pointer;
              margin-top: 4px;
            }
            .wc-crash-detail {
              font-family: 'SFMono-Regular', Consolas, monospace;
              font-size: 12px; color: #B15A3E; background: #F1ECE1;
              padding: 8px 12px; border-radius: 8px; max-width: 420px; word-break: break-word;
            }
          `}</style>
          <div className="wc-crash-wrap">
            <Leaf size={26} color="#4A5D4E" />
            <div style={{ fontWeight: 700, fontSize: 17 }}>Something went wrong loading the dashboard.</div>
            {this.state.message && <div className="wc-crash-detail">{this.state.message}</div>}
            <button onClick={() => this.setState({ hasError: false, message: '' })}>Try again</button>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}

export default function WeCookedAdmin() {
  return (
    <WeCookedErrorBoundary>
      <WeCookedAdminApp />
    </WeCookedErrorBoundary>
  );
}
