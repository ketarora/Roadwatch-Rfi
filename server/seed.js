/**
 * Sample data, seeded with the scenario the panel tests:
 *
 *   GSB approved 10+000–10+500 and 10+700–11+000, so a WMM RFI for
 *   10+000–11+000 must be refused naming 10+500 to 10+700.
 *
 * It also carries a partial approval, a rejected revision, a revoked DBM
 * approval with BC flagged at risk (variant B), a stretch with no work for
 * 40 days and an inspection waiting more than 48 hours.
 */
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { makeStore, newId, openDb, recordAudit, resetSchema } from './db.js';
import { makeUser } from './lib/auth.js';
import { fmtRange } from './lib/chainage.js';
import { revokeApproval } from './lib/domain.js';

export const DEMO_PASSWORD = 'demo1234';

const LAYERS = [
  { code: 'EMBANKMENT', name: 'Embankment', seq: 1, color: '#a3724a' },
  { code: 'SUBGRADE', name: 'Subgrade', seq: 2, color: '#b9955f' },
  { code: 'GSB', name: 'GSB', seq: 3, color: '#c3ad72' },
  { code: 'WMM', name: 'WMM', seq: 4, color: '#93a8b8' },
  { code: 'DBM', name: 'DBM', seq: 5, color: '#5b7185' },
  { code: 'BC', name: 'BC', seq: 6, color: '#2f4858' },
];

const PACKAGES = [
  { code: 'PKG-1', name: 'NH-48 Khalapur–Khopoli, Package 1', start_m: 0, end_m: 20000 },
  { code: 'PKG-2', name: 'NH-48 Khopoli–Pen, Package 2', start_m: 0, end_m: 20000 },
];

const daysAgo = (days) => new Date(Date.now() - days * 864e5).toISOString();
const hoursAgo = (hours) => new Date(Date.now() - hours * 36e5).toISOString();

function audit(store, actor, rfi, action, at, detail, field = null, oldValue = null, newValue = null) {
  recordAudit(store, { at, actor, entity: 'rfi', entityId: rfi.id, action, field, oldValue, newValue, detail });
}

