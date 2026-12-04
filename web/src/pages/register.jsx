import React, { useMemo, useState } from 'react';
import { api } from '../api.js';
import {
  ChainageBar, EmptyState, Field, Icon, LayerTag, Loading, Modal, StatusBadge, useApi, useToast,
} from '../ui.jsx';
import { fmtChainage, fmtKm, fromNow, parseChainage, ROLE_LABEL } from '../format.js';

const ROLE_STAGES = [
  { id: 'contractor', title: 'Contractor', focus: 'Draft, attach photos & resubmit splits' },
  { id: 'engineer', title: 'Resident Engineer', focus: 'Inspect site, decide & guard lab quality' },
  { id: 'manager', title: 'Project Manager', focus: 'Monitor S-curve delays & issue briefs' },
  { id: 'admin', title: 'Administrator', focus: 'Enforce layer order & tamper-proof audit' },
];

const rowNextAction = (rfi, role) => {
  if (role === 'contractor') {
    if (rfi.status === 'draft') return 'Edit & Submit';
    if (rfi.status === 'rejected' || rfi.status === 'revoked') return 'Raise Revision';
    if (rfi.status === 'partly_approved') return 'Review Split';
  }
  if (role === 'engineer') {
    if (rfi.status === 'submitted') return 'Schedule';
    if (rfi.status === 'scheduled') return 'Log Inspection';
    if (rfi.status === 'inspected') return 'Decide';
    if (rfi.status === 'approved' || rfi.status === 'partly_approved') return 'Audit / Revoke';
  }
  return 'Open';
};

const FILTERS = [
  { id: 'all', label: 'All' },
  { id: 'open', label: 'Open' },
  { id: 'overdue', label: 'Overdue' },
  { id: 'atRisk', label: 'At risk' },
  { id: 'approved', label: 'Approved' },
  { id: 'rejected', label: 'Rejected' },
];

const subtractRange = ([start, end], intervals) => {
  if (end <= start) return [];
  const sorted = [...intervals].sort((a, b) => a[0] - b[0]);
  let cursor = start;
  const gaps = [];
  for (const [a, b] of sorted) {
    if (b <= cursor) continue;
    if (a >= end) break;
    if (a > cursor) gaps.push([cursor, Math.min(a, end)]);
    cursor = Math.max(cursor, b);
    if (cursor >= end) break;
  }
  if (cursor < end) gaps.push([cursor, end]);
  return gaps;
};

const SORTERS = {
  code: (rfi) => rfi.code,
  layer: (rfi) => rfi.layer_code ?? '',
  chainage: (rfi) => rfi.from_m,
  status: (rfi) => rfi.status,
  age: (rfi) => (rfi.waitingHours === null ? -1 : rfi.waitingHours),
  contractor: (rfi) => rfi.contractor_org ?? '',
  engineer: (rfi) => rfi.engineer_name ?? '',
  raised: (rfi) => rfi.created_at,
};

function sortRows(rows, sort) {
  if (!sort) return rows;
  const pick = SORTERS[sort.key] ?? SORTERS.raised;
  const direction = sort.dir === 'asc' ? 1 : -1;
  return [...rows].sort((left, right) => {
    const a = pick(left);
    const b = pick(right);
    if (typeof a === 'number' && typeof b === 'number') return (a - b) * direction;
    return String(a).localeCompare(String(b)) * direction;
  });
}

/** A column header that sorts, and says so to a screen reader via aria-sort. */
function SortHeader({ label, sortKey, sort, onSort, className, style }) {
  const active = sort?.key === sortKey;
  const nextDir = active && sort.dir === 'asc' ? 'desc' : 'asc';
  return (
    <th
      className={className}
      style={style}
      aria-sort={active ? (sort.dir === 'asc' ? 'ascending' : 'descending') : 'none'}
    >
      <button
        type="button"
        className={`sort-btn${active ? ' is-active' : ''}`}
        onClick={() => onSort({ key: sortKey, dir: nextDir })}
        title={`Sort by ${label.toLowerCase()}`}
      >
        {label}
        <span className="sort-arrow" aria-hidden="true">{active ? (sort.dir === 'asc' ? '▲' : '▼') : '↕'}</span>
      </button>
    </th>
  );
}

