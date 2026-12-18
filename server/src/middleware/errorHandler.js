import { AppError, NotFoundError } from '../errors/AppError.js';

/** Runs when no route matched. Express 5 skips straight here for unknown paths. */
export function notFoundHandler(req, res, next) {
  next(new NotFoundError('Route not found'));
}

/**
 * Turns every error into the one JSON shape the API promises:
 * { error: { code, message, details, requestId } }.
 * Stack traces, driver messages and internals only go to the log, never to the client.
 */
export function errorHandler(err, req, res, next) {
  if (res.headersSent) {
    return next(err);
  }

  const known = toKnownError(err);

  if (!known) {
    req.app.locals.logger?.error({ err, requestId: req.id }, 'Unhandled error');
    return res.status(500).json(body('INTERNAL_ERROR', 'Something went wrong', [], req.id));
  }

  return res.status(known.status).json(body(known.code, known.message, known.details, req.id));
}

function body(code, message, details, requestId) {
  return { error: { code, message, details, requestId } };
}

/** Maps our own errors and the few body-parser errors a client can cause. Returns null for bugs. */
function toKnownError(err) {
  if (err instanceof AppError) {
    return err;
  }
  if (err?.type === 'entity.too.large') {
    return { status: 413, code: 'PAYLOAD_TOO_LARGE', message: 'Request body is too large', details: [] };
  }
  if (err?.type === 'entity.parse.failed') {
    return { status: 400, code: 'VALIDATION_ERROR', message: 'Request body is not valid JSON', details: [] };
  }
  return null;
}
