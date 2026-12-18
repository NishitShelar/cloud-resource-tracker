// Small display helpers. Money is always integer cents on the wire.

export function formatCents(cents) {
  return (cents / 100).toLocaleString('en-US', { style: 'currency', currency: 'USD' });
}

export function formatDateTime(isoString) {
  if (!isoString) return '';
  return new Date(isoString).toLocaleString();
}

/** "12.50" -> 1250. Returns null for anything that is not a non-negative amount with at most 2 decimals. */
export function dollarsToCents(text) {
  const trimmed = String(text).trim();
  if (!/^\d+(\.\d{1,2})?$/.test(trimmed)) return null;
  return Math.round(Number(trimmed) * 100);
}

export function centsToDollars(cents) {
  return (cents / 100).toFixed(2);
}

/** Value for <input type="datetime-local"> (local time, minute precision). */
export function toLocalInputValue(date) {
  const pad = (n) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

/** <input type="datetime-local"> value -> ISO string with timezone, as the API requires. */
export function localInputToIso(value) {
  return new Date(value).toISOString();
}
