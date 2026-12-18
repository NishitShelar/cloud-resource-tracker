import { describe, it, expect } from 'vitest';
import { computeExpiryState, maxAllowedExpiry } from '../../src/domain/expiry.js';

const now = new Date('2026-12-18T12:00:00.000Z');
const at = (ms) => new Date(now.getTime() + ms);
const HOUR = 3_600_000;

describe('computeExpiryState', () => {
  it('is null for a released resource, however old', () => {
    expect(computeExpiryState({ status: 'released', expiresAt: at(-HOUR) }, now)).toBeNull();
  });

  it('is "expired" exactly at and after the expiry instant', () => {
    expect(computeExpiryState({ status: 'active', expiresAt: at(0) }, now)).toBe('expired');
    expect(computeExpiryState({ status: 'active', expiresAt: at(-1000) }, now)).toBe('expired');
  });

  it('is "expiring" from 1 second ahead up to and including 24 hours ahead', () => {
    expect(computeExpiryState({ status: 'active', expiresAt: at(1000) }, now)).toBe('expiring');
    expect(computeExpiryState({ status: 'active', expiresAt: at(24 * HOUR - 60_000) }, now)).toBe('expiring');
    expect(computeExpiryState({ status: 'active', expiresAt: at(24 * HOUR) }, now)).toBe('expiring');
  });

  it('is "ok" just beyond 24 hours', () => {
    expect(computeExpiryState({ status: 'active', expiresAt: at(24 * HOUR + 60_000) }, now)).toBe('ok');
  });
});

describe('maxAllowedExpiry', () => {
  it('is 90 days after now', () => {
    expect(maxAllowedExpiry(now).toISOString()).toBe('2027-03-18T12:00:00.000Z');
  });
});
