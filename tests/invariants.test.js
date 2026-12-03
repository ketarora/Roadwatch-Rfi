import assert from 'node:assert/strict';
import test from 'node:test';
import { fixture } from './helpers.js';
import {
  createRfi, decideRfi, getRfi, inspectRfi, revokeApproval, scheduleRfi, submitRfi,
} from '../server/lib/domain.js';
import { buildWeeklyReportPdf } from '../server/lib/pdf.js';
import { dashboard, packageProgress, stripView } from '../server/lib/reporting.js';

/** Raise, submit, inspect and approve one stretch in a single call. */
function approved(store, f, layerCode, fromM, toM) {
  const rfi = createRfi(store, f.contractor, {
    packageId: f.pkg.id,
    layerId: f.layers[layerCode].id,
    fromM,
    toM,
    description: `${layerCode} ${fromM}-${toM}`,
  });
  submitRfi(store, f.contractor, rfi.id);
  scheduleRfi(store, f.engineer, rfi.id);
  inspectRfi(store, f.engineer, rfi.id, { notes: 'ok' });
  return decideRfi(store, f.engineer, rfi.id, { decision: 'approved' });
}

/** Bring an RFI to `inspected` so a decision can be attempted. */
function inspected(store, f, layerCode, fromM, toM) {
  const rfi = createRfi(store, f.contractor, {
    packageId: f.pkg.id,
    layerId: f.layers[layerCode].id,
    fromM,
    toM,
    description: `${layerCode} ${fromM}-${toM}`,
  });
  submitRfi(store, f.contractor, rfi.id);
  scheduleRfi(store, f.engineer, rfi.id);
  inspectRfi(store, f.engineer, rfi.id, { notes: 'ok' });
  return rfi;
}

const layerKm = (store, f, code) =>
  packageProgress(store, f.pkg.id).layers.find((l) => l.layer.code === code).approvedKm;

/*
 * The panel's favourite question: "what if the layer below was revoked while
 * this RFI was waiting?" An approval must not outlive its base.
 */
test('approving is refused when the base layer lost its approval while it waited', () => {
  const f = fixture();
  approved(f.store, f, 'EMBANKMENT', 0, 20000);
  approved(f.store, f, 'SUBGRADE', 0, 20000);
  const gsb = approved(f.store, f, 'GSB', 0, 1000);
  const wmm = inspected(f.store, f, 'WMM', 0, 1000);

  // A failing lab test revokes the GSB base under the waiting WMM request.
  revokeApproval(f.store, f.engineer, gsb.id, { fromM: 0, toM: 1000, reason: 'CBR below 30 on retest' });

  assert.throws(
    () => decideRfi(f.store, f.engineer, wmm.id, { decision: 'approved' }),
    (error) => {
      assert.equal(error.status, 409);
      assert.equal(error.code, 'LAYER_ORDER');
      assert.match(error.message, /GSB not approved on 0\+000 to 1\+000/);
      return true;
    },
  );

  // Rejecting is still allowed: the engineer can close the request honestly.
  const rejected = decideRfi(f.store, f.engineer, wmm.id, {
    decision: 'rejected', reason: 'Base GSB revoked, re-apply after retest',
  });
  assert.equal(rejected.status, 'rejected');
  assert.equal(layerKm(f.store, f, 'WMM'), 0);
});

/*
 * A revoked approval must not leave the RFI badge claiming "Approved".
 */
test('revoking an approval demotes the RFI status and drops progress', () => {
  const f = fixture();
  approved(f.store, f, 'EMBANKMENT', 0, 20000);
  approved(f.store, f, 'SUBGRADE', 0, 20000);
  const gsb = approved(f.store, f, 'GSB', 0, 2000);
  assert.equal(layerKm(f.store, f, 'GSB'), 2);

  // Partial revocation: some approved ground remains.
  const partly = revokeApproval(f.store, f.engineer, gsb.id, {
    fromM: 500, toM: 1000, reason: 'Segregation found in the layer',
  });
  assert.equal(partly.revokedMetres, 500);
  assert.equal(partly.rfi.status, 'partly_approved');
  assert.equal(layerKm(f.store, f, 'GSB'), 1.5);

  // Revoking everything that is left leaves nothing approved behind.
  revokeApproval(f.store, f.engineer, gsb.id, { fromM: 0, toM: 500, reason: 'Thickness short at 0+200' });
  const full = revokeApproval(f.store, f.engineer, gsb.id, { fromM: 1000, toM: 2000, reason: 'Thickness short at 1+500' });
  assert.equal(full.rfi.status, 'revoked');
  assert.equal(layerKm(f.store, f, 'GSB'), 0);

  // And the audit trail records the demotion, not just the revocation.
  const trail = f.store.all(
    "SELECT action, old_value, new_value FROM audit_log WHERE entity_id = ? AND action = 'status_change' ORDER BY id",
    gsb.id,
  );
  assert.ok(trail.some((row) => row.new_value === 'Approval revoked'));
});

/*
 * At-risk is a live signal, not a permanent stain: re-approving the base
 * clears the flag on the upper-layer RFIs that were waiting on it.
 */
