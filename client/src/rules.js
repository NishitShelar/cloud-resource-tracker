// UI rules written as plain functions so they can be tested without a browser.

/** Releasing a prod resource requires typing its exact name; other environments need only a click. */
export function isReleaseConfirmed(resource, typed) {
  if (resource.environment !== 'prod') return true;
  return typed.trim() === resource.resourceName;
}

/**
 * Only the fields the person actually changed, so the server records a precise history entry.
 * `values` holds what is in the form; `monthlyCostCents` is the already-converted cost.
 */
export function buildEditChanges(resource, values, monthlyCostCents) {
  const changes = {};
  if (values.type !== resource.type) changes.type = values.type;
  if (values.owner.trim() !== resource.owner) changes.owner = values.owner;
  if (values.purpose.trim() !== resource.purpose) changes.purpose = values.purpose;
  if (monthlyCostCents !== resource.monthlyCostCents) changes.monthlyCostCents = monthlyCostCents;
  return changes;
}
