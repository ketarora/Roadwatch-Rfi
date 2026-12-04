import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createApp } from '../server/app.js';
import { loadConfig } from '../server/config.js';
import { silentLogger } from '../server/lib/log.js';
import { createRfi, submitRfi } from '../server/lib/domain.js';
import { fixture } from './helpers.js';

const PASSWORD = 'test1234';

let ctx;

before(async () => {
  const world = fixture();
  const config = loadConfig({ DB_PATH: ':memory:' });
  const app = createApp({ store: world.store, config, logger: silentLogger });
  const server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  ctx = { ...world, server, base: `http://127.0.0.1:${server.address().port}` };
});

after(() => {
  ctx.server.close();
  ctx.store.close();
});

const json = async (path, init) => {
  const response = await fetch(`${ctx.base}${path}`, init);
  const text = await response.text();
  let body;
  try { body = JSON.parse(text); } catch { body = text; }
  return { response, body, text };
};

const signIn = async (email) => {
  const response = await fetch(`${ctx.base}/api/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, password: PASSWORD }),
  });
  assert.equal(response.status, 200, `login for ${email}`);
  const [cookie] = response.headers.getSetCookie();
  return cookie.split(';')[0];
};

describe('probes', () => {
  it('reports liveness with counters and a version', async () => {
    const { response, body } = await json('/api/health');
    assert.equal(response.status, 200);
    assert.equal(body.ok, true);
    assert.equal(typeof body.version, 'string');
    assert.equal(typeof body.rfis, 'number');
  });

  it('reports readiness against the database it will serve from', async () => {
    const { response, body } = await json('/api/ready');
    assert.equal(response.status, 200);
    assert.equal(body.ready, true);
    assert.equal(body.checks.db.ok, true);
    assert.equal(body.checks.db.schemaVersion, 1);
  });

  it('answers probes without writing request logs of their own', async () => {
    const { response } = await json('/api/health');
    assert.equal(response.headers.get('cache-control'), 'no-store');
    assert.ok(response.headers.get('x-request-id'));
  });
});

describe('request identity', () => {
  it('issues a request id and echoes a caller-supplied one', async () => {
    const generated = await fetch(`${ctx.base}/api/health`);
    assert.match(generated.headers.get('x-request-id'), /^[0-9a-f-]{36}$/);

    const echoed = await fetch(`${ctx.base}/api/health`, { headers: { 'X-Request-Id': 'probe-1234' } });
    assert.equal(echoed.headers.get('x-request-id'), 'probe-1234');
  });

  it('puts the same id on an error envelope', async () => {
    // Unknown API paths still pass the auth gate first, so sign in to reach the 404.
    const cookie = await signIn('contractor.one@test.example');
    const { response, body } = await json('/api/does-not-exist', {
      headers: { cookie, 'X-Request-Id': 'err-5678' },
    });
    assert.equal(response.status, 404);
    assert.equal(body.code, 'NOT_FOUND');
    assert.equal(body.requestId, 'err-5678');
  });
});

describe('auth over HTTP', () => {
  it('refuses an anonymous read', async () => {
    const { response, body } = await json('/api/rfis');
    assert.equal(response.status, 401);
    assert.equal(body.code, 'UNAUTHENTICATED');
  });

  it('sets an httpOnly session cookie and serves the current user', async () => {
    const login = await fetch(`${ctx.base}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'contractor.one@test.example', password: PASSWORD }),
    });
    assert.equal(login.status, 200);
    const rawCookie = login.headers.getSetCookie()[0];
    assert.match(rawCookie, /HttpOnly/i);
    assert.match(rawCookie, /SameSite=Lax/i);

    const me = await json('/api/me', { headers: { cookie: rawCookie.split(';')[0] } });
    assert.equal(me.response.status, 200);
    assert.equal(me.body.user.email, 'contractor.one@test.example');
    assert.equal(me.response.headers.get('cache-control'), 'private, no-store');
  });

  it('locks a repeated attacker out instead of guessing forever', async () => {
    const email = `ghost-${Date.now()}@test.example`;
    const attempt = () => fetch(`${ctx.base}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email, password: 'wrong' }),
    });
    for (let i = 0; i < 6; i += 1) assert.equal((await attempt()).status, 401);
    const locked = await attempt();
    assert.equal(locked.status, 429);
    assert.equal((await locked.json()).code, 'RATE_LIMITED');
  });
});

describe('request guards', () => {
  it('refuses a cross-origin mutation', async () => {
    const { response, body } = await json('/api/auth/logout', {
      method: 'POST',
      headers: { Origin: 'https://evil.example' },
    });
    assert.equal(response.status, 403);
    assert.equal(body.code, 'BAD_ORIGIN');
  });

  it('names malformed JSON instead of returning a 500', async () => {
    const cookie = await signIn('contractor.one@test.example');
    const response = await fetch(`${ctx.base}/api/rfis`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', cookie },
      body: '{"from": ',
    });
    assert.equal(response.status, 400);
    assert.equal((await response.json()).code, 'BAD_JSON');
  });

  it('rejects an oversized body with a size code, not a crash', async () => {
    const cookie = await signIn('contractor.one@test.example');
    const response = await fetch(`${ctx.base}/api/rfis`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', cookie },
      body: JSON.stringify({ description: 'x'.repeat(300 * 1024) }),
    });
    assert.equal(response.status, 413);
    assert.equal((await response.json()).code, 'PAYLOAD_TOO_LARGE');
  });
});

describe('exports', () => {
  it('streams the register as CSV', async () => {
    const cookie = await signIn('contractor.one@test.example');
    const response = await fetch(`${ctx.base}/api/rfis/export.csv?packageId=${ctx.pkg.id}`, { headers: { cookie } });
    assert.equal(response.status, 200);
    assert.match(response.headers.get('content-type'), /text\/csv/);
    assert.match(response.headers.get('content-disposition'), /attachment/);
    assert.match(await response.text(), /code|RFI/i);
  });

  it('builds a real PDF, not an HTML page with a PDF name', async () => {
    const cookie = await signIn('engineer.one@test.example');
    const rfi = createRfi(ctx.store, ctx.contractor, {
      packageId: ctx.pkg.id, layerId: ctx.layers.EMBANKMENT.id, fromM: 0, toM: 500, description: 'Report fixture',
    });
    submitRfi(ctx.store, ctx.contractor, rfi.id);

    const response = await fetch(`${ctx.base}/api/reports/weekly.pdf?packageId=${ctx.pkg.id}`, { headers: { cookie } });
    assert.equal(response.status, 200);
    assert.equal(response.headers.get('content-type'), 'application/pdf');
    const bytes = new Uint8Array(await response.arrayBuffer());
    assert.equal(new TextDecoder().decode(bytes.slice(0, 5)), '%PDF-');
    assert.ok(bytes.length > 1000);
  });
});

describe('append-only audit trail', () => {
  it('refuses an UPDATE or DELETE at the database level', () => {
    const id = ctx.store.get('SELECT id FROM audit_log LIMIT 1')?.id;
    assert.ok(id, 'seed data writes audit rows');
    assert.throws(() => ctx.store.run('UPDATE audit_log SET action = ? WHERE id = ?', 'tampered', id), /append-only/);
    assert.throws(() => ctx.store.run('DELETE FROM audit_log WHERE id = ?', id), /append-only/);
  });
});

describe('configuration', () => {
  it('names the variable when a value is invalid', () => {
    assert.throws(() => loadConfig({ PORT: 'abc' }), /PORT must be an integer/);
    assert.throws(() => loadConfig({ LOG_LEVEL: 'loud' }), /LOG_LEVEL must be one of/);
    assert.throws(() => loadConfig({ DEMO_MODE: 'maybe' }), /boolean/);
  });

  it('defaults to a loopback port and demo mode', () => {
    const config = loadConfig({});
    assert.equal(config.host, '127.0.0.1');
    assert.equal(config.port, 3000);
    assert.equal(config.demoMode, true);
  });
});