/** Build one RFI with a believable audit trail and segment history. */
function addRfi(store, opts) {
  const {
    pkg, layer, contractor, engineer, seq, fromM, toM, description,
    submittedAt, scheduledAt, inspectedAt, decidedAt,
    approved = [], rejected = [], revision = 1, parent = null, rootId = null,
    statusOverride = null, reason = null, notes = null,
    atRiskReason = null, createdOverride = null,
  } = opts;

  const id = newId();
  const base = `${pkg.code}/${layer.code}/${String(seq).padStart(4, '0')}`;
  const code = revision > 1 ? `${base}/R${revision}` : base;
  const createdAt = createdOverride ?? submittedAt;
  let status = statusOverride;
  if (!status) {
    if (!submittedAt) status = 'draft';
    else if (!decidedAt) status = inspectedAt ? 'inspected' : scheduledAt ? 'scheduled' : 'submitted';
    else if (approved.length && rejected.length) status = 'partly_approved';
    else if (approved.length) status = 'approved';
    else status = 'rejected';
  }

  store.run(
    `INSERT INTO rfis (id, code, package_id, layer_id, contractor_id, engineer_id, from_m, to_m, description,
                       status, revision_no, root_id, parent_id, submitted_at, scheduled_at, inspected_at,
                       decided_at, rejection_reason, inspection_notes, at_risk, at_risk_reason, created_at, updated_at, version)
     VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,1)`,
    id, code, pkg.id, layer.id, contractor.id, engineer?.id ?? null, fromM, toM, description, status,
    revision, rootId ?? id, parent?.id ?? null, submittedAt ?? null, scheduledAt ?? null, inspectedAt ?? null,
    decidedAt ?? null, reason, notes, atRiskReason ? 1 : 0, atRiskReason,
    createdAt, decidedAt ?? submittedAt ?? createdAt,
  );
  const rfi = { id, code };

  if (status === 'draft') {
    store.run(
      `INSERT INTO rfi_segments (id, rfi_id, seq_index, from_m, to_m, status) VALUES (?,?,?,?,?,'pending')`,
      newId(), id, 0, fromM, toM,
    );
  } else {
    const pieces = [];
    if (approved.length || rejected.length) {
      for (const [a, b] of approved) pieces.push([a, b, 'approved']);
      for (const [a, b] of rejected) pieces.push([a, b, 'rejected']);
      pieces.sort((x, y) => x[0] - y[0]);
    } else {
      pieces.push([fromM, toM, status === 'rejected' ? 'rejected' : 'pending']);
    }
    pieces.forEach(([a, b, segStatus], index) => {
      store.run(
        `INSERT INTO rfi_segments (id, rfi_id, seq_index, from_m, to_m, status, decided_at, engineer_id, reason)
         VALUES (?,?,?,?,?,?,?,?,?)`,
        newId(), id, index, a, b, segStatus,
        segStatus === 'pending' ? null : decidedAt, engineer?.id ?? null,
        segStatus === 'rejected' ? reason : null,
      );
    });
  }

  audit(store, contractor, rfi, 'create', createdAt, `Raised for ${fmtRange(fromM, toM)}`);
  if (submittedAt) {
    audit(store, contractor, rfi, 'status_change', submittedAt, `${code} submitted for inspection`, 'status', 'Draft', 'Submitted');
  }
  if (scheduledAt) {
    audit(store, engineer, rfi, 'status_change', scheduledAt, 'Inspection scheduled', 'status', 'Submitted', 'Scheduled');
  }
  if (inspectedAt) {
    audit(store, engineer, rfi, 'status_change', inspectedAt, notes ?? 'Inspection carried out', 'status', 'Scheduled', 'Inspected');
  }
  if (decidedAt) {
    const label = status === 'approved' ? 'Approved' : status === 'rejected' ? 'Rejected' : 'Partly approved';
    audit(store, engineer, rfi, 'status_change', decidedAt, `${label}${reason ? `: ${reason}` : ''}`, 'status', 'Inspected', label);
  }
  if (atRiskReason) {
    audit(store, engineer, rfi, 'flagged_at_risk', decidedAt ?? hoursAgo(1), atRiskReason, 'at_risk', 'normal', 'at risk');
  }
  return { id, code, status, layer, pkg };
}
export function seedDatabase(store) {
  const now = new Date().toISOString();
  const packages = {};
  for (const pkg of PACKAGES) {
    const id = newId();
    store.run('INSERT INTO packages (id, code, name, start_m, end_m) VALUES (?, ?, ?, ?, ?)',
      id, pkg.code, pkg.name, pkg.start_m, pkg.end_m);
    packages[pkg.code] = { ...pkg, id };
  }
  const layers = {};
  for (const layer of LAYERS) {
    const id = newId();
    store.run('INSERT INTO layers (id, code, name, seq, color) VALUES (?, ?, ?, ?, ?)',
      id, layer.code, layer.name, layer.seq, layer.color);
    layers[layer.code] = { ...layer, id };
  }
  const L = (code) => layers[code];

  makeUser(store, { name: 'Meera Iyer', email: 'admin@rodic.in', role: 'admin', org: 'Rodic Consultants', password: DEMO_PASSWORD });
  const pmId = makeUser(store, { name: 'Arjun Rao', email: 'pm@rodic.in', role: 'manager', org: 'Rodic Consultants', password: DEMO_PASSWORD });
  const eng1Id = makeUser(store, { name: 'Kabir Menon', email: 'engineer1@rodic.in', role: 'engineer', org: 'Rodic Consultants', password: DEMO_PASSWORD });
  const eng2Id = makeUser(store, { name: 'Sana Qureshi', email: 'engineer2@rodic.in', role: 'engineer', org: 'Rodic Consultants', password: DEMO_PASSWORD });
  const con1Id = makeUser(store, { name: 'Vikram Shetty', email: 'contractor1@bharatinfra.example', role: 'contractor', org: 'Bharat Infra Pvt Ltd', password: DEMO_PASSWORD });
  const con2Id = makeUser(store, { name: 'Nisha Patel', email: 'contractor2@saiconstruct.example', role: 'contractor', org: 'Sai Constructions', password: DEMO_PASSWORD });

  for (const [userId, pkgCode] of [[pmId, 'PKG-1'], [eng1Id, 'PKG-1'], [eng2Id, 'PKG-2'], [con1Id, 'PKG-1'], [con2Id, 'PKG-2']]) {
    store.run('INSERT INTO user_packages (user_id, package_id) VALUES (?, ?)', userId, packages[pkgCode].id);
  }

  const eng1 = { id: eng1Id, name: 'Kabir Menon', role: 'engineer' };
  const eng2 = { id: eng2Id, name: 'Sana Qureshi', role: 'engineer' };
  const con1 = { id: con1Id, name: 'Vikram Shetty', role: 'contractor' };
  const con2 = { id: con2Id, name: 'Nisha Patel', role: 'contractor' };
  const p1 = packages['PKG-1'];
  const p2 = packages['PKG-2'];

  const rfi = (extra) => addRfi(store, { pkg: p1, engineer: eng1, contractor: con1, ...extra });

  rfi({ layer: L('EMBANKMENT'), seq: 1, fromM: 0, toM: 6000,
    description: 'Embankment filling, layers 1 to 3, compacted in 200 mm lifts at OMC.',
    submittedAt: daysAgo(158), scheduledAt: daysAgo(155), inspectedAt: daysAgo(152), decidedAt: daysAgo(150),
    approved: [[0, 6000]], notes: 'Levels and density verified at 7 locations.' });
  rfi({ layer: L('EMBANKMENT'), seq: 2, fromM: 6000, toM: 12000,
    description: 'Embankment continuation 6+000 to 12+000, borrow area 2 material.',
    submittedAt: daysAgo(102), scheduledAt: daysAgo(100), inspectedAt: daysAgo(97), decidedAt: daysAgo(95),
    approved: [[6000, 12000]] });
  rfi({ layer: L('EMBANKMENT'), seq: 3, fromM: 12000, toM: 12500,
    description: 'Embankment 12+000 to 12+500, crossing near culvert 14.', submittedAt: daysAgo(3.2) });

  rfi({ layer: L('SUBGRADE'), seq: 1, fromM: 0, toM: 5500,
    description: 'Subgrade preparation and compaction, 0+000 to 5+500.',
    submittedAt: daysAgo(136), scheduledAt: daysAgo(134), inspectedAt: daysAgo(132), decidedAt: daysAgo(130),
    approved: [[0, 5500]] });
  rfi({ layer: L('SUBGRADE'), seq: 2, fromM: 5500, toM: 11200,
    description: 'Subgrade 5+500 to 11+200, including junction widening.',
    submittedAt: daysAgo(91), scheduledAt: daysAgo(89), inspectedAt: daysAgo(87), decidedAt: daysAgo(85),
    approved: [[5500, 11200]] });
  rfi({ layer: L('SUBGRADE'), seq: 3, fromM: 11200, toM: 12000,
    description: 'Subgrade 11+200 to 12+000, corrected levels after an earlier rejection.',
    submittedAt: daysAgo(1.2), scheduledAt: daysAgo(0.8), inspectedAt: daysAgo(0.3),
    notes: 'Field density 98.4% at 11+400 and 98.1% at 11+800. Awaiting decision.' });

  // GSB: the panel scenario — 10+500 to 10+700 is deliberately not approved.
  rfi({ layer: L('GSB'), seq: 1, fromM: 0, toM: 5000, description: 'GSB 150 mm compacted, 0+000 to 5+000.',
    submittedAt: daysAgo(126), scheduledAt: daysAgo(124), inspectedAt: daysAgo(122), decidedAt: daysAgo(120),
    approved: [[0, 5000]] });
  rfi({ layer: L('GSB'), seq: 2, fromM: 5000, toM: 10000, description: 'GSB 150 mm compacted, 5+000 to 10+000.',
    submittedAt: daysAgo(81), scheduledAt: daysAgo(79), inspectedAt: daysAgo(77), decidedAt: daysAgo(75),
    approved: [[5000, 10000]] });
  rfi({ layer: L('GSB'), seq: 3, fromM: 10000, toM: 10500, description: 'GSB 10+000 to 10+500, left carriageway.',
    submittedAt: daysAgo(66), scheduledAt: daysAgo(64), inspectedAt: daysAgo(62), decidedAt: daysAgo(60),
    approved: [[10000, 10500]] });
  rfi({ layer: L('GSB'), seq: 4, fromM: 10700, toM: 11000,
    description: 'GSB 10+700 to 11+000, after utility shifting at 10+600.',
    submittedAt: daysAgo(61), scheduledAt: daysAgo(59), inspectedAt: daysAgo(57), decidedAt: daysAgo(55),
    approved: [[10700, 11000]] });
  const gsb5 = rfi({ layer: L('GSB'), seq: 5, fromM: 11000, toM: 12000,
    description: 'GSB 11+000 to 12+000, right carriageway.',
    submittedAt: daysAgo(24), scheduledAt: daysAgo(23), inspectedAt: daysAgo(22), decidedAt: daysAgo(20),
    approved: [[11000, 11400]], rejected: [[11400, 12000]],
    reason: 'Segregation visible between 11+500 and 11+900; thickness short by 12 mm at 11+700.' });
  rfi({ layer: L('GSB'), seq: 5, revision: 2, parent: gsb5, rootId: gsb5.id, fromM: 11400, toM: 12000,
    createdOverride: daysAgo(19.5), description: 'GSB 11+400 to 12+000 re-laid after removing segregated material.' });

  rfi({ layer: L('WMM'), seq: 1, fromM: 0, toM: 3000,
    description: 'WMM 250 mm compacted in two layers, 0+000 to 3+000.',
    submittedAt: daysAgo(86), scheduledAt: daysAgo(84), inspectedAt: daysAgo(82), decidedAt: daysAgo(80),
    approved: [[0, 3000]] });
  rfi({ layer: L('WMM'), seq: 2, fromM: 3000, toM: 6000, description: 'WMM 250 mm, 3+000 to 6+000.',
    submittedAt: daysAgo(71), scheduledAt: daysAgo(69), inspectedAt: daysAgo(67), decidedAt: daysAgo(65),
    approved: [[3000, 6000]] });
  const wmm3 = rfi({ layer: L('WMM'), seq: 3, fromM: 6000, toM: 6500, description: 'WMM 6+000 to 6+500.',
    submittedAt: daysAgo(34), scheduledAt: daysAgo(32), inspectedAt: daysAgo(31), decidedAt: daysAgo(30),
    rejected: [[6000, 6500]], reason: 'Compaction 96.8% against the specified 98% minimum; rework required.' });
  rfi({ layer: L('WMM'), seq: 3, revision: 2, parent: wmm3, rootId: wmm3.id, fromM: 6000, toM: 6500,
    createdOverride: daysAgo(29), description: 'WMM 6+000 to 6+500 reworked with fresh aggregate.' });
  const dbm1 = rfi({ layer: L('DBM'), seq: 1, fromM: 0, toM: 2000,
    description: 'DBM 50 mm compacted, 0+000 to 2+000, plant mix from hot mix plant 2.',
    submittedAt: daysAgo(51), scheduledAt: daysAgo(49), inspectedAt: daysAgo(47), decidedAt: daysAgo(45),
    approved: [[0, 2000]] });
  rfi({ layer: L('DBM'), seq: 2, fromM: 2000, toM: 3000, description: 'DBM 50 mm, 2+000 to 3+000.',
    submittedAt: daysAgo(46), scheduledAt: daysAgo(44), inspectedAt: daysAgo(42), decidedAt: daysAgo(40),
    approved: [[2000, 3000]] });
  rfi({ layer: L('BC'), seq: 1, fromM: 0, toM: 1000, description: 'BC 40 mm wearing course, 0+000 to 1+000.',
    submittedAt: daysAgo(33), scheduledAt: daysAgo(31), inspectedAt: daysAgo(29), decidedAt: daysAgo(28),
    approved: [[0, 1000]] });
  rfi({ layer: L('BC'), seq: 2, fromM: 1000, toM: 1300,
    description: 'BC 40 mm wearing course, 1+000 to 1+300.', submittedAt: hoursAgo(6) });

  // Seeded site evidence across key RFIs so every stage (inspected, rejected,
  // rework draft, revoked Variant B, submitted) opens with real photography.
  const seedPhotos = [
    { code: 'PKG-1/BC/0002', file: 'paving-night.jpg', label: 'bc-wearing-course-night.jpg', at: hoursAgo(5.5), by: 'contractor' },
    { code: 'PKG-1/SUBGRADE/0003', file: 'subgrade-survey.jpg', label: 'subgrade-total-station-11400.jpg', at: daysAgo(0.35), by: 'engineer' },
    { code: 'PKG-1/GSB/0005/R2', file: 'gsb-compaction.jpg', label: 'gsb-ndg-straightedge-11600.jpg', at: daysAgo(19), by: 'contractor' },
    { code: 'PKG-1/WMM/0003', file: 'roller.jpg', label: 'wmm-roller-compaction-6200.jpg', at: daysAgo(31.5), by: 'contractor' },
    { code: 'PKG-1/DBM/0001', file: 'core-testing.jpg', label: 'dbm-core-sample-dbm114.jpg', at: hoursAgo(3), by: 'engineer' },
  ];
  for (const item of seedPhotos) {
    const photoPath = path.resolve('web/public/img', item.file);
    const target = store.get('SELECT id, contractor_id, engineer_id FROM rfis WHERE code = ?', item.code);
    if (!target || !fs.existsSync(photoPath)) continue;
    const bytes = fs.readFileSync(photoPath);
    const actorId = item.by === 'engineer' && target.engineer_id ? target.engineer_id : target.contractor_id;
    const uploader = store.get('SELECT id, name, role FROM users WHERE id = ?', actorId);
    store.run(
      `INSERT INTO rfi_evidence (id, rfi_id, filename, mime, bytes, data, uploaded_by, created_at)
       VALUES (?, ?, ?, 'image/jpeg', ?, ?, ?, ?)`,
      newId(), target.id, item.label, bytes.length, bytes, uploader.id, item.at,
    );
    recordAudit(store, {
      at: item.at, actor: { id: uploader.id, name: uploader.name, role: uploader.role },
      entity: 'rfi', entityId: target.id, action: 'evidence_added',
      detail: `${item.label} · ${Math.round(bytes.length / 1024)} KB`,
    });
  }

  // Variant B end to end: a failed lab test revokes DBM on 0+500–1+000, which
  // drops DBM progress and flags the BC above it as at risk.
  revokeApproval(store, eng1, dbm1.id, {
    fromM: 500,
    toM: 1000,
    reason: 'Lab test DBM-114 failed: density 96.1% against 98% required (MDD core test)',
  });

  /* ------------------------------------------------ PKG-2: a smaller package */

  const rfi2 = (extra) => addRfi(store, { pkg: p2, engineer: eng2, contractor: con2, ...extra });
  rfi2({ layer: L('EMBANKMENT'), seq: 1, fromM: 0, toM: 4000, description: 'Embankment 0+000 to 4+000, borrow area 3.',
    submittedAt: daysAgo(66), scheduledAt: daysAgo(64), inspectedAt: daysAgo(62), decidedAt: daysAgo(60),
    approved: [[0, 4000]] });
  rfi2({ layer: L('SUBGRADE'), seq: 1, fromM: 0, toM: 2500, description: 'Subgrade 0+000 to 2+500.',
    submittedAt: daysAgo(45), scheduledAt: daysAgo(43), inspectedAt: daysAgo(41), decidedAt: daysAgo(40),
    approved: [[0, 2500]] });
  rfi2({ layer: L('GSB'), seq: 1, fromM: 0, toM: 1200, description: 'GSB 0+000 to 1+200.',
    submittedAt: daysAgo(25), scheduledAt: daysAgo(23), inspectedAt: daysAgo(22), decidedAt: daysAgo(20),
    approved: [[0, 1200]] });
  rfi2({ layer: L('WMM'), seq: 1, fromM: 1200, toM: 2000,
    description: 'WMM 1+200 to 2+000, drafted and waiting for the contractor to submit.',
    createdOverride: daysAgo(2), statusOverride: 'draft' });

  /* ----------------------------------------------------------- monthly plan */

  const today = new Date();
  const monthKeys = [];
  for (let i = 5; i >= 0; i -= 1) {
    monthKeys.push(new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth() - i, 1)).toISOString().slice(0, 7));
  }
  const plan = {
    'PKG-1': {
      EMBANKMENT: [2.6, 2.6, 2.4, 2.4, 2.4, 1.4],
      SUBGRADE: [2.0, 2.0, 2.0, 2.0, 2.0, 1.8],
      GSB: [1.8, 2.0, 2.0, 2.0, 2.0, 1.6],
      WMM: [0.8, 1.2, 1.2, 1.2, 1.2, 1.2],
      DBM: [0, 0.6, 0.9, 1.0, 1.0, 0.9],
      BC: [0, 0, 0, 0.6, 0.9, 0.9],
    },
    'PKG-2': {
      EMBANKMENT: [1.5, 1.5, 2.0, 2.0, 2.0, 2.0],
      SUBGRADE: [0, 1.0, 1.2, 1.2, 1.2, 1.2],
    },
  };
  for (const [pkgCode, perLayer] of Object.entries(plan)) {
    for (const [layerCode, values] of Object.entries(perLayer)) {
      values.forEach((km, index) => {
        if (!km) return;
        store.run(
          'INSERT INTO plan_entries (id, package_id, layer_id, month, km, created_at) VALUES (?, ?, ?, ?, ?, ?)',
          newId(), packages[pkgCode].id, layers[layerCode].id, monthKeys[index], km, now,
        );
      });
    }
  }

  return { packages: Object.keys(packages), layers: Object.keys(layers), months: monthKeys };
}

