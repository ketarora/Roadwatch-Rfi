import React, { useMemo, useState } from 'react';
import { api } from '../api.js';
import { Icon, Loading, useApi, useToast } from '../ui.jsx';
import { fmtDateTime, fmtKm, fmtKmShort, fromNow } from '../format.js';

const KPI = ({ label, value, unit, foot, accent }) => (
  <div className="kpi">
    <span className="kpi-accent" style={{ background: accent }} />
    <div className="kpi-label">{label}</div>
    <div className="kpi-value">{value}{unit && <small>{unit}</small>}</div>
    {foot && <div className="kpi-foot">{foot}</div>}
  </div>
);

export default function Dashboard({ ctx }) {
  const dash = useApi(() => api.dashboard(ctx.pkgId), [ctx.pkgId, ctx.refreshKey], { enabled: Boolean(ctx.pkgId) });
  const [layerCode, setLayerCode] = useState('all');
  const data = dash.data;

  const selected = useMemo(() => {
    if (!data) return null;
    if (layerCode === 'all') return { label: 'All layers', series: data.projectSeries, daysBehind: null, approvedKm: data.kpis.approvedKm };
    const row = data.layers.find((item) => item.layer.code === layerCode);
    return row ? { label: `${row.layer.code} · ${row.layer.name}`, series: row.series, daysBehind: row.daysBehind, approvedKm: row.approvedKm } : null;
  }, [data, layerCode]);

  if (dash.loading) return <div className="card card-body"><Loading label="Calculating progress from approvals" /></div>;
  if (dash.error) return <div className="banner danger">{dash.error.message}</div>;
  if (!data) return null;

  const { kpis } = data;

  return (
    <div className="stack">
      <div className="kpi-grid">
        <KPI label="Approved progress" value={fmtKmShort(kpis.approvedKm)} unit="km"
          foot={`${kpis.overallPct.toFixed(1)}% of the six-layer programme`} accent="#35c08e" />
        <KPI label="Open RFIs" value={kpis.openRfis}
          foot={`${kpis.awaitingInspection} awaiting inspection · ${kpis.awaitingDecision} awaiting decision`} accent="#4ba3ff" />
        <KPI label="Waiting over 48 h" value={kpis.overdue} foot="inspection SLA breached" accent="#f0b429" />
        <KPI label="Flagged at risk" value={kpis.atRisk} foot="upper layers on revoked work" accent="#f0616d" />
      </div>

      <div className="two-col">
        <div className="card">
          <div className="card-head media">
            <img src="/img/roller.jpg" alt="" aria-hidden="true" />
            <div>
              <div className="card-title">Planned against actual</div>
              <div className="card-sub">Cumulative km, from approved RFIs only</div>
            </div>
            <div className="spacer" />
            {selected?.daysBehind !== null && selected?.daysBehind !== undefined && (
              <span className={`badge ${selected.daysBehind > 14 ? 'red' : selected.daysBehind > 0 ? 'amber' : 'green'} no-dot`}>
                {selected.daysBehind === 0 ? 'on plan' : `${selected.daysBehind} days behind`}
              </span>
            )}
          </div>
          <div className="card-body">
            <div className="row" style={{ marginBottom: 12 }}>
              <div className="segmented">
                <button className={layerCode === 'all' ? 'active' : ''} onClick={() => setLayerCode('all')}>All</button>
                {[...data.layers].reverse().map((row) => (
                  <button key={row.layer.code} className={layerCode === row.layer.code ? 'active' : ''}
                    onClick={() => setLayerCode(row.layer.code)}>{row.layer.code}</button>
                ))}
              </div>
              <div className="spacer" />
              <div className="chart-legend">
                <span><i />actual</span>
                <span><i className="dashed" />plan</span>
              </div>
            </div>
            {selected && <Chart series={selected.series} label={selected.label} />}
          </div>
        </div>

        <div className="card">
          <div className="card-head">
            <div className="card-title">Layer progress</div>
            <div className="spacer" />
            <span className="card-sub">km approved</span>
          </div>
          <div className="card-body">
            <div className="progress-line">
              {[...data.layers].reverse().map((row) => (
                <div key={row.layer.id}>
                  <div className="row" style={{ justifyContent: 'space-between', marginBottom: 5 }}>
                    <span className="row" style={{ gap: 7, fontSize: 12.5 }}>
                      <i className="swatch" style={{ background: row.layer.color }} />
                      {row.layer.name}
                    </span>
                    <span className="mono tiny muted">
                      {fmtKmShort(row.approvedKm)} / {fmtKmShort(data.package.end_m / 1000)} km
                      {row.daysBehind !== null && row.daysBehind > 0 && <span style={{ color: 'var(--danger)' }}> · {row.daysBehind}d late</span>}
                    </span>
                  </div>
                  <div className="progress-track">
                    <div className={`progress-fill ${row.pct < 25 ? 'low' : ''}`} style={{ width: `${Math.min(100, row.pct)}%` }} />
                  </div>
                </div>
              ))}
            </div>
            <div className="notice" style={{ marginTop: 16 }}>
              <Icon name="layers" size={13} /> Overlaps count once. Revoked approvals stop counting.
            </div>
          </div>
        </div>
      </div>

      <div className="split">
        <div className="card">
          <div className="card-head">
            <div className="card-title">Stuck stretches</div>
            <div className="spacer" />
            <span className="card-sub">next layer not started &gt; 30 days</span>
          </div>
          <div className="card-body" style={{ paddingTop: 6 }}>
            {data.stuck.idleApprovals.length === 0 && <div className="notice" style={{ padding: '10px 0' }}>Nothing idle. Every approved stretch has work above it.</div>}
            <div className="list">
              {data.stuck.idleApprovals.slice(0, 6).map((row) => (
                <div className="list-item" key={`${row.layerCode}-${row.range}`}>
                  <span className="badge amber no-dot">{row.daysIdle}d</span>
                  <div className="grow">
                    <div style={{ fontWeight: 550 }}>{row.layerCode} approved, {row.nextLayerCode} not started</div>
                    <div className="cell-sub mono">{row.range} · {row.rfiCode}</div>
                  </div>
                  <span className="tiny muted">since {fromNow(row.approvedAt)}</span>
                </div>
              ))}
            </div>
          </div>
        </div>

        <div className="card">
          <div className="card-head">
            <div className="card-title">Waiting for inspection</div>
            <div className="spacer" />
            <span className={`badge ${data.stuck.waitingInspections.length ? 'red' : 'green'} no-dot`}>
              {data.stuck.waitingInspections.length} over 48 h
            </span>
          </div>
          <div className="card-body" style={{ paddingTop: 6 }}>
            {data.stuck.waitingInspections.length === 0 && <div className="notice" style={{ padding: '10px 0' }}>Every request is inside the 48-hour window.</div>}
            <div className="list">
              {data.stuck.waitingInspections.slice(0, 6).map((row) => (
                <button className="list-item" key={row.id} onClick={() => ctx.openRfi(row.id)}
                  style={{ background: 'none', border: 'none', borderBottom: '1px solid rgba(255,255,255,0.05)', width: '100%', textAlign: 'left', cursor: 'pointer' }}>
                  <span className="badge red no-dot">{Math.round(row.waitingHours / 24)}d</span>
                  <div className="grow">
                    <div className="mono" style={{ fontSize: 12 }}>{row.code}</div>
                    <div className="cell-sub">{row.layer_code} · {row.range}</div>
                  </div>
                  <span className="tiny muted">{row.engineer_name ?? 'unassigned'}</span>
                </button>
              ))}
            </div>
          </div>
        </div>
      </div>

      <div className="two-col">
        <RecentActivity rows={data.recent} onOpen={ctx.openRfi} />
        {(ctx.user.role === 'manager' || ctx.user.role === 'admin') && (
          <PlanEditor ctx={ctx} months={data.months} layers={data.layers} onSaved={() => dash.reload()} />
        )}
      </div>
    </div>
  );
}

