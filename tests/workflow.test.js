import assert from 'node:assert/strict';
import test from 'node:test';
import { fixture, toInspected } from './helpers.js';
import {
  createRfi, decideRfi, inspectRfi, resubmitRfi, revokeApproval, scheduleRfi, submitRfi,
} from '../server/lib/domain.js';
import { listRfis, packageProgress, stripView } from '../server/lib/reporting.js';

/** Raise an RFI and drive it all the way to approved. */
function approved(store, f, layerCode, fromM, toM, reason) {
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
  return decideRfi(store, f.engineer, rfi.id, { decision: 'approved', reason });
}

const draft = (store, f, layerCode, fromM, toM) =>
  createRfi(store, f.contractor, {
    packageId: f.pkg.id, layerId: f.layers[layerCode].id, fromM, toM, description: 'test',
  });

test('layer order refuses WMM over a GSB gap and names the gap', () => {
  const f = fixture();
  approved(f.store, f, 'EMBANKMENT', 0, 20000);
  approved(f.store, f, 'SUBGRADE', 0, 20000);
  approved(f.store, f, 'GSB', 10000, 10500);
  approved(f.store, f, 'GSB', 10700, 11000);

  assert.throws(
    () => draft(f.store, f, 'WMM', 10000, 11000),
    (error) => {
      assert.equal(error.status, 409);
      assert.equal(error.code, 'LAYER_ORDER');
      assert.match(error.message, /GSB not approved on 10\+500 to 10\+700/);
      assert.deepEqual(error.details.gaps, [{ fromM: 10500, toM: 10700, label: '10+500–10+700' }]);
      return true;
    },
  );

  // The gap itself may be filled, and then the wider WMM range is accepted.
  approved(f.store, f, 'GSB', 10500, 10700);
  const wmm = draft(f.store, f, 'WMM', 10000, 11000);
  assert.equal(wmm.status, 'draft');
});

test('two open RFIs of one layer may not overlap', () => {
  const f = fixture();
  const first = draft(f.store, f, 'EMBANKMENT', 0, 1000);
  submitRfi(f.store, f.contractor, first.id);
  assert.throws(
    () => draft(f.store, f, 'EMBANKMENT', 500, 1500),
    (error) => error.code === 'CHAINAGE_OVERLAP' && /PKG-1\/EMBANKMENT\/0001/.test(error.message),
  );
  // Adjacent chainage on the same layer is fine.
  assert.equal(draft(f.store, f, 'EMBANKMENT', 1000, 2000).status, 'draft');
});

test('partial approval splits the RFI, keeps 0.3 km and opens revision R2', () => {
  const f = fixture();
  approved(f.store, f, 'EMBANKMENT', 0, 20000);
  approved(f.store, f, 'SUBGRADE', 0, 20000);
  approved(f.store, f, 'GSB', 0, 20000);

  const rfi = draft(f.store, f, 'WMM', 10000, 10500);
  toInspected(f.store, f.engineer, f.contractor, rfi.id);
  const decided = decideRfi(f.store, f.engineer, rfi.id, {
    decision: 'partial', approvedFromM: 10000, approvedToM: 10300, reason: 'Surface irregular at 10+350',
  });

  assert.equal(decided.status, 'partly_approved');
  assert.equal(decided.childRevision.revision_no, 2);
  assert.match(decided.childRevision.code, /\/R2$/);
  assert.equal(decided.childRevision.from_m, 10300);
  assert.equal(decided.childRevision.to_m, 10500);

  const wmm = packageProgress(f.store, f.pkg.id).layers.find((l) => l.layer.code === 'WMM');
  assert.equal(wmm.approvedKm.toFixed(3), '0.300');

  // The rejected remainder waits as a draft revision R2, then is submitted.
  submitRfi(f.store, f.contractor, decided.childRevision.id);
  const child = f.store.get('SELECT * FROM rfis WHERE id = ?', decided.childRevision.id);
  assert.equal(child.code, 'PKG-1/WMM/0001/R2');
  assert.equal(child.status, 'submitted');
  assert.throws(() => resubmitRfi(f.store, f.contractor, rfi.id),
    (error) => error.code === 'REVISION_EXISTS');
  const wmmAfter = packageProgress(f.store, f.pkg.id).layers.find((l) => l.layer.code === 'WMM');
  assert.equal(wmmAfter.approvedKm.toFixed(3), '0.300');
});

test('an interior partial approval opens one revision per rejected remainder', () => {
  const f = fixture();
  approved(f.store, f, 'EMBANKMENT', 0, 20000);
  approved(f.store, f, 'SUBGRADE', 0, 20000);
  approved(f.store, f, 'GSB', 0, 20000);

  const rfi = draft(f.store, f, 'WMM', 10000, 10500);
  toInspected(f.store, f.engineer, f.contractor, rfi.id);
  const decided = decideRfi(f.store, f.engineer, rfi.id, {
    decision: 'partial', approvedFromM: 10100, approvedToM: 10400, reason: 'Core density low at 10+200',
  });

  // The approved middle is carved out, so the two rejected ends become two
  // revisions: neither header may span the ground that was just approved.
  assert.deepEqual(
    decided.childRevisions.map((child) => [child.code, child.from_m, child.to_m]),
    [['PKG-1/WMM/0001/R2', 10000, 10100], ['PKG-1/WMM/0001/R3', 10400, 10500]],
  );
  assert.equal(decided.childRevision.code, 'PKG-1/WMM/0001/R2');

  const register = listRfis(f.store, f.manager, { packageId: f.pkg.id });
  const byCode = (code) => register.find((row) => row.code === code);
  assert.equal(byCode('PKG-1/WMM/0001/R2').lengthKm.toFixed(3), '0.100');
  assert.equal(byCode('PKG-1/WMM/0001/R3').lengthKm.toFixed(3), '0.100');
  assert.equal(byCode('PKG-1/WMM/0001/R2').range, '10+000–10+100');

  // Both remainders clear their own layer-order check and submit.
  for (const child of decided.childRevisions) {
    submitRfi(f.store, f.contractor, child.id);
    assert.equal(f.store.get('SELECT status FROM rfis WHERE id = ?', child.id).status, 'submitted');
  }
});

