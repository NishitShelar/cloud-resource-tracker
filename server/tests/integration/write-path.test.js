import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import request from 'supertest';
import { MongoMemoryServer } from 'mongodb-memory-server';
import { buildTestApp } from '../helpers/testApp.js';
import { connectDb, disconnectDb } from '../../src/config/db.js';
import { Resource } from '../../src/models/resource.model.js';

const DAY = 86_400_000;
const inDays = (days) => new Date(Date.now() + days * DAY).toISOString();

let mongo;
let app;

function newBody(overrides = {}) {
  return {
    resourceName: 'payments-api',
    environment: 'staging',
    type: 'vm',
    owner: 'priya',
    purpose: 'Load testing the refund flow',
    monthlyCostCents: 4500,
    expiresAt: inDays(7),
    ...overrides,
  };
}

const post = (path, body, actor = 'priya') => request(app).post(path).set('X-Actor', actor).send(body);
const patch = (path, body, actor = 'priya') => request(app).patch(path).set('X-Actor', actor).send(body);

async function createResource(overrides) {
  const res = await post('/api/v1/resources', newBody(overrides));
  expect(res.status).toBe(201);
  return res.body.data;
}

const historyOf = async (id) => (await Resource.findById(id).lean()).history;

beforeAll(async () => {
  mongo = await MongoMemoryServer.create();
  await connectDb(mongo.getUri());
  await Resource.init();
  app = buildTestApp();
});

afterAll(async () => {
  await disconnectDb();
  await mongo.stop();
});

beforeEach(async () => {
  await Resource.deleteMany({});
});

describe('POST /api/v1/resources (create)', () => {
  it('creates a resource: 201, Location, version 1, computed expiryState, no history in the response', async () => {
    const res = await post('/api/v1/resources', newBody({ resourceName: ' Payments-API ' }));

    expect(res.status).toBe(201);
    expect(res.headers.location).toBe(`/api/v1/resources/${res.body.data.id}`);
    expect(res.body.data).toMatchObject({
      resourceName: 'payments-api',
      environment: 'staging',
      status: 'active',
      expiryState: 'ok',
      version: 1,
      releasedAt: null,
    });
    expect(res.body.data.history).toBeUndefined();
    expect(res.body.data._id).toBeUndefined();
  });

  it('records exactly one "created" history entry naming the actor', async () => {
    const created = await createResource();
    const history = await historyOf(created.id);
    expect(history).toHaveLength(1);
    expect(history[0]).toMatchObject({ action: 'created', actor: 'priya' });
  });

  it('answers 400 without an X-Actor header', async () => {
    const res = await request(app).post('/api/v1/resources').send(newBody());
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('VALIDATION_ERROR');
  });

  it('with 20 simultaneous claims of one name: exactly one 201 and nineteen 409s', async () => {
    const results = await Promise.all(
      Array.from({ length: 20 }, (_, i) => post('/api/v1/resources', newBody({ owner: `engineer-${i}` }), `engineer-${i}`)),
    );

    const statuses = results.map((r) => r.status);
    expect(statuses.filter((s) => s === 201)).toHaveLength(1);
    expect(statuses.filter((s) => s === 409)).toHaveLength(19);
    for (const r of results.filter((r) => r.status === 409)) {
      expect(r.body.error.code).toBe('DUPLICATE_ACTIVE_RESOURCE');
    }
    expect(await Resource.countDocuments({ resourceName: 'payments-api', status: 'active' })).toBe(1);
  });

  it('treats name case variants as the same name', async () => {
    await createResource({ resourceName: 'Payments-API' });
    const res = await post('/api/v1/resources', newBody({ resourceName: 'payments-api' }));
    expect(res.status).toBe(409);
  });

  it('allows the same name in a different environment', async () => {
    await createResource({ environment: 'staging' });
    const res = await post('/api/v1/resources', newBody({ environment: 'dev' }));
    expect(res.status).toBe(201);
  });

  it.each([
    ['an expiry in the past', { expiresAt: inDays(-1) }],
    ['an expiry over 90 days away', { expiresAt: inDays(91) }],
    ['a smuggled status field', { status: 'released' }],
    ['a smuggled version field', { version: 50 }],
    ['an operator object as the name', { resourceName: { $ne: null } }],
    ['a float cost', { monthlyCostCents: 10.5 }],
    ['an unknown environment', { environment: 'qa' }],
  ])('answers 400 for %s', async (_label, overrides) => {
    const res = await post('/api/v1/resources', newBody(overrides));
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('VALIDATION_ERROR');
    expect(await Resource.countDocuments()).toBe(0);
  });
});

