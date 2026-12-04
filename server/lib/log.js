/**
 * One logger, two shapes: readable lines for a demo terminal, JSON lines for a
 * container log pipeline. No dependency, no global mutable state beyond the
 * instance the app is built with.
 */

const LEVELS = { debug: 10, info: 20, warn: 30, error: 40 };

const formatText = (time, level, message, fields) => {
  const pairs = Object.entries(fields)
    .filter(([, value]) => value !== undefined && value !== null)
    .map(([key, value]) => `${key}=${value}`)
    .join(' ');
  return `${time.slice(11, 19)} ${level.toUpperCase().padEnd(5)} ${message}${pairs ? ` ${pairs}` : ''}\n`;
};

export function createLogger({ level = 'info', format = 'text', out = process.stdout, err = process.stderr } = {}) {
  const threshold = LEVELS[level] ?? LEVELS.info;

  const emit = (name, message, fields = {}) => {
    if ((LEVELS[name] ?? 0) < threshold) return;
    const time = new Date().toISOString();
    const stream = name === 'error' ? err : out;
    stream.write(
      format === 'json'
        ? `${JSON.stringify({ time, level: name, message, ...fields })}\n`
        : formatText(time, name, message, fields),
    );
  };

  return {
    level,
    format,
    debug: (message, fields) => emit('debug', message, fields),
    info: (message, fields) => emit('info', message, fields),
    warn: (message, fields) => emit('warn', message, fields),
    error: (message, fields) => emit('error', message, fields),
  };
}

/** A no-op logger for tests that assert behaviour, not log lines. */
export const silentLogger = createLogger({ level: 'error', format: 'json', out: { write() {} }, err: { write() {} } });

/**
 * One line per request. Health and readiness probes are skipped on purpose so a
 * 5-second container probe does not bury the interesting traffic; 5xx is logged
 * as an error and anything slower than `slowMs` as a warning.
 */
export function requestLogger(logger, { slowMs = 500, skip = ['/api/health', '/api/ready'] } = {}) {
  return (req, res, next) => {
    if (skip.includes(req.path)) return next();
    const started = process.hrtime.bigint();
    res.on('finish', () => {
      const ms = Number(process.hrtime.bigint() - started) / 1e6;
      const fields = {
        requestId: req.id,
        method: req.method,
        path: req.originalUrl,
        status: res.statusCode,
        ms: Number(ms.toFixed(1)),
        user: req.user?.role,
      };
      if (res.statusCode >= 500) logger.error('request failed', fields);
      else if (ms >= slowMs) logger.warn('slow request', fields);
      else logger.info('request', fields);
    });
    next();
  };
}
