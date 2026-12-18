import { describe, it, expect } from 'vitest';
import { dollarsToCents, centsToDollars, formatCents, toLocalInputValue, localInputToIso } from './format.js';

describe('money conversion', () => {
  it('converts dollars to integer cents without float drift', () => {
    expect(dollarsToCents('12.50')).toBe(1250);
    expect(dollarsToCents('0.29')).toBe(29);
    expect(dollarsToCents('19.99')).toBe(1999);
    expect(dollarsToCents(' 100 ')).toBe(10000);
  });

  it('rejects text that is not a plain non-negative amount', () => {
    for (const bad of ['', 'abc', '-5', '1.234', '1,50', '$5', '1e3']) {
      expect(dollarsToCents(bad)).toBeNull();
    }
  });

  it('formats cents for display and for editing', () => {
    expect(formatCents(123456)).toBe('$1,234.56');
    expect(centsToDollars(4500)).toBe('45.00');
  });
});

describe('date conversion', () => {
  it('round-trips a local input value through ISO', () => {
    const original = new Date(2026, 11, 20, 14, 30);
    const input = toLocalInputValue(original);
    expect(input).toBe('2026-12-20T14:30');
    expect(new Date(localInputToIso(input)).getTime()).toBe(original.getTime());
  });
});
