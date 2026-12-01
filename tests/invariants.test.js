import assert from 'node:assert/strict';
import test from 'node:test';
import { fixture } from './helpers.js';
import {
  createRfi, decideRfi, getRfi, inspectRfi, revokeApproval, scheduleRfi, submitRfi,
} from '../server/lib/domain.js';
import { packageProgress } from '../server/lib/reporting.js';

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
