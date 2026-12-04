import { loadConfig } from './config.js';
import { createLogger } from './lib/log.js';
import { createApp, VERSION } from './app.js';
import { makeStore, openDb } from './db.js';
import { ensureSeed, DEMO_PASSWORD } from './seed.js';

let config;
try {
  config = loadConfig();
} catch (error) {
  // A bad setting is an operator mistake; say which one, plainly, and stop.
  console.error(`[roadwatch] ${error.message}`);
  process.exit(1);
}

const logger = createLogger({ level: config.logLevel, format: config.logFormat });

const store = makeStore(openDb(config.dbPath));
const freshSeed = ensureSeed(store);
const app = createApp({ store, config, logger });

const server = app.listen(config.port, config.host, () => {
  logger.info('roadwatch listening', {
    url: `http://localhost:${server.address().port}`,
    port: server.address().port,
    host: config.host,
    version: VERSION,
    env: config.nodeEnv,
    demoMode: config.demoMode,
    db: config.dbPath,
  });
  if (freshSeed) logger.info('seeded demo data', { accounts: 6, password: DEMO_PASSWORD });
});

// Keep-alive a little longer than the probe interval so a warm container is not
// reconnecting on every request, but still shorter than most load balancers.
server.keepAliveTimeout = 65_000;
server.headersTimeout = 66_000;

server.on('error', (error) => {
  if (error?.code === 'EADDRINUSE') {
    logger.error('port already in use', { port: config.port, host: config.host });
    console.error(`\nPort ${config.port} is already in use on ${config.host}.`);
    console.error(`- Free port ${config.port} (stop the older server holding it), or`);
    console.error(`- Run on another port: $env:PORT=3100; npm run dev  (PowerShell)  or  PORT=3100 npm run dev  (bash)\n`);
    store.close();
    process.exit(1);
  }
  logger.error('server error', { message: error?.message });
  throw error;
});

/* ------------------------------------------------------------- shutdown */

let closing = false;

const shutdown = (signal) => {
  if (closing) return;
  closing = true;
  logger.info('shutting down', { signal, graceMs: config.shutdownGraceMs });

  // Stop accepting work, let in-flight requests finish, then close the database.
  // Anything still open after the grace period is cut off so a stuck socket
  // cannot hold the container hostage until the orchestrator SIGKILLs it.
  const force = setTimeout(() => {
    logger.warn('grace period elapsed, exiting with open connections');
    try { store.close(); } catch { /* already closed */ }
    process.exit(1);
  }, config.shutdownGraceMs);
  force.unref?.();

  server.close(() => {
    clearTimeout(force);
    try { store.close(); } catch { /* already closed */ }
    logger.info('closed cleanly');
    process.exit(0);
  });
  server.closeIdleConnections?.();
};

process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));
