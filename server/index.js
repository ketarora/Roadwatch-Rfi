import express from 'express';
import fs from 'node:fs';
import path from 'node:path';
import { openDb, makeStore } from './db.js';
import { ensureSeed, DEMO_PASSWORD } from './seed.js';
import { createApi } from './api.js';

// PORT=0 (or empty) is common in hosted sandboxes; fall back to 3000 rather
// than binding to an ephemeral port nobody can reach.
const PORT = Number(process.env.PORT) || 3000;
// Loopback by default: the demo has no TLS and no reason to listen publicly.
const HOST = process.env.HOST ?? '127.0.0.1';
const DEMO_MODE = process.env.DEMO_MODE !== '0';

const store = makeStore(openDb());
const freshSeed = ensureSeed(store);

const app = express();
app.disable('x-powered-by');
app.use((req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'same-origin');
  res.setHeader('X-Frame-Options', 'SAMEORIGIN');
  next();
});

// One line per request: enough to follow a demo or debug a stale iframe, quiet
// enough to leave on. Health checks are excluded so polling stays silent.
app.use((req, res, next) => {
  if (req.path === '/api/health') return next();
  const started = process.hrtime.bigint();
  res.on('finish', () => {
    const ms = Number(process.hrtime.bigint() - started) / 1e6;
    console.log(`${new Date().toISOString().slice(11, 19)} ${req.method} ${req.originalUrl} ${res.statusCode} ${ms.toFixed(0)}ms`);
  });
  next();
});

app.get('/api/health', (req, res) => {
  res.set('Cache-Control', 'no-store');
  res.json({
    ok: true,
    now: new Date().toISOString(),
    rfis: store.get('SELECT COUNT(*) AS n FROM rfis').n,
    auditRows: store.get('SELECT COUNT(*) AS n FROM audit_log').n,
  });
});

app.use('/api', createApi(store, { demoMode: DEMO_MODE }));

const dist = path.resolve('web/dist');
if (fs.existsSync(path.join(dist, 'index.html'))) {
  app.use(express.static(dist, { index: false, maxAge: '1h' }));
  app.get('*', (req, res, next) => {
    if (req.path.startsWith('/api/')) return next();
    res.set('Cache-Control', 'no-store, no-cache, must-revalidate');
    res.sendFile(path.join(dist, 'index.html'));
  });
} else {
  app.get('/', (req, res) => {
    res.type('text/plain').send('RoadWatch API is running. Build the UI with: npm run build\n');
  });
}

app.use((req, res) => res.status(404).json({ error: 'Not found', code: 'NOT_FOUND' }));

// eslint-disable-next-line no-unused-vars
app.use((error, req, res, next) => {
  console.error('[roadwatch]', error);
  if (res.headersSent) return;
  res.status(500).json({ error: 'Something went wrong on the server', code: 'INTERNAL' });
});

const server = app.listen(PORT, HOST, () => {
  const url = `http://localhost:${PORT}`;
  console.log(`RoadWatch listening on ${url}`);
  if (freshSeed) console.log(`Seeded demo data. Sign in with any demo account (password ${DEMO_PASSWORD}).`);
});

server.on('error', (error) => {
  if (error?.code === 'EADDRINUSE') {
    console.error(`\nPort ${PORT} is already in use on ${HOST}.`);
    console.error(`- Free port ${PORT} (stop the older server holding it), or`);
    console.error(`- Run on another port: $env:PORT=3100; npm run dev  (PowerShell)  or  PORT=3100 npm run dev  (bash)\n`);
    store.close();
    process.exit(1);
  }
  throw error;
});

const shutdown = () => {
  server.close(() => {
    store.close();
    process.exit(0);
  });
};
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
