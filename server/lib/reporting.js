/**
 * Read models: register, progress, strip view and dashboard.
 *
 * Progress is never stored. It is always derived from the union of approved,
 * not-revoked segments, so it can never drift from the approvals that caused
 * it — and a revoked approval drops it immediately.
 */
import { coveredLength, fmtRange, subtract, union } from './chainage.js';
import { approvedIntervals, getPackage, getRfi, listLayers, segmentsOf, STATUS_LABEL } from './domain.js';

const OCCUPY = `('submitted','scheduled','inspected','approved','partly_approved')`;

/** Normalize a YYYY-MM-DD or full ISO timestamp into a deterministic ISO cutoff (end-of-day UTC for bare dates). */
export function normalizeAsOf(asOf) {
  if (!asOf) return null;
  const text = String(asOf).trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(text)) return `${text}T23:59:59.999Z`;
  const parsed = new Date(text);
  if (Number.isNaN(parsed.getTime())) return null;
  return parsed.toISOString();
}

export function actorScope(user) {
  if (user.role === 'contractor') return { sql: 'r.contractor_id = ?', params: [user.id] };
  if (user.role === 'engineer') {
    return {
      sql: 'r.package_id IN (SELECT package_id FROM user_packages WHERE user_id = ?)',
      params: [user.id],
    };
  }
  return { sql: '1 = 1', params: [] };
}

/** The register, already scoped to what this user may see. */
export function listRfis(store, user, filters = {}) {
  const scope = actorScope(user);
  const where = [scope.sql];
  const params = [...scope.params];

  if (filters.packageId) { where.push('r.package_id = ?'); params.push(filters.packageId); }
  if (filters.layerId) { where.push('r.layer_id = ?'); params.push(filters.layerId); }
  if (filters.status && filters.status !== 'all') {
    if (filters.status === 'open') where.push(`r.status IN ('submitted','scheduled','inspected')`);
    else if (filters.status === 'closed') where.push(`r.status IN ('approved','partly_approved','rejected','revoked')`);
    else { where.push('r.status = ?'); params.push(filters.status); }
  }
  if (filters.atRisk) where.push('r.at_risk = 1');
  if (filters.overdue) {
    where.push(`r.status IN ('submitted','scheduled') AND r.submitted_at IS NOT NULL
                AND julianday('now') - julianday(r.submitted_at) > 2`);
  }
  if (filters.q) {
    where.push('(r.code LIKE ? OR r.description LIKE ?)');
    const like = `%${filters.q}%`;
    params.push(like, like);
  }

  const rows = store.all(
    `SELECT r.*, l.code AS layer_code, l.name AS layer_name, l.seq AS layer_seq, l.color AS layer_color,
            p.code AS package_code, p.start_m AS pkg_start_m, p.end_m AS pkg_end_m,
            c.org AS contractor_org, e.name AS engineer_name,
            (SELECT COUNT(*) FROM rfi_evidence ev WHERE ev.rfi_id = r.id) AS evidence_count,
            (SELECT ev.id FROM rfi_evidence ev WHERE ev.rfi_id = r.id ORDER BY ev.created_at, ev.filename LIMIT 1) AS thumb_id
     FROM rfis r
     JOIN layers l ON l.id = r.layer_id
     JOIN packages p ON p.id = r.package_id
     JOIN users c ON c.id = r.contractor_id
     LEFT JOIN users e ON e.id = r.engineer_id
     WHERE ${where.join(' AND ')}
     ORDER BY CASE r.status WHEN 'inspected' THEN 0 WHEN 'scheduled' THEN 1 WHEN 'submitted' THEN 2
                            WHEN 'draft' THEN 3 ELSE 4 END,
              r.submitted_at DESC, r.created_at DESC
     LIMIT 300`,
    ...params,
  );

  const now = Date.now();
  return rows.map((row) => ({
    ...row,
    statusLabel: STATUS_LABEL[row.status],
    range: fmtRange(row.from_m, row.to_m),
    lengthKm: (row.to_m - row.from_m) / 1000,
    waitingHours: row.status === 'submitted' || row.status === 'scheduled'
      ? Math.max(0, (now - new Date(row.submitted_at).getTime()) / 36e5)
      : null,
    atRisk: Boolean(row.at_risk),
  }));
}

