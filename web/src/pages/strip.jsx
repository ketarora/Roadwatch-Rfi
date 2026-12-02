import React, { useState } from 'react';
import { api } from '../api.js';
import { Loading, SiteBanner, useApi } from '../ui.jsx';
import { fmtChainage, fmtKm, fmtKmShort } from '../format.js';

const TICKS = 20;
const STATUS_WORD = {
  approved: 'approved',
  pending: 'under inspection',
  rejected: 'rejected',
  revoked: 'approval revoked',
  blank: 'not started',
};

const segmentsOf = (row) => [
  ...row.segments,
  ...row.notStarted.map(([fromM, toM]) => ({ fromM, toM, status: 'blank' })),
];

export default function Strip({ ctx }) {
  const strip = useApi(() => api.strip(ctx.pkgId), [ctx.pkgId, ctx.refreshKey], { enabled: Boolean(ctx.pkgId) });
  const data = strip.data;
  const layers = data ? [...data.layers].reverse() : [];
  const [probe, setProbe] = useState(null);

  const span = data ? data.package.end_m - data.package.start_m : 1;
  const left = (metres) => ((metres - data.package.start_m) / span) * 100;
  const approvedKm = data ? data.layers.reduce((sum, row) => sum + row.approvedKm, 0) : 0;
  const underKm = data ? data.layers.reduce((sum, row) => sum + row.underInspectionKm, 0) : 0;

  const probeAt = (event, row) => {
    const rect = event.currentTarget.getBoundingClientRect();
    const ratio = Math.min(1, Math.max(0, (event.clientX - rect.left) / rect.width));
    const metres = data.package.start_m + ratio * span;
    const segment = segmentsOf(row).find((seg) => metres >= seg.fromM && metres <= seg.toM);
    setProbe({ pct: ratio * 100, metres, layer: row.layer, segment });
  };

  return (
    <div className="stack">
      {data && (
        <SiteBanner
          photo="/img/highway-aerial.jpg"
          kicker={`${data.package.code} · ${data.package.name}`}
          title="Six layers, one chainage, no gaps hidden"
          meta={`${fmtChainage(data.package.start_m)} → ${fmtChainage(data.package.end_m)} · ${fmtKm(span / 1000, 0)}`}
          stats={[
            { label: 'km approved', value: fmtKmShort(approvedKm) },
            { label: 'km under inspection', value: fmtKmShort(underKm) },
            { label: 'layers', value: data.layers.length },
          ]}
        />
      )}

      <div className="card">
        <div className="card-body">
          {strip.loading && <Loading label="Loading strip" />}
          {strip.error && <span className="error-text">{strip.error.message}</span>}

          <div className="strip-hud">
            <div className="strip-legend">
              <span><i className="swatch approved" /> approved</span>
              <span><i className="swatch pending" /> under inspection</span>
              <span><i className="swatch rejected" /> rejected</span>
              <span><i className="swatch revoked" /> approval revoked</span>
              <span><i className="swatch blank" /> not started</span>
              <span><i className="swatch risk" /> at risk</span>
            </div>

            <div className={`strip-readout ${probe ? 'is-live' : ''}`} aria-live="polite">
              {probe ? (
                <>
                  <b className="mono">{fmtChainage(Math.round(probe.metres / 5) * 5)}</b>
                  <span className="strip-readout-layer">
                    <i className="swatch" style={{ background: probe.layer.color }} />
                    {probe.layer.code}
                  </span>
                  <span className="strip-readout-state">
                    {probe.segment
                      ? `${probe.segment.rfiCode ?? 'stretch'} · ${STATUS_WORD[probe.segment.status] ?? probe.segment.status}`
                      : 'no request'}
                  </span>
                </>
              ) : (
                <span className="muted">Run the pointer across the strip to probe any chainage</span>
              )}
            </div>
          </div>

          {data && (
            <div className="strip" onMouseLeave={() => setProbe(null)}>
              <div className="strip-inner">
                <div className="strip-axis">
                  <div className="eyebrow">Layer</div>
                  <div className="strip-ticks">
                    {Array.from({ length: TICKS + 1 }, (_, index) => index).map((index) => {
                      const metres = data.package.start_m + (index * span) / TICKS;
                      const show = index % 2 === 0 && index < TICKS;
                      return (
                        <span key={index} className="strip-tick" style={{ left: `${(index / TICKS) * 100}%`, opacity: show ? 1 : 0 }}>
                          {fmtChainage(metres)}
                        </span>
                      );
                    })}
                  </div>
                </div>

                {layers.map((row) => {
                  const segments = segmentsOf(row);
                  return (
                    <div className="strip-row" key={row.layer.id}>
                      <div className="strip-label">
                        <strong>
                          <i className="swatch" style={{ background: row.layer.color }} />
                          {row.layer.name}
                        </strong>
                        <span>{fmtKmShort(row.approvedKm)} km approved</span>
                      </div>
                      <div
                        className="strip-track"
                        onMouseMove={(event) => probeAt(event, row)}
                        onFocus={() => setProbe(null)}
                      >
                        {segments.map((seg, index) => {
                          const width = left(seg.toM) - left(seg.fromM);
                          const isBlank = seg.status === 'blank';
                          return (
                            <button
                              key={`${seg.fromM}-${seg.toM}-${index}`}
                              className={`strip-seg ${seg.status} ${seg.atRisk ? 'at-risk' : ''} ${isBlank ? 'is-empty' : ''}`}
                              style={{ left: `${left(seg.fromM)}%`, width: `${Math.max(width, 0.32)}%` }}
                              title={isBlank ? `${seg.fromM}–${seg.toM} not started` : `${seg.rfiCode} · ${seg.range} · ${seg.status}`}
                              disabled={isBlank}
                              onClick={() => !isBlank && ctx.openRfi(seg.rfiId)}
                            >
                              {width > 4.5 && !isBlank ? seg.rfiCode.split('/').slice(-1)[0] : ''}
                            </button>
                          );
                        })}
                        {probe && <span className="strip-probe" style={{ left: `${probe.pct}%` }} aria-hidden="true" />}
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          )}
        </div>
      </div>

      {data && (
        <div className="split">
          <div className="card">
            <div className="card-head"><div className="card-title">Layer summary</div></div>
            <div className="card-body">
              <table className="data" style={{ fontSize: 12.5 }}>
                <thead>
                  <tr><th>Layer</th><th>Approved</th><th>Under inspection</th><th style={{ textAlign: 'right' }}>% of package</th></tr>
                </thead>
                <tbody>
                  {[...data.layers].reverse().map((row) => (
                    <tr key={row.layer.id} style={{ cursor: 'default' }}>
                      <td>
                        <span className="row" style={{ gap: 7 }}>
                          <i className="swatch" style={{ background: row.layer.color }} />
                          <span style={{ fontWeight: 550 }}>{row.layer.name}</span>
                          <span className="cell-sub mono">#{row.layer.seq}</span>
                        </span>
                      </td>
                      <td className="mono">{fmtKm(row.approvedKm)}</td>
                      <td className="mono muted">{fmtKm(row.underInspectionKm)}</td>
                      <td className="mono" style={{ textAlign: 'right' }}>{row.approvedKm / (span / 1000) * 100 > 0 ? `${(row.approvedKm / (span / 1000) * 100).toFixed(1)}%` : '—'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>

          <div className="card">
            <div className="card-head">
              <div className="card-title">Not started</div>
              <div className="spacer" />
              <span className="card-sub">{data.layers.reduce((sum, row) => sum + row.notStarted.length, 0)} stretches</span>
            </div>
            <div className="card-body" style={{ paddingTop: 6 }}>
              <div className="list">
                {[...data.layers].reverse().map((row) => (
                  row.notStarted.slice(0, 3).map(([fromM, toM]) => (
                    <div className="list-item" key={`${row.layer.id}-${fromM}`}>
                      <i className="swatch" style={{ background: row.layer.color }} />
                      <span style={{ fontWeight: 550 }}>{row.layer.code}</span>
                      <span className="mono muted">{fmtChainage(fromM)}–{fmtChainage(toM)}</span>
                      <span className="spacer" />
                      <span className="mono tiny muted">{fmtKmShort((toM - fromM) / 1000)} km</span>
                    </div>
                  ))
                ))}
              </div>
              <div className="notice" style={{ marginTop: 10 }}>
                A layer can only be requested where the one below is already approved.
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
