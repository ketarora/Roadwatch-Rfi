import path from 'node:path';

/**
 * Configuration is read once, validated once, and passed around explicitly.
 * A typo in PORT should stop the process with a message that names the variable,
 * not surface later as "EADDRINUSE" on a random port or a server nobody can reach.
 */

const LOG_LEVELS = ['debug', 'info', 'warn', 'error'];

const asBool = (value, fallback) => {
  if (value === undefined || value === '') return fallback;
  const normalised = String(value).trim().toLowerCase();
  if (['1', 'true', 'yes', 'on'].includes(normalised)) return true;
  if (['0', 'false', 'no', 'off'].includes(normalised)) return false;
  throw new Error(`Expected a boolean (1/0, true/false) but got "${value}"`);
};

const asInt = (value, fallback, { name, min = 0, max = Number.MAX_SAFE_INTEGER }) => {
  if (value === undefined || value === '') return fallback;
  const parsed = Number(value);
  if (!Number.isInteger(parsed) || parsed < min || parsed > max) {
    throw new Error(`${name} must be an integer between ${min} and ${max}, but got "${value}"`);
  }
  return parsed;
};

export function loadConfig(env = process.env) {
  const logLevel = String(env.LOG_LEVEL ?? 'info').trim().toLowerCase() || 'info';
  if (!LOG_LEVELS.includes(logLevel)) {
    throw new Error(`LOG_LEVEL must be one of ${LOG_LEVELS.join(', ')}, but got "${env.LOG_LEVEL}"`);
  }

  const logFormat = String(env.LOG_FORMAT ?? 'text').trim().toLowerCase() || 'text';
  if (!['text', 'json'].includes(logFormat)) {
    throw new Error(`LOG_FORMAT must be "text" or "json", but got "${env.LOG_FORMAT}"`);
  }

  return {
    host: String(env.HOST ?? '127.0.0.1').trim() || '127.0.0.1',
    // Some sandboxes export PORT=0 to mean "pick one". Binding a random port is
    // the worst possible default for a demo command, so 0 falls back to 3000 and
    // the real bound port is always logged.
    port: asInt(env.PORT, 3000, { name: 'PORT', min: 0, max: 65535 }) || 3000,
    dbPath: String(env.DB_PATH ?? '').trim() || path.resolve('data/roadwatch.db'),
    distDir: path.resolve('web/dist'),
    demoMode: asBool(env.DEMO_MODE, true),
    trustProxy: asBool(env.TRUST_PROXY, false),
    logLevel,
    logFormat,
    slowRequestMs: asInt(env.SLOW_REQUEST_MS, 500, { name: 'SLOW_REQUEST_MS', min: 1 }),
    shutdownGraceMs: asInt(env.SHUTDOWN_GRACE_MS, 10_000, { name: 'SHUTDOWN_GRACE_MS', min: 0 }),
    nodeEnv: String(env.NODE_ENV ?? 'development'),
  };
}
