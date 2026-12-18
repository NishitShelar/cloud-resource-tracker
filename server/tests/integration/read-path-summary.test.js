import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import request from 'supertest';
import { MongoMemoryServer } from 'mongodb-memory-server';
import { buildTestApp } from '../helpers/testApp.js';
import { connectDb, disconnectDb } from '../../src/config/db.js';
import { Resource } from '../../src/models/resource.model.js';
import { getSummary } from '../../src/services/resource.service.js';

const HOUR = 3_600_000;
const DAY = 24 * HOUR;

let mongo;
let app;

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

let counter = 0;
function seed(overrides = {}) {
  counter += 1;
  return Resource.create({
    resourceName: `sum-${String(counter).padStart(3, '0')}`,
    environment: 'staging',
    type: 'vm',
    owner: 'priya',
    purpose: 'seed data',
    monthlyCostCents: 1000,
    expiresAt: new Date(Date.now() + 5 * DAY),
    ...overrides,
  });
}

const actor = 'priya';
const asActor = (req, name = actor) => req.set('X-Actor', name);

describe('GET /api/v1/resources/summary', () => {
  it('is all zeros for an empty ledger', async () => {
    const res = await request(app).get('/api/v1/resources/summary');
    expect(res.status).toBe(200);
    expect(res.body.data).toEqual({
      totalActive: 0,
      expiringWithin24h: 0,
      expired: 0,
      monthlyCostCents: { total: 0, byEnvironment: { dev: 0, staging: 0, prod: 0 } },
    });
  });

  it('matches a hand-computed fixture, counting expired cost and ignoring released rows', async () => {
    await seed({ environment: 'dev', monthlyCostCents: 1000, expiresAt: new Date(Date.now() + 10 * DAY) }); // ok
    await seed({ environment: 'staging', monthlyCostCents: 2500, expiresAt: new Date(Date.now() + 2 * HOUR) }); // expiring
    await seed({ environment: 'staging', monthlyCostCents: 4000, expiresAt: new Date(Date.now() - 3 * HOUR) }); // expired
    await seed({ environment: 'prod', monthlyCostCents: 70000, expiresAt: new Date(Date.now() + 30 * DAY) }); // ok
    await seed({ environment: 'prod', monthlyCostCents: 99999, status: 'released', releasedAt: new Date() }); // ignored

    const res = await request(app).get('/api/v1/resources/summary');
    expect(res.status).toBe(200);
    expect(res.body.data).toEqual({
      totalActive: 3, // dev ok + staging expiring + prod ok (expired is counted separately)
      expiringWithin24h: 1,
      expired: 1,
      monthlyCostCents: {
        total: 77500, // 1000 + 2500 + 4000 + 70000
        byEnvironment: { dev: 1000, staging: 6500, prod: 70000 },
      },
    });
  });

  it('uses the same boundaries as the list filters (fixed clock)', async () => {
    const now = new Date('2026-12-18T12:00:00.000Z');
    const at = (ms) => new Date(now.getTime() + ms);
    await seed({ expiresAt: at(0) }); // expired
    await seed({ expiresAt: at(24 * HOUR) }); // expiring (inclusive)
    await seed({ expiresAt: at(24 * HOUR + 60_000) }); // ok

    const summary = await getSummary(now);
    expect(summary.expired).toBe(1);
    expect(summary.expiringWithin24h).toBe(1);
    expect(summary.totalActive).toBe(2);
  });

  it('drops a resource from the numbers once it is released', async () => {
    const doc = await seed({ environment: 'dev', monthlyCostCents: 5000 });
    await asActor(request(app).post(`/api/v1/resources/${doc.id}/release`)).send({ version: 1 });

    const res = await request(app).get('/api/v1/resources/summary');
    expect(res.body.data.totalActive).toBe(0);
    expect(res.body.data.monthlyCostCents.total).toBe(0);
  });

  it('is not mistaken for a resource id', async () => {
    const res = await request(app).get('/api/v1/resources/summary');
    expect(res.status).toBe(200);
    expect(res.body.error).toBeUndefined();
  });
});

describe('GET /api/v1/resources/:id', () => {
  it('returns one resource with its computed expiry state and no history', async () => {
    const doc = await seed({ expiresAt: new Date(Date.now() - HOUR) });
    const res = await request(app).get(`/api/v1/resources/${doc.id}`);
    expect(res.status).toBe(200);
    expect(res.body.data).toMatchObject({ id: doc.id, expiryState: 'expired', version: 1 });
    expect(res.body.data.history).toBeUndefined();
  });

  it('answers 404 for an unknown id and 400 for a malformed one', async () => {
    const missing = await request(app).get('/api/v1/resources/507f1f77bcf86cd799439011');
    expect(missing.status).toBe(404);
    expect(missing.body.error.code).toBe('NOT_FOUND');

    const malformed = await request(app).get('/api/v1/resources/not-an-id');
    expect(malformed.status).toBe(400);
  });
});

describe('GET /api/v1/resources/:id/history', () => {
  it('returns the full audit trail newest first, naming who did each step', async () => {
    const created = await asActor(request(app).post('/api/v1/resources'), 'priya').send({
      resourceName: 'audit-me',
      environment: 'dev',
      type: 'redis',
      owner: 'priya',
      purpose: 'history test',
      monthlyCostCents: 100,
      expiresAt: new Date(Date.now() + 2 * DAY).toISOString(),
    });
    const id = created.body.data.id;

    await asActor(request(app).patch(`/api/v1/resources/${id}`), 'sam').send({ version: 1, owner: 'sam' });
    await asActor(request(app).post(`/api/v1/resources/${id}/extend`), 'alex').send({
      version: 2,
      expiresAt: new Date(Date.now() + 9 * DAY).toISOString(),
    });
    await asActor(request(app).post(`/api/v1/resources/${id}/release`), 'jo').send({ version: 3 });

    const res = await request(app).get(`/api/v1/resources/${id}/history`);
    expect(res.status).toBe(200);
    expect(res.body.data.map((e) => [e.action, e.actor])).toEqual([
      ['released', 'jo'],
      ['extended', 'alex'],
      ['updated', 'sam'],
      ['created', 'priya'],
    ]);
    expect(res.body.data[2].changes).toEqual([{ field: 'owner', from: 'priya', to: 'sam' }]);
    expect(Object.keys(res.body.data[0]).sort()).toEqual(['action', 'actor', 'at', 'changes']);
  });

  it('answers 404 for an unknown resource and 400 for a malformed id', async () => {
    expect((await request(app).get('/api/v1/resources/507f1f77bcf86cd799439011/history')).status).toBe(404);
    expect((await request(app).get('/api/v1/resources/zzz/history')).status).toBe(400);
  });
});
