import { ValidationError } from '../errors/AppError.js';

// Printable text only: no control characters that could forge log or audit lines.
const ACTOR_PATTERN = /^[^\u0000-\u001F\u007F]{1,100}$/;

/**
 * Write requests must say who is acting, in the X-Actor header. This is lightweight attribution
 * for the audit trail, NOT authentication: anyone can send any name (see README Known Limitations).
 */
export function requireActor(req, res, next) {
  const actor = req.get('X-Actor')?.trim();

  if (!actor || !ACTOR_PATTERN.test(actor)) {
    return next(
      new ValidationError('A valid X-Actor header is required', [
        { path: 'header.X-Actor', message: 'required, 1-100 printable characters' },
      ]),
    );
  }

  req.actor = actor;
  return next();
}
