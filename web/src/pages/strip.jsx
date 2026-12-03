import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { api } from '../api.js';
import { Icon, Loading, SiteBanner, StatusBadge, useApi, useToast } from '../ui.jsx';
import { daysAgoDateStr, fmtChainage, fmtKm, fmtKmShort } from '../format.js';
import Highway3DTwin from '../components/highway-3d.jsx';

const TICKS = 20;
const STATUS_WORD = {
  approved: 'approved',
  pending: 'under inspection',
  draft: 'draft (unsubmitted)',
  rejected: 'rejected',
  revoked: 'approval revoked',
  blank: 'not started',
};

const segmentsOf = (row) => [
  ...row.segments,
  ...row.notStarted.map(([fromM, toM]) => ({ fromM, toM, status: 'blank' })),
];

function exportStripPng(data, windowRange, asOf) {
  const width = 1600;
  const height = 740;
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');

  ctx.fillStyle = '#090d14';
  ctx.fillRect(0, 0, width, height);

  ctx.fillStyle = '#f5b82e';
  ctx.font = 'bold 14px "Inter", sans-serif';
  ctx.fillText('ROADWATCH · LAYER STRIP DIAGRAM', 56, 48);
  ctx.fillStyle = '#ffffff';
  ctx.font = 'bold 28px "Inter", sans-serif';
  ctx.fillText(`${data.package.code} · ${data.package.name}`, 56, 84);
  ctx.fillStyle = '#94a3b8';
  ctx.font = '15px "JetBrains Mono", monospace';
  const startM = windowRange ? windowRange[0] : data.package.start_m;
  const endM = windowRange ? windowRange[1] : data.package.end_m;
  const span = Math.max(1, endM - startM);
  ctx.fillText(
    `Range ${fmtChainage(startM)}–${fmtChainage(endM)} | As on ${asOf || new Date().toISOString().slice(0, 10)} | Approved ${data.layers.reduce((s, r) => s + r.approvedKm, 0).toFixed(2)} km`,
    56,
    112,
  );

  const leftX = 240;
  const rightX = width - 56;
  const trackW = rightX - leftX;
  ctx.font = '12px "JetBrains Mono", monospace';
  ctx.textAlign = 'center';
  for (let i = 0; i <= 10; i += 1) {
    const x = leftX + (i / 10) * trackW;
    const m = startM + (i / 10) * span;
    ctx.fillStyle = '#94a3b8';
    ctx.fillText(fmtChainage(m), x, 162);
    ctx.strokeStyle = 'rgba(255,255,255,0.08)';
    ctx.beginPath();
    ctx.moveTo(x, 172);
    ctx.lineTo(x, 636);
    ctx.stroke();
  }

  const ordered = [...data.layers].reverse();
  const colors = {
    approved: '#3cd99f',
    pending: '#52a8ff',
    draft: '#475569',
    rejected: '#f45b69',
    revoked: '#7f1d1d',
  };
  ordered.forEach((row, idx) => {
    const y = 188 + idx * 74;
    ctx.textAlign = 'left';
    ctx.fillStyle = row.layer.color;
    ctx.fillRect(56, y + 12, 10, 10);
    ctx.fillStyle = '#f8fafc';
    ctx.font = 'bold 16px "Inter", sans-serif';
    ctx.fillText(row.layer.name, 76, y + 22);
    ctx.fillStyle = '#94a3b8';
    ctx.font = '13px "JetBrains Mono", monospace';
    ctx.fillText(`${row.approvedKm.toFixed(2)} km approved`, 76, y + 42);

    ctx.fillStyle = 'rgba(255,255,255,0.04)';
    ctx.fillRect(leftX, y + 4, trackW, 44);
    ctx.strokeStyle = 'rgba(255,255,255,0.1)';
    ctx.strokeRect(leftX, y + 4, trackW, 44);

    for (const seg of row.segments) {
      const a = Math.max(startM, seg.fromM);
      const b = Math.min(endM, seg.toM);
      if (b <= a) continue;
      const sx = leftX + ((a - startM) / span) * trackW;
      const sw = Math.max(4, ((b - a) / span) * trackW);
      ctx.fillStyle = colors[seg.status] ?? '#475569';
      ctx.fillRect(sx, y + 8, sw, 36);
      if (seg.atRisk) {
        ctx.strokeStyle = '#f5b82e';
        ctx.lineWidth = 2.5;
        ctx.strokeRect(sx + 1, y + 9, sw - 2, 34);
        ctx.lineWidth = 1;
      }
      if (sw > 48) {
        ctx.fillStyle = seg.status === 'revoked' ? '#fecaca' : '#081018';
        ctx.textAlign = 'center';
        ctx.font = 'bold 11px "JetBrains Mono", monospace';
        ctx.fillText(seg.rfiCode.split('/').slice(-1)[0], sx + sw / 2, y + 30);
      }
    }
  });

  const legend = [
    ['Approved', '#3cd99f'],
    ['Under inspection', '#52a8ff'],
    ['Draft', '#475569'],
    ['Rejected', '#f45b69'],
    ['Approval revoked', '#7f1d1d'],
  ];
  let lx = 56;
  ctx.textAlign = 'left';
  legend.forEach(([lbl, col]) => {
    ctx.fillStyle = col;
    ctx.fillRect(lx, 682, 16, 12);
    ctx.fillStyle = '#cbd5e1';
    ctx.font = '13px "Inter", sans-serif';
    ctx.fillText(lbl, lx + 24, 693);
    lx += 165;
  });

  const url = canvas.toDataURL('image/png');
  const link = document.createElement('a');
  link.href = url;
  link.download = `roadwatch-${data.package.code}-strip-${asOf || 'live'}.png`;
  link.click();
}