describe('PATCH /api/v1/resources/:id (update)', () => {
  it('changes editable fields, bumps the version and appends one history entry with from/to', async () => {
    const created = await createResource();
    const res = await patch(`/api/v1/resources/${created.id}`, { version: 1, owner: 'sam', monthlyCostCents: 9900 }, 'sam');

    expect(res.status).toBe(200);
    expect(res.body.data).toMatchObject({ owner: 'sam', monthlyCostCents: 9900, version: 2 });

    const history = await historyOf(created.id);
    expect(history).toHaveLength(2);
    expect(history[1]).toMatchObject({ action: 'updated', actor: 'sam' });
    expect(history[1].changes).toEqual(
      expect.arrayContaining([
        { field: 'owner', from: 'priya', to: 'sam' },
        { field: 'monthlyCostCents', from: 4500, to: 9900 },
      ]),
    );
  });

  it('answers 409 VERSION_CONFLICT for a stale version and changes nothing', async () => {
    const created = await createResource();
    await patch(`/api/v1/resources/${created.id}`, { version: 1, owner: 'sam' });

    const stale = await patch(`/api/v1/resources/${created.id}`, { version: 1, owner: 'alex' });
    expect(stale.status).toBe(409);
    expect(stale.body.error.code).toBe('VERSION_CONFLICT');

    const stored = await Resource.findById(created.id).lean();
    expect(stored.owner).toBe('sam');
    expect(stored.history).toHaveLength(2);
  });

  it('lets exactly one of two simultaneous edits win', async () => {
    const created = await createResource();
    const [a, b] = await Promise.all([
      patch(`/api/v1/resources/${created.id}`, { version: 1, owner: 'sam' }, 'sam'),
      patch(`/api/v1/resources/${created.id}`, { version: 1, owner: 'alex' }, 'alex'),
    ]);

    expect([a.status, b.status].sort()).toEqual([200, 409]);
    const stored = await Resource.findById(created.id).lean();
    expect(stored.version).toBe(2);
    expect(stored.history).toHaveLength(2);
  });

  it('does not bump the version or add history when nothing actually changes', async () => {
    const created = await createResource();
    const res = await patch(`/api/v1/resources/${created.id}`, { version: 1, owner: 'priya' });
    expect(res.status).toBe(200);
    expect(res.body.data.version).toBe(1);
    expect(await historyOf(created.id)).toHaveLength(1);
  });

  it.each([
    ['resourceName (identity)', { resourceName: 'other-name' }],
    ['environment (identity)', { environment: 'prod' }],
    ['expiresAt (use /extend)', { expiresAt: inDays(5) }],
    ['status', { status: 'released' }],
    ['no editable field at all', {}],
  ])('answers 400 when the body contains %s', async (_label, extra) => {
    const created = await createResource();
    const res = await patch(`/api/v1/resources/${created.id}`, { version: 1, ...extra });
    expect(res.status).toBe(400);
  });

  it('answers 404 for an unknown id and 400 for a malformed id', async () => {
    const missing = await patch('/api/v1/resources/507f1f77bcf86cd799439011', { version: 1, owner: 'sam' });
    expect(missing.status).toBe(404);
    expect(missing.body.error.code).toBe('NOT_FOUND');

    const malformed = await patch('/api/v1/resources/not-an-id', { version: 1, owner: 'sam' });
    expect(malformed.status).toBe(400);
  });
});

