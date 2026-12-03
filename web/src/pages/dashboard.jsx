import React, { useEffect, useMemo, useState } from 'react';
import { api } from '../api.js';
import { Icon, Loading, useApi, useToast } from '../ui.jsx';
import { daysAgoDateStr, fmtDateTime, fmtKmShort, fromNow } from '../format.js';
import ProgressChart3D from '../components/progress-3d.jsx';

const LAYER_PALETTE = {
  EMBANKMENT: { bg: '#9a4d24', ink: '#ffffff' },
  SUBGRADE: { bg: '#d98c1f', ink: '#0b0f17' },
  GSB: { bg: '#e3c642', ink: '#0b0f17' },
  WMM: { bg: '#3b82c4', ink: '#ffffff' },
  DBM: { bg: '#47557a', ink: '#ffffff' },
  BC: { bg: '#1e293b', ink: '#ffffff' },
};

const RingGauge = ({ pct }) => {
  const r = 18;
  const c = 2 * Math.PI * r;
  const clamped = Math.max(0, Math.min(100, pct));
  const offset = c - (clamped / 100) * c;
  return (
    <svg width="48" height="48" viewBox="0 0 48 48" aria-hidden="true" style={{ flex: 'none' }}>
      <circle cx="24" cy="24" r={r} fill="none" stroke="var(--line-2)" strokeWidth="4" />
      <circle
        cx="24" cy="24" r={r} fill="none" stroke="#3cd99f" strokeWidth="4"
        strokeDasharray={c} strokeDashoffset={offset} strokeLinecap="round"
        transform="rotate(-90 24 24)"
      />
      <text x="24" y="27.5" textAnchor="middle" fill="var(--text)" fontSize="10" fontWeight="700" fontFamily="monospace">
        {Math.round(clamped)}%
      </text>
    </svg>
  );
};

const KPI = ({ label, value, unit, foot, accent, right }) => (
  <div className="kpi">
    <span className="kpi-accent" style={{ background: accent }} />
    <div className="row" style={{ justifyContent: 'space-between', alignItems: 'center', gap: 10 }}>
      <div>
        <div className="kpi-label">{label}</div>
        <div className="kpi-value">{value}{unit && <small>{unit}</small>}</div>
      </div>
      {right}
    </div>
    {foot && <div className="kpi-foot">{foot}</div>}
  </div>
);

