import { Resource } from '../models/resource.model.js';
import { computeExpiryState, maxAllowedExpiry } from '../domain/expiry.js';
import { ConflictError, NotFoundError, ValidationError } from '../errors/AppError.js';

// All business rules live here. The service knows nothing about HTTP; it receives already
// validated input, the actor's name and `now` (one clock reading per request, so tests control time).

const EDITABLE_FIELDS = ['type', 'owner', 'purpose', 'monthlyCostCents'];

/** Shape returned to clients: no history, no internals, plus the computed expiryState. */
export function toResourceView(doc, now) {
  return {
    id: String(doc._id),
    resourceName: doc.resourceName,
    environment: doc.environment,
    type: doc.type,
    owner: doc.owner,
    purpose: doc.purpose,
    monthlyCostCents: doc.monthlyCostCents,
    expiresAt: doc.expiresAt,
    status: doc.status,
    expiryState: computeExpiryState(doc, now),
    releasedAt: doc.releasedAt,
    version: doc.version,
    createdAt: doc.createdAt,
    updatedAt: doc.updatedAt,
  };
}

export async function createResource(input, actor, now) {
  assertExpiryAllowed(input.expiresAt, now);

  const changes = [...EDITABLE_FIELDS, 'expiresAt'].map((field) => ({ field, from: null, to: input[field] }));

  try {
    const doc = await Resource.create({
      ...input,
      history: [{ action: 'created', actor, at: now, changes }],
    });
    return toResourceView(doc.toObject(), now);
  } catch (error) {
    // The unique partial index decides who wins a race; we only translate the loser's error.
    if (error?.code === 11000) {
      throw new ConflictError(
        'DUPLICATE_ACTIVE_RESOURCE',
        `${input.resourceName} is already claimed in ${input.environment}`,
      );
    }
    throw error;
  }
}

export async function updateResource(id, input, actor, now) {
  const current = await loadMutable(id, input.version);

  const changes = EDITABLE_FIELDS.filter((field) => input[field] !== undefined && input[field] !== current[field]).map(
    (field) => ({ field, from: current[field], to: input[field] }),
  );

  // Nothing actually differs: don't bump the version or add a meaningless history entry.
  if (changes.length === 0) {
    return toResourceView(current, now);
  }

  const set = Object.fromEntries(changes.map(({ field, to }) => [field, to]));
  return applyChange(current, { $set: set }, { action: 'updated', actor, at: now, changes }, now);
}

export async function extendResource(id, input, actor, now) {
  const current = await loadMutable(id, input.version);

  if (input.expiresAt <= current.expiresAt) {
    throw new ValidationError('Request validation failed', [
      { path: 'body.expiresAt', message: 'must be later than the current expiry' },
    ]);
  }
  assertExpiryAllowed(input.expiresAt, now);

  const changes = [{ field: 'expiresAt', from: current.expiresAt, to: input.expiresAt }];
  return applyChange(
    current,
    { $set: { expiresAt: input.expiresAt } },
    { action: 'extended', actor, at: now, changes },
    now,
  );
}

export async function releaseResource(id, input, actor, now) {
  const current = await loadMutable(id, input.version);

  const changes = [{ field: 'status', from: 'active', to: 'released' }];
  return applyChange(
    current,
    { $set: { status: 'released', releasedAt: now } },
    { action: 'released', actor, at: now, changes },
    now,
  );
}

// --- helpers -------------------------------------------------------------------------------

/** expiresAt must be in the future and at most 90 days away (create and extend). */
function assertExpiryAllowed(expiresAt, now) {
  if (expiresAt <= now) {
    throw new ValidationError('Request validation failed', [
      { path: 'body.expiresAt', message: 'must be in the future' },
    ]);
  }
  if (expiresAt > maxAllowedExpiry(now)) {
    throw new ValidationError('Request validation failed', [
      { path: 'body.expiresAt', message: 'must be within 90 days from now' },
    ]);
  }
}

/** Reads the resource and enforces the state machine: it must exist, be active and be at `version`. */
async function loadMutable(id, version) {
  const doc = await Resource.findById(id).lean();
  assertMutable(doc, version);
  return doc;
}

function assertMutable(doc, version) {
  if (!doc) {
    throw new NotFoundError('Resource not found');
  }
  if (doc.status === 'released') {
    throw new ConflictError('RESOURCE_RELEASED', 'This resource was released and can no longer be changed');
  }
  if (doc.version !== version) {
    throw new ConflictError(
      'VERSION_CONFLICT',
      'This resource was changed by someone else. Reload it and try again',
    );
  }
}

/**
 * The one write path for every change: a single conditional update that only matches while the
 * resource is still active AND still at the version the caller saw. The change, the version bump
 * and the audit entry are applied atomically, so they cannot drift apart.
 */
async function applyChange(current, update, historyEntry, now) {
  const updated = await Resource.findOneAndUpdate(
    { _id: current._id, status: 'active', version: current.version },
    { ...update, $inc: { version: 1 }, $push: { history: historyEntry } },
    { new: true, lean: true, runValidators: true },
  );

  if (!updated) {
    // Someone else won the race between our read and our write. Re-read to say exactly why.
    const latest = await Resource.findById(current._id).lean();
    assertMutable(latest, current.version);
    throw new ConflictError('VERSION_CONFLICT', 'This resource was changed by someone else. Reload it and try again');
  }

  return toResourceView(updated, now);
}
