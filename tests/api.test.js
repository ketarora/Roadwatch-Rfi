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
    // A server that never booted (missing dependencies, port taken) has already
    // exited; waiting for a second 'exit' event would hang the whole run.
    if (child.exitCode !== null || child.signalCode !== null) return;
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

  await t.test('a contractor uploads a site photo and only its audience can fetch it', async () => {
    const contractor = await login('contractor1@bharatinfra.example');
    const list = await (await authGet('/api/rfis', contractor.cookie)).json();
    const target = list.rfis.find((rfi) => ['draft', 'submitted'].includes(rfi.status));
    assert.ok(target, 'the demo contractor has a live RFI to photograph');

    const png = Buffer.from('89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c489', 'hex');
    const upload = await fetch(`${BASE}/api/rfis/${target.id}/evidence`, {
      method: 'POST',
      headers: {
        'content-type': 'image/png',
        'x-filename': encodeURIComponent('gsb-check.png'),
        origin: BASE,
        cookie: contractor.cookie,
      },
      body: png,
    });
    assert.equal(upload.status, 201);
    const uploaded = await upload.json();
    assert.equal(uploaded.evidence.mime, 'image/png');
    assert.ok(uploaded.rfi.evidence.some((photo) => photo.id === uploaded.evidence.id));

    const photo = await authGet(`/api/evidence/${uploaded.evidence.id}`, contractor.cookie);
    assert.equal(photo.status, 200);
    assert.equal(photo.headers.get('content-type'), 'image/png');
    assert.match(photo.headers.get('cache-control'), /private/);
    assert.equal((await photo.arrayBuffer()).byteLength, png.length);

    assert.equal((await fetch(`${BASE}/api/evidence/${uploaded.evidence.id}`)).status, 401);

    const outsider = await login('engineer2@rodic.in');
    const foreign = await authGet(`/api/evidence/${uploaded.evidence.id}`, outsider.cookie);
    assert.equal(foreign.status, 403, 'an engineer on another package cannot open the photo');
    assert.equal((await foreign.json()).code, 'FORBIDDEN');
  });

  await t.test('an upload that is not really an image is refused, not stored', async () => {
    const contractor = await login('contractor1@bharatinfra.example');
    const list = await (await authGet('/api/rfis', contractor.cookie)).json();
    const target = list.rfis.find((rfi) => ['draft', 'submitted'].includes(rfi.status));

    const response = await fetch(`${BASE}/api/rfis/${target.id}/evidence`, {
      method: 'POST',
      headers: { 'content-type': 'image/png', 'x-filename': 'fake.png', origin: BASE, cookie: contractor.cookie },
      body: Buffer.from('<html>definitely not a photo</html>'),
    });
    assert.equal(response.status, 415);
    assert.equal((await response.json()).code, 'EVIDENCE_TYPE');
  });

  await t.test('the SPA fallback serves the built app, unknown API paths stay JSON', async () => {
    // web/dist is gitignored, so `npm test` alone (no build) has to stay green:
    // without index.html the deep link is a JSON 404 instead of a blank page.
    const built = fs.existsSync(path.join(process.cwd(), 'web', 'dist', 'index.html'));
    const page = await fetch(`${BASE}/strip`);
    assert.equal(page.status, built ? 200 : 404);
    assert.match(page.headers.get('content-type'), built ? /text\/html/ : /application\/json/);
    const missing = await fetch(`${BASE}/api/does-not-exist`);
    assert.equal(missing.status, 401, 'unauthenticated first');
  });

  await t.test('stretch: asOf time-travel, weekly PDF and CSV export all serve real data', async () => {
    const pm = await login('pm@rodic.in');
    const meta = await (await authGet('/api/meta', pm.cookie)).json();
    const pkg1 = meta.packages.find((p) => p.code === 'PKG-1');

    // Today DBM has 2.500 km (0+500-1+000 revoked today); 20 days ago it had 3.000 km.
    const todayProg = await (await authGet(`/api/progress?packageId=${pkg1.id}`, pm.cookie)).json();
    assert.equal(todayProg.layers.find((l) => l.layer.code === 'DBM').approvedKm, 2.5);

    const past20 = new Date(Date.now() - 20 * 864e5).toISOString().slice(0, 10);
    const pastProg = await (await authGet(`/api/progress?packageId=${pkg1.id}&asOf=${past20}`, pm.cookie)).json();
    assert.equal(pastProg.layers.find((l) => l.layer.code === 'DBM').approvedKm, 3);

    const pdfRes = await authGet(`/api/reports/weekly.pdf?packageId=${pkg1.id}`, pm.cookie);
    assert.equal(pdfRes.status, 200);
    assert.equal(pdfRes.headers.get('content-type'), 'application/pdf');
    const pdfBytes = Buffer.from(await pdfRes.arrayBuffer());
    assert.match(pdfBytes.subarray(0, 8).toString('latin1'), /^%PDF-1\.4/);

    const csvRes = await authGet(`/api/rfis/export.csv?packageId=${pkg1.id}`, pm.cookie);
    assert.equal(csvRes.status, 200);
    assert.match(csvRes.headers.get('content-type'), /text\/csv/);
    const csvText = await csvRes.text();
    assert.match(csvText, /PKG-1\/GSB\/0001/);
  });

  await t.test('two engineers deciding the same RFI simultaneously: exactly one wins', async () => {
    const admin = await login('admin@rodic.in');
    const eng1 = await login('engineer1@rodic.in');
    const con1 = await login('contractor1@bharatinfra.example');
    const meta = await (await authGet('/api/meta', admin.cookie)).json();
    const pkg1 = meta.packages.find((p) => p.code === 'PKG-1');

    // Provision a second engineer on PKG-1 for a genuine two-browser race.
    const createEng = await fetch(`${BASE}/api/admin/users`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', origin: BASE, cookie: admin.cookie },
      body: JSON.stringify({
        name: 'Race Engineer', email: 'race.eng@rodic.in', role: 'engineer',
        org: 'Rodic Consultants', password: 'password123', packageIds: [pkg1.id],
      }),
    });
    assert.equal(createEng.status, 201);
    const eng2 = await login('race.eng@rodic.in', 'password123');

    // Raise, submit, schedule & inspect an Embankment RFI on 13+000-13+500.
    const created = await (await fetch(`${BASE}/api/rfis`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', origin: BASE, cookie: con1.cookie },
      body: JSON.stringify({ packageId: pkg1.id, layerId: meta.layers[0].id, from: '13+000', to: '13+500', description: 'Race test' }),
    })).json();
    const rfiId = created.rfi.id;
    await fetch(`${BASE}/api/rfis/${rfiId}/submit`, { method: 'POST', headers: { origin: BASE, cookie: con1.cookie } });
    await fetch(`${BASE}/api/rfis/${rfiId}/schedule`, { method: 'POST', headers: { origin: BASE, cookie: eng1.cookie } });
    const inspected = await (await fetch(`${BASE}/api/rfis/${rfiId}/inspect`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', origin: BASE, cookie: eng1.cookie },
      body: JSON.stringify({ notes: 'Ready' }),
    })).json();
    const version = inspected.rfi.version;

    // Fire two simultaneous decisions with the exact same version token.
    const [r1, r2] = await Promise.all([
      fetch(`${BASE}/api/rfis/${rfiId}/decide`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', origin: BASE, cookie: eng1.cookie },
        body: JSON.stringify({ decision: 'approved', version }),
      }),
      fetch(`${BASE}/api/rfis/${rfiId}/decide`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', origin: BASE, cookie: eng2.cookie },
        body: JSON.stringify({ decision: 'rejected', reason: 'Concurrent rejection', version }),
      }),
    ]);

    const statuses = [r1.status, r2.status].sort();
    assert.deepEqual(statuses, [200, 409]);
  });

  await t.test('panel scenario end-to-end over HTTP: gap refusal -> partial split -> 0.300 km & R2', async () => {
    const con1 = await login('contractor1@bharatinfra.example');
    const eng1 = await login('engineer1@rodic.in');
    const meta = await (await authGet('/api/meta', con1.cookie)).json();
    const pkg1 = meta.packages.find((p) => p.code === 'PKG-1');
    const wmm = meta.layers.find((l) => l.code === 'WMM');

    // 1. WMM 10+000 to 11+000 refused naming the exact seeded GSB gap 10+500 to 10+700.
    const refused = await fetch(`${BASE}/api/rfis`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', origin: BASE, cookie: con1.cookie },
      body: JSON.stringify({ packageId: pkg1.id, layerId: wmm.id, from: '10+000', to: '11+000', description: 'Gap check' }),
    });
    assert.equal(refused.status, 409);
    const refusedBody = await refused.json();
    assert.equal(refusedBody.code, 'LAYER_ORDER');
    assert.match(refusedBody.error, /GSB not approved on 10\+500 to 10\+700/);

    // 2. WMM 10+000 to 10+500 accepted, submitted, scheduled, inspected, partly approved 10+000-10+300.
    const created = await (await fetch(`${BASE}/api/rfis`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', origin: BASE, cookie: con1.cookie },
      body: JSON.stringify({ packageId: pkg1.id, layerId: wmm.id, from: '10+000', to: '10+500', description: 'Valid stretch' }),
    })).json();
    const id = created.rfi.id;
    await fetch(`${BASE}/api/rfis/${id}/submit`, { method: 'POST', headers: { origin: BASE, cookie: con1.cookie } });
    await fetch(`${BASE}/api/rfis/${id}/schedule`, { method: 'POST', headers: { origin: BASE, cookie: eng1.cookie } });
    const inspected = await (await fetch(`${BASE}/api/rfis/${id}/inspect`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', origin: BASE, cookie: eng1.cookie },
      body: JSON.stringify({ notes: 'Density 98.5%' }),
    })).json();
    const decided = await (await fetch(`${BASE}/api/rfis/${id}/decide`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', origin: BASE, cookie: eng1.cookie },
      body: JSON.stringify({
        decision: 'partial', approvedFrom: '10+000', approvedTo: '10+300',
        reason: 'Surface irregular at 10+350', version: inspected.rfi.version,
      }),
    })).json();

    assert.equal(decided.rfi.status, 'partly_approved');
    assert.equal(decided.childRevision.from_m, 10300);
    assert.equal(decided.childRevision.to_m, 10500);
    assert.match(decided.childRevision.code, /\/R2$/);

    const progress = await (await authGet(`/api/progress?packageId=${pkg1.id}`, eng1.cookie)).json();
    // Seeded WMM was 6.000 km + 0.300 km = 6.300 km.
    assert.equal(progress.layers.find((l) => l.layer.code === 'WMM').approvedKm.toFixed(3), '6.300');
  });
});