export default function Dashboard({ ctx }) {
  const [asOf, setAsOf] = useState('');
  const dash = useApi(
    () => api.dashboard(ctx.pkgId, asOf || undefined),
    [ctx.pkgId, asOf, ctx.refreshKey],
    { enabled: Boolean(ctx.pkgId) },
  );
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
  const mediaImg = ctx.theme === 'light' ? '/img/gsb-compaction.jpg' : '/img/roller.jpg';

  return (
    <div className="stack">
      <div className={`timetravel-bar ${asOf ? 'is-past' : ''}`}>
        <div className="row" style={{ gap: 8 }}>
          <Icon name="calendar" size={14} />
          <span className="tiny muted">Progress as on:</span>
          <div className="segmented">
            <button className={!asOf ? 'active' : ''} onClick={() => setAsOf('')}>Today</button>
            <button className={asOf === daysAgoDateStr(30) ? 'active' : ''} onClick={() => setAsOf(daysAgoDateStr(30))}>-30d</button>
            <button className={asOf === daysAgoDateStr(60) ? 'active' : ''} onClick={() => setAsOf(daysAgoDateStr(60))}>-60d</button>
            <button className={asOf === daysAgoDateStr(90) ? 'active' : ''} onClick={() => setAsOf(daysAgoDateStr(90))}>-90d</button>
          </div>
          <input
            type="date"
            className="input mono"
            style={{ width: 138, padding: '4px 8px', fontSize: 12 }}
            value={asOf}
            max={new Date().toISOString().slice(0, 10)}
            onChange={(e) => setAsOf(e.target.value)}
            aria-label="Dashboard as on date"
          />
        </div>
        <div className="spacer" />
        <a
          className="btn btn-sm btn-primary"
          href={api.weeklyPdfUrl(ctx.pkgId, asOf || undefined)}
          download
        >
          <Icon name="download" size={14} /> Weekly Progress PDF
        </a>
      </div>

      <div className="kpi-grid">
        <KPI label="Approved progress" value={fmtKmShort(kpis.approvedKm)} unit="km"
          foot={`${kpis.overallPct.toFixed(1)}% of the six-layer programme`} accent="#3cd99f"
          right={<RingGauge pct={kpis.overallPct} />} />
        <KPI label="Open RFIs" value={kpis.openRfis}
          foot={`${kpis.awaitingInspection} awaiting inspection · ${kpis.awaitingDecision} awaiting decision`} accent="#52a8ff" />
        <KPI label="Waiting over 48 h" value={kpis.overdue} foot="inspection SLA breached" accent="#f5b82e" />
        <KPI label="Flagged at risk" value={kpis.atRisk} foot="upper layers on revoked work" accent="#f45b69" />
      </div>

      <div className="two-col">
        <div className="card">
          <div className="card-head media">
            <img src={mediaImg} alt="" aria-hidden="true" />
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

        <ProgressChart3D
          layers={data.layers}
          totalKm={(data.package.end_m - data.package.start_m) / 1000}
          selectedCode={layerCode}
          onSelectLayer={(code) => setLayerCode((cur) => (cur === code ? 'all' : code))}
        />
      </div>

      <div className="card">
        <div className="card-head">
          <div>
            <div className="card-title">Layer completion funnel &amp; bottlenecks</div>
            <div className="card-sub">Click any stratum to focus both the 3D Pillar Stage and 2D S-curve above</div>
          </div>
          <div className="spacer" />
          <span className="mono tiny muted">total {fmtKmShort((data.package.end_m - data.package.start_m) / 1000)} km</span>
        </div>
        <div className="card-body" style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
          <div className="stack-xs" style={{ gap: 9 }}>
            {[...data.layers].reverse().map((row) => {
              const pal = LAYER_PALETTE[row.layer.code] ?? { bg: row.layer.color, ink: '#ffffff' };
              const active = layerCode === row.layer.code;
              const widthPct = Math.max(row.pct > 0 ? 12 : 0, Math.min(100, row.pct));
              return (
                <button
                  key={row.layer.id}
                  type="button"
                  className="funnel-row"
                  onClick={() => setLayerCode(active ? 'all' : row.layer.code)}
                  style={{
                    width: '100%',
                    background: 'transparent',
                    border: 'none',
                    padding: 0,
                    textAlign: 'left',
                    cursor: 'pointer',
                    color: 'inherit',
                    outline: active ? '2px solid var(--brand)' : 'none',
                    borderRadius: 8,
                  }}
                >
                  <span className="row" style={{ gap: 7, fontSize: 12 }}>
                    <i className="swatch" style={{ background: pal.bg }} />
                    <strong className="truncate">{row.layer.seq}. {row.layer.code}</strong>
                  </span>
                  <div className="funnel-track" title={`${row.layer.name}: ${fmtKmShort(row.approvedKm)} km (${row.pct.toFixed(1)}%)`}>
                    {widthPct > 0 && (
                      <div className="funnel-fill" style={{ width: `${widthPct}%`, background: pal.bg, color: pal.ink }}>
                        {row.pct >= 14 ? `${row.pct.toFixed(0)}%` : ''}
                      </div>
                    )}
                  </div>
                  <span className="mono tiny" style={{ textAlign: 'right' }}>
                    {fmtKmShort(row.approvedKm)} km
                    {row.daysBehind !== null && row.daysBehind > 0 && (
                      <span style={{ display: 'block', color: 'var(--danger)', fontSize: 10 }}>-{row.daysBehind}d</span>
                    )}
                  </span>
                </button>
              );
            })}
          </div>

          {(() => {
            const sorted = [...data.layers].sort((a, b) => a.layer.seq - b.layer.seq);
            let worstDrop = null;
            for (let i = 1; i < sorted.length; i++) {
              const drop = sorted[i - 1].approvedKm - sorted[i].approvedKm;
              if (!worstDrop || drop > worstDrop.drop) {
                worstDrop = { lower: sorted[i - 1], upper: sorted[i], drop };
              }
            }
            return (
              <div className="clearance-box" style={{ marginTop: 2 }}>
                <div className="row" style={{ justifyContent: 'space-between' }}>
                  <span className="eyebrow">Bottleneck diagnostics</span>
                  <button type="button" className="chip" style={{ fontSize: 11, padding: '2px 8px' }} onClick={() => ctx.navigate('strip')}>
                    Inspect gaps on Strip →
                  </button>
                </div>
                {worstDrop && (
                  <div className="tiny muted">
                    Largest step drop: <strong className="mono" style={{ color: 'var(--text)' }}>{worstDrop.lower.layer.code}</strong> ({fmtKmShort(worstDrop.lower.approvedKm)} km) →{' '}
                    <strong className="mono" style={{ color: 'var(--text)' }}>{worstDrop.upper.layer.code}</strong> ({fmtKmShort(worstDrop.upper.approvedKm)} km) · {fmtKmShort(worstDrop.drop)} km headroom awaiting upper RFIs.
                  </div>
                )}
                <div className="tiny muted">
                  Overlaps count once toward approved totals; Variant B revocations immediately subtract from both S-curve and funnel.
                </div>
              </div>
            );
          })()}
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
                <button
                  className="list-item"
                  key={`${row.layerCode}-${row.range}`}
                  onClick={() => row.rfiId && ctx.openRfi(row.rfiId)}
                  style={{ background: 'none', border: 'none', borderBottom: '1px solid var(--line)', width: '100%', textAlign: 'left', cursor: row.rfiId ? 'pointer' : 'default' }}
                >
                  <span className="badge amber no-dot">{row.daysIdle}d</span>
                  <div className="grow">
                    <div style={{ fontWeight: 550 }}>{row.layerCode} approved, {row.nextLayerCode} not started</div>
                    <div className="cell-sub mono">{row.range} · {row.rfiCode}</div>
                  </div>
                  <span className="tiny muted">since {fromNow(row.approvedAt)}</span>
                </button>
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
                  style={{ background: 'none', border: 'none', borderBottom: '1px solid var(--line)', width: '100%', textAlign: 'left', cursor: 'pointer' }}>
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
  const [hoverIdx, setHoverIdx] = useState(null);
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

  const activePoint = hoverIdx !== null ? series[hoverIdx] : null;
  const delta = activePoint ? activePoint.actualKm - activePoint.plannedKm : 0;

  return (
    <div className="chart-wrap">
      {activePoint && (
        <div className="chart-tooltip mono">
          <strong>{monthLabel(activePoint.month)}</strong>
          <span style={{ color: 'var(--brand)' }}>Actual {activePoint.actualKm.toFixed(2)} km</span>
          <span className="muted">Plan {activePoint.plannedKm.toFixed(2)} km</span>
          <span style={{ color: delta >= 0 ? 'var(--ok)' : 'var(--danger)' }}>
            {delta >= 0 ? `+${delta.toFixed(2)}` : delta.toFixed(2)} km
          </span>
        </div>
      )}
      <svg
        className="chart"
        viewBox={`0 0 ${width} ${height}`}
        role="img"
        aria-label={`${label} planned against actual progress`}
        onMouseLeave={() => setHoverIdx(null)}
      >
        <defs>
          <linearGradient id="actualGradient" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="var(--brand)" stopOpacity="0.38" />
            <stop offset="100%" stopColor="var(--brand)" stopOpacity="0" />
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
        {hoverIdx !== null && (
          <line
            x1={x(hoverIdx)}
            x2={x(hoverIdx)}
            y1={pad.top}
            y2={y(0)}
            stroke="var(--brand-line)"
            strokeDasharray="3 3"
          />
        )}
        {series.map((point, index) => (
          <g key={`dot-${point.month}`}>
            <circle cx={x(index)} cy={y(point.plannedKm)} r={hoverIdx === index ? 4 : 2.5} fill="var(--muted)" />
            <circle className="dot" cx={x(index)} cy={y(point.actualKm)} r={hoverIdx === index ? 5 : 3.2} />
            <rect
              x={x(index) - innerW / Math.max(2, series.length * 2)}
              y={pad.top}
              width={innerW / Math.max(1, series.length)}
              height={innerH}
              fill="transparent"
              style={{ cursor: 'crosshair' }}
              onMouseEnter={() => setHoverIdx(index)}
            />
          </g>
        ))}
      </svg>
    </div>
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
              style={{ background: 'none', border: 'none', borderBottom: '1px solid var(--line)', width: '100%', textAlign: 'left', cursor: 'pointer' }}>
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

  useEffect(() => {
    setDraft({});
  }, [ctx.pkgId]);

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
      setDraft({});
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