describe('POST /api/v1/resources/:id/extend', () => {
  it('moves expiresAt later, bumps the version and records an "extended" entry', async () => {
    const created = await createResource({ expiresAt: inDays(3) });
    const newExpiry = inDays(10);
    const res = await post(`/api/v1/resources/${created.id}/extend`, { version: 1, expiresAt: newExpiry }, 'sam');

    expect(res.status).toBe(200);
    expect(res.body.data.version).toBe(2);
    expect(new Date(res.body.data.expiresAt).toISOString()).toBe(new Date(newExpiry).toISOString());

    const history = await historyOf(created.id);
    expect(history).toHaveLength(2);
    expect(history[1]).toMatchObject({ action: 'extended', actor: 'sam' });
    expect(history[1].changes[0].field).toBe('expiresAt');
  });

  it('rejects an expiry that is not later than the current one', async () => {
    const created = await createResource({ expiresAt: inDays(10) });
    const res = await post(`/api/v1/resources/${created.id}/extend`, { version: 1, expiresAt: inDays(5) });
    expect(res.status).toBe(400);
    expect((await Resource.findById(created.id).lean()).version).toBe(1);
  });

  it('rejects an expiry more than 90 days from now', async () => {
    const created = await createResource();
    const res = await post(`/api/v1/resources/${created.id}/extend`, { version: 1, expiresAt: inDays(95) });
    expect(res.status).toBe(400);
  });

  it('can renew an already-expired (but unreleased) resource', async () => {
    const expired = await Resource.create({ ...newBody(), expiresAt: new Date(Date.now() - 2 * DAY) });
    const res = await post(`/api/v1/resources/${expired.id}/extend`, { version: 1, expiresAt: inDays(14) });
    expect(res.status).toBe(200);
    expect(res.body.data.expiryState).toBe('ok');
  });

  it('answers 409 VERSION_CONFLICT for a stale version', async () => {
    const created = await createResource();
    await patch(`/api/v1/resources/${created.id}`, { version: 1, owner: 'sam' });
    const res = await post(`/api/v1/resources/${created.id}/extend`, { version: 1, expiresAt: inDays(20) });
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('VERSION_CONFLICT');
  });
});

describe('POST /api/v1/resources/:id/release', () => {
  it('releases: status released, releasedAt set, version bumped, one "released" entry', async () => {
    const created = await createResource();
    const res = await post(`/api/v1/resources/${created.id}/release`, { version: 1 }, 'sam');

    expect(res.status).toBe(200);
    expect(res.body.data).toMatchObject({ status: 'released', expiryState: null, version: 2 });
    expect(res.body.data.releasedAt).toBeTruthy();

    const history = await historyOf(created.id);
    expect(history).toHaveLength(2);
    expect(history[1]).toMatchObject({ action: 'released', actor: 'sam' });
  });

  it('locks a released resource: update, extend and release all answer 409 RESOURCE_RELEASED', async () => {
    const created = await createResource();
    await post(`/api/v1/resources/${created.id}/release`, { version: 1 });

    // Even with a stale version, "released" is the reason reported.
    const attempts = [
      patch(`/api/v1/resources/${created.id}`, { version: 2, owner: 'sam' }),
      post(`/api/v1/resources/${created.id}/extend`, { version: 2, expiresAt: inDays(20) }),
      post(`/api/v1/resources/${created.id}/release`, { version: 1 }),
    ];
    for (const res of await Promise.all(attempts)) {
      expect(res.status).toBe(409);
      expect(res.body.error.code).toBe('RESOURCE_RELEASED');
    }
    expect(await historyOf(created.id)).toHaveLength(2);
  });

  it('frees the name: it can be claimed again after release, while the old row stays', async () => {
    const created = await createResource();
    await post(`/api/v1/resources/${created.id}/release`, { version: 1 });

    const again = await post('/api/v1/resources', newBody({ owner: 'sam' }));
    expect(again.status).toBe(201);
    expect(again.body.data.id).not.toBe(created.id);
    expect(await Resource.countDocuments({ resourceName: 'payments-api' })).toBe(2);
  });

  it('lets exactly one of two simultaneous releases win', async () => {
    const created = await createResource();
    const [a, b] = await Promise.all([
      post(`/api/v1/resources/${created.id}/release`, { version: 1 }, 'sam'),
      post(`/api/v1/resources/${created.id}/release`, { version: 1 }, 'alex'),
    ]);
    expect([a.status, b.status].sort()).toEqual([200, 409]);
    expect(await historyOf(created.id)).toHaveLength(2);
  });
});

describe('what the API deliberately does not offer', () => {
  it('has no DELETE endpoint, so history cannot be destroyed through the API', async () => {
    const created = await createResource();
    const res = await request(app).delete(`/api/v1/resources/${created.id}`).set('X-Actor', 'priya');
    expect(res.status).toBe(404);
    expect(await Resource.countDocuments()).toBe(1);
  });
});
