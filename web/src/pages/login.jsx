import React, { useEffect, useState } from 'react';
import { api } from '../api.js';
import { BrandMark, Icon, useApi, useToast } from '../ui.jsx';
import { ROLE_LABEL } from '../format.js';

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

  return (
    <div className="login">
      <section className="login-visual">
        <div className="row" style={{ gap: 12 }}>
          <BrandMark size={42} />
          <div>
            <div className="brand-name" style={{ fontSize: 17 }}>RoadWatch</div>
            <div className="brand-sub">RFI workflow · layer progress</div>
          </div>
        </div>

        <h1>Progress you can defend, stretch by stretch.</h1>
        <p>
          Contractors raise inspection requests along the chainage. Engineers approve, reject or split them.
          Progress is calculated only from approved stretches — and the server refuses any layer that is
          asked for before the one below it is approved.
        </p>


        <div className="login-layers">
          <div className="eyebrow">PKG-1 · six layers · approved today</div>
          {[
            { code: 'BC', pct: 5, color: '#2f4858' },
            { code: 'DBM', pct: 12, color: '#5b7185' },
            { code: 'WMM', pct: 30, color: '#93a8b8' },
            { code: 'GSB', pct: 56, color: '#c3ad72' },
            { code: 'SUBGRADE', pct: 56, color: '#b9955f' },
            { code: 'EMBANKMENT', pct: 60, color: '#a3724a' },
          ].map((layer) => (
            <div className="login-layer" key={layer.code}>
              <span className="mono">{layer.code}</span>
              <span className="track"><i style={{ width: `${layer.pct}%`, background: layer.color }} /></span>
              <span className="mono">{layer.pct}%</span>
            </div>
          ))}
        </div>

        <div className="login-points">
          <div className="login-point"><span className="check">✓</span><div><b>Layer order enforced on chainage.</b> A WMM request over a GSB gap is refused, and the gap is named.</div></div>
          <div className="login-point"><span className="check">✓</span><div><b>Partial approval splits the RFI.</b> The approved part counts, the rest returns as revision R2.</div></div>
          <div className="login-point"><span className="check">✓</span><div><b>One winner, every time.</b> Two engineers deciding together: the second gets a clear conflict message.</div></div>
          <div className="login-point"><span className="check">✓</span><div><b>Append-only audit.</b> Every change keeps who, what, old value, new value and when.</div></div>
        </div>
      </section>

      <section className="login-form">
        <form className="login-card" onSubmit={submit}>
          <div>
            <h2 style={{ fontSize: 22, letterSpacing: '-0.02em' }}>Sign in</h2>
            <p className="muted tinier" style={{ fontSize: 12.5, marginTop: 4 }}>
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
            <span className="tiny muted">panels: pick any role</span>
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