/** One RFI with segments, revisions and its own audit trail. */
export function rfiDetail(store, rfiId) {
  const rfi = getRfi(store, rfiId);
  return {
    ...rfi,
    range: fmtRange(rfi.from_m, rfi.to_m),
    lengthKm: (rfi.to_m - rfi.from_m) / 1000,
    statusLabel: STATUS_LABEL[rfi.status],
    atRisk: Boolean(rfi.at_risk),
    layer: store.get('SELECT * FROM layers WHERE id = ?', rfi.layer_id),
    package: store.get('SELECT * FROM packages WHERE id = ?', rfi.package_id),
    contractor: store.get('SELECT name, org FROM users WHERE id = ?', rfi.contractor_id),
    engineer_name: rfi.engineer_id
      ? store.get('SELECT name FROM users WHERE id = ?', rfi.engineer_id)?.name ?? null
      : null,
    segments: segmentsOf(store, rfi.id).map((s) => ({
      ...s, range: fmtRange(s.from_m, s.to_m), lengthKm: (s.to_m - s.from_m) / 1000,
    })),
    evidence: store.all(
      `SELECT e.id, e.filename, e.mime, e.bytes, e.created_at, e.uploaded_by, u.name AS uploaded_by_name
       FROM rfi_evidence e JOIN users u ON u.id = e.uploaded_by
       WHERE e.rfi_id = ? ORDER BY e.created_at, e.filename`, rfi.id),
    history: store.all(
      'SELECT * FROM audit_log WHERE entity = ? AND entity_id = ? ORDER BY id', 'rfi', rfi.id),
    revisions: store.all(
      `SELECT id, code, revision_no, status, from_m, to_m, created_at, at_risk
       FROM rfis WHERE root_id = ? ORDER BY revision_no`, rfi.root_id,
    ).map((r) => ({ ...r, range: fmtRange(r.from_m, r.to_m) })),
    nextRevision: store.get(
      'SELECT id, code, status, from_m, to_m FROM rfis WHERE parent_id = ? ORDER BY revision_no', rfi.id) ?? null,
  };
}

/** km done per layer, from approved stretches only, overlaps counted once. Supports historical asOf. */
export function packageProgress(store, packageId, asOf = null) {
  const pkg = getPackage(store, packageId);
  const total = pkg.end_m - pkg.start_m;
  const layers = listLayers(store);
  const cutoffIso = normalizeAsOf(asOf);

  const rows = layers.map((layer) => {
    const approved = union(approvedIntervals(store, pkg.id, layer.id, cutoffIso));
    const pendingRows = cutoffIso
      ? store.all(
          `SELECT s.from_m, s.to_m FROM rfi_segments s JOIN rfis r ON r.id = s.rfi_id
           WHERE r.package_id = ? AND r.layer_id = ?
             AND r.submitted_at IS NOT NULL AND r.submitted_at <= ?
             AND (s.decided_at IS NULL OR s.decided_at > ?)
             AND s.status IN ('pending','approved','rejected','revoked')`,
          pkg.id, layer.id, cutoffIso, cutoffIso,
        )
      : store.all(
          `SELECT s.from_m, s.to_m FROM rfi_segments s JOIN rfis r ON r.id = s.rfi_id
           WHERE r.package_id = ? AND r.layer_id = ? AND s.status = 'pending' AND r.status IN ${OCCUPY}`,
          pkg.id, layer.id,
        );
    const pending = union(pendingRows.map((s) => [s.from_m, s.to_m]));
    const metres = coveredLength(approved);
    return {
      layer,
      approvedMetres: metres,
      approvedKm: metres / 1000,
      pct: total ? (metres / total) * 100 : 0,
      approvedStretches: approved.length,
      underInspectionKm: coveredLength(pending) / 1000,
      stretches: approved.map(([fromM, toM]) => ({ fromM, toM, label: fmtRange(fromM, toM) })),
    };
  });

  const capacity = total * layers.length;
  const done = rows.reduce((sum, row) => sum + row.approvedMetres, 0);
  return {
    package: pkg,
    asOf: cutoffIso,
    totalMetres: total,
    capacityMetres: capacity,
    approvedMetres: done,
    approvedKm: done / 1000,
    overallPct: capacity ? (done / capacity) * 100 : 0,
    layers: rows,
  };
}
/**
 * The strip: chainage across, layers down, coloured by segment status.
 * A rejected segment disappears once a newer revision covers the same ground.
 * Drafts appear distinctly as 'draft' and never count towards underInspectionKm.
 * Passing `asOf` reconstructs the exact corridor state as on that past date.
 */
