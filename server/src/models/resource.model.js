import mongoose from 'mongoose';
import {
  ENVIRONMENTS,
  RESOURCE_TYPES,
  STATUSES,
  HISTORY_ACTIONS,
  RESOURCE_NAME_PATTERN,
  MAX_MONTHLY_COST_CENTS,
} from '../domain/constants.js';

const changeSchema = new mongoose.Schema(
  {
    field: { type: String, required: true },
    from: { type: mongoose.Schema.Types.Mixed },
    to: { type: mongoose.Schema.Types.Mixed },
  },
  { _id: false },
);

// One entry per write. Entries are only ever added ($push) by the service, never edited or removed.
const historySchema = new mongoose.Schema(
  {
    action: { type: String, enum: HISTORY_ACTIONS, required: true },
    actor: { type: String, required: true },
    at: { type: Date, required: true },
    changes: { type: [changeSchema], default: [] },
  },
  { _id: false },
);

const resourceSchema = new mongoose.Schema(
  {
    // Identity: set once at creation, never edited.
    resourceName: {
      type: String,
      required: true,
      trim: true,
      lowercase: true, // so "Payments-DB" and "payments-db" cannot both pass the unique index
      match: RESOURCE_NAME_PATTERN,
    },
    environment: { type: String, required: true, enum: ENVIRONMENTS },

    // Editable fields.
    type: { type: String, required: true, enum: RESOURCE_TYPES },
    owner: { type: String, required: true, trim: true, minlength: 1, maxlength: 100 },
    purpose: { type: String, required: true, trim: true, minlength: 1, maxlength: 500 },
    monthlyCostCents: {
      type: Number,
      required: true,
      min: 0,
      max: MAX_MONTHLY_COST_CENTS,
      validate: { validator: Number.isInteger, message: 'monthlyCostCents must be an integer' },
    },

    // Changed only through /extend and /release.
    expiresAt: { type: Date, required: true },
    status: { type: String, enum: STATUSES, default: 'active', required: true },
    releasedAt: { type: Date, default: null },

    // Optimistic locking: every write must present the version it read, and bumps it by one.
    version: { type: Number, default: 1, required: true },

    history: { type: [historySchema], default: [] },
  },
  {
    timestamps: true,
    versionKey: false, // we manage our own `version`
  },
);

// Concurrency guarantee: at most ONE active resource per name per environment, enforced by
// MongoDB itself. Released rows are outside the index, so their name can be claimed again.
// An expired-but-unreleased resource is still "active" here, because it may still be running.
resourceSchema.index(
  { environment: 1, resourceName: 1 },
  { unique: true, partialFilterExpression: { status: 'active' }, name: 'unique_active_name_per_environment' },
);

// Dashboard queries: default sort (soonest expiry first), expiry filters and the summary $match.
// _id is the tie-breaker that keeps pagination stable.
resourceSchema.index({ status: 1, expiresAt: 1, _id: 1 }, { name: 'status_expiresAt_id' });

export const Resource = mongoose.model('Resource', resourceSchema);
