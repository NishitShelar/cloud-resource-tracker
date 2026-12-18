import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import request from 'supertest';
import { MongoMemoryServer } from 'mongodb-memory-server';
import { buildTestApp } from '../helpers/testApp.js';
import { connectDb, disconnectDb } from '../../src/config/db.js';
import { Resource } from '../../src/models/resource.model.js';
import { listResources } from '../../src/services/resource.service.js';
import { listQuery } from '../../src/validators/resource.schemas.js';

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
/** Inserts a resource directly (bypassing the API) so tests can place expiry exactly where they want. */
function seed(overrides = {}) {
  counter += 1;
  return Resource.create({
    resourceName: `res-${String(counter).padStart(3, '0')}`,
    environment: 'staging',
    type: 'vm',
    owner: 'priya',
    purpose: 'seed data',
    monthlyCostCents: 1000,
    expiresAt: new Date(Date.now() + 5 * DAY),
    ...overrides,
  });
}

const list = (query = '') => request(app).get(`/api/v1/resources${query}`);

describe('GET /api/v1/resources', () => {
  it('returns data and meta, without history, without needing X-Actor', async () => {
    await seed();
    const res = await list();
    expect(res.status).toBe(200);
    expect(res.body.meta).toEqual({ page: 1, limit: 20, total: 1, totalPages: 1 });
    expect(res.body.data).toHaveLength(1);
    expect(res.body.data[0].history).toBeUndefined();
    expect(res.body.data[0]).toMatchObject({ status: 'active', expiryState: 'ok' });
  });

  it('returns an empty page for an empty ledger', async () => {
    const res = await list();
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ data: [], meta: { page: 1, limit: 20, total: 0, totalPages: 0 } });
  });

  it('shows only active resources by default; status=released and status=all widen it', async () => {
    await seed();
    await seed({ status: 'released', releasedAt: new Date() });

    expect((await list()).body.meta.total).toBe(1);
    expect((await list('?status=released')).body.meta.total).toBe(1);
    expect((await list('?status=all')).body.meta.total).toBe(2);
  });

  it('sorts by soonest expiry by default and supports other sorts', async () => {
    await seed({ resourceName: 'later', expiresAt: new Date(Date.now() + 9 * DAY) });
    await seed({ resourceName: 'sooner', expiresAt: new Date(Date.now() + 2 * DAY) });

    const byExpiry = await list();
    expect(byExpiry.body.data.map((r) => r.resourceName)).toEqual(['sooner', 'later']);

    const byNameDesc = await list('?sort=-resourceName');
    expect(byNameDesc.body.data.map((r) => r.resourceName)).toEqual(['sooner', 'later']);

    const byNameAsc = await list('?sort=resourceName');
    expect(byNameAsc.body.data.map((r) => r.resourceName)).toEqual(['later', 'sooner']);
  });

  it('filters by environment, type and owner', async () => {
    await seed({ environment: 'dev', type: 'redis', owner: 'sam' });
    await seed({ environment: 'prod', type: 'database', owner: 'priya' });

    expect((await list('?environment=dev')).body.data).toHaveLength(1);
    expect((await list('?type=database')).body.data[0].environment).toBe('prod');
    expect((await list('?owner=sam')).body.data[0].type).toBe('redis');
    expect((await list('?environment=dev&owner=priya')).body.meta.total).toBe(0);
  });

  it('searches by name prefix, case-insensitively, treating regex characters literally', async () => {
    await seed({ resourceName: 'payments-api' });
    await seed({ resourceName: 'payments.worker' });
    await seed({ resourceName: 'search-index' });

    expect((await list('?search=PAY')).body.meta.total).toBe(2);
    expect((await list('?search=payments.')).body.meta.total).toBe(1);
    // ".*" would match everything if it were treated as a regex.
    expect((await list('?search=.*')).body.meta.total).toBe(0);
    expect((await list('?search=ndex')).body.meta.total).toBe(0); // prefix, not substring
  });

  it('paginates without repeating or losing rows, even when sort values tie', async () => {
    const sameExpiry = new Date(Date.now() + 3 * DAY);
    for (let i = 0; i < 25; i += 1) {
      await seed({ expiresAt: sameExpiry });
    }

    const page1 = await list('?limit=10&page=1');
    const page2 = await list('?limit=10&page=2');
    const page3 = await list('?limit=10&page=3');
    const beyond = await list('?limit=10&page=4');

    expect(page1.body.meta).toEqual({ page: 1, limit: 10, total: 25, totalPages: 3 });
    expect(page3.body.data).toHaveLength(5);
    expect(beyond.body.data).toHaveLength(0);

    const ids = [...page1.body.data, ...page2.body.data, ...page3.body.data].map((r) => r.id);
    expect(ids).toHaveLength(25);
    expect(new Set(ids).size).toBe(25);
  });

  it('filters by expiryState and rejects it for non-active status', async () => {
    await seed({ expiresAt: new Date(Date.now() - 2 * HOUR) });
    await seed({ expiresAt: new Date(Date.now() + 2 * HOUR) });
    await seed({ expiresAt: new Date(Date.now() + 3 * DAY) });

    expect((await list('?expiryState=expired')).body.data.map((r) => r.expiryState)).toEqual(['expired']);
    expect((await list('?expiryState=expiring')).body.data.map((r) => r.expiryState)).toEqual(['expiring']);
    expect((await list('?expiryState=ok')).body.data.map((r) => r.expiryState)).toEqual(['ok']);
    expect((await list('?expiryState=expired&status=released')).status).toBe(400);
  });
});

