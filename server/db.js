import { DatabaseSync } from 'node:sqlite';
import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

export const DEFAULT_DB_PATH = process.env.DB_PATH ?? path.resolve('data/roadwatch.db');

const SCHEMA = `
CREATE TABLE IF NOT EXISTS users (
  id            TEXT PRIMARY KEY,
  name          TEXT NOT NULL,
  email         TEXT NOT NULL UNIQUE,
  role          TEXT NOT NULL CHECK (role IN ('contractor','engineer','manager','admin')),
  org           TEXT,
  password_salt TEXT NOT NULL,
  password_hash TEXT NOT NULL,
  active        INTEGER NOT NULL DEFAULT 1,
  created_at    TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS sessions (
  token      TEXT PRIMARY KEY,
  user_id    TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at TEXT NOT NULL,
  expires_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS packages (
  id      TEXT PRIMARY KEY,
  code    TEXT NOT NULL UNIQUE,
  name    TEXT NOT NULL,
  start_m INTEGER NOT NULL,
  end_m   INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS layers (
  id    TEXT PRIMARY KEY,
  code  TEXT NOT NULL UNIQUE,
  name  TEXT NOT NULL,
  seq   INTEGER NOT NULL UNIQUE,
  color TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS user_packages (
  user_id    TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  package_id TEXT NOT NULL REFERENCES packages(id) ON DELETE CASCADE,
  PRIMARY KEY (user_id, package_id)
);

CREATE TABLE IF NOT EXISTS rfis (
  id               TEXT PRIMARY KEY,
  code             TEXT NOT NULL UNIQUE,
  package_id       TEXT NOT NULL REFERENCES packages(id),
  layer_id         TEXT NOT NULL REFERENCES layers(id),
  contractor_id    TEXT NOT NULL REFERENCES users(id),
  engineer_id      TEXT REFERENCES users(id),
  from_m           INTEGER NOT NULL,
  to_m             INTEGER NOT NULL,
  description      TEXT NOT NULL DEFAULT '',
  status           TEXT NOT NULL,
  revision_no      INTEGER NOT NULL DEFAULT 1,
  root_id          TEXT NOT NULL,
  parent_id        TEXT REFERENCES rfis(id),
  submitted_at     TEXT,
  scheduled_at     TEXT,
  inspected_at     TEXT,
  decided_at       TEXT,
  rejection_reason TEXT,
  inspection_notes TEXT,
  at_risk          INTEGER NOT NULL DEFAULT 0,
  at_risk_reason   TEXT,
  created_at       TEXT NOT NULL,
  updated_at       TEXT NOT NULL,
  version          INTEGER NOT NULL DEFAULT 1
);
CREATE INDEX IF NOT EXISTS rfis_pkg_layer ON rfis(package_id, layer_id, status);
CREATE INDEX IF NOT EXISTS rfis_contractor ON rfis(contractor_id);

CREATE TABLE IF NOT EXISTS rfi_segments (
  id             TEXT PRIMARY KEY,
  rfi_id         TEXT NOT NULL REFERENCES rfis(id) ON DELETE CASCADE,
  seq_index      INTEGER NOT NULL,
  from_m         INTEGER NOT NULL,
  to_m           INTEGER NOT NULL,
  status         TEXT NOT NULL CHECK (status IN ('pending','approved','rejected','revoked')),
  decided_at     TEXT,
  engineer_id    TEXT,
  reason         TEXT,
  revoked_at     TEXT,
  revoked_reason TEXT
);
CREATE INDEX IF NOT EXISTS segments_rfi ON rfi_segments(rfi_id);
CREATE INDEX IF NOT EXISTS segments_range ON rfi_segments(from_m, to_m);

-- Site photographs attached to an RFI. Bytes live in the row so a clone or a
-- backup is one file, and there are no orphaned uploads to clean up.
CREATE TABLE IF NOT EXISTS rfi_evidence (
  id          TEXT PRIMARY KEY,
  rfi_id      TEXT NOT NULL REFERENCES rfis(id) ON DELETE CASCADE,
  filename    TEXT NOT NULL,
  mime        TEXT NOT NULL CHECK (mime IN ('image/jpeg','image/png','image/webp')),
  bytes       INTEGER NOT NULL,
  data        BLOB NOT NULL,
  uploaded_by TEXT NOT NULL REFERENCES users(id),
  created_at  TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS evidence_rfi ON rfi_evidence(rfi_id);

CREATE TABLE IF NOT EXISTS plan_entries (
  id         TEXT PRIMARY KEY,
  package_id TEXT NOT NULL REFERENCES packages(id) ON DELETE CASCADE,
  layer_id   TEXT NOT NULL REFERENCES layers(id),
  month      TEXT NOT NULL,
  km         REAL NOT NULL,
  created_at TEXT NOT NULL,
  UNIQUE (package_id, layer_id, month)
);

CREATE TABLE IF NOT EXISTS audit_log (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  at         TEXT NOT NULL,
  actor_id   TEXT,
  actor_name TEXT,
  actor_role TEXT,
  entity     TEXT NOT NULL,
  entity_id  TEXT NOT NULL,
  action     TEXT NOT NULL,
  field      TEXT,
  old_value  TEXT,
  new_value  TEXT,
  detail     TEXT
);
CREATE INDEX IF NOT EXISTS audit_entity ON audit_log(entity, entity_id);

-- The audit trail is append-only. Enforced by the database itself, so no code
-- path, script or manual query can rewrite history.
CREATE TRIGGER IF NOT EXISTS audit_log_no_update
BEFORE UPDATE ON audit_log
BEGIN
  SELECT RAISE(ABORT, 'audit_log is append-only: updates are not allowed');
END;

CREATE TRIGGER IF NOT EXISTS audit_log_no_delete
BEFORE DELETE ON audit_log
BEGIN
  SELECT RAISE(ABORT, 'audit_log is append-only: deletes are not allowed');
END;
`;

