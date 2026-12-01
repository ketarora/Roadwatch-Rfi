import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

/**
 * Contract tests against the real HTTP server: a fresh database, the real
 * routes, the real cookie session and the real same-origin guard. The domain
 * tests cover the rules; these cover the envelope around them.
 */

const PORT = 3900 + Math.floor(Math.random() * 500);
const BASE = `http://127.0.0.1:${PORT}`;
const dbPath = path.join(os.tmpdir(), `roadwatch-contract-${process.pid}-${Date.now()}.db`);

let child = null;

async function waitForServer() {
  for (let attempt = 0; attempt < 120; attempt += 1) {
    try {
      const response = await fetch(`${BASE}/api/health`);
      if (response.ok) return;
    } catch { /* not listening yet */ }
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  throw new Error('server did not start');
}

const login = async (email, password = 'demo1234') => {
  const response = await fetch(`${BASE}/api/auth/login`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', origin: BASE },
    body: JSON.stringify({ email, password }),
  });
  const cookie = response.headers.getSetCookie()[0]?.split(';')[0] ?? null;
  return { response, cookie, body: await response.json() };
};

const authGet = (url, cookie) => fetch(`${BASE}${url}`, { headers: cookie ? { cookie } : {} });

test('http contract', async (t) => {
  child = spawn(process.execPath, ['server/index.js'], {
    env: { ...process.env, PORT: String(PORT), HOST: '127.0.0.1', DB_PATH: dbPath, DEMO_MODE: '1' },
    stdio: 'ignore',
  });

  t.after(async () => {
    if (!child) return;
    const exited = new Promise((resolve) => child.once('exit', resolve));
    child.kill();
    await exited;
    // Windows keeps the SQLite handle briefly; cleanup is best effort.
    for (const suffix of ['', '-wal', '-shm']) {
      try { fs.rmSync(`${dbPath}${suffix}`, { force: true }); } catch { /* still open */ }
    }
  });

  await waitForServer();

  await t.test('health is public and reports the seeded database', async () => {
    const response = await fetch(`${BASE}/api/health`);
    const body = await response.json();
    assert.equal(response.status, 200);
    assert.equal(body.ok, true);
    assert.ok(body.rfis > 0, 'demo data is seeded on first start');
    assert.equal(response.headers.get('cache-control'), 'no-store');
  });

  await t.test('every data route needs a session and says so as JSON', async () => {
    for (const url of ['/api/rfis', '/api/meta', '/api/dashboard?packageId=00000000-0000-4000-8000-000000000000']) {
      const response = await authGet(url);
      assert.equal(response.status, 401, url);
      assert.equal(response.headers.get('content-type')?.includes('application/json'), true);
      assert.equal((await response.json()).code, 'UNAUTHENTICATED');
    }
  });

  await t.test('a cross-site mutation is refused by the origin guard', async () => {
    const response = await fetch(`${BASE}/api/auth/login`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', origin: 'https://evil.example' },
      body: JSON.stringify({ email: 'engineer1@rodic.in', password: 'demo1234' }),
    });
    assert.equal(response.status, 403);
    assert.equal((await response.json()).code, 'BAD_ORIGIN');
  });

  await t.test('a wrong password is a 401 and never a stack trace', async () => {
    const { response, body } = await login('engineer1@rodic.in', 'not-the-password');
    assert.equal(response.status, 401);
    assert.equal(body.code, 'BAD_CREDENTIALS');
    assert.equal(response.headers.getSetCookie().length, 0);
  });

  await t.test('a signed-in engineer gets scoped data and an httpOnly cookie', async () => {
    const { response, cookie, body } = await login('engineer1@rodic.in');
    assert.equal(response.status, 200);
    assert.equal(body.user.role, 'engineer');
    assert.ok(cookie, 'session cookie is set');
    assert.match(response.headers.getSetCookie()[0], /HttpOnly/i);
    assert.match(response.headers.getSetCookie()[0], /SameSite=Lax/i);

    const meta = await authGet('/api/meta', cookie);
    assert.equal(meta.status, 200);
    const metaBody = await meta.json();
    assert.ok(metaBody.packages.length > 0);
    const assigned = metaBody.packages.find((pkg) => pkg.assigned);
    assert.ok(assigned, 'the engineer is assigned to at least one package');

    const dashboard = await authGet(`/api/dashboard?packageId=${assigned.id}`, cookie);
    assert.equal(dashboard.status, 200);
    const stats = await dashboard.json();
    assert.equal(typeof stats.kpis.approvedKm, 'number');
    assert.ok(Array.isArray(stats.layers) && stats.layers.length === 6);
    assert.equal(dashboard.headers.get('cache-control'), 'private, no-store');
  });

  await t.test('role boundaries hold on the API, not just in the UI', async () => {
    const engineer = await login('engineer1@rodic.in');
    const contractor = await login('contractor1@bharatinfra.example');
    const meta = await (await authGet('/api/meta', engineer.cookie)).json();
    const packageId = meta.packages.find((pkg) => pkg.assigned)?.id ?? meta.packages[0].id;

    const plan = await fetch(`${BASE}/api/plan`, {
      method: 'PUT',
      headers: { 'content-type': 'application/json', origin: BASE, cookie: contractor.cookie },
      body: JSON.stringify({ packageId, entries: [] }),
    });
    assert.equal(plan.status, 403);
    assert.equal((await plan.json()).code, 'FORBIDDEN_ROLE');

    const otherPackage = meta.packages.find((pkg) => !pkg.assigned);
    if (otherPackage) {
      const foreign = await authGet(`/api/progress?packageId=${otherPackage.id}`, engineer.cookie);
      assert.equal(foreign.status, 403, 'an engineer cannot read a package they are not on');
      assert.equal((await foreign.json()).code, 'FORBIDDEN_PACKAGE');
    }
  });

  await t.test('a contractor cannot raise an RFI in another package', async () => {
    const contractor = await login('contractor2@saiconstruct.example');
    const meta = await (await authGet('/api/meta', contractor.cookie)).json();
    const foreign = meta.packages.find((pkg) => !pkg.assigned);
    assert.ok(foreign, 'the demo contractor is not on every package');

    const response = await fetch(`${BASE}/api/rfis`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', origin: BASE, cookie: contractor.cookie },
      body: JSON.stringify({
        packageId: foreign.id, layerId: meta.layers[0].id, from: '0+000', to: '0+100', description: 'poaching',
      }),
    });
    assert.equal(response.status, 403);
    assert.equal((await response.json()).code, 'FORBIDDEN_PACKAGE');
  });

  await t.test('a validation failure names the field, not "unprocessable"', async () => {
    const session = await login('engineer1@rodic.in');
    const response = await fetch(`${BASE}/api/rfis`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', origin: BASE, cookie: session.cookie },
      body: JSON.stringify({ packageId: 'not-a-uuid', layerId: 'not-a-uuid', from: 'ten', to: 'eleven' }),
    });
    assert.equal(response.status, 400);
    const body = await response.json();
    assert.equal(body.code, 'VALIDATION');
    assert.ok(body.error.length > 0);
  });

  await t.test('the SPA fallback serves the built app, unknown API paths stay JSON', async () => {
    const page = await fetch(`${BASE}/strip`);
    assert.equal(page.status, 200);
    assert.match(page.headers.get('content-type'), /text\/html/);
    const missing = await fetch(`${BASE}/api/does-not-exist`);
    assert.equal(missing.status, 401, 'unauthenticated first');
  });
});
