/**
 * Read models: register, progress, strip view and dashboard.
 *
 * Progress is never stored. It is always derived from the union of approved,
 * not-revoked segments, so it can never drift from the approvals that caused
 * it — and a revoked approval drops it immediately.
 */
import { coveredLength, fmtRange, union } from './chainage.js';
import { getPackage, getRfi, listLayers, segmentsOf, STATUS_LABEL } from './domain.js';

const OCCUPY = `('submitted','scheduled','inspected','approved','partly_approved')`;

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
            p.code AS package_code, c.org AS contractor_org, e.name AS engineer_name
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

/** km done per layer, from approved stretches only, overlaps counted once. */
export function packageProgress(store, packageId) {
  const pkg = getPackage(store, packageId);
  const total = pkg.end_m - pkg.start_m;
  const layers = listLayers(store);

  const rows = layers.map((layer) => {
    const segs = store.all(
      `SELECT s.from_m, s.to_m, s.status FROM rfi_segments s JOIN rfis r ON r.id = s.rfi_id
       WHERE r.package_id = ? AND r.layer_id = ? AND r.status IN ${OCCUPY}`,
      pkg.id, layer.id,
    );
    const approved = union(segs.filter((s) => s.status === 'approved').map((s) => [s.from_m, s.to_m]));
    const pending = union(segs.filter((s) => s.status === 'pending').map((s) => [s.from_m, s.to_m]));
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
 */
export function stripView(store, packageId) {
  const pkg = getPackage(store, packageId);
  const layers = listLayers(store);

  const rows = layers.map((layer) => {
    const raw = store.all(
      `SELECT s.status, s.from_m, s.to_m, s.decided_at, r.id AS rfi_id, r.code AS rfi_code,
              r.status AS rfi_status, r.at_risk, r.revision_no
       FROM rfi_segments s JOIN rfis r ON r.id = s.rfi_id
       WHERE r.package_id = ? AND r.layer_id = ?
         AND s.status IN ('pending','approved','revoked','rejected')
       ORDER BY s.from_m`,
      pkg.id, layer.id,
    );
    const live = raw.filter((s) => s.status !== 'rejected');
    const segments = raw
      .filter((s) => s.status !== 'rejected' || !live.some((l) => l.from_m < s.to_m && l.to_m > s.from_m))
      .map((s) => ({
        rfiId: s.rfi_id,
        rfiCode: s.rfi_code,
        rfiStatus: s.rfi_status,
        revisionNo: s.revision_no,
        status: s.status,
        fromM: s.from_m,
        toM: s.to_m,
        range: fmtRange(s.from_m, s.to_m),
        lengthKm: (s.to_m - s.from_m) / 1000,
        atRisk: Boolean(s.at_risk),
        decidedAt: s.decided_at,
      }));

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

  return { package: pkg, layers: rows };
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
  if (!keys.length || actualMetres <= 0) return null;
  const points = [];
  let cum = 0;
  for (const key of keys) {
    const metres = (planKmByMonth.get(key) ?? 0) * 1000;
    points.push({ start: monthStartUtc(key), end: monthStartUtc(shiftMonth(key, 1)), before: cum, after: cum + metres });
    cum += metres;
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

export function dashboard(store, packageId, now = new Date()) {
  const pkg = getPackage(store, packageId);
  const layers = listLayers(store);
  const progress = packageProgress(store, pkg.id);
  const plan = store.all('SELECT * FROM plan_entries WHERE package_id = ? ORDER BY month', pkg.id);
  const planByLayer = new Map();
  for (const entry of plan) {
    if (!planByLayer.has(entry.layer_id)) planByLayer.set(entry.layer_id, new Map());
    planByLayer.get(entry.layer_id).set(entry.month, entry.km);
  }

  const monthKeys = new Set([monthKeyOf(now.toISOString())]);
  for (const entry of plan) monthKeys.add(entry.month);
  const months = [...monthKeys].sort();

  const layerSeries = layers.map((layer) => {
    const plannedMap = planByLayer.get(layer.id) ?? new Map();
    let plannedCum = 0;
    const series = months.map((month) => {
      plannedCum += (plannedMap.get(month) ?? 0) * 1000;
      const cutoff = new Date(monthStartUtc(shiftMonth(month, 1))).toISOString();
      const actual = coveredLength(
        store.all(
          `SELECT s.from_m, s.to_m FROM rfi_segments s JOIN rfis r ON r.id = s.rfi_id
           WHERE r.package_id = ? AND r.layer_id = ? AND s.status = 'approved'
             AND s.revoked_at IS NULL AND s.decided_at < ?`,
          pkg.id, layer.id, cutoff,
        ).map((s) => [s.from_m, s.to_m]),
      );
      return { month, plannedKm: plannedCum / 1000, actualKm: actual / 1000 };
    });
    const row = progress.layers.find((l) => l.layer.id === layer.id);
    return {
      layer,
      approvedKm: row.approvedKm,
      pct: row.pct,
      series,
      plannedTotalKm: [...plannedMap.values()].reduce((a, b) => a + b, 0),
      plannedToDateKm: series.length ? series[series.length - 1].plannedKm : 0,
      daysBehind: daysBehind(plannedMap, row.approvedMetres, now),
    };
  });

  const projectSeries = months.map((month, index) => ({
    month,
    plannedKm: layerSeries.reduce((sum, l) => sum + l.series[index].plannedKm, 0),
    actualKm: layerSeries.reduce((sum, l) => sum + l.series[index].actualKm, 0),
  }));

  const open = store.all(
    `SELECT id, status FROM rfis WHERE package_id = ? AND status IN ('submitted','scheduled','inspected')`,
    pkg.id,
  );
  const waiting = store.all(
    `SELECT r.id, r.code, r.from_m, r.to_m, r.status, r.submitted_at, l.code AS layer_code, u.name AS engineer_name
     FROM rfis r JOIN layers l ON l.id = r.layer_id LEFT JOIN users u ON u.id = r.engineer_id
     WHERE r.package_id = ? AND r.status IN ('submitted','scheduled') AND r.submitted_at <= ?
     ORDER BY r.submitted_at`,
    pkg.id, new Date(now.getTime() - 48 * 36e5).toISOString(),
  );
  const approvedLast7 = store.all(
    `SELECT s.from_m, s.to_m FROM rfi_segments s JOIN rfis r ON r.id = s.rfi_id
     WHERE r.package_id = ? AND s.status = 'approved' AND s.revoked_at IS NULL AND s.decided_at >= ?`,
    pkg.id, new Date(now.getTime() - 7 * DAY).toISOString(),
  );
  const atRisk = store.get('SELECT COUNT(*) AS n FROM rfis WHERE package_id = ? AND at_risk = 1', pkg.id);

  const idleApprovals = [];
  for (const layer of layers) {
    const next = layers.find((l) => l.seq === layer.seq + 1);
    if (!next) continue;
    const older = store.all(
      `SELECT s.from_m, s.to_m, s.decided_at, r.code FROM rfi_segments s JOIN rfis r ON r.id = s.rfi_id
       WHERE r.package_id = ? AND r.layer_id = ? AND s.status = 'approved' AND s.revoked_at IS NULL
         AND s.decided_at <= ?`,
      pkg.id, layer.id, new Date(now.getTime() - 30 * DAY).toISOString(),
    );
    for (const seg of older) {
      const started = store.get(
        `SELECT 1 AS ok FROM rfi_segments s JOIN rfis r ON r.id = s.rfi_id
         WHERE r.package_id = ? AND r.layer_id = ? AND s.status IN ('pending','approved')
           AND s.revoked_at IS NULL AND s.from_m < ? AND s.to_m > ? LIMIT 1`,
        pkg.id, next.id, seg.to_m, seg.from_m,
      );
      if (!started) {
        idleApprovals.push({
          layerCode: layer.code,
          nextLayerCode: next.code,
          range: fmtRange(seg.from_m, seg.to_m),
          rfiCode: seg.code,
          approvedAt: seg.decided_at,
          daysIdle: Math.floor((now.getTime() - new Date(seg.decided_at).getTime()) / DAY),
        });
      }
    }
  }

  return {
    package: pkg,
    now: now.toISOString(),
    months,
    kpis: {
      approvedKm: progress.approvedKm,
      overallPct: progress.overallPct,
      openRfis: open.length,
      awaitingInspection: open.filter((r) => r.status !== 'inspected').length,
      awaitingDecision: open.filter((r) => r.status === 'inspected').length,
      overdue: waiting.length,
      atRisk: Number(atRisk?.n ?? 0),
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
       WHERE r.package_id = ? ORDER BY a.id DESC LIMIT 12`,
      pkg.id,
    ),
  };
}