/** Bumped whenever SCHEMA changes, and stamped into the file with PRAGMA user_version. */
export const SCHEMA_VERSION = 1;

/** Open (and migrate) the database. Pass ':memory:' for tests. */
export function openDb(file = DEFAULT_DB_PATH) {
  if (file !== ':memory:') fs.mkdirSync(path.dirname(file), { recursive: true });
  const db = new DatabaseSync(file);
  // WAL + NORMAL: one writer, many readers, and no fsync per commit. SQLite still
  // survives a crash; only the last transaction could be lost, which the audit
  // trail makes visible rather than silent.
  db.exec('PRAGMA journal_mode = WAL;');
  db.exec('PRAGMA synchronous = NORMAL;');
  db.exec('PRAGMA foreign_keys = ON;');
  db.exec('PRAGMA busy_timeout = 5000;');
  db.exec('PRAGMA cache_size = -16000;');
  db.exec(SCHEMA);
  db.exec(`PRAGMA user_version = ${SCHEMA_VERSION};`);
  return db;
}

/**
 * Readiness check: can this connection answer a query right now? Deliberately
 * cheap - it runs on every container probe and must never hold a write lock.
 */
export function pingDb(db) {
  const started = process.hrtime.bigint();
  try {
    const { n } = db.prepare('SELECT COUNT(*) AS n FROM layers').get();
    return {
      ok: true,
      schemaVersion: db.prepare('PRAGMA user_version').get()?.user_version ?? 0,
      layers: n,
      ms: Number((Number(process.hrtime.bigint() - started) / 1e6).toFixed(1)),
    };
  } catch (error) {
    return { ok: false, error: error?.message ?? 'database unavailable' };
  }
}

/** Drop every table and re-apply the schema (used by `npm run seed`). */
const TABLES_IN_DROP_ORDER = [
  'rfi_evidence', 'rfi_segments', 'plan_entries', 'audit_log', 'rfis', 'user_packages', 'sessions', 'layers', 'packages', 'users',
];

export function resetSchema(store) {
  store.exec('PRAGMA foreign_keys = OFF;');
  for (const table of TABLES_IN_DROP_ORDER) store.exec(`DROP TABLE IF EXISTS ${table};`);
  store.exec(SCHEMA);
  store.exec('PRAGMA foreign_keys = ON;');
}

/**
 * Thin query layer with a prepared-statement cache and an immediate
 * transaction helper. BEGIN IMMEDIATE makes the write lock explicit, which is
 * what stops two engineers deciding the same RFI at the same time.
 */
export function makeStore(db) {
  const cache = new Map();
  const prepare = (sql) => {
    let stmt = cache.get(sql);
    if (!stmt) {
      stmt = db.prepare(sql);
      cache.set(sql, stmt);
    }
    return stmt;
  };
  return {
    raw: db,
    all: (sql, ...params) => prepare(sql).all(...params),
    get: (sql, ...params) => prepare(sql).get(...params),
    run: (sql, ...params) => prepare(sql).run(...params),
    exec: (sql) => db.exec(sql),
    tx(fn) {
      db.exec('BEGIN IMMEDIATE');
      try {
        const result = fn();
        db.exec('COMMIT');
        return result;
      } catch (error) {
        try { db.exec('ROLLBACK'); } catch { /* already rolled back */ }
        throw error;
      }
    },
    close: () => db.close(),
  };
}

export const newId = () => randomUUID();
export const nowIso = () => new Date().toISOString();

/** Append one immutable audit row. */
export function recordAudit(store, entry) {
  store.run(
    `INSERT INTO audit_log (at, actor_id, actor_name, actor_role, entity, entity_id, action, field, old_value, new_value, detail)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    entry.at ?? nowIso(),
    entry.actor?.id ?? null,
    entry.actor?.name ?? 'system',
    entry.actor?.role ?? 'system',
    entry.entity,
    String(entry.entityId),
    entry.action,
    entry.field ?? null,
    entry.oldValue === undefined ? null : entry.oldValue,
    entry.newValue === undefined ? null : entry.newValue,
    entry.detail ?? null,
  );
}
