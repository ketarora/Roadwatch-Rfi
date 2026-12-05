/**
 * RFI domain: the rules the server enforces regardless of what the UI sends.
 *
 *  1. State machine — only the listed transitions, only by the listed role.
 *  2. Layer order along chainage — a layer may only be requested where the
 *     layer below is approved over the whole range.
 *  3. No two open or approved RFIs of one layer may overlap.
 *  4. Partial approval splits the stretch: the approved part stays, the
 *     rejected part comes back as the next revision.
 *  5. Progress is the union of approved stretches, so overlaps count once.
 *  6. Revoking an approval (variant B) drops progress and flags every upper
 *     layer RFI on that stretch "at risk".
 */
import { newId, nowIso, recordAudit } from '../db.js';
import { coveredLength, fmtChainage, fmtRange, subtract } from './chainage.js';

export class HttpError extends Error {
  constructor(status, code, message, details) {
    super(message);
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

export const STATUS = {
  draft: 'draft', submitted: 'submitted', scheduled: 'scheduled', inspected: 'inspected',
  approved: 'approved', partly_approved: 'partly_approved', rejected: 'rejected',
  revoked: 'revoked',
};

/** Statuses that occupy chainage and therefore block overlapping RFIs. */
export const OCCUPYING_STATUSES = ['submitted', 'scheduled', 'inspected', 'approved', 'partly_approved'];

export const TRANSITIONS = {
  submit: { from: ['draft'], to: ['submitted'], roles: ['contractor'] },
  schedule: { from: ['submitted'], to: ['scheduled'], roles: ['engineer'] },
  inspect: { from: ['scheduled'], to: ['inspected'], roles: ['engineer'] },
  decide: { from: ['inspected'], to: ['approved', 'partly_approved', 'rejected'], roles: ['engineer'] },
};

export const STATUS_LABEL = {
  draft: 'Draft', submitted: 'Submitted', scheduled: 'Scheduled', inspected: 'Inspected',
  approved: 'Approved', partly_approved: 'Partly approved', rejected: 'Rejected',
  revoked: 'Approval revoked',
};

const marks = (list) => list.map(() => '?').join(',');

/* ------------------------------------------------------------------ lookups */

export function getPackage(store, packageId) {
  const pkg = store.get('SELECT * FROM packages WHERE id = ?', packageId);
  if (!pkg) throw new HttpError(404, 'PACKAGE_NOT_FOUND', 'Package not found');
  return pkg;
}

export const listPackages = (store) => store.all('SELECT * FROM packages ORDER BY code');
export const listLayers = (store) => store.all('SELECT * FROM layers ORDER BY seq');

export function getLayer(store, layerId) {
  const layer = store.get('SELECT * FROM layers WHERE id = ?', layerId);
  if (!layer) throw new HttpError(404, 'LAYER_NOT_FOUND', 'Layer not found');
  return layer;
}

export const layerBySeq = (store, seq) => store.get('SELECT * FROM layers WHERE seq = ?', seq) ?? null;

export function getRfi(store, rfiId) {
  const rfi = store.get('SELECT * FROM rfis WHERE id = ?', rfiId);
  if (!rfi) throw new HttpError(404, 'RFI_NOT_FOUND', 'RFI not found');
  return rfi;
}

export const segmentsOf = (store, rfiId) =>
  store.all('SELECT * FROM rfi_segments WHERE rfi_id = ? ORDER BY seq_index, from_m', rfiId);

/** Every approved stretch of one layer in a package (optionally as of a past ISO timestamp). */
export function approvedSegments(store, packageId, layerId, cutoffIso = null) {
  if (cutoffIso) {
    const sql = `SELECT s.*, r.code AS rfi_code FROM rfi_segments s JOIN rfis r ON r.id = s.rfi_id
                 WHERE r.package_id = ? AND r.layer_id = ?
                   AND s.decided_at IS NOT NULL AND s.decided_at <= ?
                   AND ((s.status = 'approved' AND (s.revoked_at IS NULL OR s.revoked_at > ?))
                        OR (s.status = 'revoked' AND s.revoked_at IS NOT NULL AND s.revoked_at > ?))
                 ORDER BY s.from_m`;
    return store.all(sql, packageId, layerId, cutoffIso, cutoffIso, cutoffIso);
  }
  const sql = `SELECT s.*, r.code AS rfi_code FROM rfi_segments s JOIN rfis r ON r.id = s.rfi_id
               WHERE r.package_id = ? AND r.layer_id = ? AND s.status = 'approved' AND s.revoked_at IS NULL
               ORDER BY s.from_m`;
  return store.all(sql, packageId, layerId);
}

export const approvedIntervals = (store, packageId, layerId, cutoffIso = null) =>
  approvedSegments(store, packageId, layerId, cutoffIso).map((s) => [s.from_m, s.to_m]);

/* ------------------------------------------------------------ chainage rules */

/** Stretches of [fromM, toM) where the layer directly below is not approved. */
export function lowerLayerGaps(store, packageId, layerSeq, fromM, toM) {
  const lower = layerBySeq(store, layerSeq - 1);
  if (!lower) return { lower: null, gaps: [] };
  return { lower, gaps: subtract([fromM, toM], approvedIntervals(store, packageId, lower.id)) };
}

/** Human readable refusal, e.g. "GSB not approved on 10+500 to 10+700". */
export function layerOrderError(layer, gaps) {
  const missing = gaps.map(([a, b]) => `${fmtChainage(a)} to ${fmtChainage(b)}`).join(', ');
  return new HttpError(409, 'LAYER_ORDER', `${layer.code} not approved on ${missing}`, {
    gaps: gaps.map(([fromM, toM]) => ({ fromM, toM, label: fmtRange(fromM, toM) })),
  });
}

/** Active RFIs of the same layer whose occupied chainage overlaps the window. */
export function findOverlaps(store, { packageId, layerId, fromM, toM, excludeRfiIds = [] }) {
  const excluded = excludeRfiIds.filter(Boolean);
  const sql = `SELECT DISTINCT r.id, r.code, r.status, s.from_m, s.to_m
               FROM rfi_segments s JOIN rfis r ON r.id = s.rfi_id
               WHERE r.package_id = ? AND r.layer_id = ?
                 AND s.status IN ('pending','approved') AND s.revoked_at IS NULL
                 AND r.status IN (${marks(OCCUPYING_STATUSES)})
                 AND s.from_m < ? AND s.to_m > ?
                 ${excluded.length ? `AND r.id NOT IN (${marks(excluded)})` : ''}
               ORDER BY s.from_m`;
  return store.all(sql, packageId, layerId, ...OCCUPYING_STATUSES, toM, fromM, ...excluded);
}

function assertNoOverlap(store, args) {
  const list = findOverlaps(store, args);
  if (list.length) {
    const who = list.map((o) => `${o.code} (${fmtRange(o.from_m, o.to_m)})`).join(', ');
    throw new HttpError(409, 'CHAINAGE_OVERLAP', `Chainage already covered by ${who} on the same layer`, {
      overlaps: list.map((o) => ({ rfiId: o.id, code: o.code, fromM: o.from_m, toM: o.to_m })),
    });
  }
}

/** Range must sit inside the package and be non-empty. */
function assertRangeInPackage(pkg, fromM, toM) {
  if (!Number.isFinite(fromM) || !Number.isFinite(toM)) {
    throw new HttpError(400, 'BAD_CHAINAGE', 'Chainage must look like 12+300');
  }
  if (toM <= fromM) {
    throw new HttpError(400, 'BAD_CHAINAGE', 'To chainage must be greater than from chainage');
  }
  if (fromM < pkg.start_m || toM > pkg.end_m) {
    throw new HttpError(400, 'OUTSIDE_PACKAGE',
      `${pkg.code} runs from ${fmtChainage(pkg.start_m)} to ${fmtChainage(pkg.end_m)}; ${fmtRange(fromM, toM)} is outside it`);
  }
}

export function canAccessPackage(store, user, packageId) {
  if (!user) return false;
  if (user.role === 'admin' || user.role === 'manager') return true;
  return Boolean(store.get(
    'SELECT 1 AS ok FROM user_packages WHERE user_id = ? AND package_id = ?', user.id, packageId,
  ));
}

export function assertPackageAccess(store, user, packageId) {
  if (!canAccessPackage(store, user, packageId)) {
    throw new HttpError(403, 'FORBIDDEN_PACKAGE', 'You are not assigned to this package');
  }
}

/** Can this user see this RFI at all? */
export function canSeeRfi(store, user, rfi) {
  if (user.role === 'admin' || user.role === 'manager') return true;
  if (user.role === 'contractor') return rfi.contractor_id === user.id;
  return canAccessPackage(store, user, rfi.package_id);
}
/* ------------------------------------------------------------ state machine */

function assertTransition(action, rfi, user) {
  const rule = TRANSITIONS[action];
  if (!rule) throw new HttpError(500, 'BAD_ACTION', `Unknown action ${action}`);
  if (!rule.roles.includes(user.role)) {
    throw new HttpError(403, 'FORBIDDEN_ROLE', `Only a ${rule.roles.join(' or ')} can ${action} an RFI`);
  }
  if (!rule.from.includes(rfi.status)) {
    throw new HttpError(409, 'ILLEGAL_TRANSITION',
      `Cannot ${action} an RFI that is ${STATUS_LABEL[rfi.status]}; expected ${rule.from.map((s) => STATUS_LABEL[s]).join(' or ')}`,
      { from: rfi.status, action });
  }
}

/** Guarded update: version and status must still match, or someone else won. */
function guardedUpdate(store, rfi, sql, params) {
  const result = store.run(sql, ...params, rfi.id, rfi.version);
  if (Number(result.changes) === 0) {
    throw new HttpError(409, 'CONCURRENT_UPDATE',
      'Another engineer already acted on this RFI. Reload it to see the current state.', { rfiId: rfi.id });
  }
}

function nextRfiCode(store, pkg, layer) {
  const row = store.get(
    'SELECT COUNT(DISTINCT root_id) AS n FROM rfis WHERE package_id = ? AND layer_id = ?', pkg.id, layer.id,
  );
  return `${pkg.code}/${layer.code}/${String(Number(row?.n ?? 0) + 1).padStart(4, '0')}`;
}

function insertSegments(store, rfiId, ranges, status, extra = {}) {
  ranges.forEach(([fromM, toM], index) => {
    store.run(
      `INSERT INTO rfi_segments (id, rfi_id, seq_index, from_m, to_m, status, decided_at, engineer_id, reason, revoked_at, revoked_reason)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, NULL)`,
      newId(), rfiId, index, fromM, toM, status,
      extra.decidedAt ?? null, extra.engineerId ?? null, extra.reason ?? null,
    );
  });
}

const auditRfi = (store, actor, rfi, action, detail, field = null, oldValue = null, newValue = null) =>
  recordAudit(store, { actor, entity: 'rfi', entityId: rfi.id, action, field, oldValue, newValue, detail });

const auditStatus = (store, actor, rfi, before, after, note) =>
  auditRfi(store, actor, rfi, 'status_change', note ?? null, 'status', STATUS_LABEL[before], STATUS_LABEL[after]);

/**
 * Variant B, second half. When a base layer is approved again over ground that
 * had been flagged, the upper-layer flags clear themselves — otherwise "at
 * risk" becomes a permanent stain that people learn to ignore.
 */
function clearAtRisk(store, actor, rfi, layer) {
  const uppers = store.all('SELECT * FROM layers WHERE seq > ? ORDER BY seq', layer.seq);
  const cleared = [];
  for (const upper of uppers) {
    const candidates = store.all(
      'SELECT id, code FROM rfis WHERE package_id = ? AND layer_id = ? AND at_risk = 1',
      rfi.package_id, upper.id,
    );
    for (const candidate of candidates) {
      const target = getRfi(store, candidate.id);
      const { gaps } = lowerLayerGaps(store, target.package_id, upper.seq, target.from_m, target.to_m);
      if (gaps.length) continue;
      store.run('UPDATE rfis SET at_risk = 0, at_risk_reason = NULL, updated_at = ? WHERE id = ?',
        nowIso(), target.id);
      recordAudit(store, {
        actor,
        entity: 'rfi',
        entityId: target.id,
        action: 'at_risk_cleared',
        field: 'at_risk',
        oldValue: 'at risk',
        newValue: 'normal',
        detail: `${layer.code} approved again under ${fmtRange(target.from_m, target.to_m)}`,
      });
      cleared.push(candidate.code);
    }
  }
  return cleared;
}

/* ---------------------------------------------------------------- commands */

export function createRfi(store, actor, input) {
  if (actor.role !== 'contractor') {
    throw new HttpError(403, 'FORBIDDEN_ROLE', 'Only a contractor can raise an RFI');
  }
  const pkg = getPackage(store, input.packageId);
  const layer = getLayer(store, input.layerId);
  // Without this a contractor could post work into another contractor's package
  // just by knowing its id — the register would never show it, but it would
  // still occupy chainage and block a legitimate RFI.
  assertPackageAccess(store, actor, pkg.id);
  const { fromM, toM } = input;

  return store.tx(() => {
    assertRangeInPackage(pkg, fromM, toM);
    const { lower, gaps } = lowerLayerGaps(store, pkg.id, layer.seq, fromM, toM);
    if (gaps.length) throw layerOrderError(lower, gaps);
    assertNoOverlap(store, { packageId: pkg.id, layerId: layer.id, fromM, toM });

    const id = newId();
    const code = nextRfiCode(store, pkg, layer);
    const at = nowIso();
    store.run(
      `INSERT INTO rfis (id, code, package_id, layer_id, contractor_id, engineer_id, from_m, to_m, description,
                         status, revision_no, root_id, parent_id, created_at, updated_at, version)
       VALUES (?, ?, ?, ?, ?, NULL, ?, ?, ?, 'draft', 1, ?, NULL, ?, ?, 1)`,
      id, code, pkg.id, layer.id, actor.id, fromM, toM, input.description ?? '', id, at, at,
    );
    insertSegments(store, id, [[fromM, toM]], 'pending');
    const rfi = getRfi(store, id);
    auditRfi(store, actor, rfi, 'create', `${layer.code} on ${fmtRange(fromM, toM)} · revision R1 as draft`);
    return rfi;
  });
}

/** Edit a draft (contractor only, before submission). */
export function updateDraft(store, actor, rfiId, input) {
  const rfi = getRfi(store, rfiId);
  if (rfi.contractor_id !== actor.id && actor.role !== 'admin') {
    throw new HttpError(403, 'FORBIDDEN', 'You can only edit your own RFIs');
  }
  if (rfi.status !== STATUS.draft) {
    throw new HttpError(409, 'ILLEGAL_TRANSITION', 'Only a draft RFI can still be edited');
  }
  const pkg = getPackage(store, rfi.package_id);
  assertPackageAccess(store, actor, pkg.id);
  const fromM = input.fromM ?? rfi.from_m;
  const toM = input.toM ?? rfi.to_m;

  return store.tx(() => {
    assertRangeInPackage(pkg, fromM, toM);
    const layer = getLayer(store, rfi.layer_id);
    const { lower, gaps } = lowerLayerGaps(store, pkg.id, layer.seq, fromM, toM);
    if (gaps.length) throw layerOrderError(lower, gaps);
    assertNoOverlap(store, { packageId: pkg.id, layerId: layer.id, fromM, toM, excludeRfiIds: [rfi.id] });
    store.run(
      'UPDATE rfis SET from_m = ?, to_m = ?, description = ?, updated_at = ?, version = version + 1 WHERE id = ?',
      fromM, toM, input.description ?? rfi.description, nowIso(), rfi.id,
    );
    store.run('DELETE FROM rfi_segments WHERE rfi_id = ?', rfi.id);
    insertSegments(store, rfi.id, [[fromM, toM]], 'pending');
    auditRfi(store, actor, rfi, 'update_draft', `Draft changed to ${fmtRange(fromM, toM)}`, 'range',
      fmtRange(rfi.from_m, rfi.to_m), fmtRange(fromM, toM));
    return getRfi(store, rfi.id);
  });
}

export function submitRfi(store, actor, rfiId) {
  const rfi = getRfi(store, rfiId);
  if (rfi.contractor_id !== actor.id) {
    throw new HttpError(403, 'FORBIDDEN', 'You can only submit your own RFIs');
  }
  assertTransition('submit', rfi, actor);
  const pkg = getPackage(store, rfi.package_id);
  const layer = getLayer(store, rfi.layer_id);

  return store.tx(() => {
    // Re-check at submit time: chainage may have changed while this sat in drafts.
    const { lower, gaps } = lowerLayerGaps(store, pkg.id, layer.seq, rfi.from_m, rfi.to_m);
    if (gaps.length) throw layerOrderError(lower, gaps);
    assertNoOverlap(store, {
      packageId: pkg.id, layerId: layer.id, fromM: rfi.from_m, toM: rfi.to_m, excludeRfiIds: [rfi.id],
    });
    const at = nowIso();
    guardedUpdate(store, rfi,
      `UPDATE rfis SET status = 'submitted', submitted_at = ?, updated_at = ?, version = version + 1
       WHERE id = ? AND version = ?`, [at, at]);
    auditStatus(store, actor, rfi, STATUS.draft, STATUS.submitted, `${rfi.code} submitted for inspection`);
    return getRfi(store, rfi.id);
  });
}

export function scheduleRfi(store, actor, rfiId, input = {}) {
  const rfi = getRfi(store, rfiId);
  assertPackageAccess(store, actor, rfi.package_id);
  assertTransition('schedule', rfi, actor);

  return store.tx(() => {
    const at = nowIso();
    guardedUpdate(store, rfi,
      `UPDATE rfis SET status = 'scheduled', scheduled_at = ?, engineer_id = COALESCE(engineer_id, ?),
                       updated_at = ?, version = version + 1 WHERE id = ? AND version = ?`,
      [input.scheduledAt ?? at, actor.id, at]);
    auditStatus(store, actor, rfi, STATUS.submitted, STATUS.scheduled,
      `Inspection scheduled${input.scheduledAt ? ` for ${input.scheduledAt}` : ''}`);
    return getRfi(store, rfi.id);
  });
}

export function inspectRfi(store, actor, rfiId, input = {}) {
  const rfi = getRfi(store, rfiId);
  assertPackageAccess(store, actor, rfi.package_id);
  assertTransition('inspect', rfi, actor);

  return store.tx(() => {
    const at = nowIso();
    guardedUpdate(store, rfi,
      `UPDATE rfis SET status = 'inspected', inspected_at = ?, engineer_id = COALESCE(engineer_id, ?),
                       inspection_notes = ?, updated_at = ?, version = version + 1 WHERE id = ? AND version = ?`,
      [at, actor.id, input.notes ?? null, at]);
    auditStatus(store, actor, rfi, STATUS.scheduled, STATUS.inspected, input.notes ?? 'Inspection carried out');
    return getRfi(store, rfi.id);
  });
}
const rootCode = (code) => code.replace(/\/R\d+$/, '');

/**
 * Approve, partly approve or reject. A decision always carries the version the
 * engineer was looking at, so a second actor gets a clear 409.
 */
export function decideRfi(store, actor, rfiId, input) {
  const decision = input.decision;
  if (!['approved', 'rejected', 'partial'].includes(decision)) {
    throw new HttpError(400, 'BAD_DECISION', 'Decision must be approved, rejected or partial');
  }
  const rejectReason = (input.reason ?? '').trim();
  if ((decision === 'rejected' || decision === 'partial') && rejectReason.length < 4) {
    throw new HttpError(400, 'REASON_REQUIRED', 'A rejection needs a reason for the contractor');
  }

  return store.tx(() => {
    const rfi = getRfi(store, rfiId);
    assertPackageAccess(store, actor, rfi.package_id);
    if (!TRANSITIONS.decide.roles.includes(actor.role)) {
      assertTransition('decide', rfi, actor);
    }
    if (input.version !== undefined && input.version !== rfi.version) {
      throw new HttpError(409, 'CONCURRENT_UPDATE',
        'This RFI changed while you were looking at it. Reload and check the current state.',
        { rfiId: rfi.id });
    }
    assertTransition('decide', rfi, actor);

    const pending = store.all(
      `SELECT * FROM rfi_segments WHERE rfi_id = ? AND status = 'pending' ORDER BY from_m`, rfi.id,
    );
    const pendingIntervals = pending.map((s) => [s.from_m, s.to_m]);
    const pendingMetres = coveredLength(pendingIntervals);
    if (!pending.length) throw new HttpError(409, 'NOTHING_TO_DECIDE', 'This RFI has no stretch left to decide');

    const layer = getLayer(store, rfi.layer_id);
    // Variant B guard: the layer below may have lost its approval while this RFI
    // sat in the queue. Approving it now would put accepted work on ground that
    // is no longer accepted, so the base rule is re-checked at decision time too.
    if (decision !== 'rejected') {
      const { lower, gaps } = lowerLayerGaps(store, rfi.package_id, layer.seq, rfi.from_m, rfi.to_m);
      if (gaps.length) throw layerOrderError(lower, gaps);
    }
    const at = nowIso();

    if (decision === 'rejected') {
      guardedUpdate(store, rfi,
        `UPDATE rfis SET status = 'rejected', decided_at = ?, engineer_id = COALESCE(engineer_id, ?),
                         rejection_reason = ?, updated_at = ?, version = version + 1 WHERE id = ? AND version = ?`,
        [at, actor.id, rejectReason, at]);
      store.run(
        `UPDATE rfi_segments SET status = 'rejected', decided_at = ?, engineer_id = ?, reason = ?
         WHERE rfi_id = ? AND status = 'pending'`, at, actor.id, rejectReason, rfi.id);
      auditStatus(store, actor, rfi, STATUS.inspected, STATUS.rejected, rejectReason);
      auditRfi(store, actor, rfi, 'decision', `Rejected ${fmtRange(rfi.from_m, rfi.to_m)}: ${rejectReason}`);
      return getRfi(store, rfi.id);
    }

    if (decision === 'approved') {
      assertNoOverlap(store, {
        packageId: rfi.package_id, layerId: rfi.layer_id, fromM: rfi.from_m, toM: rfi.to_m, excludeRfiIds: [rfi.id],
      });
      guardedUpdate(store, rfi,
        `UPDATE rfis SET status = 'approved', decided_at = ?, engineer_id = COALESCE(engineer_id, ?),
                         updated_at = ?, version = version + 1 WHERE id = ? AND version = ?`,
        [at, actor.id, at]);
      store.run(
        `UPDATE rfi_segments SET status = 'approved', decided_at = ?, engineer_id = ?
         WHERE rfi_id = ? AND status = 'pending'`, at, actor.id, rfi.id);
      auditStatus(store, actor, rfi, STATUS.inspected, STATUS.approved, `${fmtRange(rfi.from_m, rfi.to_m)} approved`);
      auditRfi(store, actor, rfi, 'decision', `Approved ${fmtRange(rfi.from_m, rfi.to_m)}`);
      clearAtRisk(store, actor, rfi, layer);
      return getRfi(store, rfi.id);
    }

    // --- partial approval ---------------------------------------------------
    const fromM = Number(input.approvedFromM);
    const toM = Number(input.approvedToM);
    if (!Number.isFinite(fromM) || !Number.isFinite(toM) || toM <= fromM) {
      throw new HttpError(400, 'BAD_RANGE', 'Give the stretch to approve as from/to chainage');
    }
    if (fromM < rfi.from_m || toM > rfi.to_m) {
      throw new HttpError(400, 'OUTSIDE_RFI',
        `The approved stretch must sit inside this RFI (${fmtRange(rfi.from_m, rfi.to_m)})`);
    }
    const outsidePending = subtract([fromM, toM], pendingIntervals);
    if (outsidePending.length) {
      throw new HttpError(400, 'OUTSIDE_PENDING',
        `That stretch is not pending on this RFI (${outsidePending.map(([a, b]) => fmtRange(a, b)).join(', ')})`);
    }
    const approvedMetres = toM - fromM;
    if (approvedMetres >= pendingMetres) {
      throw new HttpError(400, 'NOT_PARTIAL',
        'That is the whole remaining stretch — use "Approve" instead of a partial approval');
    }
    assertNoOverlap(store, {
      packageId: rfi.package_id, layerId: rfi.layer_id, fromM, toM, excludeRfiIds: [rfi.id],
    });

    const parts = [];
    for (const seg of pending) {
      const a = seg.from_m;
      const b = seg.to_m;
      if (b <= fromM || a >= toM) {
        parts.push({ fromM: a, toM: b, status: 'rejected' });
        continue;
      }
      if (a < fromM) parts.push({ fromM: a, toM: fromM, status: 'rejected' });
      parts.push({ fromM: Math.max(a, fromM), toM: Math.min(b, toM), status: 'approved' });
      if (b > toM) parts.push({ fromM: toM, toM: b, status: 'rejected' });
    }
    parts.sort((x, y) => x.fromM - y.fromM);

    guardedUpdate(store, rfi,
      `UPDATE rfis SET status = 'partly_approved', decided_at = ?, engineer_id = COALESCE(engineer_id, ?),
                       rejection_reason = ?, updated_at = ?, version = version + 1 WHERE id = ? AND version = ?`,
      [at, actor.id, rejectReason, at]);

    store.run(`DELETE FROM rfi_segments WHERE rfi_id = ? AND status = 'pending'`, rfi.id);
    parts.forEach((part, index) => {
      store.run(
        `INSERT INTO rfi_segments (id, rfi_id, seq_index, from_m, to_m, status, decided_at, engineer_id, reason)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        newId(), rfi.id, index, part.fromM, part.toM, part.status, at, actor.id,
        part.status === 'rejected' ? rejectReason : null,
      );
    });

    const rejected = parts.filter((p) => p.status === 'rejected');
    const approvedLabel = fmtRange(fromM, toM);
    const rejectedLabel = rejected.map((p) => fmtRange(p.fromM, p.toM)).join(', ');

    // The rejected remainder becomes the next revision for the contractor. An
    // approval in the middle of the stretch leaves two disjoint remainders, and
    // one RFI stands for one contiguous stretch, so each remainder gets its own
    // revision: a single child header spanning the approved middle would claim
    // ground that was just accepted and fail its own layer-order check.
    const remainders = [];
    for (const part of rejected) {
      const last = remainders[remainders.length - 1];
      if (last && last.toM === part.fromM) last.toM = part.toM;
      else remainders.push({ fromM: part.fromM, toM: part.toM });
    }

    const children = remainders.map((run, index) => {
      const childId = newId();
      const revisionNo = rfi.revision_no + 1 + index;
      store.run(
        `INSERT INTO rfis (id, code, package_id, layer_id, contractor_id, engineer_id, from_m, to_m, description,
                           status, revision_no, root_id, parent_id, created_at, updated_at, version)
         VALUES (?, ?, ?, ?, ?, NULL, ?, ?, ?, 'draft', ?, ?, ?, ?, ?, 1)`,
        childId, `${rootCode(rfi.code)}/R${revisionNo}`, rfi.package_id, rfi.layer_id,
        rfi.contractor_id, run.fromM, run.toM, rfi.description, revisionNo, rfi.root_id, rfi.id, at, at,
      );
      insertSegments(store, childId, [[run.fromM, run.toM]], 'pending');
      const child = getRfi(store, childId);
      auditRfi(store, actor, child, 'create',
        `Revision R${revisionNo} opened for ${fmtRange(run.fromM, run.toM)}`);
      return child;
    });

    auditStatus(store, actor, rfi, STATUS.inspected, STATUS.partly_approved,
      `Approved ${approvedLabel}, rejected ${rejectedLabel}`);
    auditRfi(store, actor, rfi, 'partial_approval',
      `Approved ${approvedLabel} (${(approvedMetres / 1000).toFixed(3)} km); rejected ${rejectedLabel}`);
    clearAtRisk(store, actor, rfi, layer);
    return {
      ...getRfi(store, rfi.id),
      childRevision: children[0] ?? null,
      childRevisions: children,
    };
  });
}
/** Contractor corrects rejected work: a new revision of the same RFI number. */
export function resubmitRfi(store, actor, rfiId, input = {}) {
  const rfi = getRfi(store, rfiId);
  if (rfi.contractor_id !== actor.id) {
    throw new HttpError(403, 'FORBIDDEN', 'You can only resubmit your own RFIs');
  }
  if (![STATUS.rejected, STATUS.partly_approved, STATUS.approved, STATUS.revoked].includes(rfi.status)) {
    throw new HttpError(409, 'ILLEGAL_TRANSITION', `A ${STATUS_LABEL[rfi.status]} RFI cannot be resubmitted`);
  }
  const already = store.get(
    'SELECT id, status FROM rfis WHERE parent_id = ? AND revision_no = ?', rfi.id, rfi.revision_no + 1,
  );
  if (already) {
    throw new HttpError(409, 'REVISION_EXISTS', `Revision R${rfi.revision_no + 1} already exists for this RFI`);
  }
  const pkg = getPackage(store, rfi.package_id);
  const layer = getLayer(store, rfi.layer_id);
  const fromM = input.fromM ?? rfi.from_m;
  const toM = input.toM ?? rfi.to_m;

  return store.tx(() => {
    assertRangeInPackage(pkg, fromM, toM);
    const { lower, gaps } = lowerLayerGaps(store, pkg.id, layer.seq, fromM, toM);
    if (gaps.length) throw layerOrderError(lower, gaps);
    assertNoOverlap(store, {
      packageId: pkg.id, layerId: layer.id, fromM, toM, excludeRfiIds: [rfi.id, rfi.root_id],
    });

    const at = nowIso();
    const id = newId();
    store.run(
      `INSERT INTO rfis (id, code, package_id, layer_id, contractor_id, engineer_id, from_m, to_m, description,
                         status, revision_no, root_id, parent_id, created_at, updated_at, version)
       VALUES (?, ?, ?, ?, ?, NULL, ?, ?, ?, 'draft', ?, ?, ?, ?, ?, 1)`,
      id, `${rootCode(rfi.code)}/R${rfi.revision_no + 1}`, rfi.package_id, rfi.layer_id, rfi.contractor_id,
      fromM, toM, input.description ?? rfi.description, rfi.revision_no + 1, rfi.root_id, rfi.id, at, at,
    );
    insertSegments(store, id, [[fromM, toM]], 'pending');
    const child = getRfi(store, id);
    auditRfi(store, actor, child, 'create', `Revision R${child.revision_no} raised for ${fmtRange(fromM, toM)}`);
    auditRfi(store, actor, rfi, 'resubmitted', `Corrected work raised as ${child.code}`);
    return child;
  });
}

/**
 * Variant B — revoke an approval after a failed lab test. Progress drops
 * immediately and every upper-layer RFI on that stretch is flagged at risk.
 */
export function revokeApproval(store, actor, rfiId, input) {
  const rfi = getRfi(store, rfiId);
  if (actor.role !== 'engineer') {
    throw new HttpError(403, 'FORBIDDEN_ROLE', 'Only an engineer can revoke an approval');
  }
  assertPackageAccess(store, actor, rfi.package_id);
  if (![STATUS.approved, STATUS.partly_approved].includes(rfi.status)) {
    throw new HttpError(409, 'ILLEGAL_TRANSITION', 'Only an approved RFI can have its approval revoked');
  }
  const fromM = Number(input.fromM);
  const toM = Number(input.toM);
  if (!Number.isFinite(fromM) || !Number.isFinite(toM) || toM <= fromM) {
    throw new HttpError(400, 'BAD_RANGE', 'Give the stretch to revoke as from/to chainage');
  }
  const reason = (input.reason ?? '').trim();
  if (reason.length < 4) {
    throw new HttpError(400, 'REASON_REQUIRED', 'Say why the approval is being revoked (the lab test that failed)');
  }

  return store.tx(() => {
    const at = nowIso();
    const layer = getLayer(store, rfi.layer_id);
    const segs = store.all(
      `SELECT * FROM rfi_segments
       WHERE rfi_id = ? AND status = 'approved' AND revoked_at IS NULL AND from_m < ? AND to_m > ?
       ORDER BY from_m`, rfi.id, toM, fromM);
    if (!segs.length) {
      throw new HttpError(400, 'NOT_APPROVED', 'That stretch has no approved segment on this RFI');
    }

    let revokedMetres = 0;
    for (const seg of segs) {
      store.run('DELETE FROM rfi_segments WHERE id = ?', seg.id);
      const revFrom = Math.max(seg.from_m, fromM);
      const revTo = Math.min(seg.to_m, toM);
      const parts = [];
      if (seg.from_m < revFrom) parts.push({ fromM: seg.from_m, toM: revFrom, status: 'approved' });
      parts.push({ fromM: revFrom, toM: revTo, status: 'revoked' });
      if (seg.to_m > revTo) parts.push({ fromM: revTo, toM: seg.to_m, status: 'approved' });
      for (const part of parts) {
        store.run(
          `INSERT INTO rfi_segments (id, rfi_id, seq_index, from_m, to_m, status, decided_at, engineer_id, reason, revoked_at, revoked_reason)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          newId(), rfi.id, seg.seq_index, part.fromM, part.toM, part.status,
          seg.decided_at ?? at, actor.id,
          part.status === 'approved' ? seg.reason ?? null : reason,
          part.status === 'revoked' ? at : null,
          part.status === 'revoked' ? reason : null,
        );
      }
      revokedMetres += revTo - revFrom;
    }

    // The badge must not keep saying "Approved" over ground that was just
    // revoked: the register, the filters and the audit all read this status.
    const remaining = store.all(
      'SELECT status, SUM(to_m - from_m) AS metres FROM rfi_segments WHERE rfi_id = ? GROUP BY status', rfi.id,
    );
    const metresOf = (status) => Number(remaining.find((row) => row.status === status)?.metres ?? 0);
    const nextStatus = metresOf('approved') > 0
      ? STATUS.partly_approved
      : metresOf('revoked') > 0 ? STATUS.revoked : rfi.status;
    store.run('UPDATE rfis SET status = ?, updated_at = ?, version = version + 1 WHERE id = ?',
      nextStatus, at, rfi.id);
    if (nextStatus !== rfi.status) {
      auditStatus(store, actor, rfi, rfi.status, nextStatus,
        `${fmtRange(fromM, toM)} revoked (${(revokedMetres / 1000).toFixed(3)} km)`);
    }
    auditRfi(store, actor, rfi, 'approval_revoked',
      `Approval revoked on ${fmtRange(fromM, toM)} (${(revokedMetres / 1000).toFixed(3)} km): ${reason}`,
      'approval', 'approved', 'revoked');

    // Every upper layer on this stretch now sits on an unapproved base.
    const upperLayers = store.all('SELECT * FROM layers WHERE seq > ? ORDER BY seq', layer.seq);
    const flagged = [];
    for (const upper of upperLayers) {
      const hits = store.all(
        `SELECT DISTINCT r.id, r.code, r.at_risk FROM rfi_segments s JOIN rfis r ON r.id = s.rfi_id
         WHERE r.package_id = ? AND r.layer_id = ? AND s.status IN ('approved','pending')
           AND s.revoked_at IS NULL AND s.from_m < ? AND s.to_m > ?`,
        rfi.package_id, upper.id, toM, fromM);
      for (const hit of hits) {
        const why = `${layer.code} approval revoked on ${fmtRange(fromM, toM)} — ${reason}`;
        store.run('UPDATE rfis SET at_risk = 1, at_risk_reason = ?, updated_at = ? WHERE id = ?', why, at, hit.id);
        if (!hit.at_risk) {
          recordAudit(store, {
            actor, entity: 'rfi', entityId: hit.id, action: 'flagged_at_risk',
            field: 'at_risk', oldValue: 'normal', newValue: 'at risk', detail: why,
          });
          flagged.push({ rfiId: hit.id, code: hit.code, layer: upper.code, reason: why });
        }
      }
    }
    return { rfi: getRfi(store, rfi.id), revokedMetres, flagged, reason };
  });
}