/** Seed only when the database is empty. */
export function ensureSeed(store) {
  const row = store.get('SELECT COUNT(*) AS n FROM users');
  if (Number(row?.n ?? 0) > 0) return false;
  seedDatabase(store);
  return true;
}

const isEntryPoint = Boolean(process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href);
if (isEntryPoint) {
  const fresh = process.argv.includes('--fresh') || process.argv.includes('--reset');
  const store = makeStore(openDb());
  // Reset by dropping the tables, not by deleting the file: unlinking fails with
  // EBUSY on Windows while the server still has it open — which is exactly when
  // somebody re-seeds — and a running server then keeps serving the same
  // database instead of a stale one.
  if (fresh) resetSchema(store);
  if (ensureSeed(store)) {
    const counts = store.all(
      `SELECT (SELECT COUNT(*) FROM rfis) AS rfis, (SELECT COUNT(*) FROM users) AS users,
              (SELECT COUNT(*) FROM rfi_segments) AS segments, (SELECT COUNT(*) FROM audit_log) AS audits`,
    )[0];
    console.log(`Seeded ${counts.rfis} RFIs, ${counts.users} users, ${counts.segments} segments, ${counts.audits} audit rows`);
    console.log(`Sign in with any demo account, password: ${DEMO_PASSWORD}`);
  } else {
    console.log('Database already has data — nothing to do (use --fresh to reset).');
  }
  store.close();
}
