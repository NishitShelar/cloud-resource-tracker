import { EXPIRING_WINDOW_HOURS, MAX_LIFETIME_DAYS } from './constants.js';

const HOUR_MS = 60 * 60 * 1000;
const DAY_MS = 24 * HOUR_MS;

/**
 * Expiry is computed from the stored expiresAt every time it is read, so it can never go stale
 * and no background job is needed. Pass `now` in (one value per request) so tests control the clock.
 *
 * released                    -> null
 * expiresAt <= now            -> "expired"
 * expiresAt <= now + 24 hours -> "expiring"
 * otherwise                   -> "ok"
 */
export function computeExpiryState({ status, expiresAt }, now) {
  if (status === 'released') {
    return null;
  }
  const expiry = new Date(expiresAt).getTime();
  const current = now.getTime();
  if (expiry <= current) {
    return 'expired';
  }
  if (expiry <= current + EXPIRING_WINDOW_HOURS * HOUR_MS) {
    return 'expiring';
  }
  return 'ok';
}

/** The latest expiresAt allowed right now (create and extend both use it). */
export function maxAllowedExpiry(now) {
  return new Date(now.getTime() + MAX_LIFETIME_DAYS * DAY_MS);
}