test('at-risk clears itself when the base layer is approved again', () => {
  const f = fixture();
  approved(f.store, f, 'EMBANKMENT', 0, 20000);
  approved(f.store, f, 'SUBGRADE', 0, 20000);
  const gsb = approved(f.store, f, 'GSB', 0, 1000);
  const wmm = approved(f.store, f, 'WMM', 0, 1000);
  assert.equal(getRfi(f.store, wmm.id).at_risk, 0);

  const revocation = revokeApproval(f.store, f.engineer, gsb.id, {
    fromM: 500, toM: 1000, reason: 'Density test failed at 0+700',
  });
  assert.deepEqual(revocation.flagged.map((row) => row.code), ['PKG-1/WMM/0001']);
  assert.equal(getRfi(f.store, wmm.id).at_risk, 1);
  assert.match(getRfi(f.store, wmm.id).at_risk_reason, /GSB approval revoked on 0\+500–1\+000/);

  // The contractor re-does the base and the engineer approves it again.
  approved(f.store, f, 'GSB', 500, 1000);

  const cleared = getRfi(f.store, wmm.id);
  assert.equal(cleared.at_risk, 0);
  assert.equal(cleared.at_risk_reason, null);
  assert.ok(
    f.store.all(
      "SELECT 1 AS ok FROM audit_log WHERE entity_id = ? AND action = 'at_risk_cleared'", wmm.id,
    ).length,
    'clearing a flag is audited like everything else',
  );

  // The cleared stretch is still approved and still counted once.
  assert.equal(layerKm(f.store, f, 'GSB'), 1);
});

/*
 * Stretch #1 & #2 & draft parity:
 * - Draft RFIs show as 'draft' on stripView and do not inflate underInspectionKm.
 * - Time-travel asOf reconstructs approved km prior to a later revocation.
 * - Weekly PDF generator renders a valid PDF 1.4 binary buffer.
 */
test('draft RFIs stay distinct on stripView and never inflate underInspectionKm', () => {
  const f = fixture();
  const rfi = createRfi(f.store, f.contractor, {
    packageId: f.pkg.id, layerId: f.layers.EMBANKMENT.id, fromM: 0, toM: 1000, description: 'Draft emb',
  });
  const s1 = stripView(f.store, f.pkg.id).layers.find((l) => l.layer.code === 'EMBANKMENT');
  assert.equal(s1.segments[0].status, 'draft');
  assert.equal(s1.underInspectionKm, 0);
  assert.equal(packageProgress(f.store, f.pkg.id).layers.find((l) => l.layer.code === 'EMBANKMENT').underInspectionKm, 0);

  submitRfi(f.store, f.contractor, rfi.id);
  const s2 = stripView(f.store, f.pkg.id).layers.find((l) => l.layer.code === 'EMBANKMENT');
  assert.equal(s2.segments[0].status, 'pending');
  assert.equal(s2.underInspectionKm, 1);
});

test('asOf time-travel preserves historical progress prior to a later revocation', () => {
  const f = fixture();
  approved(f.store, f, 'EMBANKMENT', 0, 20000);
  approved(f.store, f, 'SUBGRADE', 0, 20000);
  approved(f.store, f, 'GSB', 0, 20000);
  approved(f.store, f, 'WMM', 0, 20000);
  const dbm = approved(f.store, f, 'DBM', 0, 2000);

  // Backdate the DBM approval to 45 days ago, then revoke 0+500-1+000 today.
  const past45 = new Date(Date.now() - 45 * 864e5).toISOString();
  const past30 = new Date(Date.now() - 30 * 864e5).toISOString().slice(0, 10);
  f.store.run('UPDATE rfis SET created_at = ?, submitted_at = ?, decided_at = ? WHERE id = ?', past45, past45, past45, dbm.id);
  f.store.run('UPDATE rfi_segments SET decided_at = ? WHERE rfi_id = ?', past45, dbm.id);

  revokeApproval(f.store, f.engineer, dbm.id, { fromM: 500, toM: 1000, reason: 'Core density failed' });

  // Today: 1.500 km approved; 30 days ago (before revocation): 2.000 km approved.
  assert.equal(layerKm(f.store, f, 'DBM'), 1.5);
  const histProg = packageProgress(f.store, f.pkg.id, past30).layers.find((l) => l.layer.code === 'DBM');
  assert.equal(histProg.approvedKm, 2);

  const histStrip = stripView(f.store, f.pkg.id, past30).layers.find((l) => l.layer.code === 'DBM');
  assert.equal(histStrip.approvedKm, 2);
  assert.ok(histStrip.segments.every((s) => s.status === 'approved'));
});

test('weekly progress PDF builds a valid PDF 1.4 binary', () => {
  const f = fixture();
  approved(f.store, f, 'EMBANKMENT', 0, 4000);
  const dash = dashboard(f.store, f.pkg.id);
  const pdf = buildWeeklyReportPdf(dash);
  const text = pdf.toString('latin1');
  assert.match(text, /^%PDF-1\.4/);
  assert.match(text, /%%EOF\s*$/);
  assert.match(text, /PKG-1/);
  assert.match(text, /APPROVED PROGRESS/);
});
