import { makeStore, newId, openDb } from '../server/db.js';
import { hashPassword } from '../server/lib/auth.js';
import { inspectRfi, scheduleRfi, submitRfi } from '../server/lib/domain.js';

const LAYERS = ['EMBANKMENT', 'SUBGRADE', 'GSB', 'WMM', 'DBM', 'BC'];

const addUser = (store, name, role, org = 'Test Org') => {
  const id = newId();
  const { salt, hash } = hashPassword('test1234');
  store.run(
    `INSERT INTO users (id, name, email, role, org, password_salt, password_hash, active, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, 1, ?)`,
    id, name, `${name.toLowerCase().replace(/\s+/g, '.')}@test.example`, role, org, salt, hash,
    new Date().toISOString(),
  );
  return { id, name, role, org };
};

/** A tiny in-memory project: one package, six layers, four people. */
export function fixture() {
  const store = makeStore(openDb(':memory:'));
  const pkg = { id: newId(), code: 'PKG-1', name: 'Test package', start_m: 0, end_m: 20000 };
  store.run('INSERT INTO packages (id, code, name, start_m, end_m) VALUES (?, ?, ?, ?, ?)',
    pkg.id, pkg.code, pkg.name, pkg.start_m, pkg.end_m);

  const layers = {};
  LAYERS.forEach((code, index) => {
    const id = newId();
    store.run('INSERT INTO layers (id, code, name, seq, color) VALUES (?, ?, ?, ?, ?)',
      id, code, code, index + 1, '#888888');
    layers[code] = { id, code, name: code, seq: index + 1 };
  });

  const engineer = addUser(store, 'Engineer One', 'engineer');
  const engineer2 = addUser(store, 'Engineer Two', 'engineer');
  const contractor = addUser(store, 'Contractor One', 'contractor', 'Bharat Infra');
  const other = addUser(store, 'Contractor Two', 'contractor', 'Sai Constructions');
  const manager = addUser(store, 'Manager One', 'manager');
  for (const user of [engineer, engineer2, contractor, other]) {
    store.run('INSERT INTO user_packages (user_id, package_id) VALUES (?, ?)', user.id, pkg.id);
  }

  return { store, pkg, layers, engineer, engineer2, contractor, other, manager };
}

/** Drive an RFI from draft to inspected so a test can decide it. */
export function toInspected(store, engineer, contractor, rfiId) {
  submitRfi(store, contractor, rfiId);
  scheduleRfi(store, engineer, rfiId);
  inspectRfi(store, engineer, rfiId, { notes: 'Inspected on site' });
}

export function errorCode(fn) {
  try {
    fn();
  } catch (error) {
    return error.code;
  }
  return null;
}
