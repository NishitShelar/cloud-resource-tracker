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