export function stripView(store, packageId, asOf = null) {
  const pkg = getPackage(store, packageId);
  const layers = listLayers(store);
  const cutoffIso = normalizeAsOf(asOf);

  const rows = layers.map((layer) => {
    const raw = store.all(
      `SELECT s.status, s.from_m, s.to_m, s.decided_at, s.revoked_at,
              r.id AS rfi_id, r.code AS rfi_code, r.status AS rfi_status,
              r.at_risk, r.revision_no, r.created_at, r.submitted_at
       FROM rfi_segments s JOIN rfis r ON r.id = s.rfi_id
       WHERE r.package_id = ? AND r.layer_id = ?
         AND s.status IN ('pending','approved','revoked','rejected')
       ORDER BY s.from_m`,
      pkg.id, layer.id,
    );

    const mapped = [];
    for (const s of raw) {
      if (cutoffIso && s.created_at > cutoffIso) continue;
      let effectiveStatus = s.status;
      if (cutoffIso) {
        if (s.status === 'approved') {
          if (s.decided_at && s.decided_at <= cutoffIso) {
            effectiveStatus = (s.revoked_at && s.revoked_at <= cutoffIso) ? 'revoked' : 'approved';
          } else {
            effectiveStatus = (s.submitted_at && s.submitted_at <= cutoffIso) ? 'pending' : 'draft';
          }
        } else if (s.status === 'revoked') {
          if (s.revoked_at && s.revoked_at <= cutoffIso) effectiveStatus = 'revoked';
          else if (s.decided_at && s.decided_at <= cutoffIso) effectiveStatus = 'approved';
          else effectiveStatus = (s.submitted_at && s.submitted_at <= cutoffIso) ? 'pending' : 'draft';
        } else if (s.status === 'rejected') {
          if (s.decided_at && s.decided_at <= cutoffIso) effectiveStatus = 'rejected';
          else effectiveStatus = (s.submitted_at && s.submitted_at <= cutoffIso) ? 'pending' : 'draft';
        } else if (s.status === 'pending') {
          effectiveStatus = (s.submitted_at && s.submitted_at <= cutoffIso) ? 'pending' : 'draft';
        }
      } else if (s.status === 'pending' && s.rfi_status === 'draft') {
        effectiveStatus = 'draft';
      }

      mapped.push({
        rfiId: s.rfi_id,
        rfiCode: s.rfi_code,
        rfiStatus: s.rfi_status,
        revisionNo: s.revision_no,
        status: effectiveStatus,
        fromM: s.from_m,
        toM: s.to_m,
        range: fmtRange(s.from_m, s.to_m),
        lengthKm: (s.to_m - s.from_m) / 1000,
        atRisk: cutoffIso ? false : Boolean(s.at_risk),
        decidedAt: s.decided_at,
      });
    }

    const live = mapped.filter((s) => s.status !== 'rejected');
    const segments = mapped.filter(
      (s) => s.status !== 'rejected' || !live.some((l) => l.fromM < s.toM && l.toM > s.fromM),
    );

    const approved = union(segments.filter((s) => s.status === 'approved').map((s) => [s.fromM, s.toM]));
    const occupied = union(segments.filter((s) => s.status !== 'revoked').map((s) => [s.fromM, s.toM]));
    const notStarted = [];
    let cursor = pkg.start_m;
    for (const [a, b] of occupied) {
      if (a > cursor) notStarted.push([cursor, a]);
      cursor = Math.max(cursor, b);
    }
    if (cursor < pkg.end_m) notStarted.push([cursor, pkg.end_m]);

    return {
      layer,
      segments,
      approved,
      approvedKm: coveredLength(approved) / 1000,
      underInspectionKm:
        coveredLength(segments.filter((s) => s.status === 'pending').map((s) => [s.fromM, s.toM])) / 1000,
      notStarted,
    };
  });

  return { package: pkg, asOf: cutoffIso, layers: rows };
}

