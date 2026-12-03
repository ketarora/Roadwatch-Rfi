import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { api } from './api.js';
import { BrandMark, Icon, Loading, ToastProvider, useToast } from './ui.jsx';
import { ROLE_LABEL } from './format.js';
import { applyTheme, otherTheme, readTheme } from './theme.js';
import Login from './pages/login.jsx';
import Register from './pages/register.jsx';
import Strip from './pages/strip.jsx';
import Dashboard from './pages/dashboard.jsx';
import AdminPage from './pages/admin.jsx';
import RfiDetail from './components/rfi-detail.jsx';
import CommandPalette from './components/command-palette.jsx';

const VIEWS = [
  { id: 'register', key: '1', label: 'Register', icon: 'register', title: 'RFI register', sub: 'Every request for inspection, in one queue' },
  { id: 'strip', key: '2', label: 'Strip & 3D Twin', icon: 'strip', title: 'Strip view & 3D twin', sub: 'Chainage across, six road layers stacked, time-travel enabled' },
  { id: 'dashboard', key: '3', label: 'Progress', icon: 'dashboard', title: 'Progress dashboard', sub: 'Approved km against the monthly plan' },
  { id: 'admin', key: '4', label: 'Admin', icon: 'admin', title: 'Administration', sub: 'People, packages, layers and the audit trail' },
];

const readHash = () => {
  const value = window.location.hash.replace('#/', '').replace('#', '');
  return VIEWS.some((view) => view.id === value) ? value : 'register';
};

const isTyping = (target) => {
  if (!target) return false;
  if (target.isContentEditable) return true;
  return ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName);
};

