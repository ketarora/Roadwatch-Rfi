import React, { useState } from 'react';
import { api } from '../api.js';
import {
  EmptyState, Field, Icon, LayerTag, Loading, Modal, SiteBanner, StatusBadge, useApi, useToast,
} from '../ui.jsx';
import { fmtChainage, fmtKm, fromNow } from '../format.js';

const FILTERS = [
  { id: 'all', label: 'All' },
  { id: 'open', label: 'Open' },
  { id: 'overdue', label: 'Overdue' },
  { id: 'atRisk', label: 'At risk' },
  { id: 'approved', label: 'Approved' },
  { id: 'rejected', label: 'Rejected' },
];

export default function Register({ ctx }) {
  const toast = useToast();
  const [filter, setFilter] = useState('all');
  const [layerId, setLayerId] = useState('');
  const [q, setQ] = useState('');
  const [creating, setCreating] = useState(false);

  const list = useApi(
    () => api.rfis({
      packageId: ctx.pkgId,
      status: ['all', 'overdue', 'atRisk'].includes(filter) ? undefined : filter,
      overdue: filter === 'overdue' ? 1 : undefined,
      atRisk: filter === 'atRisk' ? 1 : undefined,
      layerId: layerId || undefined,
      q: q || undefined,
    }),
    [ctx.pkgId, filter, layerId, q, ctx.refreshKey],
    { enabled: Boolean(ctx.pkgId) },
  );

  const rfis = list.data?.rfis ?? [];
  const canRaise = ctx.user.role === 'contractor';
  const overdueCount = rfis.filter((rfi) => rfi.waitingHours !== null && rfi.waitingHours > 48).length;
  const atRiskCount = rfis.filter((rfi) => rfi.atRisk).length;

  return (
    <div className="stack">
      <SiteBanner
        photo="/img/paving-night.jpg"
        kicker={`${ctx.pkg?.code ?? 'Package'} · ${ctx.pkg?.name ?? ''}`}
        title="Every inspection request, tracked to the metre"
        meta="layer order enforced · partial approvals split · progress from approvals only"
        stats={[
          { label: 'requests', value: rfis.length },
          { label: 'waiting > 48 h', value: overdueCount },
          { label: 'at risk', value: atRiskCount },
        ]}
      />

      <div className="row" style={{ gap: 10 }}>
        <div className="segmented">
          {FILTERS.map((item) => (
            <button key={item.id} className={filter === item.id ? 'active' : ''} onClick={() => setFilter(item.id)}>
              {item.label}
            </button>
          ))}
        </div>

        <select className="select" style={{ width: 150 }} value={layerId} onChange={(event) => setLayerId(event.target.value)}>
          <option value="">All layers</option>
          {(ctx.meta?.layers ?? []).map((layer) => (
            <option key={layer.id} value={layer.id}>{layer.code}</option>
          ))}
        </select>

        <div style={{ position: 'relative', flex: 1, minWidth: 180, maxWidth: 320 }}>
          <input
            className="input"
            style={{ paddingLeft: 32 }}
            placeholder="Search code or description"
            value={q}
            onChange={(event) => setQ(event.target.value)}
          />
          <span style={{ position: 'absolute', left: 10, top: 9, color: 'var(--muted-2)' }}><Icon name="search" size={14} /></span>
        </div>

        <div className="spacer" />
        {overdueCount > 0 && (
          <span className="badge amber no-dot"><Icon name="clock" size={11} /> {overdueCount} waiting &gt; 48 h</span>
        )}
        {canRaise && (
          <button className="btn btn-primary" onClick={() => setCreating(true)} disabled={!ctx.pkgId}>
            <Icon name="plus" size={14} /> New RFI
          </button>
        )}
      </div>

      <div className="card">
        <div className="card-head">
          <div>
            <div className="card-title">{ctx.pkg?.code ?? 'Package'} register</div>
            <div className="card-sub">
              {rfis.length} request{rfis.length === 1 ? '' : 's'} · {ctx.pkg?.name}
            </div>
          </div>
          <div className="spacer" />
          <span className="notice"><Icon name="layers" size={13} /> approvals drive progress</span>
        </div>

        {list.loading && <div className="card-body"><Loading label="Loading register" /></div>}
        {list.error && <div className="card-body"><span className="error-text">{list.error.message}</span></div>}

        {!list.loading && !list.error && (
          <div className="table-wrap">
            {rfis.length === 0 ? (
              <EmptyState title="Nothing matches this filter" icon="file">
                {canRaise ? 'Raise an RFI to start the inspection workflow.' : 'Try another status or layer.'}
              </EmptyState>
            ) : (
              <table className="data">
                <thead>
                  <tr>
                    <th>RFI</th>
                    <th className="hide-md">Layer</th>
                    <th>Chainage</th>
                    <th>Status</th>
                    <th>Age</th>
                    <th className="hide-md">Contractor</th>
                    <th className="hide-lg">Engineer</th>
                    <th className="hide-md" style={{ textAlign: 'right' }}>Raised</th>
                  </tr>
                </thead>
                <tbody>
                  {rfis.map((rfi) => {
                    const overdue = rfi.waitingHours !== null && rfi.waitingHours > 48;
                    return (
                      <tr key={rfi.id} onClick={() => ctx.openRfi(rfi.id)}>
                        <td>
                          <div className="cell-code">{rfi.code}</div>
                          <div className="cell-sub truncate" style={{ maxWidth: 260 }}>{rfi.description}</div>
                        </td>
                        <td className="hide-md"><LayerTag layer={{ code: rfi.layer_code, color: rfi.layer_color }} /></td>
                        <td>
                          <div className="mono" style={{ fontSize: 12.5, whiteSpace: 'nowrap' }}>{rfi.range}</div>
                          <div className="cell-sub">{fmtKm(rfi.lengthKm)}</div>
                        </td>
                        <td>
                          <div className="row" style={{ gap: 5 }}>
                            <StatusBadge status={rfi.status} />
                            {rfi.atRisk && <span className="badge amber no-dot" title={rfi.at_risk_reason}>at risk</span>}
                          </div>
                        </td>
                        <td>
                          {rfi.waitingHours === null ? (
                            <span className="muted tiny">—</span>
                          ) : (
                            <span className={`mono ${overdue ? '' : 'muted'}`} style={{ fontSize: 12, whiteSpace: 'nowrap', color: overdue ? 'var(--danger)' : undefined }}>
                              {Math.round(rfi.waitingHours)} h {overdue && <Icon name="alert" size={11} />}
                            </span>
                          )}
                        </td>
                        <td className="cell-sub hide-md">{rfi.contractor_org ?? '—'}</td>
                        <td className="cell-sub hide-lg">{rfi.engineer_name ?? 'unassigned'}</td>
                        <td className="cell-sub hide-md" style={{ textAlign: 'right' }}>{fromNow(rfi.created_at)}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            )}
          </div>
        )}
      </div>

      {creating && (
        <NewRfiModal
          ctx={ctx}
          onClose={() => setCreating(false)}
          onCreated={(rfi) => {
            setCreating(false);
            ctx.onChanged();
            list.reload();
            ctx.openRfi(rfi.id);
            toast('RFI created as a draft', 'ok', rfi.code);
          }}
        />
      )}
    </div>
  );
}

function NewRfiModal({ ctx, onClose, onCreated }) {
  const [layerId, setLayerId] = useState(ctx.meta?.layers?.[0]?.id ?? '');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [description, setDescription] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);

  const layer = ctx.meta?.layers?.find((item) => item.id === layerId);

  const submit = async (event) => {
    event.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const result = await api.createRfi({ packageId: ctx.pkgId, layerId, from, to, description });
      onCreated(result.rfi);
    } catch (requestError) {
      setError(requestError);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal
      title="Raise a request for inspection"
      subtitle={`${ctx.pkg?.code ?? ''} · the server checks the layer below over the whole range`}
      onClose={onClose}
      footer={(
        <>
          <button className="btn btn-primary" onClick={submit} disabled={busy || !layerId}>
            {busy ? 'Checking…' : 'Create draft'}
          </button>
          <button className="btn btn-ghost" onClick={onClose}>Cancel</button>
        </>
      )}
    >
      <form className="stack" onSubmit={submit} style={{ gap: 14 }}>
        <Field label="Layer">
          <select className="select" value={layerId} onChange={(event) => setLayerId(event.target.value)} required>
            {(ctx.meta?.layers ?? []).map((item) => (
              <option key={item.id} value={item.id}>{item.seq}. {item.name}</option>
            ))}
          </select>
        </Field>

        <div className="row" style={{ gap: 12, alignItems: 'flex-start' }}>
          <Field label="From chainage" style={{ flex: 1 }}>
            <input className="input mono" placeholder="10+000" value={from} onChange={(event) => setFrom(event.target.value)} required />
          </Field>
          <Field label="To chainage" style={{ flex: 1 }}>
            <input className="input mono" placeholder="10+500" value={to} onChange={(event) => setTo(event.target.value)} required />
          </Field>
        </div>

        {layer && (
          <div className="notice">
            <Icon name="layers" size={13} />
            {layer.seq === 1
              ? 'Embankment is the bottom layer, so nothing below it needs approval.'
              : `${layer.code} needs ${ctx.meta.layers.find((item) => item.seq === layer.seq - 1)?.code} approved on the whole range first.`}
          </div>
        )}

        <Field label="Description" hint="What was built, and anything the engineer should know on site.">
          <textarea className="textarea" value={description} onChange={(event) => setDescription(event.target.value)}
            placeholder="GSB 150 mm compacted, left carriageway, levels verified at 10+120 and 10+380." />
        </Field>

        {error && (
          <div className="banner danger" style={{ flexDirection: 'column', gap: 4 }}>
            <strong>{error.code === 'LAYER_ORDER' ? 'Layer order blocked this request' : 'Could not create the RFI'}</strong>
            <span>{error.message}</span>
            {error.details?.gaps?.length > 0 && (
              <span className="mono tiny">missing: {error.details.gaps.map((gap) => gap.label).join(' · ')}</span>
            )}
            {error.details?.overlaps?.length > 0 && (
              <span className="mono tiny">covered by: {error.details.overlaps.map((item) => item.code).join(' · ')}</span>
            )}
          </div>
        )}

        <div className="hint">
          Example: <span className="mono">10+000</span> to <span className="mono">10+500</span> = 500 m. Drafts can be edited until you submit them.
        </div>
      </form>
    </Modal>
  );
}
