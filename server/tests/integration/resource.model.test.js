import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import { MongoMemoryServer } from 'mongodb-memory-server';
import { connectDb, disconnectDb } from '../../src/config/db.js';
import { Resource } from '../../src/models/resource.model.js';

let mongo;

function validDoc(overrides = {}) {
  return {
    resourceName: 'payments-api',
    environment: 'staging',
    type: 'vm',
    owner: 'priya',
    purpose: 'Load testing',
    monthlyCostCents: 4500,
    expiresAt: new Date(Date.now() + 86_400_000),
    ...overrides,
  };
}

beforeAll(async () => {
  mongo = await MongoMemoryServer.create();
  await connectDb(mongo.getUri());
  await Resource.init();
});

afterAll(async () => {
  await disconnectDb();
  await mongo.stop();
});

beforeEach(async () => {
  await Resource.deleteMany({});
});

describe('Resource model', () => {
  it('creates both indexes, the name index being unique and partial on active', async () => {
    const indexes = await Resource.collection.indexes();
    const byName = Object.fromEntries(indexes.map((i) => [i.name, i]));

    expect(byName.unique_active_name_per_environment).toMatchObject({
      key: { environment: 1, resourceName: 1 },
      unique: true,
      partialFilterExpression: { status: 'active' },
    });
    expect(byName.status_expiresAt_id.key).toEqual({ status: 1, expiresAt: 1, _id: 1 });
  });

  it('applies defaults: active, version 1, no releasedAt, empty history', async () => {
    const doc = await Resource.create(validDoc());
    expect(doc.status).toBe('active');
    expect(doc.version).toBe(1);
    expect(doc.releasedAt).toBeNull();
    expect(doc.history).toHaveLength(0);
  });

  it('normalises the name so case variants collide in the unique index', async () => {
    await Resource.create(validDoc({ resourceName: '  Payments-API ' }));
    await expect(Resource.create(validDoc({ resourceName: 'PAYMENTS-api' }))).rejects.toMatchObject({
      code: 11000,
    });
  });

  it('allows the same name in a different environment', async () => {
    await Resource.create(validDoc({ environment: 'staging' }));
    await expect(Resource.create(validDoc({ environment: 'dev' }))).resolves.toBeTruthy();
  });

  it('allows the name again once the previous holder is released', async () => {
    const first = await Resource.create(validDoc());
    await Resource.updateOne({ _id: first._id }, { $set: { status: 'released', releasedAt: new Date() } });
    await expect(Resource.create(validDoc())).resolves.toBeTruthy();
  });

  it('keeps an expired but unreleased resource holding its name', async () => {
    await Resource.create(validDoc({ expiresAt: new Date(Date.now() - 86_400_000) }));
    await expect(Resource.create(validDoc())).rejects.toMatchObject({ code: 11000 });
  });

  it('rejects a non-integer cost and an invalid environment', async () => {
    await expect(Resource.create(validDoc({ monthlyCostCents: 12.5 }))).rejects.toThrow();
    await expect(Resource.create(validDoc({ environment: 'qa' }))).rejects.toThrow();
  });
});