const minimapTone = (status) => {
  if (status === 'approved' || status === 'partly_approved') return '#3cd99f';
  if (status === 'rejected' || status === 'revoked') return '#f45b69';
  if (status === 'draft') return '#64748b';
  return '#52a8ff';
};

export default function Register({ ctx }) {
  const toast = useToast();
  const [filter, setFilter] = useState('all');
  const [layerId, setLayerId] = useState('');
  const [q, setQ] = useState('');
  const [creating, setCreating] = useState(false);
  const [hoverRole, setHoverRole] = useState(null);
  const [sort, setSort] = useState({ key: 'raised', dir: 'desc' });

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

  const summary = useApi(
    () => api.rfis({ packageId: ctx.pkgId }),
    [ctx.pkgId, ctx.refreshKey],
    { enabled: Boolean(ctx.pkgId) },
  );

  const rfis = list.data?.rfis ?? [];
  const rows = useMemo(() => sortRows(rfis, sort), [rfis, sort]);
  const allRfis = summary.data?.rfis ?? rfis;
  const canRaise = ctx.user.role === 'contractor';
  const overdueCount = allRfis.filter((rfi) => rfi.waitingHours !== null && rfi.waitingHours > 48).length;
  const atRiskCount = allRfis.filter((rfi) => rfi.atRisk).length;
  const openCount = allRfis.filter((rfi) => ['submitted', 'scheduled', 'inspected'].includes(rfi.status)).length;
  const headerPhoto = ctx.theme === 'light' ? '/img/subgrade-survey.jpg' : '/img/paving-night.jpg';

  const csvUrl = api.exportCsvUrl({
    packageId: ctx.pkgId,
    status: ['all', 'overdue', 'atRisk'].includes(filter) ? undefined : filter,
    overdue: filter === 'overdue' ? 1 : undefined,
    atRisk: filter === 'atRisk' ? 1 : undefined,
    layerId: layerId || undefined,
    q: q || undefined,
  });

  return (
    <div className="stack">
      <section className="project-header">
        <div>
          <div className="eyebrow">
            {ctx.pkg?.code ?? 'Package'} · Signed in as {ctx.user.name} ({ROLE_LABEL[ctx.user.role]})
          </div>
          <h2 style={{ fontSize: 22, fontWeight: 620, marginTop: 4 }}>{ctx.pkg?.name ?? 'Loading package…'}</h2>
          <p className="muted" style={{ fontSize: 12.5, marginTop: 4 }}>
            {ctx.user.org} · Chainage {ctx.pkg ? `${fmtChainage(ctx.pkg.start_m)}–${fmtChainage(ctx.pkg.end_m)}` : '—'} · Hover any role stage below to preview their desk
          </p>
          <div className="project-header-stats">
            <div className="project-header-stat">
              <strong>{allRfis.length}</strong>
              <span>Total RFIs</span>
            </div>
            <div className="project-header-stat">
              <strong>{openCount}</strong>
              <span>Open queue</span>
            </div>
            <div className="project-header-stat">
              <strong style={{ color: overdueCount ? 'var(--danger)' : undefined }}>{overdueCount}</strong>
              <span>Waiting &gt; 48 h</span>
            </div>
            <div className="project-header-stat">
              <strong style={{ color: atRiskCount ? 'var(--brand)' : undefined }}>{atRiskCount}</strong>
              <span>At risk</span>
            </div>
          </div>
        </div>
        <div className="project-header-photo">
          <img src={headerPhoto} alt="Highway construction corridor" />
        </div>
      </section>

      <RoleDesk
        ctx={ctx}
        allRfis={allRfis}
        activeRole={hoverRole ?? ctx.user.role}
        hoverRole={hoverRole}
        onHoverRole={setHoverRole}
        onFilter={(nextFilter) => setFilter(nextFilter)}
        onNewRfi={() => setCreating(true)}
      />

      <div className="row" style={{ gap: 10 }}>
        <div className="segmented">
          {FILTERS.map((item) => (
            <button key={item.id} className={filter === item.id ? 'active' : ''} onClick={() => setFilter(item.id)}>
              {item.label}
            </button>
          ))}
        </div>

        <select className="select" style={{ width: 148 }} value={layerId} onChange={(event) => setLayerId(event.target.value)}>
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
        <a className="btn btn-ghost btn-sm" href={csvUrl} download>
          <Icon name="download" size={14} /> CSV
        </a>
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
              Showing {rfis.length} of {allRfis.length} request{allRfis.length === 1 ? '' : 's'}
            </div>
          </div>
          <div className="spacer" />
          <span className="notice"><Icon name="layers" size={13} /> position bar maps 0+000 → 20+000</span>
        </div>

        {list.loading && (
          <div className="card-body skeleton-stack" aria-hidden="true">
            {[0, 1, 2, 3, 4, 5].map((row) => <div className="skeleton" key={row} />)}
          </div>
        )}
        {list.error && <div className="card-body"><span className="error-text">{list.error.message}</span></div>}

        {!list.loading && !list.error && (
          <div className="table-wrap">
            {rows.length === 0 ? (
              <EmptyState title="Nothing matches this filter" icon="file">
                {canRaise ? 'Raise an RFI to start the inspection workflow.' : 'Try another status or layer.'}
              </EmptyState>
            ) : (
              <table className="data">
                <thead>
                  <tr>
                    <SortHeader label="RFI & Evidence" sortKey="code" sort={sort} onSort={setSort} />
                    <SortHeader label="Layer" sortKey="layer" sort={sort} onSort={setSort} className="hide-md" />
                    <SortHeader label="Chainage & Position" sortKey="chainage" sort={sort} onSort={setSort} />
                    <SortHeader label="Status" sortKey="status" sort={sort} onSort={setSort} />
                    <SortHeader label="Age" sortKey="age" sort={sort} onSort={setSort} />
                    <SortHeader label="Contractor" sortKey="contractor" sort={sort} onSort={setSort} className="hide-md" />
                    <SortHeader label="Engineer" sortKey="engineer" sort={sort} onSort={setSort} className="hide-lg" />
                    <SortHeader label="Raised" sortKey="raised" sort={sort} onSort={setSort} className="hide-md" style={{ textAlign: 'right' }} />
                    <th style={{ textAlign: 'right' }}>Next step</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((rfi) => {
                    const overdue = rfi.waitingHours !== null && rfi.waitingHours > 48;
                    const pStart = rfi.pkg_start_m ?? 0;
                    const pSpan = Math.max(1, (rfi.pkg_end_m ?? 20000) - pStart);
                    const mLeft = Math.max(0, Math.min(98, ((rfi.from_m - pStart) / pSpan) * 100));
                    const mWidth = Math.max(3, ((rfi.to_m - rfi.from_m) / pSpan) * 100);
                    return (
                      <tr
                        key={rfi.id}
                        tabIndex={0}
                        aria-label={`${rfi.code} ${rfi.range} ${rfi.status}`}
                        onClick={() => ctx.openRfi(rfi.id)}
                        onKeyDown={(event) => {
                          if (event.key !== 'Enter' && event.key !== ' ') return;
                          event.preventDefault();
                          ctx.openRfi(rfi.id);
                        }}
                      >
                        <td>
                          <div className="row" style={{ gap: 10, flexWrap: 'nowrap' }}>
                            {rfi.thumb_id && (
                              <img className="row-thumb" src={`/api/evidence/${rfi.thumb_id}`} alt="" loading="lazy" />
                            )}
                            <div style={{ minWidth: 0 }}>
                              <div className="row" style={{ gap: 6 }}>
                                <span className="cell-code">{rfi.code}</span>
                                {rfi.evidence_count > 0 && (
                                  <span className="tiny muted mono">· {rfi.evidence_count} photo{rfi.evidence_count > 1 ? 's' : ''}</span>
                                )}
                              </div>
                              <div className="cell-sub truncate" style={{ maxWidth: 260 }}>{rfi.description}</div>
                            </div>
                          </div>
                        </td>
                        <td className="hide-md"><LayerTag layer={{ code: rfi.layer_code, color: rfi.layer_color }} /></td>
                        <td>
                          <div className="mono" style={{ fontSize: 12.5, whiteSpace: 'nowrap' }}>
                            {rfi.range} <span className="cell-sub">({fmtKm(rfi.lengthKm)})</span>
                          </div>
                          <div className="minimap" title={`Position on ${rfi.package_code}: ${rfi.range}`}>
                            <i style={{ left: `${mLeft}%`, width: `${mWidth}%`, background: minimapTone(rfi.status) }} />
                          </div>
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
                        <td style={{ textAlign: 'right', whiteSpace: 'nowrap' }}>
                          <span className="chip" style={{ fontSize: 11, padding: '3px 8px' }}>
                            {rowNextAction(rfi, ctx.user.role)}
                          </span>
                        </td>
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
            summary.reload();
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

  const progress = useApi(() => api.progress(ctx.pkgId), [ctx.pkgId]);
  const layers = ctx.meta?.layers ?? [];
  const layer = layers.find((item) => item.id === layerId);
  const lowerLayer = layer && layer.seq > 1 ? layers.find((item) => item.seq === layer.seq - 1) : null;

  const clearance = useMemo(() => {
    if (!progress.data || !layer) return null;
    const pkgStart = progress.data.package.start_m;
    const pkgEnd = progress.data.package.end_m;
    const lowerRow = lowerLayer ? progress.data.layers.find((l) => l.layer.id === lowerLayer.id) : null;
    const baseStretches = lowerRow?.stretches ?? [];

    const fM = parseChainage(from);
    const tM = parseChainage(to);
    const rangeValid = Number.isFinite(fM) && Number.isFinite(tM) && tM > fM;
    const rangeGaps = rangeValid && lowerLayer
      ? subtractRange([fM, tM], baseStretches.map((s) => [s.fromM, s.toM]))
      : [];

    const segments = [
      ...baseStretches.map((s) => ({ fromM: s.fromM, toM: s.toM, status: 'approved', range: s.label })),
      ...(rangeValid ? [{ fromM: fM, toM: tM, status: rangeGaps.length ? 'rejected' : 'pending', range: `${fmtChainage(fM)}–${fmtChainage(tM)}` }] : []),
    ];

    return { pkgStart, pkgEnd, lowerRow, baseStretches, rangeValid, rangeGaps, segments };
  }, [progress.data, layer, lowerLayer, from, to]);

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
          <select className="select" value={layerId} onChange={(event) => { setLayerId(event.target.value); setError(null); }} required>
            {layers.map((item) => (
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

        {clearance && lowerLayer && (
          <div className="clearance-box">
            <div className="row" style={{ justifyContent: 'space-between' }}>
              <span className="tiny" style={{ fontWeight: 600 }}>
                Base coverage: <span className="mono">{lowerLayer.code}</span> ({clearance.lowerRow?.approvedKm.toFixed(2)} km approved)
              </span>
              {clearance.rangeValid && (
                <span className={`badge ${clearance.rangeGaps.length ? 'red' : 'green'} no-dot`}>
                  {clearance.rangeGaps.length ? 'Base gap detected' : 'Base clear'}
                </span>
              )}
            </div>
            <ChainageBar fromM={clearance.pkgStart} toM={clearance.pkgEnd} segments={clearance.segments} labels height={12} />
            {clearance.rangeGaps.length > 0 && (
              <div className="tiny" style={{ color: 'var(--danger)' }}>
                Preview: {lowerLayer.code} is not approved on{' '}
                <span className="mono">{clearance.rangeGaps.map(([a, b]) => `${fmtChainage(a)}–${fmtChainage(b)}`).join(', ')}</span>.
                Submitting will return a server refusal naming this gap.
              </div>
            )}
            {clearance.baseStretches.length > 0 && (
              <div className="pill-row">
                {clearance.baseStretches.slice(0, 4).map((s) => (
                  <button
                    key={s.label}
                    type="button"
                    className="chip"
                    style={{ fontSize: 11, padding: '3px 8px' }}
                    onClick={() => { setFrom(fmtChainage(s.fromM)); setTo(fmtChainage(s.toM)); }}
                  >
                    Fill {s.label}
                  </button>
                ))}
              </div>
            )}
          </div>
        )}

        {layer && layer.seq === 1 && (
          <div className="notice">
            <Icon name="layers" size={13} />
            Embankment is the bottom layer, so nothing below it needs approval.
          </div>
        )}

        <Field label="Description" hint="What was built, and anything the engineer should know on site.">
          <textarea className="textarea" value={description} onChange={(event) => setDescription(event.target.value)}
            placeholder="WMM 250 mm compacted, left carriageway, levels verified." />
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
          Example: <span className="mono">10+000</span> to <span className="mono">10+500</span> = 500 m. Drafts can be edited until submitted.
        </div>
      </form>
    </Modal>
  );
}

function RoleDesk({ ctx, allRfis, activeRole, hoverRole, onHoverRole, onFilter, onNewRfi }) {
  const mineOrRev = allRfis.filter((r) => ['draft', 'rejected', 'revoked'].includes(r.status));
  const pendingReview = allRfis.filter((r) => ['submitted', 'scheduled', 'inspected'].includes(r.status));
  const readyDecide = allRfis.filter((r) => r.status === 'inspected' || r.status === 'scheduled');
  const intakeQueue = allRfis.filter((r) => r.status === 'submitted');
  const urgent = allRfis.filter((r) => (r.waitingHours !== null && r.waitingHours > 48) || r.atRisk || r.status === 'revoked');
  const approvedList = allRfis.filter((r) => ['approved', 'partly_approved'].includes(r.status));

  const renderQueueItems = (items, emptyText) => (
    <div className="role-card-list">
      {items.length === 0 ? (
        <span className="tiny muted">{emptyText}</span>
      ) : (
        items.slice(0, 3).map((r) => (
          <button key={r.id} type="button" className="role-item" onClick={() => ctx.openRfi(r.id)}>
            <span className="mono" style={{ fontWeight: 600 }}>{r.code}</span>
            <span className="truncate muted" style={{ flex: 1, marginLeft: 6 }}>{r.layer_code} · {r.range}</span>
            <StatusBadge status={r.status} />
          </button>
        ))
      )}
    </div>
  );

  const cardsByRole = {
    contractor: [
      {
        title: 'Revisions & Drafts to Action',
        tag: `${mineOrRev.length} item${mineOrRev.length === 1 ? '' : 's'}`,
        body: renderQueueItems(mineOrRev, 'No drafts or rejected R2 splits waiting.'),
      },
      {
        title: 'In PMC Inspection Queue',
        tag: `${pendingReview.length} open`,
        body: renderQueueItems(pendingReview, 'No open submissions right now.'),
      },
      {
        title: `${ctx.user.name} · Quick Field Dispatch`,
        tag: ctx.user.role === 'contractor' ? 'Your controls' : 'Contractor tools',
        body: (
          <div className="stack-xs">
            <span className="tiny muted">Approved / split stretches: {approvedList.length} · Check lower layers before raising upper courses.</span>
            <div className="row" style={{ gap: 6, marginTop: 4 }}>
              {ctx.user.role === 'contractor' && (
                <button type="button" className="btn btn-primary btn-sm" onClick={onNewRfi}>
                  <Icon name="plus" size={12} /> Raise RFI
                </button>
              )}
              <button type="button" className="btn btn-ghost btn-sm" onClick={() => ctx.navigate('strip')}>
                Strip clearances
              </button>
            </div>
          </div>
        ),
      },
    ],
    engineer: [
      {
        title: 'Ready for Site Decision',
        tag: `${readyDecide.length} waiting`,
        body: renderQueueItems(readyDecide, 'All inspected RFIs have been decided.'),
      },
      {
        title: 'SLA > 48 h & At-Risk Flags',
        tag: `${urgent.length} flagged`,
        body: renderQueueItems(urgent, 'No overdue or at-risk stretches.'),
      },
      {
        title: 'New Submissions to Schedule',
        tag: `${intakeQueue.length} intake`,
        body: renderQueueItems(intakeQueue, 'Submitted intake queue is clear.'),
      },
    ],
    manager: [
      {
        title: 'Escalated Delays & At-Risk',
        tag: `${urgent.length} attention`,
        body: renderQueueItems(urgent, 'All corridor items within SLA.'),
      },
      {
        title: 'Approved Corridor Sign-offs',
        tag: `${approvedList.length} cleared`,
        body: renderQueueItems(approvedList, 'No signed-off stretches yet.'),
      },
      {
        title: 'Executive Package Actions',
        tag: ctx.pkg?.code ?? 'Corridor',
        body: (
          <div className="stack-xs">
            <span className="tiny muted">Jump straight to S-curve variance, funnel diagnostics or board PDF brief.</span>
            <div className="row" style={{ gap: 6, marginTop: 4 }}>
              <button type="button" className="btn btn-primary btn-sm" onClick={() => ctx.navigate('dashboard')}>
                Progress S-curve
              </button>
              <a className="btn btn-ghost btn-sm" href={api.weeklyPdfUrl(ctx.pkgId)} download>
                <Icon name="download" size={12} /> Weekly PDF
              </a>
            </div>
          </div>
        ),
      },
    ],
    admin: [
      {
        title: 'Revoked & At-Risk Integrity',
        tag: `${urgent.length} flagged`,
        body: renderQueueItems(urgent, 'Zero integrity alerts right now.'),
      },
      {
        title: 'Corridor Scope & Layer Rules',
        tag: `${ctx.meta?.layers?.length ?? 6} layers`,
        body: (
          <div className="stack-xs">
            <span className="tiny muted">{ctx.packages.length} active highway package(s) · Strict chainage order &amp; append-only SQLite audit log.</span>
            <div className="row" style={{ gap: 6, marginTop: 4 }}>
              <button type="button" className="btn btn-primary btn-sm" onClick={() => ctx.navigate('admin')}>
                Governance &amp; Audit
              </button>
            </div>
          </div>
        ),
      },
      {
        title: 'Live Inspection Snapshot',
        tag: `${allRfis.length} records`,
        body: (
          <div className="stack-xs">
            <span className="tiny muted">Open: {pendingReview.length} · Approved/Split: {approvedList.length}</span>
            <div className="row" style={{ gap: 6, marginTop: 4 }}>
              <button type="button" className="btn btn-ghost btn-sm" onClick={() => onFilter('atRisk')}>
                Filter at risk
              </button>
              <button type="button" className="btn btn-ghost btn-sm" onClick={() => onFilter('overdue')}>
                Filter overdue
              </button>
            </div>
          </div>
        ),
      },
    ],
  };

  const activeCards = cardsByRole[activeRole] ?? cardsByRole.engineer;

  return (
    <section className="stack-sm">
      <div className="row" style={{ justifyContent: 'space-between', alignItems: 'center' }}>
        <span className="eyebrow">
          {hoverRole ? `Previewing ${ROLE_LABEL[hoverRole]} perspective` : `${ctx.user.name} · ${ROLE_LABEL[ctx.user.role]} Action Desk`}
        </span>
        <span className="tiny muted">Hover another role to inspect its workflow; defaults to your signed-in role</span>
      </div>

      <div className="role-rail">
        {ROLE_STAGES.map((stage) => {
          const isOwn = stage.id === ctx.user.role;
          const isActive = stage.id === activeRole;
          return (
            <button
              key={stage.id}
              type="button"
              className={`role-rail-btn ${isOwn ? 'own' : ''} ${isActive ? 'active' : ''}`}
              onMouseEnter={() => onHoverRole(stage.id)}
              onMouseLeave={() => onHoverRole(null)}
              onClick={() => onHoverRole(hoverRole === stage.id ? null : stage.id)}
            >
              <div style={{ minWidth: 0 }}>
                <div className="row" style={{ gap: 6 }}>
                  <span style={{ fontSize: 12.5, fontWeight: 600 }}>{stage.title}</span>
                  {isOwn && <span className="role-badge-you">YOU</span>}
                </div>
                <div className="tiny muted truncate" style={{ marginTop: 2 }}>{stage.focus}</div>
              </div>
              <Icon name="chevron" size={13} />
            </button>
          );
        })}
      </div>

      <div className="role-desk">
        {activeCards.map((card) => (
          <div className="role-card" key={card.title}>
            <div className="role-card-head">
              <span className="role-card-title">{card.title}</span>
              <span className="badge mono no-dot">{card.tag}</span>
            </div>
            {card.body}
          </div>
        ))}
      </div>
    </section>
  );
}
