import React, { useEffect, useMemo, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import {
  ArrowRight,
  Bell,
  BookOpen,
  ChefHat,
  ChevronDown,
  ClipboardList,
  FileText,
  House,
  Leaf,
  Search,
  ShieldCheck,
  SlidersHorizontal,
  Users,
  UserRoundCog,
  ArrowLeftRight,
  Info,
} from 'lucide-react';
import { Button } from './components/ui/button.jsx';
import './staff-shell-prototype.css';

const navigation = [
  { group: 'Workspace', items: [{ label: 'Overview', icon: House }] },
  {
    group: 'Catalog',
    items: [
      { label: 'Recipes', icon: ChefHat },
      { label: 'Ingredients', icon: Leaf },
      { label: 'Substitutions', icon: ArrowLeftRight },
    ],
  },
  {
    group: 'Management',
    adminOnly: true,
    items: [
      { label: 'Users', icon: Users },
      { label: 'Staff Management', icon: UserRoundCog },
    ],
  },
  { group: 'Monitoring', adminOnly: true, items: [{ label: 'Audit Logs', icon: FileText }] },
];

const pages = {
  Overview: {
    adminTitle: 'Admin overview',
    moderatorTitle: 'Moderator workspace',
    adminDescription: 'Manage staff operations and keep the WeCooked workspace organized.',
    moderatorDescription: 'A focused workspace for recipes and the ingredient catalog.',
  },
  Recipes: { description: 'Browse and maintain the recipe catalog.' },
  Ingredients: { description: 'Keep canonical ingredient records organized.' },
  Substitutions: { description: 'Review ingredient alternatives in the catalog.' },
  Users: { description: 'Manage account access and user records.' },
  'Staff Management': { description: 'Review staff access and responsibilities.' },
  'Audit Logs': { description: 'Review recorded administrative activity.' },
};

const cardsForRole = {
  Admin: [
    { title: 'Catalog', text: 'Recipes, ingredients, and substitutions', links: ['Recipes', 'Ingredients', 'Substitutions'], icon: BookOpen },
    { title: 'Management', text: 'Users and staff access', links: ['Users', 'Staff Management'], icon: Users },
    { title: 'Monitoring', text: 'Recorded administrative activity', links: ['Audit Logs'], icon: ClipboardList },
  ],
  Moderator: [
    { title: 'Recipes', text: 'Work with the recipe catalog', links: ['Recipes'], icon: ChefHat },
    { title: 'Ingredients', text: 'Maintain canonical ingredients', links: ['Ingredients'], icon: Leaf },
    { title: 'Substitutions', text: 'Review ingredient alternatives', links: ['Substitutions'], icon: ArrowLeftRight },
  ],
};

function getInitialRole() {
  return new URLSearchParams(window.location.search).get('role')?.toLowerCase() === 'moderator' ? 'Moderator' : 'Admin';
}

function getInitialTheme() {
  const queryTheme = new URLSearchParams(window.location.search).get('theme');
  if (['light', 'dark', 'system'].includes(queryTheme)) return queryTheme;
  try {
    const saved = window.localStorage.getItem('wecooked-staff-shell-prototype-theme');
    if (['light', 'dark', 'system'].includes(saved)) return saved;
  } catch {
    // Private browsing can disable local storage; the prototype still works in memory.
  }
  return 'system';
}

function StaffShellPrototype() {
  const [role, setRole] = useState(getInitialRole);
  const [page, setPage] = useState('Overview');
  const [theme, setTheme] = useState(getInitialTheme);
  const [darkSystem, setDarkSystem] = useState(() => window.matchMedia?.('(prefers-color-scheme: dark)').matches ?? false);
  const [search, setSearch] = useState('');
  const [disclosure, setDisclosure] = useState(null);
  const profileTrigger = useRef(null);
  const notificationTrigger = useRef(null);
  const profilePanel = useRef(null);
  const notificationPanel = useRef(null);

  const isDark = theme === 'dark' || (theme === 'system' && darkSystem);
  const visibleGroups = useMemo(() => navigation
    .filter((group) => role === 'Admin' || !group.adminOnly)
    .map((group) => ({
      ...group,
      items: group.items.filter((item) => item.label.toLowerCase().includes(search.trim().toLowerCase())),
    }))
    .filter((group) => group.items.length > 0), [role, search]);
  const visibleCount = visibleGroups.reduce((count, group) => count + group.items.length, 0);
  const pageInfo = pages[page] || pages.Overview;
  const title = page === 'Overview'
    ? role === 'Admin' ? pageInfo.adminTitle : pageInfo.moderatorTitle
    : page;
  const description = page === 'Overview'
    ? role === 'Admin' ? pageInfo.adminDescription : pageInfo.moderatorDescription
    : pageInfo.description;

  useEffect(() => {
    document.documentElement.classList.toggle('dark', isDark);
    document.documentElement.style.colorScheme = isDark ? 'dark' : 'light';
    try {
      window.localStorage.setItem('wecooked-staff-shell-prototype-theme', theme);
    } catch {
      // Keep the selected appearance for this session when persistence is unavailable.
    }
  }, [isDark, theme]);

  useEffect(() => {
    const media = window.matchMedia?.('(prefers-color-scheme: dark)');
    if (!media) return undefined;
    const update = (event) => setDarkSystem(event.matches);
    media.addEventListener?.('change', update);
    return () => media.removeEventListener?.('change', update);
  }, []);

  useEffect(() => {
    if (!disclosure) return undefined;
    const panel = disclosure === 'profile' ? profilePanel.current : notificationPanel.current;
    const trigger = disclosure === 'profile' ? profileTrigger.current : notificationTrigger.current;
    const onPointerDown = (event) => {
      if (!panel?.contains(event.target) && !trigger?.contains(event.target)) setDisclosure(null);
    };
    const onKeyDown = (event) => {
      if (event.key === 'Escape') {
        setDisclosure(null);
        trigger?.focus();
      }
    };
    document.addEventListener('pointerdown', onPointerDown);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('pointerdown', onPointerDown);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [disclosure]);

  function goTo(nextPage) {
    setPage(nextPage);
    setSearch('');
    setDisclosure(null);
  }

  function toggleDisclosure(next) {
    setDisclosure((current) => current === next ? null : next);
  }

  function updateTheme(event) {
    setTheme(event.target.value);
  }

  return (
    <div className="staff-prototype" data-theme={isDark ? 'dark' : 'light'}>
      <div className="prototype-layout">
        <aside className="staff-sidebar" aria-label={`${role} navigation`}>
          <div className="brand-lockup">
            <div className="brand-mark" aria-hidden="true"><ChefHat size={23} strokeWidth={1.9} /></div>
            <div className="brand-copy">
              <p className="brand-name">WeCooked</p>
              <span className="brand-subtitle">STAFF PORTAL</span>
            </div>
          </div>
          <span className="role-badge">{role.toUpperCase()}</span>
          <nav className="staff-nav" aria-label="Staff portal">
            {visibleGroups.map((group) => (
              <div className="nav-group" key={group.group}>
                <p className="nav-group-label">{group.group}</p>
                {group.items.map(({ label, icon: Icon }) => (
                  <button
                    className="nav-link"
                    type="button"
                    key={label}
                    aria-label={label}
                    aria-current={page === label ? 'page' : undefined}
                    title={label}
                    onClick={() => goTo(label)}
                  >
                    <span className="nav-icon" aria-hidden="true"><Icon size={18} strokeWidth={1.8} /></span>
                    <span className="nav-label-text">{label}</span>
                  </button>
                ))}
              </div>
            ))}
            {visibleCount === 0 && <p className="sidebar-footer" role="status">No sections match “{search}”.</p>}
          </nav>
          <div className="sidebar-footer">
            <span className="prototype-tag"><span className="prototype-dot" />LOCAL DESIGN PREVIEW</span>
            <div>Illustrative shell · No live account or data</div>
          </div>
        </aside>

        <div className="main-column">
          <header className="utility-header">
            <label className="search-form">
              <Search size={17} aria-hidden="true" />
              <span className="sr-only">Search navigation</span>
              <input
                className="search-input"
                type="search"
                aria-label="Search navigation"
                placeholder="Search workspace sections…"
                value={search}
                onChange={(event) => setSearch(event.target.value)}
              />
              {search && <span className="sr-only" role="status">{visibleCount} matching sections</span>}
            </label>

            <div className="header-actions">
              <div className="header-popover-wrap">
                <Button
                  ref={notificationTrigger}
                  className="icon-button"
                  variant="ghost"
                  size="icon"
                  aria-label="Notifications"
                  aria-expanded={disclosure === 'notifications'}
                  aria-controls="prototype-notifications"
                  onClick={() => toggleDisclosure('notifications')}
                >
                  <Bell size={18} strokeWidth={1.8} aria-hidden="true" />
                </Button>
                {disclosure === 'notifications' && (
                  <div
                    className="popover-panel"
                    id="prototype-notifications"
                    ref={notificationPanel}
                    role="region"
                    aria-label="Notifications preview"
                    onBlur={(event) => {
                      if (!event.currentTarget.contains(event.relatedTarget)) setDisclosure(null);
                    }}
                  >
                    <p className="popover-title">Notifications</p>
                    <p className="popover-caption">Notifications are not connected in this design preview.</p>
                  </div>
                )}
              </div>
              <div className="header-popover-wrap">
                <Button
                  ref={profileTrigger}
                  className="profile-trigger"
                  variant="outline"
                  aria-label="Staff account"
                  aria-expanded={disclosure === 'profile'}
                  aria-controls="prototype-profile"
                  onClick={() => toggleDisclosure('profile')}
                >
                  <span className="profile-avatar" aria-hidden="true">WC</span>
                  <span className="profile-name">Staff account</span>
                  <ChevronDown size={15} aria-hidden="true" />
                </Button>
                {disclosure === 'profile' && (
                  <div
                    className="popover-panel"
                    id="prototype-profile"
                    ref={profilePanel}
                    role="region"
                    aria-label="Staff account preview"
                    onBlur={(event) => {
                      if (!event.currentTarget.contains(event.relatedTarget)) setDisclosure(null);
                    }}
                  >
                    <p className="popover-title">Staff account</p>
                    <p className="popover-caption">{role} · Local prototype</p>
                    <div className="popover-divider" />
                    <label className="theme-label" htmlFor="prototype-theme">Appearance</label>
                    <select className="theme-select" id="prototype-theme" value={theme} onChange={updateTheme}>
                      <option value="light">Light</option>
                      <option value="dark">Dark</option>
                      <option value="system">System</option>
                    </select>
                    <div className="popover-divider" />
                    <Button
                      className="popover-action"
                      variant="ghost"
                      onClick={() => {
                        setRole((current) => current === 'Admin' ? 'Moderator' : 'Admin');
                        setPage('Overview');
                        setSearch('');
                        setDisclosure(null);
                      }}
                    >
                      <Users size={16} aria-hidden="true" />
                      Switch to {role === 'Admin' ? 'Moderator' : 'Admin'} preview
                    </Button>
                  </div>
                )}
              </div>
            </div>
          </header>

          <main className="content-area" id="main-content" tabIndex={-1}>
            <div className="page-intro">
              <div>
                <p className="eyebrow">{role === 'Admin' ? 'Admin portal' : 'Catalog operations'}</p>
                <h1 className="page-title">{title}</h1>
                <p className="page-description">{description}</p>
              </div>
              <span className="section-count"><ShieldCheck size={15} aria-hidden="true" /> {role} preview</span>
            </div>

            {page === 'Overview' ? (
              <>
                <section className="welcome-panel" aria-labelledby="welcome-heading">
                  <div className="welcome-copy">
                    <p className="eyebrow">Staff workspace</p>
                    <h2 id="welcome-heading">A clearer way to work across WeCooked.</h2>
                    <p>
                      Find the right workspace quickly with a focused sidebar, familiar account controls,
                      and an appearance that follows your preference.
                    </p>
                    <Button variant="default" onClick={() => goTo(role === 'Admin' ? 'Recipes' : 'Ingredients')}>
                      Explore {role === 'Admin' ? 'catalog' : 'ingredients'} <ArrowRight size={16} aria-hidden="true" />
                    </Button>
                  </div>
                  <div className="welcome-art" aria-hidden="true">
                    <div className="art-mark"><ChefHat size={46} strokeWidth={1.35} aria-hidden="true" /></div>
                  </div>
                </section>

                <section aria-labelledby="workspace-heading">
                  <div className="flex items-center justify-between gap-3 pt-6 pb-1">
                    <div>
                      <p className="eyebrow">Quick access</p>
                      <h2 className="m-0 text-base font-semibold" id="workspace-heading">Your work areas</h2>
                    </div>
                    <SlidersHorizontal size={17} className="text-muted-foreground" aria-hidden="true" />
                  </div>
                  <div className="workspace-grid">
                    {cardsForRole[role].map(({ title: cardTitle, text, links, icon: Icon }) => (
                      <button className="workspace-card" type="button" key={cardTitle} onClick={() => goTo(links[0])}>
                        <span className="workspace-card-icon" aria-hidden="true"><Icon size={19} strokeWidth={1.8} /></span>
                        <h3>{cardTitle}</h3>
                        <p>{text}</p>
                        <ArrowRight className="workspace-card-arrow" size={16} aria-hidden="true" />
                      </button>
                    ))}
                  </div>
                </section>

                <div className="prototype-note" role="note">
                  <Info size={15} aria-hidden="true" />
                  <span>This independent prototype contains no account, recipe, analytics, notification, or audit data.</span>
                </div>
              </>
            ) : (
              <section className="empty-preview" aria-labelledby="section-preview-heading">
                <div>
                  <span className="empty-preview-icon" aria-hidden="true"><BookOpen size={21} aria-hidden="true" /></span>
                  <h2 id="section-preview-heading">{page} shell preview</h2>
                  <p>This page demonstrates the shared navigation and theme shell. Connected records and actions are outside this prototype.</p>
                </div>
              </section>
            )}
          </main>
        </div>
      </div>
    </div>
  );
}

createRoot(document.getElementById('staff-shell-prototype')).render(
  <React.StrictMode><StaffShellPrototype /></React.StrictMode>,
);
