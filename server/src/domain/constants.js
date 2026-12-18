// Business constants in one place, so validators, the model and the UI copy agree.

export const ENVIRONMENTS = ['dev', 'staging', 'prod'];
export const RESOURCE_TYPES = ['vm', 'database', 'cluster', 'redis', 'other'];
export const STATUSES = ['active', 'released'];
export const HISTORY_ACTIONS = ['created', 'updated', 'extended', 'released'];

// A resource may never be set to expire more than this far from "now" (create and every extend).
export const MAX_LIFETIME_DAYS = 90;

// "Expiring soon" window shown on the dashboard.
export const EXPIRING_WINDOW_HOURS = 24;

export const RESOURCE_NAME_PATTERN = /^[a-z0-9][a-z0-9._-]{1,62}$/;
export const MAX_MONTHLY_COST_CENTS = 100_000_000;
