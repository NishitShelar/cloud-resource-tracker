import { describe, it, expect } from 'vitest';
import { createBody, updateBody, extendBody, releaseBody, idParams } from '../../src/validators/resource.schemas.js';

const validCreate = {
  resourceName: '  Payments-API ',
  environment: 'staging',
  type: 'vm',
  owner: ' priya ',
  purpose: 'Load testing',
  monthlyCostCents: 4500,
  expiresAt: '2026-12-20T12:00:00Z',
};

describe('createBody', () => {
  it('accepts a valid body and normalises name, owner and date', () => {
    const parsed = createBody.parse(validCreate);
    expect(parsed.resourceName).toBe('payments-api');
    expect(parsed.owner).toBe('priya');
    expect(parsed.expiresAt).toBeInstanceOf(Date);
  });

  it.each([
    ['unknown field', { ...validCreate, status: 'released' }],
    ['version smuggled in', { ...validCreate, version: 9 }],
    ['history smuggled in', { ...validCreate, history: [] }],
    ['bad environment', { ...validCreate, environment: 'qa' }],
    ['bad type', { ...validCreate, type: 'toaster' }],
    ['name with spaces', { ...validCreate, resourceName: 'my db' }],
    ['one-char name', { ...validCreate, resourceName: 'a' }],
    ['float cost', { ...validCreate, monthlyCostCents: 10.5 }],
    ['negative cost', { ...validCreate, monthlyCostCents: -1 }],
    ['cost as string', { ...validCreate, monthlyCostCents: '100' }],
    ['empty owner', { ...validCreate, owner: '   ' }],
    ['date without timezone', { ...validCreate, expiresAt: '2026-12-20T12:00:00' }],
    ['date as number', { ...validCreate, expiresAt: 1798000000000 }],
    ['missing field', { ...validCreate, purpose: undefined }],
  ])('rejects %s', (_label, body) => {
    expect(createBody.safeParse(body).success).toBe(false);
  });

  it('rejects NoSQL operator objects where a string is expected', () => {
    expect(createBody.safeParse({ ...validCreate, resourceName: { $ne: null } }).success).toBe(false);
    expect(createBody.safeParse({ ...validCreate, owner: { $gt: '' } }).success).toBe(false);
  });
});

describe('updateBody', () => {
  it('accepts version plus one editable field', () => {
    expect(updateBody.safeParse({ version: 2, owner: 'sam' }).success).toBe(true);
  });

  it('rejects a body with only a version', () => {
    expect(updateBody.safeParse({ version: 2 }).success).toBe(false);
  });

  it.each([
    ['identity field resourceName', { version: 1, resourceName: 'x1' }],
    ['identity field environment', { version: 1, environment: 'dev' }],
    ['expiresAt (use /extend)', { version: 1, expiresAt: '2026-12-20T12:00:00Z' }],
    ['status', { version: 1, status: 'released' }],
    ['missing version', { owner: 'sam' }],
    ['string version', { version: '1', owner: 'sam' }],
  ])('rejects %s', (_label, body) => {
    expect(updateBody.safeParse(body).success).toBe(false);
  });
});

describe('extendBody and releaseBody', () => {
  it('extend needs version and an ISO date with timezone', () => {
    expect(extendBody.safeParse({ version: 1, expiresAt: '2026-12-25T00:00:00Z' }).success).toBe(true);
    expect(extendBody.safeParse({ version: 1 }).success).toBe(false);
    expect(extendBody.safeParse({ version: 1, expiresAt: 'tomorrow' }).success).toBe(false);
  });

  it('release needs exactly a version', () => {
    expect(releaseBody.safeParse({ version: 3 }).success).toBe(true);
    expect(releaseBody.safeParse({ version: 3, force: true }).success).toBe(false);
    expect(releaseBody.safeParse({}).success).toBe(false);
  });
});

describe('idParams', () => {
  it('accepts a 24-hex id and rejects anything else', () => {
    expect(idParams.safeParse({ id: '507f1f77bcf86cd799439011' }).success).toBe(true);
    expect(idParams.safeParse({ id: 'abc' }).success).toBe(false);
    expect(idParams.safeParse({ id: '507f1f77bcf86cd79943901z' }).success).toBe(false);
  });
});