function Chart({ series, label }) {
  const width = 720;
  const height = 250;
  const pad = { left: 40, right: 16, top: 16, bottom: 26 };
  const max = Math.max(1, ...series.flatMap((point) => [point.plannedKm, point.actualKm]));
  const step = Math.max(1, Math.ceil(max / 4 / 5) * 5);
  const ceiling = step * 4;
  const innerW = width - pad.left - pad.right;
  const innerH = height - pad.top - pad.bottom;
  const x = (index) => pad.left + (series.length <= 1 ? innerW / 2 : (index / (series.length - 1)) * innerW);
  const y = (value) => pad.top + (1 - value / ceiling) * innerH;

  const line = (key) => series.map((point, index) => `${index === 0 ? 'M' : 'L'}${x(index).toFixed(1)},${y(point[key]).toFixed(1)}`).join(' ');
  const area = `${line('actualKm')} L${x(series.length - 1).toFixed(1)},${y(0)} L${x(0).toFixed(1)},${y(0)} Z`;
  const ticks = [0, 1, 2, 3, 4].map((index) => step * index);
  const monthLabel = (month) => {
    const [year, m] = month.split('-');
    return `${['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'][Number(m) - 1]} ${year.slice(2)}`;
  };

  return (
    <svg className="chart" viewBox={`0 0 ${width} ${height}`} role="img" aria-label={`${label} planned against actual progress`}>
      <defs>
        <linearGradient id="actualGradient" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor="#f0b429" stopOpacity="0.35" />
          <stop offset="100%" stopColor="#f0b429" stopOpacity="0" />
        </linearGradient>
      </defs>
      {ticks.map((tick) => (
        <g key={tick}>
          <line className="grid-line" x1={pad.left} x2={width - pad.right} y1={y(tick)} y2={y(tick)} />
          <text x={pad.left - 8} y={y(tick) + 3} textAnchor="end">{tick}</text>
        </g>
      ))}
      <line className="axis" x1={pad.left} x2={width - pad.right} y1={y(0)} y2={y(0)} />
      {series.map((point, index) => (
        <text key={point.month} x={x(index)} y={height - 8} textAnchor="middle">{monthLabel(point.month)}</text>
      ))}
      <path className="actual-area" d={area} />
      <path className="planned" d={line('plannedKm')} />
      <path className="actual" d={line('actualKm')} />
      {series.map((point, index) => (
        <g key={`dot-${point.month}`}>
          <circle className="dot" cx={x(index)} cy={y(point.actualKm)} r="3" />
          <title>{`${monthLabel(point.month)} · actual ${point.actualKm.toFixed(2)} km · plan ${point.plannedKm.toFixed(2)} km`}</title>
        </g>
      ))}
    </svg>
  );
}