test('the state machine rejects skipped states and the wrong role', () => {
  const f = fixture();
  const rfi = draft(f.store, f, 'EMBANKMENT', 0, 500);

  assert.throws(() => scheduleRfi(f.store, f.engineer, rfi.id),
    (error) => error.code === 'ILLEGAL_TRANSITION' && /Draft/.test(error.message));
  assert.throws(() => submitRfi(f.store, f.engineer, rfi.id),
    (error) => error.code === 'FORBIDDEN');
  submitRfi(f.store, f.contractor, rfi.id);
  assert.throws(() => decideRfi(f.store, f.engineer, rfi.id, { decision: 'approved' }),
    (error) => error.code === 'ILLEGAL_TRANSITION');
  assert.throws(() => submitRfi(f.store, f.contractor, rfi.id),
    (error) => error.code === 'ILLEGAL_TRANSITION');
});

test('contractor scope: another company cannot see or touch the RFI', () => {
  const f = fixture();
  const rfi = draft(f.store, f, 'EMBANKMENT', 0, 500);
  submitRfi(f.store, f.contractor, rfi.id);

  assert.throws(() => scheduleRfi(f.store, f.other, rfi.id),
    (error) => error.code === 'FORBIDDEN_ROLE');
  assert.throws(() => resubmitRfi(f.store, f.other, rfi.id),
    (error) => error.code === 'FORBIDDEN');
});
test('only one engineer can decide an RFI', () => {
  const f = fixture();
  const rfi = draft(f.store, f, 'EMBANKMENT', 0, 5000);
  toInspected(f.store, f.engineer, f.contractor, rfi.id);

  const first = decideRfi(f.store, f.engineer, rfi.id, { decision: 'approved' });
  assert.equal(first.status, 'approved');
  assert.throws(
    () => decideRfi(f.store, f.engineer2, rfi.id, { decision: 'rejected', reason: 'Second opinion' }),
    (error) => error.status === 409,
  );

  const approvedSegments = f.store.all(
    `SELECT * FROM rfi_segments WHERE rfi_id = ? AND status = 'approved'`, rfi.id,
  );
  assert.equal(approvedSegments.length, 1);
});

test('revoking an approval drops progress and flags upper layers at risk (variant B)', () => {
  const f = fixture();
  approved(f.store, f, 'EMBANKMENT', 0, 20000);
  approved(f.store, f, 'SUBGRADE', 0, 20000);
  approved(f.store, f, 'GSB', 0, 20000);
  approved(f.store, f, 'WMM', 0, 20000);
  const dbm = approved(f.store, f, 'DBM', 0, 2000);
  const bc = approved(f.store, f, 'BC', 0, 1000);

  const before = packageProgress(f.store, f.pkg.id).layers.find((l) => l.layer.code === 'DBM');
  assert.equal(before.approvedKm, 2);

  const result = revokeApproval(f.store, f.engineer, dbm.id, {
    fromM: 500, toM: 1000, reason: 'Core density 96.1% against 98% required',
  });
  assert.equal(result.revokedMetres, 500);
  assert.equal(result.flagged.length, 1);
  assert.equal(result.flagged[0].rfiId, bc.id);

  const after = packageProgress(f.store, f.pkg.id).layers.find((l) => l.layer.code === 'DBM');
  assert.equal(after.approvedKm, 1.5);

  const flagged = f.store.get('SELECT at_risk, at_risk_reason FROM rfis WHERE id = ?', bc.id);
  assert.equal(flagged.at_risk, 1);
  assert.match(flagged.at_risk_reason, /DBM approval revoked on 0\+500–1\+000/);

  // The revoked stretch now blocks a new BC RFI above it.
  assert.throws(
    () => draft(f.store, f, 'BC', 400, 900),
    (error) => error.code === 'LAYER_ORDER' && /DBM not approved on 0\+500 to 0\+900/.test(error.message),
  );

  const strip = stripView(f.store, f.pkg.id);
  const dbmRow = strip.layers.find((l) => l.layer.code === 'DBM');
  assert.ok(dbmRow.segments.some((s) => s.status === 'revoked'));
});

test('the audit trail is append-only at the database level', () => {
  const f = fixture();
  const rfi = draft(f.store, f, 'EMBANKMENT', 0, 500);
  const rows = f.store.all('SELECT * FROM audit_log WHERE entity_id = ?', rfi.id);
  assert.ok(rows.length >= 1);

  assert.throws(() => f.store.run('UPDATE audit_log SET action = ? WHERE id = ?', 'tampered', rows[0].id),
    /append-only/);
  assert.throws(() => f.store.run('DELETE FROM audit_log WHERE id = ?', rows[0].id), /append-only/);
});

test('strip view shows not-started stretches and covers each segment once', () => {
  const f = fixture();
  approved(f.store, f, 'EMBANKMENT', 0, 1000);
  approved(f.store, f, 'EMBANKMENT', 1000, 2500);

  const strip = stripView(f.store, f.pkg.id);
  const bottom = strip.layers.find((l) => l.layer.code === 'EMBANKMENT');
  assert.equal(bottom.approvedKm, 2.5);
  assert.deepEqual(bottom.notStarted, [[2500, 20000]]);
  assert.equal(bottom.segments.length, 2);
});
