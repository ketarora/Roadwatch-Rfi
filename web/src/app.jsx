import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { api } from './api.js';
import { BrandMark, Icon, Loading, ToastProvider, useToast } from './ui.jsx';
import { ROLE_LABEL } from './format.js';
import Login from './pages/login.jsx';
import Register from './pages/register.jsx';
import Strip from './pages/strip.jsx';
import Dashboard from './pages/dashboard.jsx';
import AdminPage from './pages/admin.jsx';
import RfiDetail from './components/rfi-detail.jsx';

const VIEWS = [
  { id: 'register', label: 'Register', icon: 'register', title: 'RFI register', sub: 'Every request for inspection, in one queue' },
  { id: 'strip', label: 'Strip view', icon: 'strip', title: 'Strip view', sub: 'Chainage across, layers down, coloured by approval' },
  { id: 'dashboard', label: 'Progress', icon: 'dashboard', title: 'Progress dashboard', sub: 'Approved km against the monthly plan' },
  { id: 'admin', label: 'Admin', icon: 'admin', title: 'Administration', sub: 'People, packages, layers and the audit trail' },
];

const readHash = () => {
  const value = window.location.hash.replace('#/', '').replace('#', '');
  return VIEWS.some((view) => view.id === value) ? value : 'register';
};

function Shell() {
  const toast = useToast();
  const [auth, setAuth] = useState({ loading: true, user: null, meta: null });
  const [view, setView] = useState(readHash);
  const [pkgId, setPkgId] = useState(null);
  const [openRfiId, setOpenRfiId] = useState(null);
  const [refreshKey, setRefreshKey] = useState(0);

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

  const navigate = (id) => {
    window.location.hash = `/${id}`;
    setView(id);
  };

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
    toast,
    refreshKey,
    openRfi: (id) => setOpenRfiId(id),
    onChanged: () => setRefreshKey((key) => key + 1),
  }), [auth.user, auth.meta, visiblePackages, pkgId, toast, refreshKey]);

  if (auth.loading) {
    return (
      <div className="page" style={{ paddingTop: 120 }}>
        <div className="card card-body"><Loading label="Opening the project" /></div>
      </div>
    );
  }

  if (!auth.user) return <Login onSignedIn={loadMeta} />;

  const active = VIEWS.find((item) => item.id === view) ?? VIEWS[0];
  const navItems = VIEWS.filter((item) => (item.id === 'admin' ? auth.user.role === 'admin' || auth.user.role === 'manager' : true));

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
              {item.id === 'admin' && <span className="nav-badge">role</span>}
            </button>
          ))}
        </nav>

        <div className="sidebar-foot">
          <div className="user-card">
            <div className="avatar">{auth.user.name.split(' ').map((part) => part[0]).slice(0, 2).join('')}</div>
            <div style={{ minWidth: 0 }}>
              <div className="user-name truncate">{auth.user.name}</div>
              <div className="user-role">{ROLE_LABEL[auth.user.role]}{auth.user.org ? ` · ${auth.user.org}` : ''}</div>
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
            <span className="notice"><span className="dot" style={{ width: 6, height: 6, borderRadius: 99, background: '#35c08e', display: 'inline-block' }} /> live</span>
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
