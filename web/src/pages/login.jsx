import React, { useEffect, useState } from 'react';
import { api } from '../api.js';
import { BrandMark, Icon, useApi, useToast } from '../ui.jsx';
import { ROLE_LABEL } from '../format.js';

const LAYERS = [
  { code: 'BC', pct: 5, tone: '#8fa0b4' },
  { code: 'DBM', pct: 12, tone: '#71808f' },
  { code: 'WMM', pct: 30, tone: '#a9b7c5' },
  { code: 'GSB', pct: 56, tone: '#d3ab5c' },
  { code: 'SUB', pct: 56, tone: '#b98e52' },
  { code: 'EMB', pct: 60, tone: '#8d6039' },
];

export default function Login({ onSignedIn }) {
  const toast = useToast();
  const accounts = useApi(() => api.demoAccounts(), []);
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);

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

  // Pointer parallax on the site photograph: a few pixels of depth, no library.
  const onMove = (event) => {
    const el = event.currentTarget;
    const rect = el.getBoundingClientRect();
    const mx = ((event.clientX - rect.left) / rect.width - 0.5) * 16;
    const my = ((event.clientY - rect.top) / rect.height - 0.5) * 12;
    el.style.setProperty('--mx', `${mx.toFixed(1)}px`);
    el.style.setProperty('--my', `${my.toFixed(1)}px`);
  };

  return (
    <div className="login">
      <section className="login-visual" onMouseMove={onMove}>
        <img className="hero-photo" src="/img/paving-night.jpg" alt="" aria-hidden="true" />
        <div className="hero-veil" />

        <div className="hero-brand">
          <BrandMark size={42} />
          <div>
            <div className="brand-name">RoadWatch</div>
            <div className="brand-sub">RFI workflow · layer progress</div>
          </div>
        </div>

        <div className="hero-body">
          <div>
            <span className="hero-chip"><i />NH-48 · PKG-1 · live</span>
            <h1>Progress you can <em>defend</em>, stretch by stretch.</h1>
            <p>
              Contractors raise inspection requests along the chainage. Engineers approve, reject or split them.
              Progress comes only from approved stretches — and the server refuses any layer asked for before
              the one below it is signed off.
            </p>
          </div>

          <div className="hero-stage" aria-hidden="true">
            <div className="stage-glow" />
            <div className="stack-3d">
              {LAYERS.map((layer, index) => (
                <div
                  className="slab"
                  key={layer.code}
                  style={{
                    transform: `translateZ(${index * 19}px)`,
                    '--tone': layer.tone,
                    animationDelay: `${0.05 * index}s`,
                  }}
                >
                  <span
                    className="slab-fill"
                    style={{ width: `${layer.pct}%`, animationDelay: `${0.18 + 0.08 * index}s` }}
                  />
                  <span className="slab-code">{layer.code}</span>
                </div>
              ))}
            </div>
          </div>
        </div>

        <div className="hero-points">
          <div className="login-point"><span className="check">✓</span><b>Layer order</b> enforced on chainage</div>
          <div className="login-point"><span className="check">✓</span><b>Partial approvals</b> split into R2</div>
          <div className="login-point"><span className="check">✓</span><b>One winner</b> when two decide at once</div>
        </div>
      </section>

      <section className="login-form">
        <form className="login-card" onSubmit={submit}>
          <div>
            <h2 style={{ fontSize: 24 }}>Sign in</h2>
            <p className="muted" style={{ fontSize: 12.5, marginTop: 6 }}>
              Demo accounts below use the password <span className="mono">demo1234</span>.
            </p>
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
            <span className="eyebrow">One-click demo accounts</span>
            <span className="tiny muted">pick any role</span>
          </div>
          <div className="demo-list">
            {(accounts.data?.accounts ?? []).map((account) => (
              <button className="demo-item" type="button" key={account.email} onClick={() => pick(account)} disabled={busy}>
                <span className="avatar">{account.name.split(' ').map((part) => part[0]).slice(0, 2).join('')}</span>
                <span style={{ flex: 1, minWidth: 0 }}>
                  <span className="demo-name" style={{ display: 'block' }}>{account.name}</span>
                  <span className="demo-meta">{ROLE_LABEL[account.role]}{account.org ? ` · ${account.org}` : ''}</span>
                </span>
                <Icon name="chevron" size={14} />
              </button>
            ))}
            {accounts.loading && <span className="tiny muted">Loading demo accounts…</span>}
          </div>
        </form>
      </section>
    </div>
  );
}