const DAY = 864e5;
const monthKeyOf = (iso) => iso.slice(0, 7);
const monthStartUtc = (key) => {
  const [y, m] = key.split('-').map(Number);
  return Date.UTC(y, m - 1, 1);
};
const shiftMonth = (key, n) => {
  const [y, m] = key.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1 + n, 1)).toISOString().slice(0, 7);
};

/**
 * Days behind plan: the first day on which planned cumulative km reached
 * today's approved km. 0 means on/ahead of plan, null means no plan loaded.
 */
function daysBehind(planKmByMonth, actualMetres, now) {
  const keys = [...planKmByMonth.keys()].sort();
  if (!keys.length) return null;
  const points = [];
  let cum = 0;
  for (const key of keys) {
    const metres = (planKmByMonth.get(key) ?? 0) * 1000;
    points.push({ start: monthStartUtc(key), end: monthStartUtc(shiftMonth(key, 1)), before: cum, after: cum + metres });
    cum += metres;
  }
  if (cum <= 0) return null;
  if (actualMetres <= 0) {
    const firstActive = points.find((point) => point.after > point.before);
    return firstActive ? Math.max(0, Math.round((now.getTime() - firstActive.start) / DAY)) : null;
  }
  if (points[points.length - 1].after < actualMetres) return 0;
  for (const point of points) {
    if (point.after < actualMetres || point.after === point.before) continue;
    const fraction = (actualMetres - point.before) / (point.after - point.before);
    const date = point.start + fraction * (point.end - point.start);
    return Math.max(0, Math.round((now.getTime() - date) / DAY));
  }
  return 0;
}