describe('GET /api/v1/resources: hostile and malformed queries', () => {
  beforeEach(async () => {
    await seed({ owner: 'priya' });
    await seed({ owner: 'sam' });
  });

  it.each([
    ['an operator-style key', '?owner[$ne]=x'],
    ['a repeated parameter', '?owner=a&owner=b'],
    ['an unknown parameter', '?password=1'],
    ['a sort field outside the allowlist', '?sort=owner'],
    ['sorting by a hidden field', '?sort=history'],
    ['limit above 100', '?limit=101'],
    ['limit of zero', '?limit=0'],
    ['page of zero', '?page=0'],
    ['a non-numeric page', '?page=abc'],
    ['an unknown environment', '?environment=qa'],
    ['an empty search', '?search='],
  ])('answers 400 for %s and leaks nothing', async (_label, query) => {
    const res = await list(query);
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('VALIDATION_ERROR');
  });

  it('does not let an operator in a query string widen the result', async () => {
    const res = await list('?owner[$ne]=nobody');
    expect(res.status).toBe(400);
    expect(res.body.data).toBeUndefined();
  });
});

describe('listResources with a fixed clock (expiry boundaries)', () => {
  const now = new Date('2026-12-18T12:00:00.000Z');
  const query = (expiryState) => listQuery.parse({ expiryState });
  const at = (ms) => new Date(now.getTime() + ms);

  it('puts each resource in exactly one bucket at the 0 and 24-hour boundaries', async () => {
    await seed({ resourceName: 'past', expiresAt: at(-1000) });
    await seed({ resourceName: 'exactly-now', expiresAt: at(0) });
    await seed({ resourceName: 'in-1s', expiresAt: at(1000) });
    await seed({ resourceName: 'in-23h59m', expiresAt: at(24 * HOUR - 60_000) });
    await seed({ resourceName: 'in-exactly-24h', expiresAt: at(24 * HOUR) });
    await seed({ resourceName: 'in-24h01m', expiresAt: at(24 * HOUR + 60_000) });

    const names = async (state) =>
      (await listResources(query(state), now)).data.map((r) => r.resourceName).sort();

    expect(await names('expired')).toEqual(['exactly-now', 'past']);
    expect(await names('expiring')).toEqual(['in-1s', 'in-23h59m', 'in-exactly-24h']);
    expect(await names('ok')).toEqual(['in-24h01m']);

    // The computed state in each row agrees with the filter that selected it.
    const all = (await listResources(listQuery.parse({}), now)).data;
    expect(Object.fromEntries(all.map((r) => [r.resourceName, r.expiryState]))).toEqual({
      past: 'expired',
      'exactly-now': 'expired',
      'in-1s': 'expiring',
      'in-23h59m': 'expiring',
      'in-exactly-24h': 'expiring',
      'in-24h01m': 'ok',
    });
  });
});
