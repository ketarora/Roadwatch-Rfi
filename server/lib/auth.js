import { randomBytes, scryptSync, timingSafeEqual } from 'node:crypto';
import { newId, nowIso } from '../db.js';
import { HttpError } from './domain.js';

const KEYLEN = 64;
const SESSION_DAYS = 7;

export function hashPassword(password, salt = randomBytes(16).toString('hex')) {
  return { salt, hash: scryptSync(password, salt, KEYLEN).toString('hex') };
}

export function verifyPassword(password, salt, expectedHex) {
  const actual = scryptSync(password, salt, KEYLEN);
  const expected = Buffer.from(expectedHex, 'hex');
  if (actual.length !== expected.length) return false;
  return timingSafeEqual(actual, expected);
}

export function authenticate(store, email, password) {
  const user = store.get(
    'SELECT * FROM users WHERE email = ? AND active = 1',
    String(email ?? '').trim().toLowerCase(),
  );
  if (!user || !verifyPassword(String(password ?? ''), user.password_salt, user.password_hash)) {
    throw new HttpError(401, 'BAD_CREDENTIALS', 'Email or password is incorrect');
  }
  return user;
}

export function createSession(store, userId) {
  const token = randomBytes(32).toString('hex');
  const created = new Date();
  const expires = new Date(created.getTime() + SESSION_DAYS * 864e5);
  store.run(
    'INSERT INTO sessions (token, user_id, created_at, expires_at) VALUES (?, ?, ?, ?)',
    token, userId, created.toISOString(), expires.toISOString(),
  );
  return { token, expiresAt: expires.toISOString() };
}

export function destroySession(store, token) {
  if (token) store.run('DELETE FROM sessions WHERE token = ?', token);
}

export function userForToken(store, token) {
  if (!token) return null;
  return store.get(
    `SELECT u.* FROM sessions s JOIN users u ON u.id = s.user_id
     WHERE s.token = ? AND s.expires_at > ? AND u.active = 1`,
    token, nowIso(),
  ) ?? null;
}

export function parseCookies(header = '') {
  const out = {};
  for (const part of header.split(';')) {
    const index = part.indexOf('=');
    if (index < 0) continue;
    const key = part.slice(0, index).trim();
    if (key) out[key] = decodeURIComponent(part.slice(index + 1).trim());
  }
  return out;
}

export function publicUser(user, packages = []) {
  if (!user) return null;
  return { id: user.id, name: user.name, email: user.email, role: user.role, org: user.org, packages };
}

const failures = new Map();
export function isLockedOut(key) {
  const entry = failures.get(key);
  return Boolean(entry && entry.until > Date.now());
}
export function noteFailure(key) {
  const entry = failures.get(key) ?? { count: 0, until: 0 };
  entry.count += 1;
  if (entry.count >= 6) {
    entry.until = Date.now() + 30_000;
    entry.count = 0;
  }
  failures.set(key, entry);
}
export function clearFailures(key) {
  failures.delete(key);
}

export function makeUser(store, { name, email, role, org, password }) {
  const { salt, hash } = hashPassword(password);
  const id = newId();
  store.run(
    `INSERT INTO users (id, name, email, role, org, password_salt, password_hash, active, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, 1, ?)`,
    id, name, email.toLowerCase(), role, org ?? null, salt, hash, nowIso(),
  );
  return id;
}
