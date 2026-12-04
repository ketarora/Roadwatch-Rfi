import { HttpError } from './domain.js';

/**
 * Every route goes through here, so a thrown HttpError or a failed zod parse
 * becomes one predictable envelope: { error, code, details?, requestId }.
 */
export const handshake = (fn) => async (req, res, next) => {
  try {
    await fn(req, res);
  } catch (error) {
    next(error);
  }
};

export const notFound = (req, res) => {
  res.status(404).json({ error: 'Not found', code: 'NOT_FOUND', requestId: req.id });
};

/** Body-parser failures arrive as SyntaxError / entity.too.large, not HttpError. */
const classify = (error, req) => {
  if (error instanceof HttpError) {
    return { status: error.status, body: { error: error.message, code: error.code, details: error.details } };
  }
  if (error?.issues) {
    return {
      status: 400,
      body: { error: error.issues[0]?.message ?? 'Invalid request', code: 'VALIDATION', details: error.issues },
    };
  }
  if (error?.type === 'entity.too.large') {
    const evidence = req.path.includes('/evidence');
    return {
      status: 413,
      body: evidence
        ? { error: 'That photo is over the 2.5 MB limit. Take it again at a smaller size.', code: 'EVIDENCE_TOO_LARGE' }
        : { error: 'That request body is too large.', code: 'PAYLOAD_TOO_LARGE' },
    };
  }
  if (error instanceof SyntaxError && error?.status === 400 && 'body' in error) {
    return { status: 400, body: { error: 'Request body is not valid JSON', code: 'BAD_JSON' } };
  }
  return null;
};

export function errorHandler({ logger } = {}) {
  // eslint-disable-next-line no-unused-vars
  return (error, req, res, next) => {
    const known = classify(error, req);
    if (known) {
      return res.status(known.status).json({ ...known.body, requestId: req.id });
    }
    logger?.error('unhandled error', {
      requestId: req.id,
      method: req.method,
      path: req.originalUrl,
      message: error?.message,
      stack: error?.stack?.split('\n')[1]?.trim(),
    });
    if (res.headersSent) return undefined;
    return res.status(500).json({ error: 'Something went wrong on the server', code: 'INTERNAL', requestId: req.id });
  };
}
