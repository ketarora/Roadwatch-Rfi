import React, { useEffect, useState } from 'react';
import { api } from '../api.js';
import { BrandMark, Icon, useApi, useToast } from '../ui.jsx';
import { ROLE_LABEL } from '../format.js';
import HighwaySpecimen3D from '../components/highway-specimen-3d.jsx';

const ROLE_FOCUS = {
  contractor: {
    badge: 'Field Submission Desk',
    headline: 'Raise chainage RFIs, attach site photos & resubmit R2 splits.',
    points: ['Filter drafts & rejected revisions', 'Check blocked layers before dispatch', 'Upload compaction & survey photos'],
  },
  engineer: {
    badge: 'Inspection & Approval Desk',
    headline: 'Verify chainage compliance, split partials & guard lab quality.',
    points: ['Queue overdue > 48 h inspections first', 'Split approved vs rejected stretches', 'Trigger Variant B revocations on lab fail'],
  },
  manager: {
    badge: 'Corridor Executive View',
    headline: 'Track Planned vs Actual S-curves & unblock layer bottlenecks.',
    points: ['Monitor 10+500 GSB gap impact', 'Review weekly progress diagnostics', 'Download signed executive PDF briefs'],
  },
  admin: {
    badge: 'Governance & Audit Desk',
    headline: 'Control corridor layers, package bounds & tamper-evident logs.',
    points: ['Enforce IRC layer order sequences', 'Provision contractor & PMC seats', 'Audit immutable SQLite change log'],
  },
};