function RecentActivity({ rows, onOpen }) {
  return (
    <div className="card">
      <div className="card-head">
        <div className="card-title">Latest activity</div>
        <div className="spacer" />
        <span className="card-sub">from the audit trail</span>
      </div>
      <div className="card-body" style={{ paddingTop: 6 }}>
        <div className="list">
          {rows.map((row) => (
            <button key={row.id} className="list-item" onClick={() => onOpen(row.entity_id)}
              style={{ background: 'none', border: 'none', borderBottom: '1px solid rgba(255,255,255,0.05)', width: '100%', textAlign: 'left', cursor: 'pointer' }}>
              <div className="grow">
                <div style={{ fontSize: 12.5 }}>
                  <b>{row.actor_name}</b> <span className="muted">{String(row.action).replace(/_/g, ' ')}</span>
                  <span className="mono cell-sub"> · {row.rfi_code}</span>
                </div>
                {row.detail && <div className="cell-sub truncate" style={{ maxWidth: 420 }}>{row.detail}</div>}
              </div>
              <span className="tiny muted">{fmtDateTime(row.at)}</span>
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}

function PlanEditor({ ctx, months, layers, onSaved }) {
  const toast = useToast();
  const plan = useApi(() => api.plan(ctx.pkgId), [ctx.pkgId]);
  const ordered = layers.map((row) => row.layer);
  const initial = useMemo(() => {
    const map = {};
    for (const entry of plan.data?.plan ?? []) map[`${entry.layerId}|${entry.month}`] = String(entry.km);
    return map;
  }, [plan.data]);

  const [draft, setDraft] = useState({});
  const [busy, setBusy] = useState(false);
  const shownMonths = months.slice(-6);

  const valueOf = (layerId, month) => draft[`${layerId}|${month}`] ?? initial[`${layerId}|${month}`] ?? '';

  const save = async () => {
    setBusy(true);
    try {
      const entries = [];
      for (const layer of ordered) {
        for (const month of shownMonths) {
          const raw = valueOf(layer.id, month);
          const km = Number(raw);
          if (raw !== '' && Number.isFinite(km) && km > 0) entries.push({ layerId: layer.id, month, km });
        }
      }
      await api.savePlan({ packageId: ctx.pkgId, entries });
      toast('Plan saved for this package', 'ok');
      plan.reload();
      onSaved();
    } catch (error) {
      toast(error.message, 'err', 'Could not save the plan');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="card">
      <div className="card-head">
        <div>
          <div className="card-title">Monthly plan</div>
          <div className="card-sub">km planned per layer — actuals come from approvals</div>
        </div>
        <div className="spacer" />
        <button className="btn btn-sm btn-primary" onClick={save} disabled={busy || plan.loading}>
          {busy ? 'Saving…' : 'Save plan'}
        </button>
      </div>
      <div className="card-body">
        <div className="table-wrap">
          <table className="data" style={{ fontSize: 12 }}>
            <thead>
              <tr>
                <th>Layer</th>
                {shownMonths.map((month) => <th key={month} style={{ textAlign: 'center' }}>{month.slice(2)}</th>)}
              </tr>
            </thead>
            <tbody>
              {ordered.map((layer) => (
                <tr key={layer.id} style={{ cursor: 'default' }}>
                  <td>
                    <span className="row" style={{ gap: 6 }}>
                      <i className="swatch" style={{ background: layer.color }} />
                      {layer.code}
                    </span>
                  </td>
                  {shownMonths.map((month) => (
                    <td key={month} style={{ padding: 4 }}>
                      <input
                        className="input mono"
                        style={{ width: 58, padding: '5px 6px', textAlign: 'center', fontSize: 12 }}
                        value={valueOf(layer.id, month)}
                        placeholder="0"
                        onChange={(event) => setDraft((prev) => ({ ...prev, [`${layer.id}|${month}`]: event.target.value }))}
                      />
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
