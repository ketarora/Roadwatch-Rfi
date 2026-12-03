/**
 * Zero-dependency PDF 1.4 generator for the Weekly Package Progress Report
 * (Assignment 4 stretch goal).
 *
 * Uses built-in Type1 Helvetica / Helvetica-Bold / Courier fonts with exact
 * WinAnsi/ASCII sanitisation and byte-accurate xref offsets, so every PDF
 * viewer renders crisp vector bars, tables and chainage metrics offline.
 */
import { fmtChainage } from './chainage.js';

const PAGE_W = 595;
const PAGE_H = 842;
const MARGIN = 40;
const CONTENT_W = PAGE_W - MARGIN * 2;

const pdfText = (value) =>
  String(value ?? '')
    .replace(/[–—]/g, '-')
    .replace(/[→]/g, '->')
    .replace(/[·]/g, '|')
    .replace(/[^\x20-\x7e]/g, ' ')
    .replace(/\\/g, '\\\\')
    .replace(/\(/g, '\\(')
    .replace(/\)/g, '\\)');

const rgb = (r, g, b) => `${r.toFixed(3)} ${g.toFixed(3)} ${b.toFixed(3)}`;

function createCanvas() {
  const ops = [];
  const push = (cmd) => ops.push(cmd);

  const rect = (x, y, w, h, { fill, stroke, lineWidth = 0.75 } = {}) => {
    const py = PAGE_H - y - h;
    if (fill) push(`${rgb(...fill)} rg`);
    if (stroke) push(`${rgb(...stroke)} RG ${lineWidth} w`);
    push(`${x.toFixed(2)} ${py.toFixed(2)} ${w.toFixed(2)} ${h.toFixed(2)} re`);
    if (fill && stroke) push('B');
    else if (fill) push('f');
    else if (stroke) push('S');
  };

  const line = (x1, y1, x2, y2, { stroke = [0.85, 0.87, 0.9], lineWidth = 0.6 } = {}) => {
    push(`${rgb(...stroke)} RG ${lineWidth} w`);
    push(`${x1.toFixed(2)} ${(PAGE_H - y1).toFixed(2)} m ${x2.toFixed(2)} ${(PAGE_H - y2).toFixed(2)} l S`);
  };

  const text = (str, x, y, { font = 'F1', size = 10, color = [0.08, 0.1, 0.14], align = 'left' } = {}) => {
    const clean = pdfText(str);
    let drawX = x;
    if (align === 'right') {
      const approxWidth = clean.length * size * (font === 'F3' ? 0.6 : 0.5);
      drawX = x - approxWidth;
    }
    push('BT');
    push(`/${font} ${size} Tf`);
    push(`${rgb(...color)} rg`);
    push(`1 0 0 1 ${drawX.toFixed(2)} ${(PAGE_H - y).toFixed(2)} Tm`);
    push(`(${clean}) Tj`);
    push('ET');
  };

  const hexToRgb = (hex) => {
    const clean = String(hex ?? '#64748b').replace('#', '');
    if (clean.length !== 6) return [0.4, 0.45, 0.52];
    return [
      parseInt(clean.slice(0, 2), 16) / 255,
      parseInt(clean.slice(2, 4), 16) / 255,
      parseInt(clean.slice(4, 6), 16) / 255,
    ];
  };

  return { ops, rect, line, text, hexToRgb };
}

