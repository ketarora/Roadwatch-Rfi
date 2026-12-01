import React, { useState } from 'react';
import { api } from '../api.js';
import {
  Field, Icon, Loading, Modal, useApi, useToast,
} from '../ui.jsx';
import { fmtChainage, fmtDateTime, ROLE_LABEL } from '../format.js';

export default function AdminPage({ ctx }) {
  const toast = useToast();
  const meta = useApi(() => api.meta(), [ctx.refreshKey]);
  const audit = useApi(() => api.audit({ limit: 80 }), [ctx.refreshKey]);
  const [modal, setModal] = useState(null);

  const users = meta.data?.users ?? [];
  const packages = meta.data?.packages ?? ctx.packages;
  const layers = meta.data?.layers ?? ctx.meta?.layers ?? [];
  const isAdmin = ctx.user.role === 'admin';

  return (
    <div className="stack">
      <div className="split">
        <div className="card">
          <div className="card-head">
            <div>
              <div className="card-title">People</div>
              <div className="card-sub">Roles decide what the server lets each person do</div>
            </div>
            <div className="spacer" />
            {isAdmin && (
              <button className="btn btn-sm" onClick={() => setModal('person')}><Icon name="plus" size={13} /> Add person</button>
            )}
          </div>
          <div className="card-body" style={{ paddingTop: 6 }}>
            {meta.loading && <Loading label="Loading people" />}
            <div className="list">
              {users.map((person) => (
                <div className="list-item" key={person.id}>
                  <div className="avatar" style={{ width: 28, height: 28, fontSize: 10 }}>
                    {person.name.split(' ').map((part) => part[0]).slice(0, 2).join('')}
                  </div>
                  <div className="grow">
                    <div style={{ fontWeight: 550 }}>{person.name}</div>
                    <div className="cell-sub">{person.org ?? '—'} · {person.email}</div>
                  </div>
                  <span className="badge slate no-dot">{ROLE_LABEL[person.role] ?? person.role}</span>
                </div>
              ))}
            </div>
          </div>
        </div>

        <div className="card">
          <div className="card-head">
            <div className="card-title">Packages</div>
            <div className="spacer" />
            {isAdmin && (
              <button className="btn btn-sm" onClick={() => setModal('package')}><Icon name="plus" size={13} /> Add package</button>
            )}
          </div>
          <div className="card-body">
            <div className="list">
              {packages.map((pkg) => (
                <div className="list-item" key={pkg.id}>
                  <div className="grow">
                    <div className="mono" style={{ fontSize: 12.5 }}>{pkg.code}</div>
                    <div className="cell-sub">{pkg.name}</div>
                  </div>
                  <span className="mono tiny muted">{fmtChainage(pkg.start_m)}–{fmtChainage(pkg.end_m)}</span>
                </div>
              ))}
            </div>
          </div>
        </div>
      </div>

      <div className="card">
        <div className="card-head">
          <div>
            <div className="card-title">Layer order</div>
            <div className="card-sub">A layer can be requested only where the layer below is approved</div>
          </div>
          <div className="spacer" />
          <span className="card-sub">bottom → top</span>
        </div>
        <div className="card-body">
          <div className="row" style={{ gap: 8 }}>
            {layers.map((layer, index) => (
              <React.Fragment key={layer.id}>
                <div style={{
                  display: 'flex', alignItems: 'center', gap: 8, padding: '8px 12px', borderRadius: 9,
                  border: '1px solid var(--line)', background: 'rgba(255,255,255,0.02)',
                }}>
                  <i className="swatch" style={{ background: layer.color }} />
                  <div>
                    <div style={{ fontSize: 12.5, fontWeight: 550 }}>{layer.name}</div>
                    <div className="tiny muted">seq {layer.seq}</div>
                  </div>
                </div>
                {index < layers.length - 1 && <span className="muted">→</span>}
              </React.Fragment>
            ))}
          </div>
        </div>
      </div>

      <div className="card">
        <div className="card-head">
          <div>
            <div className="card-title">Audit trail</div>
            <div className="card-sub">Append-only · enforced by a database trigger</div>
          </div>
          <div className="spacer" />
          <span className="card-sub">{audit.data?.entries?.length ?? 0} latest rows</span>
        </div>
        <div className="card-body" style={{ paddingTop: 10 }}>
          {audit.loading && <Loading label="Loading audit trail" />}
          <div className="table-wrap">
            <table className="data" style={{ fontSize: 12 }}>
              <thead>
                <tr><th>When</th><th>Who</th><th>Entity</th><th>Action</th><th>Change</th><th>Detail</th></tr>
              </thead>
              <tbody>
                {(audit.data?.entries ?? []).map((entry) => (
                  <tr key={entry.id} style={{ cursor: 'default' }}>
                    <td className="mono tiny muted" style={{ whiteSpace: 'nowrap' }}>{fmtDateTime(entry.at)}</td>
                    <td>{entry.actor_name}<div className="cell-sub">{entry.actor_role}</div></td>
                    <td className="mono tiny">{entry.entity}</td>
                    <td><span className="badge slate no-dot">{String(entry.action).replace(/_/g, ' ')}</span></td>
                    <td className="values" style={{ whiteSpace: 'nowrap' }}>
                      {entry.field ? <>{entry.old_value ?? '—'} → {entry.new_value ?? '—'}</> : '—'}
                    </td>
                    <td className="cell-sub truncate" style={{ maxWidth: 340 }}>{entry.detail ?? '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      </div>

      {modal === 'person' && (
        <AddPerson
          packages={packages}
          onClose={() => setModal(null)}
          onDone={() => { setModal(null); meta.reload(); ctx.onChanged(); toast('Person added', 'ok'); }}
        />
      )}
      {modal === 'package' && (
        <AddPackage
          onClose={() => setModal(null)}
          onDone={() => { setModal(null); meta.reload(); ctx.onChanged(); toast('Package added', 'ok'); }}
        />
      )}
    </div>
  );
}

function AddPerson({ packages, onClose, onDone }) {
  const [form, setForm] = useState({ name: '', email: '', role: 'engineer', org: 'Rodic Consultants', password: '' });
  const [packageIds, setPackageIds] = useState([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);

  const set = (key) => (event) => setForm((prev) => ({ ...prev, [key]: event.target.value }));

  const submit = async () => {
    setBusy(true);
    setError(null);
    try {
      await api.createUser({ ...form, packageIds });
      onDone();
    } catch (requestError) {
      setError(requestError);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal
      title="Add a person"
      subtitle="They can sign in immediately with the password you set"
      onClose={onClose}
      footer={(
        <>
          <button className="btn btn-primary" onClick={submit} disabled={busy}>{busy ? 'Creating…' : 'Create account'}</button>
          <button className="btn btn-ghost" onClick={onClose}>Cancel</button>
        </>
      )}
    >
      <div className="stack" style={{ gap: 12 }}>
        <div className="row" style={{ gap: 10, alignItems: 'flex-start' }}>
          <Field label="Name" style={{ flex: 1 }}>
            <input className="input" value={form.name} onChange={set('name')} placeholder="Asha Verma" />
          </Field>
          <Field label="Role" style={{ width: 168 }}>
            <select className="select" value={form.role} onChange={set('role')}>
              <option value="contractor">Contractor</option>
              <option value="engineer">Engineer</option>
              <option value="manager">Project manager</option>
              <option value="admin">Administrator</option>
            </select>
          </Field>
        </div>
        <Field label="Email">
          <input className="input" value={form.email} onChange={set('email')} placeholder="asha@bharatinfra.example" />
        </Field>
        <Field label="Organisation">
          <input className="input" value={form.org} onChange={set('org')} />
        </Field>
        <Field label="Password" hint="Minimum 8 characters.">
          <input className="input" type="password" value={form.password} onChange={set('password')} />
        </Field>
        <div>
          <div className="section-title">Packages</div>
          <div className="pill-row">
            {packages.map((pkg) => {
              const checked = packageIds.includes(pkg.id);
              return (
                <button
                  key={pkg.id}
                  className={`chip ${checked ? 'active' : ''}`}
                  onClick={() => setPackageIds((prev) => (checked ? prev.filter((id) => id !== pkg.id) : [...prev, pkg.id]))}
                >
                  {pkg.code}
                </button>
              );
            })}
          </div>
        </div>
        {error && <div className="banner danger">{error.message}</div>}
      </div>
    </Modal>
  );
}

function AddPackage({ onClose, onDone }) {
  const [form, setForm] = useState({ code: '', name: '', from: '0+000', to: '20+000' });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const set = (key) => (event) => setForm((prev) => ({ ...prev, [key]: event.target.value }));

  const submit = async () => {
    setBusy(true);
    setError(null);
    try {
      await api.createPackage({ code: form.code, name: form.name, from: form.from, to: form.to });
      onDone();
    } catch (requestError) {
      setError(requestError);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal
      title="Add a package"
      subtitle="A contract stretch; every package uses the six-layer order"
      onClose={onClose}
      footer={(
        <>
          <button className="btn btn-primary" onClick={submit} disabled={busy}>{busy ? 'Creating…' : 'Create package'}</button>
          <button className="btn btn-ghost" onClick={onClose}>Cancel</button>
        </>
      )}
    >
      <div className="stack" style={{ gap: 12 }}>
        <div className="row" style={{ gap: 10, alignItems: 'flex-start' }}>
          <Field label="Code" style={{ width: 140 }}>
            <input className="input mono" value={form.code} onChange={set('code')} placeholder="PKG-3" />
          </Field>
          <Field label="Name" style={{ flex: 1 }}>
            <input className="input" value={form.name} onChange={set('name')} placeholder="NH-48 Pen–Mahad" />
          </Field>
        </div>
        <div className="row" style={{ gap: 10, alignItems: 'flex-start' }}>
          <Field label="From chainage" style={{ flex: 1 }}>
            <input className="input mono" value={form.from} onChange={set('from')} />
          </Field>
          <Field label="To chainage" style={{ flex: 1 }}>
            <input className="input mono" value={form.to} onChange={set('to')} />
          </Field>
        </div>
        {error && <div className="banner danger">{error.message}</div>}
      </div>
    </Modal>
  );
}