export default function Login({ theme = 'dark', onToggleTheme, onSignedIn }) {
  const toast = useToast();
  const accounts = useApi(() => api.demoAccounts(), []);
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [hoverEmail, setHoverEmail] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);

  const accountList = accounts.data?.accounts ?? [];
  const activeAccount = accountList.find((a) => a.email === (hoverEmail || email)) ?? accountList[0] ?? null;
  const activeFocus = ROLE_FOCUS[activeAccount?.role ?? 'engineer'] ?? ROLE_FOCUS.engineer;

  useEffect(() => {
    if (!email && accounts.data?.accounts?.length) {
      const engineer = accounts.data.accounts.find((account) => account.role === 'engineer');
      setEmail(engineer?.email ?? accounts.data.accounts[0].email);
      setPassword('demo1234');
    }
  }, [accounts.data, email]);

  const submit = async (event) => {
    event?.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await api.login(email, password);
      toast('Signed in', 'ok');
      await onSignedIn();
    } catch (requestError) {
      setError(requestError);
    } finally {
      setBusy(false);
    }
  };

  const pick = async (account) => {
    setEmail(account.email);
    setPassword('demo1234');
    setBusy(true);
    setError(null);
    try {
      await api.login(account.email, 'demo1234');
      await onSignedIn();
    } catch (requestError) {
      setError(requestError);
    } finally {
      setBusy(false);
    }
  };

  const heroSrc = theme === 'light' ? '/img/daylight-corridor.jpg' : '/img/paving-night.jpg';

  return (
    <div className="login">
      <section className="login-visual">
        <img className="hero-photo" src={heroSrc} alt="" aria-hidden="true" />
        <div className="hero-veil" />

        <div className="hero-top">
          <div className="hero-brand">
            <BrandMark size={40} />
            <div>
              <div className="brand-name">RoadWatch</div>
              <div className="brand-sub">Highway RFI &amp; Layer Control</div>
            </div>
          </div>
          <span className="hero-tag">NH-48 · Khalapur–Khopoli · 20.0 km</span>
        </div>

        <div className="hero-foot">
          <div>
            {activeAccount && (
              <div className="hero-role-card">
                <div className="hero-role-top">
                  <span className="hero-role-pill">{ROLE_LABEL[activeAccount.role]} · {activeFocus.badge}</span>
                  <span className="mono tiny" style={{ color: '#cbd5e1' }}>
                    {hoverEmail ? 'Hover preview' : 'Active selection'}: {activeAccount.name}
                  </span>
                </div>
                <div className="hero-role-head">{activeFocus.headline}</div>
                <div className="hero-role-points">
                  {activeFocus.points.map((pt) => (
                    <span key={pt}>· {pt}</span>
                  ))}
                </div>
              </div>
            )}
            <h1>Progress verified, metre by metre.</h1>
            <p>
              Layer order is enforced along the chainage on the server. Partial approvals split rejected
              stretches into revisions automatically, and progress comes exclusively from approved work.
            </p>
            <div className="hero-metrics">
              <div className="hero-metric">
                <strong>6 layers</strong>
                <span>Embankment → BC</span>
              </div>
              <div className="hero-metric">
                <strong>10+500 gap</strong>
                <span>Server refuses overlap</span>
              </div>
              <div className="hero-metric">
                <strong>Variant B</strong>
                <span>Lab failure revocations</span>
              </div>
            </div>
          </div>

          <HighwaySpecimen3D height={252} title="IRC-37 Pavement Structure" />
        </div>
      </section>

      <section className="login-form">
        <form className="login-card" onSubmit={submit}>
          <div className="row" style={{ justifyContent: 'space-between', alignItems: 'flex-start' }}>
            <div>
              <h2 style={{ fontSize: 24 }}>Sign in</h2>
              <p className="muted" style={{ fontSize: 12.5, marginTop: 4 }}>
                All seeded accounts use <span className="mono">demo1234</span>.
              </p>
            </div>
            {onToggleTheme && (
              <button
                type="button"
                className="btn btn-ghost btn-sm theme-toggle"
                onClick={onToggleTheme}
                title={`Switch to ${theme === 'dark' ? 'Light' : 'Dark'} theme`}
              >
                <Icon name={theme === 'dark' ? 'sun' : 'moon'} size={14} />
                <span>{theme === 'dark' ? 'Light' : 'Dark'}</span>
              </button>
            )}
          </div>

          <label className="field">
            <span>Email</span>
            <input className="input" type="email" value={email} onChange={(event) => setEmail(event.target.value)}
              placeholder="engineer1@rodic.in" autoComplete="username" required />
          </label>
          <label className="field">
            <span>Password</span>
            <input className="input" type="password" value={password} onChange={(event) => setPassword(event.target.value)}
              placeholder="demo1234" autoComplete="current-password" required />
          </label>

          {error && <div className="error-text">{error.message}</div>}

          <button className="btn btn-primary btn-block" type="submit" disabled={busy}>
            {busy ? 'Signing in…' : 'Sign in'} <Icon name="chevron" size={14} />
          </button>

          <div className="divider" />
          <div className="row" style={{ justifyContent: 'space-between' }}>
            <span className="eyebrow">Quick role access</span>
            <span className="tiny muted">one-click sign in</span>
          </div>
          <div className="demo-grid">
            {accountList.map((account) => {
              const isSelected = (hoverEmail || email) === account.email;
              return (
                <button
                  className={`demo-item ${isSelected ? 'active' : ''}`}
                  type="button"
                  key={account.email}
                  onMouseEnter={() => setHoverEmail(account.email)}
                  onMouseLeave={() => setHoverEmail(null)}
                  onClick={() => pick(account)}
                  disabled={busy}
                >
                  <span className="avatar">{account.name.split(' ').map((part) => part[0]).slice(0, 2).join('')}</span>
                  <span style={{ flex: 1, minWidth: 0 }}>
                    <span className="demo-name truncate" style={{ display: 'block' }}>{account.name}</span>
                    <span className="demo-meta truncate" style={{ display: 'block' }}>{ROLE_LABEL[account.role]}</span>
                  </span>
                </button>
              );
            })}
            {accounts.loading && <span className="tiny muted">Loading demo accounts…</span>}
          </div>
        </form>
      </section>
    </div>
  );
}