function assemblePdf(contentStream) {
  const objects = [
    '1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n',
    '2 0 obj\n<< /Type /Pages /Kids [3 0 R] /Count 1 >>\nendobj\n',
    `3 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${PAGE_W} ${PAGE_H}] /Resources << /Font << /F1 4 0 R /F2 5 0 R /F3 6 0 R >> >> /Contents 7 0 R >>\nendobj\n`,
    '4 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>\nendobj\n',
    '5 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold >>\nendobj\n',
    '6 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Courier >>\nendobj\n',
    `7 0 obj\n<< /Length ${Buffer.byteLength(contentStream, 'latin1')} >>\nstream\n${contentStream}\nendstream\nendobj\n`,
  ];

  const header = '%PDF-1.4\n%\xE2\xE3\xCF\xD3\n';
  let offset = Buffer.byteLength(header, 'latin1');
  const offsets = [0];
  const chunks = [header];

  for (const obj of objects) {
    offsets.push(offset);
    chunks.push(obj);
    offset += Buffer.byteLength(obj, 'latin1');
  }

  const xrefStart = offset;
  const xrefLines = [`xref\n0 ${objects.length + 1}\n`, '0000000000 65535 f \n'];
  for (let i = 1; i < offsets.length; i += 1) {
    xrefLines.push(`${String(offsets[i]).padStart(10, '0')} 00000 n \n`);
  }
  const trailer = `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefStart}\n%%EOF\n`;
  chunks.push(...xrefLines, trailer);

  return Buffer.from(chunks.join(''), 'latin1');
}

/**
 * Render a one-page executive Weekly Progress PDF from a dashboard payload.
 * Returns a Buffer containing valid PDF 1.4 bytes.
 */
