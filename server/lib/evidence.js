/**
 * Site evidence — photographs attached to an RFI.
 *
 * The rules here are deliberately narrow, because a photo is a claim about
 * work that was done:
 *
 *  1. You may only add evidence to an RFI you can already see.
 *  2. Evidence locks once an approval exists. If the work is approved and a
 *     photo later contradicts it, the answer is a revocation, not a quiet
 *     upload — otherwise the record could be edited after the fact.
 *  3. The file must actually be the image it claims to be: the MIME type is
 *     checked against the first bytes, not trusted from the header.
 *  4. Every add and every remove is audited. Removals are only possible while
 *     the RFI is still a draft, and only by the person who added the photo.
 */
import { newId, nowIso, recordAudit } from '../db.js';
import { HttpError, canSeeRfi, getRfi } from './domain.js';

export const MAX_EVIDENCE_BYTES = 2.5 * 1024 * 1024;
export const MAX_EVIDENCE_PER_RFI = 8;

const LOCKED_STATUSES = ['approved', 'partly_approved', 'revoked'];

const MIME_EXTENSION = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp' };

const SIGNATURES = {
  'image/jpeg': (bytes) => bytes.length > 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff,
  'image/png': (bytes) =>
    bytes.length > 8 && bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47,
  'image/webp': (bytes) =>
    bytes.length > 12
    && Buffer.from(bytes.subarray(0, 4)).toString('ascii') === 'RIFF'
    && Buffer.from(bytes.subarray(8, 12)).toString('ascii') === 'WEBP',
};

/** A filename that is safe to store, display and put in a header. */
export function cleanFilename(name, mime) {
  const extension = MIME_EXTENSION[mime] ?? 'jpg';
  const base = String(name ?? '')
    .split(/[\\/]/)
    .pop()
    .replace(/[^\w.\- ]+/g, '')
    .trim()
    .slice(0, 110);
  if (!base) return `site-photo.${extension}`;
  return /\.(jpe?g|png|webp)$/i.test(base) ? base : `${base}.${extension}`;
}

const META_COLUMNS = `e.id, e.rfi_id, e.filename, e.mime, e.bytes, e.created_at,
                      e.uploaded_by, u.name AS uploaded_by_name`;

export const listEvidence = (store, rfiId) => store.all(
  `SELECT ${META_COLUMNS} FROM rfi_evidence e JOIN users u ON u.id = e.uploaded_by
   WHERE e.rfi_id = ? ORDER BY e.created_at, e.filename`,
  rfiId,
);

function assertVisible(store, user, rfi) {
  if (!canSeeRfi(store, user, rfi)) throw new HttpError(403, 'FORBIDDEN', 'You cannot see this RFI');
}

/** Throws unless this user may attach a photo to this RFI right now. */
export function assertCanAttach(store, user, rfi) {
  assertVisible(store, user, rfi);
  if (LOCKED_STATUSES.includes(rfi.status)) {
    throw new HttpError(
      409,
      'EVIDENCE_LOCKED',
      'Evidence is locked once an approval is recorded. Revoke the approval or raise a revision instead.',
    );
  }
  const count = Number(store.get('SELECT COUNT(*) AS n FROM rfi_evidence WHERE rfi_id = ?', rfi.id).n);
  if (count >= MAX_EVIDENCE_PER_RFI) {
    throw new HttpError(409, 'EVIDENCE_LIMIT', `An RFI can carry up to ${MAX_EVIDENCE_PER_RFI} photos`);
  }
}

export function addEvidence(store, user, rfiId, { filename, mime, data }) {
  const rfi = getRfi(store, rfiId);
  assertCanAttach(store, user, rfi);

  const bytes = data?.length ?? 0;
  if (!bytes) throw new HttpError(400, 'EVIDENCE_EMPTY', 'The photo did not arrive. Try again.');
  if (bytes > MAX_EVIDENCE_BYTES) {
    throw new HttpError(413, 'EVIDENCE_TOO_LARGE', 'Site photos must be 2.5 MB or smaller');
  }
  const type = String(mime ?? '').toLowerCase();
  if (!SIGNATURES[type]) {
    throw new HttpError(415, 'EVIDENCE_TYPE', 'Only JPEG, PNG or WebP photos are accepted');
  }
  if (!SIGNATURES[type](data)) {
    throw new HttpError(415, 'EVIDENCE_TYPE', `That file is not a readable ${type.replace('image/', '').toUpperCase()} image`);
  }

  const safeName = cleanFilename(filename, type);
  const id = newId();
  const at = nowIso();
  store.tx(() => {
    store.run(
      `INSERT INTO rfi_evidence (id, rfi_id, filename, mime, bytes, data, uploaded_by, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      id, rfi.id, safeName, type, bytes, data, user.id, at,
    );
    recordAudit(store, {
      at, actor: user, entity: 'rfi', entityId: rfi.id, action: 'evidence_added',
      detail: `${safeName} · ${Math.max(1, Math.round(bytes / 1024))} KB`,
    });
  });

  return store.get(
    `SELECT ${META_COLUMNS} FROM rfi_evidence e JOIN users u ON u.id = e.uploaded_by WHERE e.id = ?`,
    id,
  );
}

export function removeEvidence(store, user, evidenceId) {
  const row = store.get(
    `SELECT e.*, r.status, r.package_id, r.contractor_id
     FROM rfi_evidence e JOIN rfis r ON r.id = e.rfi_id WHERE e.id = ?`,
    evidenceId,
  );
  if (!row) throw new HttpError(404, 'EVIDENCE_NOT_FOUND', 'Photo not found');

  assertVisible(store, user, row);
  if (row.uploaded_by !== user.id && user.role !== 'admin') {
    throw new HttpError(403, 'FORBIDDEN', 'Only the person who added a photo can remove it');
  }
  if (row.status !== 'draft') {
    throw new HttpError(409, 'EVIDENCE_LOCKED', 'Photos stay on the record once an RFI is submitted');
  }

  store.tx(() => {
    store.run('DELETE FROM rfi_evidence WHERE id = ?', row.id);
    recordAudit(store, {
      at: nowIso(), actor: user, entity: 'rfi', entityId: row.rfi_id,
      action: 'evidence_removed', detail: row.filename,
    });
  });
}

/** The bytes plus their metadata, for a user who may see the parent RFI. */
export function evidenceFile(store, user, evidenceId) {
  const row = store.get(
    `SELECT e.*, r.package_id, r.contractor_id
     FROM rfi_evidence e JOIN rfis r ON r.id = e.rfi_id WHERE e.id = ?`,
    evidenceId,
  );
  if (!row) throw new HttpError(404, 'EVIDENCE_NOT_FOUND', 'Photo not found');
  assertVisible(store, user, row);
  return row;
}
