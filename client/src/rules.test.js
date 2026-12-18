import { describe, it, expect } from 'vitest';
import { isReleaseConfirmed, buildEditChanges } from './rules.js';

describe('isReleaseConfirmed', () => {
  const prod = { environment: 'prod', resourceName: 'billing-db' };
  const dev = { environment: 'dev', resourceName: 'scratch-vm' };

  it('needs nothing typed outside prod', () => {
    expect(isReleaseConfirmed(dev, '')).toBe(true);
    expect(isReleaseConfirmed({ environment: 'staging', resourceName: 'x1' }, '')).toBe(true);
  });

  it('requires the exact resource name for prod', () => {
    expect(isReleaseConfirmed(prod, '')).toBe(false);
    expect(isReleaseConfirmed(prod, 'billing')).toBe(false);
    expect(isReleaseConfirmed(prod, 'BILLING-DB')).toBe(false);
    expect(isReleaseConfirmed(prod, 'billing-db')).toBe(true);
    expect(isReleaseConfirmed(prod, '  billing-db ')).toBe(true);
  });
});

describe('buildEditChanges', () => {
  const resource = { type: 'vm', owner: 'priya', purpose: 'Load test', monthlyCostCents: 4500 };
  const same = { type: 'vm', owner: 'priya', purpose: 'Load test' };

  it('is empty when nothing changed (including whitespace-only differences)', () => {
    expect(buildEditChanges(resource, { ...same, owner: ' priya ' }, 4500)).toEqual({});
  });

  it('includes only the fields that differ', () => {
    expect(buildEditChanges(resource, { ...same, owner: 'sam' }, 4500)).toEqual({ owner: 'sam' });
    expect(buildEditChanges(resource, { ...same, type: 'redis' }, 9900)).toEqual({
      type: 'redis',
      monthlyCostCents: 9900,
    });
  });
});