export function dashboard(store, packageId, nowInput = new Date(), asOf = null) {
  const cutoffIso = normalizeAsOf(asOf);
  const now = cutoffIso ? new Date(cutoffIso) : nowInput;
  const effectiveCutoff = cutoffIso ?? now.toISOString();
  const pkg = getPackage(store, packageId);
  const layers = listLayers(store);
  const progress = packageProgress(store, pkg.id, cutoffIso);
  const plan = store.all('SELECT * FROM plan_entries WHERE package_id = ? ORDER BY month', pkg.id);
  const planByLayer = new Map();
  for (const entry of plan) {
    if (!planByLayer.has(entry.layer_id)) planByLayer.set(entry.layer_id, new Map());
    planByLayer.get(entry.layer_id).set(entry.month, entry.km);
  }

  const monthKeys = new Set([monthKeyOf(now.toISOString())]);
  for (const entry of plan) monthKeys.add(entry.month);
  const months = [...monthKeys].filter((m) => m <= monthKeyOf(now.toISOString()) || !cutoffIso).sort();

  const layerSeries = layers.map((layer) => {
    const plannedMap = planByLayer.get(layer.id) ?? new Map();
    let plannedCum = 0;
    const series = months.map((month) => {
      plannedCum += (plannedMap.get(month) ?? 0) * 1000;
      const monthEndMs = monthStartUtc(shiftMonth(month, 1)) - 1;
      const monthCutoff = new Date(Math.min(monthEndMs, now.getTime())).toISOString();
      const actual = coveredLength(approvedIntervals(store, pkg.id, layer.id, monthCutoff));
      return { month, plannedKm: plannedCum / 1000, actualKm: actual / 1000 };
    });
    const row = progress.layers.find((l) => l.layer.id === layer.id);
    const plannedToDateKm = series.reduce(
      (sum, point) => (point.month <= monthKeyOf(now.toISOString()) ? point.plannedKm : sum),
      0,
    );
    return {
      layer,
      approvedKm: row.approvedKm,
      pct: row.pct,
      series,
      plannedTotalKm: [...plannedMap.values()].reduce((a, b) => a + b, 0),
      plannedToDateKm,
      daysBehind: daysBehind(plannedMap, row.approvedMetres, now),
    };
  });

  const projectSeries = months.map((month, index) => ({
    month,
    plannedKm: layerSeries.reduce((sum, l) => sum + l.series[index].plannedKm, 0),
    actualKm: layerSeries.reduce((sum, l) => sum + l.series[index].actualKm, 0),
  }));

  const open = store.all(
    `SELECT id, status, submitted_at, inspected_at, decided_at FROM rfis
     WHERE package_id = ? AND created_at <= ?
       AND (
         (? IS NULL AND status IN ('submitted','scheduled','inspected'))
         OR (? IS NOT NULL AND submitted_at IS NOT NULL AND submitted_at <= ? AND (decided_at IS NULL OR decided_at > ?))
       )`,
    pkg.id, effectiveCutoff, cutoffIso, cutoffIso, effectiveCutoff, effectiveCutoff,
  );
  const waitingThreshold = new Date(now.getTime() - 48 * 36e5).toISOString();
  const waiting = store.all(
    `SELECT r.id, r.code, r.from_m, r.to_m, r.status, r.submitted_at, l.code AS layer_code, u.name AS engineer_name
     FROM rfis r JOIN layers l ON l.id = r.layer_id LEFT JOIN users u ON u.id = r.engineer_id
     WHERE r.package_id = ? AND r.submitted_at IS NOT NULL AND r.submitted_at <= ?
       AND (r.inspected_at IS NULL OR r.inspected_at > ?)
       AND (r.decided_at IS NULL OR r.decided_at > ?)
       AND r.status != 'draft'
     ORDER BY r.submitted_at`,
    pkg.id, waitingThreshold, effectiveCutoff, effectiveCutoff,
  );
  const approvedLast7 = store.all(
    `SELECT s.from_m, s.to_m FROM rfi_segments s JOIN rfis r ON r.id = s.rfi_id
     WHERE r.package_id = ? AND s.decided_at >= ? AND s.decided_at <= ?
       AND ((s.status = 'approved' AND (s.revoked_at IS NULL OR s.revoked_at > ?))
            OR (s.status = 'revoked' AND s.revoked_at > ?))`,
    pkg.id, new Date(now.getTime() - 7 * DAY).toISOString(), effectiveCutoff, effectiveCutoff, effectiveCutoff,
  );
  const atRisk = store.get('SELECT COUNT(*) AS n FROM rfis WHERE package_id = ? AND at_risk = 1', pkg.id);

  const idleApprovals = [];
  for (const layer of layers) {
    const next = layers.find((l) => l.seq === layer.seq + 1);
    if (!next) continue;
    const older = store.all(
      `SELECT s.from_m, s.to_m, s.decided_at, r.id AS rfi_id, r.code FROM rfi_segments s JOIN rfis r ON r.id = s.rfi_id
       WHERE r.package_id = ? AND r.layer_id = ? AND s.decided_at <= ?
         AND ((s.status = 'approved' AND (s.revoked_at IS NULL OR s.revoked_at > ?))
              OR (s.status = 'revoked' AND s.revoked_at > ?))`,
      pkg.id, layer.id, new Date(now.getTime() - 30 * DAY).toISOString(), effectiveCutoff, effectiveCutoff,
    );
    // Where the layer above has actually started. A start on one part of an
    // approved stretch must not mark the whole stretch as taken up, or the
    // untouched kilometres silently disappear from this list.
    const started = union(
      store.all(
        `SELECT s.from_m, s.to_m FROM rfi_segments s JOIN rfis r ON r.id = s.rfi_id
         WHERE r.package_id = ? AND r.layer_id = ? AND s.status IN ('pending','approved')
           AND (s.revoked_at IS NULL OR s.revoked_at > ?) AND r.created_at <= ?
         ORDER BY s.from_m`,
        pkg.id, next.id, effectiveCutoff, effectiveCutoff,
      ).map((row) => [row.from_m, row.to_m]),
    );
    for (const seg of older) {
      for (const [fromM, toM] of subtract([seg.from_m, seg.to_m], started)) {
        idleApprovals.push({
          rfiId: seg.rfi_id,
          fromM,
          toM,
          layerCode: layer.code,
          nextLayerCode: next.code,
          range: fmtRange(fromM, toM),
          rfiCode: seg.code,
          approvedAt: seg.decided_at,
          daysIdle: Math.floor((now.getTime() - new Date(seg.decided_at).getTime()) / DAY),
        });
      }
    }
  }

  return {
    package: pkg,
    asOf: cutoffIso,
    now: now.toISOString(),
    months,
    kpis: {
      approvedKm: progress.approvedKm,
      overallPct: progress.overallPct,
      openRfis: open.length,
      awaitingInspection: open.filter((r) => !r.inspected_at || (cutoffIso && r.inspected_at > effectiveCutoff)).length,
      awaitingDecision: open.filter((r) => r.inspected_at && (!cutoffIso || r.inspected_at <= effectiveCutoff)).length,
      overdue: waiting.length,
      atRisk: cutoffIso ? 0 : Number(atRisk?.n ?? 0),
      approvedLast7Km: coveredLength(approvedLast7.map((s) => [s.from_m, s.to_m])) / 1000,
    },
    layers: layerSeries,
    projectSeries,
    stuck: {
      idleApprovals: idleApprovals.sort((a, b) => b.daysIdle - a.daysIdle).slice(0, 25),
      waitingInspections: waiting.map((w) => ({
        ...w,
        range: fmtRange(w.from_m, w.to_m),
        waitingHours: Math.round((now.getTime() - new Date(w.submitted_at).getTime()) / 36e5),
      })),
    },
    recent: store.all(
      `SELECT a.*, r.code AS rfi_code FROM audit_log a
       JOIN rfis r ON r.id = a.entity_id AND a.entity = 'rfi'
       WHERE r.package_id = ? AND a.at <= ? ORDER BY a.id DESC LIMIT 12`,
      pkg.id, effectiveCutoff,
    ),
  };
}

const csvCell = (val) => {
  const s = String(val ?? '');
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};

/** RFC-4180 CSV export of the scoped RFI register (with UTF-8 BOM for Excel). */
export function exportRfisCsv(store, user, filters = {}) {
  const rows = listRfis(store, user, filters);
  const header = ['Code', 'Package', 'Layer', 'Range', 'LengthKm', 'Status', 'AtRisk', 'Contractor', 'Engineer', 'SubmittedAt', 'InspectedAt', 'DecidedAt', 'Description'];
  const lines = [header.join(',')];
  for (const r of rows) {
    lines.push([
      r.code, r.package_code, r.layer_code, r.range, r.lengthKm.toFixed(3),
      r.statusLabel, r.atRisk ? 'YES' : 'NO', r.contractor_org ?? '', r.engineer_name ?? '',
      r.submitted_at ?? '', r.inspected_at ?? '', r.decided_at ?? '', r.description ?? '',
    ].map(csvCell).join(','));
  }
  return `\uFEFF${lines.join('\r\n')}\r\n`;
}