export function buildWeeklyReportPdf(dash, { asOf = null } = {}) {
  const c = createCanvas();
  const pkg = dash.package;
  const pkgLengthKm = (pkg.end_m - pkg.start_m) / 1000;
  const asOfLabel = asOf ? asOf.slice(0, 10) : dash.now.slice(0, 10);

  // Header band
  c.rect(0, 0, PAGE_W, 96, { fill: [0.06, 0.08, 0.11] });
  c.rect(0, 93, PAGE_W, 3, { fill: [0.96, 0.72, 0.18] });
  c.text('ROADWATCH | WEEKLY PROGRESS REPORT', MARGIN, 30, { font: 'F2', size: 8.5, color: [0.96, 0.72, 0.18] });
  c.text(`${pkg.code} - ${pkg.name}`, MARGIN, 52, { font: 'F2', size: 15.5, color: [1, 1, 1] });
  c.text(
    `Chainage ${fmtChainage(pkg.start_m)} to ${fmtChainage(pkg.end_m)} (${pkgLengthKm.toFixed(1)} km) | As on ${asOfLabel} | Source: Approved RFIs only`,
    MARGIN,
    73,
    { font: 'F1', size: 8.5, color: [0.74, 0.79, 0.85] },
  );

  // KPI Cards (4 across)
  let y = 114;
  const kpiGap = 10;
  const kpiW = (CONTENT_W - kpiGap * 3) / 4;
  const kpiH = 62;
  const kpis = [
    {
      label: 'APPROVED PROGRESS',
      value: `${dash.kpis.approvedKm.toFixed(2)} km`,
      sub: `${dash.kpis.overallPct.toFixed(1)}% of 6 layers`,
      accent: [0.16, 0.68, 0.5],
    },
    {
      label: 'OPEN RFIS',
      value: String(dash.kpis.openRfis),
      sub: `${dash.kpis.awaitingInspection} inspect / ${dash.kpis.awaitingDecision} decide`,
      accent: [0.22, 0.52, 0.92],
    },
    {
      label: 'WAITING > 48 H',
      value: String(dash.kpis.overdue),
      sub: 'Inspection SLA breached',
      accent: [0.88, 0.6, 0.1],
    },
    {
      label: 'AT RISK (VARIANT B)',
      value: String(dash.kpis.atRisk),
      sub: 'Revoked base overlap',
      accent: [0.85, 0.28, 0.34],
    },
  ];

  kpis.forEach((item, idx) => {
    const x = MARGIN + idx * (kpiW + kpiGap);
    c.rect(x, y, kpiW, kpiH, { fill: [0.975, 0.98, 0.99], stroke: [0.86, 0.89, 0.92] });
    c.rect(x, y, 3, kpiH, { fill: item.accent });
    c.text(item.label, x + 10, y + 16, { font: 'F2', size: 7, color: [0.42, 0.47, 0.54] });
    c.text(item.value, x + 10, y + 38, { font: 'F2', size: 15, color: [0.06, 0.08, 0.12] });
    c.text(item.sub, x + 10, y + 52, { font: 'F1', size: 7.5, color: [0.42, 0.47, 0.54] });
  });

  // Layer Progress Table
  y += kpiH + 24;
  c.text('LAYER-WISE APPROVED PROGRESS (BOTTOM TO TOP)', MARGIN, y, { font: 'F2', size: 9.5, color: [0.08, 0.1, 0.14] });
  c.text('Derived strictly from union of non-revoked approved segments', PAGE_W - MARGIN, y, {
    font: 'F1', size: 8, color: [0.45, 0.5, 0.56], align: 'right',
  });

  y += 10;
  c.rect(MARGIN, y, CONTENT_W, 22, { fill: [0.94, 0.955, 0.975], stroke: [0.86, 0.89, 0.92] });
  c.text('LAYER', MARGIN + 10, y + 14, { font: 'F2', size: 7.5, color: [0.35, 0.4, 0.48] });
  c.text('APPROVED', MARGIN + 135, y + 14, { font: 'F2', size: 7.5, color: [0.35, 0.4, 0.48] });
  c.text('PLAN TO DATE', MARGIN + 205, y + 14, { font: 'F2', size: 7.5, color: [0.35, 0.4, 0.48] });
  c.text('COVERAGE BAR', MARGIN + 285, y + 14, { font: 'F2', size: 7.5, color: [0.35, 0.4, 0.48] });
  c.text('VARIANCE', MARGIN + 448, y + 14, { font: 'F2', size: 7.5, color: [0.35, 0.4, 0.48] });
  y += 22;

  const rows = [...dash.layers].reverse();
  rows.forEach((row, index) => {
    const rowH = 27;
    if (index % 2 === 1) c.rect(MARGIN, y, CONTENT_W, rowH, { fill: [0.985, 0.988, 0.994] });
    c.line(MARGIN, y + rowH, MARGIN + CONTENT_W, y + rowH, { stroke: [0.9, 0.92, 0.94] });

    c.rect(MARGIN + 10, y + 9, 8, 8, { fill: c.hexToRgb(row.layer.color) });
    c.text(`${row.layer.seq}. ${row.layer.name}`, MARGIN + 24, y + 16, { font: 'F2', size: 8.5 });
    c.text(`${row.approvedKm.toFixed(3)} km`, MARGIN + 135, y + 16, { font: 'F3', size: 8.5 });
    c.text(
      row.plannedToDateKm > 0 ? `${row.plannedToDateKm.toFixed(2)} km` : 'No plan',
      MARGIN + 205,
      y + 16,
      { font: 'F3', size: 8.5, color: [0.35, 0.4, 0.48] },
    );

    // Vector bar
    const barX = MARGIN + 285;
    const barW = 112;
    const barY = y + 9;
    const fillW = Math.max(0, Math.min(barW, (row.pct / 100) * barW));
    c.rect(barX, barY, barW, 8, { fill: [0.9, 0.92, 0.94] });
    if (fillW > 0) c.rect(barX, barY, fillW, 8, { fill: row.pct < 25 ? [0.85, 0.28, 0.34] : [0.16, 0.68, 0.5] });
    c.text(`${row.pct.toFixed(1)}%`, barX + barW + 6, y + 16, { font: 'F3', size: 8, color: [0.25, 0.3, 0.36] });

    const variance = row.daysBehind === null
      ? '-'
      : row.daysBehind === 0 ? 'On plan' : `${row.daysBehind}d behind`;
    const varColor = row.daysBehind > 14
      ? [0.78, 0.16, 0.22]
      : row.daysBehind > 0 ? [0.75, 0.45, 0.05] : [0.1, 0.55, 0.38];
    c.text(variance, MARGIN + 448, y + 16, { font: 'F2', size: 8, color: varColor });

    y += rowH;
  });

  // Stuck & Overdue Section
  y += 24;
  const colW = (CONTENT_W - 14) / 2;

  c.text('WAITING > 48 H FOR INSPECTION', MARGIN, y, { font: 'F2', size: 9, color: [0.08, 0.1, 0.14] });
  c.text('STUCK STRETCHES (IDLE > 30 DAYS)', MARGIN + colW + 14, y, { font: 'F2', size: 9, color: [0.08, 0.1, 0.14] });
  y += 10;

  const boxH = 148;
  c.rect(MARGIN, y, colW, boxH, { fill: [0.985, 0.988, 0.992], stroke: [0.86, 0.89, 0.92] });
  c.rect(MARGIN + colW + 14, y, colW, boxH, { fill: [0.985, 0.988, 0.992], stroke: [0.86, 0.89, 0.92] });

  const waiting = dash.stuck.waitingInspections.slice(0, 5);
  if (!waiting.length) {
    c.text('All submitted RFIs are within the 48-hour SLA.', MARGIN + 12, y + 22, { font: 'F1', size: 8.5, color: [0.35, 0.4, 0.48] });
  } else {
    waiting.forEach((item, idx) => {
      const ly = y + 20 + idx * 25;
      c.text(`${item.code} (${item.waitingHours}h)`, MARGIN + 12, ly, { font: 'F2', size: 8, color: [0.78, 0.16, 0.22] });
      c.text(`${item.layer_code} | ${item.range} | ${item.engineer_name ?? 'Unassigned'}`, MARGIN + 12, ly + 10, {
        font: 'F1', size: 7.5, color: [0.35, 0.4, 0.48],
      });
    });
  }

  const idle = dash.stuck.idleApprovals.slice(0, 5);
  if (!idle.length) {
    c.text('No approved stretch has been left idle over 30 days.', MARGIN + colW + 26, y + 22, { font: 'F1', size: 8.5, color: [0.35, 0.4, 0.48] });
  } else {
    idle.forEach((item, idx) => {
      const ly = y + 20 + idx * 25;
      c.text(`${item.layerCode} -> ${item.nextLayerCode} (${item.daysIdle}d idle)`, MARGIN + colW + 26, ly, {
        font: 'F2', size: 8, color: [0.72, 0.42, 0.04],
      });
      c.text(`${item.range} | ${item.rfiCode}`, MARGIN + colW + 26, ly + 10, {
        font: 'F1', size: 7.5, color: [0.35, 0.4, 0.48],
      });
    });
  }

  // Recent Audit & Verification Footer
  y += boxH + 22;
  c.text('RECENT APPEND-ONLY AUDIT LOG', MARGIN, y, { font: 'F2', size: 9, color: [0.08, 0.1, 0.14] });
  y += 10;
  const auditRows = dash.recent.slice(0, 5);
  const auditH = Math.max(40, auditRows.length * 18 + 16);
  c.rect(MARGIN, y, CONTENT_W, auditH, { fill: [0.985, 0.988, 0.992], stroke: [0.86, 0.89, 0.92] });
  auditRows.forEach((entry, idx) => {
    const ay = y + 18 + idx * 18;
    const summary = `${entry.at.slice(0, 10)} | ${entry.actor_name} | ${String(entry.action).replace(/_/g, ' ')} | ${entry.rfi_code}`;
    c.text(summary.slice(0, 92), MARGIN + 10, ay, { font: 'F3', size: 7.5, color: [0.22, 0.26, 0.32] });
  });

  // Footer rule
  c.line(MARGIN, PAGE_H - 42, MARGIN + CONTENT_W, PAGE_H - 42, { stroke: [0.84, 0.87, 0.9] });
  c.text('RoadWatch Highway RFI Control System | Progress verified by server-side interval union', MARGIN, PAGE_H - 26, {
    font: 'F1', size: 7.5, color: [0.45, 0.5, 0.56],
  });
  c.text(`Generated ${dash.now.slice(0, 19).replace('T', ' ')} UTC`, PAGE_W - MARGIN, PAGE_H - 26, {
    font: 'F3', size: 7.5, color: [0.45, 0.5, 0.56], align: 'right',
  });

  return assemblePdf(c.ops.join('\n'));
}

