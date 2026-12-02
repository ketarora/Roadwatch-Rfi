import assert from 'node:assert/strict';
import test from 'node:test';
import { fixture } from './helpers.js';
import {
  createRfi, submitRfi, scheduleRfi, inspectRfi, decideRfi,
} from '../server/lib/domain.js';
import {
  MAX_EVIDENCE_BYTES, addEvidence, evidenceFile, listEvidence, removeEvidence,
} from '../server/lib/evidence.js';

/** A real 1x1 PNG and a real JPEG sibling: only the first bytes matter here. */
const PNG = Buffer.from(
  '89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c489',
  'hex',
);
const JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01]);

const codeOf = (fn) => {
  try {
    fn();
  } catch (error) {
    return error.code;
  }
  return null;
};

const liveRfi = (f, { submit = true } = {}) => {
  const rfi = createRfi(f.store, f.contractor, {
    packageId: f.pkg.id, layerId: f.layers.EMBANKMENT.id, fromM: 0, toM: 5000, description: 'Embankment',
  });
  if (submit) submitRfi(f.store, f.contractor, rfi.id);
  return rfi;
};

const toApproved = (f, rfi) => {
  scheduleRfi(f.store, f.engineer, rfi.id);
  inspectRfi(f.store, f.engineer, rfi.id, { notes: 'ok' });
  return decideRfi(f.store, f.engineer, rfi.id, { decision: 'approved' });
};

test('a photo attaches to the owner’s RFI, is listed and audited', () => {
  const f = fixture();
  const rfi = liveRfi(f);

  const photo = addEvidence(f.store, f.contractor, rfi.id, {
    filename: 'C:\\sites\\gsb 01.JPG', mime: 'image/jpeg', data: JPEG,
  });

  assert.equal(photo.filename, 'gsb 01.JPG', 'the path is stripped, the name kept');
  assert.equal(photo.uploaded_by_name, 'Contractor One');
  assert.equal(photo.bytes, JPEG.length);
  assert.equal(listEvidence(f.store, rfi.id).length, 1);

  const audit = f.store.get("SELECT detail FROM audit_log WHERE action = 'evidence_added'");
  assert.match(audit.detail, /gsb 01\.JPG/);

  const file = evidenceFile(f.store, f.engineer, photo.id);
  assert.equal(file.mime, 'image/jpeg');
  assert.deepEqual(Buffer.from(file.data), JPEG);
});

test('the bytes must match the declared image type', () => {
  const f = fixture();
  const rfi = liveRfi(f);

  assert.equal(
    codeOf(() => addEvidence(f.store, f.contractor, rfi.id, {
      filename: 'fake.png', mime: 'image/png', data: Buffer.from('<html>not a photo</html>'),
    })),
    'EVIDENCE_TYPE',
  );
  assert.equal(
    codeOf(() => addEvidence(f.store, f.contractor, rfi.id, {
      filename: 'wrong.png', mime: 'image/png', data: JPEG,
    })),
    'EVIDENCE_TYPE',
    'a JPEG renamed to PNG is refused',
  );
  assert.equal(
    codeOf(() => addEvidence(f.store, f.contractor, rfi.id, {
      filename: 'doc.pdf', mime: 'application/pdf', data: PNG,
    })),
    'EVIDENCE_TYPE',
  );
});

test('oversized uploads stop at the limit, empty bodies too', () => {
  const f = fixture();
  const rfi = liveRfi(f);

  const huge = Buffer.alloc(MAX_EVIDENCE_BYTES + 1);
  PNG.copy(huge);
  assert.equal(
    codeOf(() => addEvidence(f.store, f.contractor, rfi.id, {
      filename: 'huge.png', mime: 'image/png', data: huge,
    })),
    'EVIDENCE_TOO_LARGE',
  );
  assert.equal(
    codeOf(() => addEvidence(f.store, f.contractor, rfi.id, {
      filename: 'empty.png', mime: 'image/png', data: Buffer.alloc(0),
    })),
    'EVIDENCE_EMPTY',
  );
  assert.equal(listEvidence(f.store, rfi.id).length, 0);
});

test('evidence locks once an approval exists, and only its audience can read it', () => {
  const f = fixture();
  const rfi = liveRfi(f);
  toApproved(f, rfi);

  assert.equal(
    codeOf(() => addEvidence(f.store, f.contractor, rfi.id, {
      filename: 'late.jpg', mime: 'image/jpeg', data: JPEG,
    })),
    'EVIDENCE_LOCKED',
  );
  assert.equal(
    codeOf(() => addEvidence(f.store, f.engineer, rfi.id, {
      filename: 'engineer.jpg', mime: 'image/jpeg', data: JPEG,
    })),
    'EVIDENCE_LOCKED',
    'engineers are held to the same rule',
  );

  // A rejected RFI is still work in progress, so it may carry new evidence.
  const rejected = createRfi(f.store, f.contractor, {
    packageId: f.pkg.id, layerId: f.layers.EMBANKMENT.id, fromM: 6000, toM: 9000, description: 'Embankment',
  });
  submitRfi(f.store, f.contractor, rejected.id);
  scheduleRfi(f.store, f.engineer, rejected.id);
  inspectRfi(f.store, f.engineer, rejected.id, { notes: 'low density' });
  decideRfi(f.store, f.engineer, rejected.id, { decision: 'rejected', reason: 'density 96.8% against 98%' });
  const photo = addEvidence(f.store, f.contractor, rejected.id, {
    filename: 'rework.jpg', mime: 'image/jpeg', data: JPEG,
  });

  assert.equal(
    codeOf(() => evidenceFile(f.store, f.other, photo.id)),
    'FORBIDDEN',
    'another contractor cannot read the photo',
  );
});

test('a photo is removable only while the RFI is a draft, and only by its uploader', () => {
  const f = fixture();
  const rfi = liveRfi(f, { submit: false });
  const photo = addEvidence(f.store, f.contractor, rfi.id, {
    filename: 'draft.jpg', mime: 'image/jpeg', data: JPEG,
  });

  assert.equal(
    codeOf(() => removeEvidence(f.store, f.other, photo.id)),
    'FORBIDDEN',
  );
  removeEvidence(f.store, f.contractor, photo.id);
  assert.equal(listEvidence(f.store, rfi.id).length, 0);
  assert.ok(f.store.get("SELECT 1 AS ok FROM audit_log WHERE action = 'evidence_removed'"));

  const again = addEvidence(f.store, f.contractor, rfi.id, {
    filename: 'submitted.jpg', mime: 'image/jpeg', data: JPEG,
  });
  submitRfi(f.store, f.contractor, rfi.id);
  assert.equal(
    codeOf(() => removeEvidence(f.store, f.contractor, again.id)),
    'EVIDENCE_LOCKED',
    'submitted evidence stays on the record',
  );
});
