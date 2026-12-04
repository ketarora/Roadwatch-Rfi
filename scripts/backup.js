import { DatabaseSync } from 'node:sqlite';
import fs from 'node:fs';
import path from 'node:path';
import { loadConfig } from '../server/config.js';

/**
 * Online backup: `VACUUM INTO` writes a consistent snapshot of the database even
 * while the server is running (WAL mode keeps readers safe). The database is one
 * file by design, so a backup is one file too - no dump/restore dance.
 *
 *   npm run backup                 -> data/backups/roadwatch-<stamp>.db
 *   BACKUP_DIR=D:/backups npm run backup
 *   BACKUP_KEEP=30 npm run backup
 */

const source = loadConfig().dbPath;
if (!fs.existsSync(source)) {
  console.error(`[backup] no database at ${source} - start the server once to create it`);
  process.exit(1);
}

const dir = path.resolve(process.env.BACKUP_DIR ?? 'data/backups');
const keep = Number(process.env.BACKUP_KEEP ?? 14);
fs.mkdirSync(dir, { recursive: true });

const stamp = new Date().toISOString().replace(/[:.]/g, '-');
const target = path.join(dir, `roadwatch-${stamp}.db`);

const db = new DatabaseSync(source);
try {
  db.exec(`VACUUM INTO '${target.replace(/'/g, "''")}'`);
} finally {
  db.close();
}

const bytes = fs.statSync(target).size;
console.log(`[backup] wrote ${target} (${(bytes / 1024).toFixed(0)} KB)`);

if (Number.isFinite(keep) && keep > 0) {
  const snapshots = fs.readdirSync(dir)
    .filter((name) => /^roadwatch-.*\.db$/.test(name))
    .sort()
    .reverse();
  for (const stale of snapshots.slice(keep)) {
    fs.rmSync(path.join(dir, stale), { force: true });
    console.log(`[backup] pruned ${stale}`);
  }
}