function Shell() {
  const toast = useToast();
  const [auth, setAuth] = useState({ loading: true, user: null, meta: null });
  const [view, setView] = useState(readHash);
  const [pkgId, setPkgId] = useState(null);
  const [openRfiId, setOpenRfiId] = useState(null);
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [refreshKey, setRefreshKey] = useState(0);
  const [theme, setTheme] = useState(readTheme);

  const loadMeta = useCallback(async () => {
    try {
      const meta = await api.meta();
      setAuth({ loading: false, user: meta.user, meta });
      setPkgId((current) => current ?? meta.packages.find((pkg) => pkg.assigned)?.id ?? meta.packages[0]?.id ?? null);
    } catch {
      setAuth({ loading: false, user: null, meta: null });
    }
  }, []);

  useEffect(() => { loadMeta(); }, [loadMeta]);

  useEffect(() => {
    const onHash = () => setView(readHash());
    window.addEventListener('hashchange', onHash);
    return () => window.removeEventListener('hashchange', onHash);
  }, []);

  const navigate = useCallback((id) => {
    window.location.hash = `/${id}`;
    setView(id);
  }, []);

  const toggleTheme = useCallback(() => {
    setTheme((current) => applyTheme(otherTheme(current)));
  }, []);

  // 1–4 jump between views, T flips theme, Ctrl/Cmd+K opens command palette.
  useEffect(() => {
    const onKey = (event) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k') {
        if (!auth.user) return;
        event.preventDefault();
        setPaletteOpen((open) => !open);
        return;
      }
      if (event.metaKey || event.ctrlKey || event.altKey) return;
      if (isTyping(event.target)) return;
      if (document.querySelector('[role="dialog"]')) return;

      const target = VIEWS.find((item) => item.key === event.key);
      if (target) {
        const allowed = target.id !== 'admin' || ['admin', 'manager'].includes(auth.user?.role);
        if (allowed) {
          event.preventDefault();
          navigate(target.id);
        }
        return;
      }
      if (event.key.toLowerCase() === 't') {
        event.preventDefault();
        toggleTheme();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [auth.user, navigate, toggleTheme]);

  const signOut = async () => {
    await api.logout().catch(() => {});
    setAuth({ loading: false, user: null, meta: null });
    setPkgId(null);
  };

  const visiblePackages = useMemo(() => {
    if (!auth.meta) return [];
    const canSeeAll = auth.user?.role === 'admin' || auth.user?.role === 'manager';
    return canSeeAll ? auth.meta.packages : auth.meta.packages.filter((pkg) => pkg.assigned);
  }, [auth.meta, auth.user]);

  const ctx = useMemo(() => ({
    user: auth.user,
    meta: auth.meta,
    packages: visiblePackages,
    pkg: visiblePackages.find((pkg) => pkg.id === pkgId) ?? null,
    pkgId,
    setPkgId,
    theme,
    toast,
    refreshKey,
    navigate,
    openRfi: (id) => setOpenRfiId(id),
    onChanged: () => setRefreshKey((key) => key + 1),
  }), [auth.user, auth.meta, visiblePackages, pkgId, theme, toast, refreshKey, navigate]);

  if (auth.loading) {
    return (
      <div className="page" style={{ paddingTop: 120 }}>
        <div className="card card-body"><Loading label="Opening the project" /></div>
      </div>
    );
  }

  if (!auth.user) return <Login theme={theme} onToggleTheme={toggleTheme} onSignedIn={loadMeta} />;

  const active = VIEWS.find((item) => item.id === view) ?? VIEWS[0];
  const navItems = VIEWS.filter((item) => (item.id === 'admin' ? ['admin', 'manager'].includes(auth.user.role) : true));

  return (
    <div className="app">
      <aside className="sidebar">
        <div className="brand">
          <BrandMark />
          <div>
            <div className="brand-name">RoadWatch</div>
            <div className="brand-sub">RFI &amp; layer progress</div>
          </div>
        </div>

        <button className="cmd-trigger" type="button" onClick={() => setPaletteOpen(true)} title="Open quick jump (Ctrl+K)">
          <Icon name="search" size={13} />
          <span>Quick jump…</span>
          <kbd>Ctrl K</kbd>
        </button>

        <nav className="nav">
          <div className="eyebrow nav-label">Workspace</div>
          {navItems.map((item) => (
            <button
              key={item.id}
              className={`nav-item ${item.id === view ? 'active' : ''}`}
              onClick={() => navigate(item.id)}
            >
              <Icon name={item.icon} size={15} />
              {item.label}
              <kbd className="nav-key">{item.key}</kbd>
            </button>
          ))}
        </nav>

        <div className="sidebar-foot">
          <div className="user-card">
            <div className="avatar">{auth.user.name.split(' ').map((part) => part[0]).slice(0, 2).join('')}</div>
            <div style={{ minWidth: 0 }}>
              <div className="user-name truncate">{auth.user.name}</div>
              <div className="user-role truncate">{ROLE_LABEL[auth.user.role]}{auth.user.org ? ` · ${auth.user.org}` : ''}</div>
            </div>
          </div>
          <button className="signout" onClick={signOut}>
            <Icon name="logout" size={13} /> Sign out
          </button>
        </div>
      </aside>

      <div className="main">
        <header className="topbar">
          <div>
            <div className="topbar-title">{active.title}</div>
            <div className="topbar-sub">{active.sub}</div>
          </div>
          <div className="topbar-right">
            {visiblePackages.length > 1 && (
              <div className="segmented" role="tablist" aria-label="Package">
                {visiblePackages.map((pkg) => (
                  <button
                    key={pkg.id}
                    className={pkg.id === pkgId ? 'active' : ''}
                    onClick={() => setPkgId(pkg.id)}
                    title={pkg.name}
                  >
                    {pkg.code}
                  </button>
                ))}
              </div>
            )}
            <button
              className="btn btn-ghost btn-sm theme-toggle"
              onClick={toggleTheme}
              aria-pressed={theme === 'light'}
              title={`${theme === 'dark' ? 'Light (Studio)' : 'Dark (Obsidian)'} theme (T)`}
            >
              <Icon name={theme === 'dark' ? 'sun' : 'moon'} size={14} />
              <span className="theme-toggle-label">{theme === 'dark' ? 'Light' : 'Dark'}</span>
            </button>
            <button className="btn btn-ghost btn-sm" onClick={() => { setRefreshKey((key) => key + 1); toast('Refreshed', 'ok'); }}>
              <Icon name="refresh" size={14} /> Refresh
            </button>
          </div>
        </header>

        <main className="page" key={view}>
          {view === 'register' && <Register ctx={ctx} />}
          {view === 'strip' && <Strip ctx={ctx} />}
          {view === 'dashboard' && <Dashboard ctx={ctx} />}
          {view === 'admin' && <AdminPage ctx={ctx} />}
        </main>
      </div>

      {openRfiId && (
        <RfiDetail
          rfiId={openRfiId}
          ctx={ctx}
          onClose={() => setOpenRfiId(null)}
          onChanged={() => setRefreshKey((key) => key + 1)}
        />
      )}

      <CommandPalette
        open={paletteOpen}
        onClose={() => setPaletteOpen(false)}
        ctx={ctx}
        theme={theme}
        onToggleTheme={toggleTheme}
        onNavigate={navigate}
      />
    </div>
  );
}

export default function App() {
  return (
    <ToastProvider>
      <Shell />
    </ToastProvider>
  );
}