export default function Strip({ ctx }) {
  const toast = useToast();
  const [asOf, setAsOf] = useState('');
  const [mode, setMode] = useState('2d');
  const [zoomKey, setZoomKey] = useState('full');
  const [probe, setProbe] = useState(null);
  const [hoverRfiId, setHoverRfiId] = useState(null);
  const [scrubM, setScrubM] = useState(10580);

  useEffect(() => {
    setZoomKey('full');
  }, [ctx.pkgId]);

  const strip = useApi(
    () => api.strip(ctx.pkgId, asOf || undefined),
    [ctx.pkgId, asOf, ctx.refreshKey],
    { enabled: Boolean(ctx.pkgId) },
  );
  const data = strip.data;
  const layers = useMemo(() => (data ? [...data.layers].reverse() : []), [data]);

  const pkgStart = data?.package.start_m ?? 0;
  const pkgEnd = data?.package.end_m ?? 20000;
  const activeMetres = probe?.metres ?? Math.min(pkgEnd, Math.max(pkgStart, scrubM));

  const windowRange = useMemo(() => {
    if (!data) return null;
    const s = data.package.start_m;
    const e = data.package.end_m;
    if (zoomKey === '0-6') return [s, Math.min(e, s + 6000)];
    if (zoomKey === '6-14') return [Math.min(e, s + 6000), Math.min(e, s + 14000)];
    if (zoomKey === '10-13') return [Math.min(e, s + 10000), Math.min(e, s + 13000)];
    return [s, e];
  }, [data, zoomKey]);

  const viewStart = windowRange ? windowRange[0] : (data?.package.start_m ?? 0);
  const viewEnd = windowRange ? windowRange[1] : (data?.package.end_m ?? 1);
  const span = Math.max(1, viewEnd - viewStart);
  const left = (metres) => ((metres - viewStart) / span) * 100;
  const approvedKm = data ? data.layers.reduce((sum, row) => sum + row.approvedKm, 0) : 0;
  const underKm = data ? data.layers.reduce((sum, row) => sum + row.underInspectionKm, 0) : 0;

  const handleProbe3D = useCallback((metres, layer, segment) => {
    setProbe({ pct: ((metres - viewStart) / span) * 100, metres, layer, segment });
  }, [viewStart, span]);

  const probeAt = (event, row) => {
    const rect = event.currentTarget.getBoundingClientRect();
    const ratio = Math.min(1, Math.max(0, (event.clientX - rect.left) / rect.width));
    const metres = viewStart + ratio * span;
    const segment = segmentsOf(row).find((seg) => metres >= seg.fromM && metres <= seg.toM);
    setProbe({ pct: ratio * 100, metres, layer: row.layer, segment });
    setHoverRfiId(segment?.rfiId ?? null);
  };

  // Vertical cross-section slice across all 6 layers at activeMetres (hover OR scrubber)
  const sliceColumn = useMemo(() => {
    if (!data) return null;
    const m = activeMetres;
    return layers.map((row) => {
      const seg = segmentsOf(row).find((s) => m >= s.fromM && m <= s.toM);
      return {
        layer: row.layer,
        status: seg?.status ?? 'blank',
        rfiId: seg?.rfiId ?? null,
        rfiCode: seg?.rfiCode ?? null,
        atRisk: Boolean(seg?.atRisk),
      };
    });
  }, [data, activeMetres, layers]);

  return (
    <div className="stack">
      {data && (
        <SiteBanner
          photo="/img/highway-aerial.jpg"
          lightPhoto="/img/daylight-corridor.jpg"
          theme={ctx.theme}
          kicker={`${data.package.code} · ${data.package.name}`}
          title="Six layers, one chainage, synchronized 3D & 2D strip"
          meta={`${fmtChainage(data.package.start_m)} → ${fmtChainage(data.package.end_m)} · ${fmtKm((data.package.end_m - data.package.start_m) / 1000, 0)}${asOf ? ` · as on ${asOf}` : ''}`}
          stats={[
            { label: 'km approved', value: fmtKmShort(approvedKm) },
            { label: 'km under inspection', value: fmtKmShort(underKm) },
            { label: 'layers', value: data.layers.length },
          ]}
        />
      )}

      <div className={`timetravel-bar ${asOf ? 'is-past' : ''}`}>
        <div className="segmented" role="tablist" aria-label="Visualization mode">
          <button className={mode === '2d' ? 'active' : ''} onClick={() => setMode('2d')}>
            2D + Cross-Section
          </button>
          <button className={mode === 'split' ? 'active' : ''} onClick={() => setMode('split')}>
            <Icon name="cube" size={13} /> Split 2D + 3D
          </button>
          <button className={mode === '3d' ? 'active' : ''} onClick={() => setMode('3d')}>
            3D Corridor
          </button>
        </div>

        <div className="segmented" aria-label="Chainage window">
          {[
            ['full', '0–20 km'],
            ['0-6', '0–6 km'],
            ['6-14', '6–14 km'],
            ['10-13', '10–13 km (Focus)'],
          ].map(([key, label]) => (
            <button key={key} className={zoomKey === key ? 'active' : ''} onClick={() => setZoomKey(key)}>
              {label}
            </button>
          ))}
        </div>

        <div className="spacer" />

        <div className="row" style={{ gap: 6 }}>
          <Icon name="calendar" size={14} />
          <span className="tiny muted">As on:</span>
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
            aria-label="As on past date"
          />
          {data && (
            <button
              className="btn btn-sm"
              onClick={() => { exportStripPng(data, windowRange, asOf); toast('Strip diagram PNG exported', 'ok'); }}
            >
              <Icon name="download" size={13} /> PNG
            </button>
          )}
        </div>
      </div>

      {asOf && (
        <div className="banner">
          <Icon name="calendar" size={15} />
          <div>
            <b>Historical snapshot as on {asOf}.</b> Progress and approvals shown exactly as they stood at end of day (including approvals later revoked).
          </div>
        </div>
      )}

      {data && (mode === '3d' || mode === 'split') && (
        <Highway3DTwin
          data={data}
          windowRange={windowRange}
          highlightRfiId={hoverRfiId}
          onProbeChainage={handleProbe3D}
          onOpenRfi={ctx.openRfi}
        />
      )}

      {(mode === '2d' || mode === 'split') && (
        <div className="card">
          <div className="card-body">
            {strip.loading && <Loading label="Loading strip" />}
            {strip.error && <span className="error-text">{strip.error.message}</span>}

            <div className="strip-hud">
              <div className="strip-legend">
                <span><i className="swatch approved" /> approved</span>
                <span><i className="swatch pending" /> under inspection</span>
                <span><i className="swatch draft" /> draft</span>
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
                  <span className="muted">Hover the 2D strip or 3D twin to slice any chainage</span>
                )}
              </div>
            </div>

            {data && (
              <div className="strip" onMouseLeave={() => { setProbe(null); setHoverRfiId(null); }}>
                <div className="strip-inner">
                  <div className="strip-axis">
                    <div className="eyebrow">Layer</div>
                    <div className="strip-ticks">
                      {Array.from({ length: TICKS + 1 }, (_, index) => index).map((index) => {
                        const metres = viewStart + (index * span) / TICKS;
                        const show = index % 2 === 0;
                        return (
                          <span key={index} className="strip-tick" style={{ left: `${(index / TICKS) * 100}%`, opacity: show ? 1 : 0 }}>
                            {fmtChainage(metres)}
                          </span>
                        );
                      })}
                    </div>
                  </div>

                  {layers.map((row) => {
                    const segments = segmentsOf(row)
                      .map((seg) => ({
                        ...seg,
                        clipFrom: Math.max(viewStart, seg.fromM),
                        clipTo: Math.min(viewEnd, seg.toM),
                      }))
                      .filter((seg) => seg.clipTo > seg.clipFrom);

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
                          onFocus={() => { setProbe(null); setHoverRfiId(null); }}
                        >
                          {segments.map((seg, index) => {
                            const width = left(seg.clipTo) - left(seg.clipFrom);
                            const isBlank = seg.status === 'blank';
                            return (
                              <button
                                key={`${seg.fromM}-${seg.toM}-${index}`}
                                className={`strip-seg ${seg.status} ${seg.atRisk ? 'at-risk' : ''} ${isBlank ? 'is-empty' : ''}`}
                                style={{ left: `${left(seg.clipFrom)}%`, width: `${Math.max(width, 0.35)}%` }}
                                title={isBlank ? `${fmtChainage(seg.fromM)}–${fmtChainage(seg.toM)} not started` : `${seg.rfiCode} · ${seg.range} · ${STATUS_WORD[seg.status] ?? seg.status}`}
                                disabled={isBlank}
                                onClick={() => !isBlank && ctx.openRfi(seg.rfiId)}
                              >
                                {width > 4.2 && !isBlank ? seg.rfiCode.split('/').slice(-1)[0] : ''}
                              </button>
                            );
                          })}
                          {probe && probe.pct >= 0 && probe.pct <= 100 && (
                            <span className="strip-probe" style={{ left: `${probe.pct}%` }} aria-hidden="true" />
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            )}

            {sliceColumn && data && (
              <div className="cross-grid" style={{ marginTop: 18, paddingTop: 16, borderTop: '1px solid var(--line)' }}>
                <CrossSectionBlueprint
                  pkg={data.package}
                  metres={activeMetres}
                  slice={sliceColumn}
                  onScrub={(m) => { setProbe(null); setScrubM(m); }}
                  onOpenRfi={ctx.openRfi}
                />

                <div className="stack-xs">
                  <div className="row" style={{ justifyContent: 'space-between' }}>
                    <span className="eyebrow">Strata read at <span className="mono">{fmtChainage(Math.round(activeMetres / 5) * 5)}</span></span>
                    <button
                      type="button"
                      className="chip"
                      style={{ fontSize: 11, padding: '2px 8px' }}
                      onClick={() => { setProbe(null); setScrubM(Math.min(pkgEnd, pkgStart + 10580)); }}
                    >
                      Jump 10+580 gap
                    </button>
                  </div>
                  <div className="stack-xs" style={{ gap: 6 }}>
                    {sliceColumn.map((item) => (
                      <button
                        key={item.layer.id}
                        type="button"
                        className="role-item"
                        onClick={() => item.rfiId && ctx.openRfi(item.rfiId)}
                        disabled={!item.rfiId}
                        style={{ opacity: item.rfiId ? 1 : 0.72, cursor: item.rfiId ? 'pointer' : 'default' }}
                      >
                        <span className="row" style={{ gap: 7, minWidth: 0 }}>
                          <i className="swatch" style={{ background: item.layer.color }} />
                          <strong style={{ fontSize: 12 }}>{item.layer.seq}. {item.layer.code}</strong>
                          {item.rfiCode && <span className="mono tiny muted truncate">{item.rfiCode}</span>}
                        </span>
                        <StatusBadge
                          status={item.status === 'blank' ? 'not_started' : item.status === 'pending' ? 'submitted' : item.status}
                          outline
                        />
                      </button>
                    ))}
                  </div>
                </div>
              </div>
            )}
          </div>
        </div>
      )}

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
                  {[...data.layers].reverse().map((row) => {
                    const totalKm = (data.package.end_m - data.package.start_m) / 1000;
                    const pct = (row.approvedKm / totalKm) * 100;
                    return (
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
                        <td className="mono" style={{ textAlign: 'right' }}>{pct > 0 ? `${pct.toFixed(1)}%` : '—'}</td>
                      </tr>
                    );
                  })}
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

const STRATUM_META = {
  BC: { fill: '#1e2433', stroke: '#f8fafc', ink: '#ffffff', thick: '40 mm' },
  DBM: { fill: '#47557a', stroke: '#cbd5e1', ink: '#ffffff', thick: '75 mm' },
  WMM: { fill: '#3b82c4', stroke: '#93c5fd', ink: '#ffffff', thick: '250 mm' },
  GSB: { fill: '#e3c642', stroke: '#fff2a6', ink: '#0b0f17', thick: '200 mm' },
  SUBGRADE: { fill: '#d98c1f', stroke: '#ffd27a', ink: '#0b0f17', thick: '500 mm' },
  EMBANKMENT: { fill: '#9a4d24', stroke: '#f5a678', ink: '#ffffff', thick: '900+ mm' },
};

function CrossSectionBlueprint({ pkg, metres, slice, onScrub, onOpenRfi }) {
  // Ordered bottom -> top so trapezoids step inward from Embankment up to BC wearing course
  const bottomUp = [...slice].reverse();
  const baseY = 212;
  const layerH = 26;
  const cx = 290;

  return (
    <div style={{
      borderRadius: 12,
      border: '1px solid var(--line)',
      background: 'var(--surface-1)',
      padding: '12px 14px',
      display: 'flex',
      flexDirection: 'column',
      gap: 10,
    }}>
      <div className="row" style={{ justifyContent: 'space-between' }}>
        <div>
          <div className="eyebrow">Live Structural Road Cutaway</div>
          <div className="mono" style={{ fontSize: 13.5, fontWeight: 600, marginTop: 2 }}>
            Station {fmtChainage(Math.round(metres / 5) * 5)} · {pkg.code} Cross-Section
          </div>
        </div>
        <span className="tiny muted">Hover strip above or drag station slider below</span>
      </div>

      <svg viewBox="0 0 580 236" className="cross-svg" role="img" aria-label="Road pavement cross section cutaway">
        <defs>
          <pattern id="gap-hatch" width="8" height="8" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
            <line x1="0" y1="0" x2="0" y2="8" stroke="rgba(148,163,184,0.35)" strokeWidth="2" />
          </pattern>
        </defs>

        {/* Ground datum line & side drains */}
        <line x1="20" y1={baseY + 2} x2="560" y2={baseY + 2} stroke="var(--line-2)" strokeWidth="1.5" />
        <path d={`M 26 ${baseY + 2} L 38 ${baseY + 12} L 54 ${baseY + 12} L 64 ${baseY + 2}`} fill="none" stroke="var(--line-2)" strokeWidth="1.2" />
        <path d={`M 516 ${baseY + 2} L 526 ${baseY + 12} L 542 ${baseY + 12} L 554 ${baseY + 2}`} fill="none" stroke="var(--line-2)" strokeWidth="1.2" />
        <text x="290" y="230" textAnchor="middle" fill="var(--muted-2)" fontSize="9.5" fontFamily="monospace">
          NATURAL SUBGRADE DATUM · 4-LANE DIVIDED CARRIAGEWAY BENCH
        </text>

        {/* Centerline axis */}
        <line x1={cx} y1="18" x2={cx} y2={baseY + 4} stroke="var(--brand)" strokeOpacity="0.45" strokeDasharray="4 4" strokeWidth="1" />

        {bottomUp.map((item, idx) => {
          const yBot = baseY - idx * layerH;
          const yTop = yBot - (layerH - 3);
          const halfBot = 228 - idx * 20;
          const halfTop = halfBot - 14;
          const points = `${cx - halfBot},${yBot} ${cx + halfBot},${yBot} ${cx + halfTop},${yTop} ${cx - halfTop},${yTop}`;
          const meta = STRATUM_META[item.layer.code] ?? { fill: item.layer.color, stroke: '#cbd5e1', thick: '' };

          const isApproved = item.status === 'approved' || item.status === 'partly_approved';
          const isRevoked = item.status === 'revoked' || item.status === 'rejected';
          const isPending = item.status === 'pending' || item.status === 'submitted' || item.status === 'scheduled' || item.status === 'inspected';
          const isBlank = item.status === 'blank' || item.status === 'draft';

          const fill = isApproved
            ? meta.fill
            : isRevoked
              ? 'rgba(244, 91, 105, 0.28)'
              : isPending
                ? 'rgba(82, 168, 255, 0.28)'
                : 'url(#gap-hatch)';
          const stroke = isApproved ? meta.stroke : isRevoked ? '#f45b69' : isPending ? '#52a8ff' : 'var(--line-2)';
          const textFill = isApproved ? (meta.ink ?? '#ffffff') : isRevoked ? '#fda4af' : 'var(--muted)';

          return (
            <g
              key={item.layer.id}
              style={{ cursor: item.rfiId ? 'pointer' : 'default' }}
              onClick={() => item.rfiId && onOpenRfi(item.rfiId)}
            >
              <polygon
                points={points}
                fill={fill}
                stroke={stroke}
                strokeWidth={isRevoked ? 1.8 : 1.1}
                strokeDasharray={isBlank ? '5 4' : undefined}
              />
              <text
                x={cx}
                y={(yBot + yTop) / 2 + 3.5}
                textAnchor="middle"
                fill={textFill}
                fontSize="10.5"
                fontWeight="600"
                fontFamily="monospace"
              >
                {item.layer.seq}. {item.layer.code} ({meta.thick}) · {STATUS_WORD[item.status] ?? (item.status === 'blank' ? 'not built' : item.status)}
              </text>
            </g>
          );
        })}
      </svg>

      <div className="row" style={{ gap: 10 }}>
        <span className="mono tiny muted">{fmtChainage(pkg.start_m)}</span>
        <input
          type="range"
          min={pkg.start_m}
          max={pkg.end_m}
          step={20}
          value={Math.round(metres)}
          onChange={(e) => onScrub(Number(e.target.value))}
          aria-label="Scrub station cross-section"
          style={{ flex: 1, accentColor: 'var(--brand)' }}
        />
        <span className="mono tiny muted">{fmtChainage(pkg.end_m)}</span>
      </div>
    </div>
  );
}
