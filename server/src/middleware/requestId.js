import { randomUUID } from 'node:crypto';

/**
 * Gives every request its own id and returns it in the X-Request-Id header.
 * We always generate it ourselves: trusting a client-supplied id would let
 * callers forge or inject text into our logs.
 */
export function requestId(req, res, next) {
  req.id = randomUUID();
  res.setHeader('X-Request-Id', req.id);
  next();
}
