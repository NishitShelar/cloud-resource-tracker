import rateLimit from 'express-rate-limit';
import { RateLimitError } from '../errors/AppError.js';

// Over the limit: tell the client how long to wait, then use the normal error contract (429).
function onLimitReached(req, res, next) {
  const resetTime = req.rateLimit?.resetTime ?? new Date(Date.now() + 1000);
  const seconds = Math.max(1, Math.ceil((resetTime.getTime() - Date.now()) / 1000));
  res.set('Retry-After', String(seconds));
  next(new RateLimitError());
}

const READ_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

/**
 * Two limiters per app: one for every API call, and a tighter one that applies to writes only.
 * Counters live in memory, so each server process counts separately (see README Known Limitations).
 */
export function createRateLimiters(config) {
  const shared = {
    windowMs: config.RATE_LIMIT_WINDOW_MS,
    standardHeaders: 'draft-7',
    legacyHeaders: false,
    handler: onLimitReached,
  };

  return {
    general: rateLimit({ ...shared, limit: config.RATE_LIMIT_MAX }),
    writes: rateLimit({
      ...shared,
      limit: config.WRITE_RATE_LIMIT_MAX,
      skip: (req) => READ_METHODS.has(req.method),
    }),
  };
}
