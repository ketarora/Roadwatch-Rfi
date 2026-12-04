import express from 'express';
import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { createApi } from './api.js';
import { errorHandler, notFound } from './lib/http.js';
import { requestLogger } from './lib/log.js';
import { pingDb } from './db.js';

const packageJson = JSON.parse(fs.readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
export const VERSION = packageJson.version ?? '0.0.0';

/**
 * The whole HTTP surface, built from a store + config. Kept separate from
 * server/index.js so a test can listen on port 0 and drive the real routes.
 */
export function createApp({ store, config, logger, version = VERSION }) {
  const app = express();
  app.disable('x-powered-by');
  if (config.trustProxy) app.set('trust proxy', 1);

  app.use((req, res, next) => {
    const inbound = String(req.headers['x-request-id'] ?? '').slice(0, 64).trim();
    req.id = inbound || randomUUID();
    res.setHeader('X-Request-Id', req.id);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'same-origin');
    res.setHeader('X-Frame-Options', 'SAMEORIGIN');
    next();
  });

  app.use(requestLogger(logger, { slowMs: config.slowRequestMs }));

  /* ------------------------------------------------------------ probes */

  app.get('/api/health', (req, res) => {
    res.set('Cache-Control', 'no-store');
    res.json({
      ok: true,
      version,
      now: new Date().toISOString(),
      uptimeSeconds: Math.round(process.uptime()),
      rfis: store.get('SELECT COUNT(*) AS n FROM rfis').n,
      auditRows: store.get('SELECT COUNT(*) AS n FROM audit_log').n,
    });
  });

  // Readiness answers "can this instance serve traffic?", which is a different
  // question from liveness. A container probe should use this one.
  app.get('/api/ready', (req, res) => {
    res.set('Cache-Control', 'no-store');
    const db = pingDb(store.raw);
    const ready = db.ok;
    res.status(ready ? 200 : 503).json({ ready, checks: { db }, version });
  });

  app.use('/api', createApi(store, { demoMode: config.demoMode }));

  /* ------------------------------------------------------------- static */

  const dist = config.distDir;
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

  app.use(notFound);
  app.use(errorHandler({ logger }));

  return app;
}
