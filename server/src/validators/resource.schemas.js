import { z } from 'zod';
import {
  ENVIRONMENTS,
  RESOURCE_TYPES,
  RESOURCE_NAME_PATTERN,
  MAX_MONTHLY_COST_CENTS,
} from '../domain/constants.js';

// Every body schema is .strict(): an unknown field (status, version bumps, history...) is a 400,
// which is what stops a client from writing fields it must not control.
// Every value must be a plain string/number, so a NoSQL operator object like {"$ne": null} fails.

const resourceName = z
  .string()
  .trim()
  .toLowerCase()
  .regex(RESOURCE_NAME_PATTERN, 'must be 2-63 chars: lowercase letters, digits, ".", "_" or "-", starting with a letter or digit');

const environment = z.enum(ENVIRONMENTS);
const type = z.enum(RESOURCE_TYPES);
const owner = z.string().trim().min(1).max(100);
const purpose = z.string().trim().min(1).max(500);
const monthlyCostCents = z.number().int().min(0).max(MAX_MONTHLY_COST_CENTS);
const version = z.number().int().min(1);

// ISO-8601 with an explicit timezone, e.g. 2026-12-20T12:00:00Z. Converted to a Date.
const isoDate = z
  .string()
  .datetime({ offset: true })
  .transform((value) => new Date(value));

export const createBody = z
  .object({ resourceName, environment, type, owner, purpose, monthlyCostCents, expiresAt: isoDate })
  .strict();

export const updateBody = z
  .object({
    version,
    type: type.optional(),
    owner: owner.optional(),
    purpose: purpose.optional(),
    monthlyCostCents: monthlyCostCents.optional(),
  })
  .strict()
  .refine(
    (body) => ['type', 'owner', 'purpose', 'monthlyCostCents'].some((field) => body[field] !== undefined),
    { message: 'provide at least one field to change' },
  );

export const extendBody = z.object({ version, expiresAt: isoDate }).strict();

export const releaseBody = z.object({ version }).strict();

export const idParams = z.object({ id: z.string().regex(/^[0-9a-fA-F]{24}$/, 'must be a valid id') }).strict();

// --- list query ----------------------------------------------------------------------------
// Query values arrive as strings. Anything else (arrays from ?owner=a&owner=b, or keys such as
// "owner[$ne]") fails here, so no operator can ever reach a database filter.

export const SORT_OPTIONS = ['expiresAt', '-expiresAt', 'createdAt', '-createdAt', 'resourceName', '-resourceName'];

const digits = (min, max) =>
  z
    .string()
    .regex(/^\d{1,6}$/, 'must be a whole number')
    .transform(Number)
    .pipe(z.number().min(min).max(max));

export const listQuery = z
  .object({
    page: digits(1, 100000).default('1'),
    limit: digits(1, 100).default('20'),
    status: z.enum(['active', 'released', 'all']).default('active'),
    expiryState: z.enum(['ok', 'expiring', 'expired']).optional(),
    environment: environment.optional(),
    type: type.optional(),
    owner: owner.optional(),
    search: z.string().trim().min(1).max(63).optional(),
    sort: z.enum(SORT_OPTIONS).default('expiresAt'),
  })
  .strict()
  .refine((query) => !(query.expiryState && query.status !== 'active'), {
    message: 'expiryState only applies to active resources',
    path: ['expiryState'],
  });
