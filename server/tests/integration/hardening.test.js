import { describe, it, expect, beforeAll, afterAll, afterEach, vi } from 'vitest';
import request from 'supertest';
import pino from 'pino';
import { MongoMemoryServer } from 'mongodb-memory-server';
import { buildTestApp } from '../helpers/testApp.js';
import { connectDb, disconnectDb } from '../../src/config/db.js';
import { Resource } from '../../src/models/resource.model.js';

const ALLOWED = 'http://allowed.test';
const EVIL = 'http://evil.test';

let mongo;

beforeAll(async () => {
  mongo = await MongoMemoryServer.create();
  await connectDb(mongo.getUri());
  await Resource.init();
});

afterAll(async () => {
  await disconnectDb();
  await mongo.stop();
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe('rate limiting', () => {
  it('answers request N+1 with 429 RATE_LIMITED, the error contract and Retry-After', async () => {
    const app = buildTestApp({ config: { RATE_LIMIT_MAX: 3 } });

    for (let i = 0; i < 3; i += 1) {
      expect((await request(app).get('/api/v1/nope')).status).toBe(404);
    }
    const res = await request(app).get('/api/v1/nope');

    expect(res.status).toBe(429);
    expect(res.body.error).toMatchObject({ code: 'RATE_LIMITED', details: [] });
    expect(res.body.error.requestId).toBe(res.headers['x-request-id']);
    expect(Number(res.headers['retry-after'])).toBeGreaterThanOrEqual(1);
  });

  it('limits writes more tightly than reads, and leaves reads alone', async () => {
    const app = buildTestApp({ config: { WRITE_RATE_LIMIT_MAX: 2 } });
    const write = () => request(app).post('/api/v1/resources').send({});

    expect((await write()).status).toBe(400); // rejected for validation, but it counted
    expect((await write()).status).toBe(400);
    expect((await write()).status).toBe(429);

    expect((await request(app).get('/api/v1/resources')).status).toBe(200);
  });

  it('keeps counters per app instance (one test cannot starve another)', async () => {
    const first = buildTestApp({ config: { RATE_LIMIT_MAX: 1 } });
    const second = buildTestApp({ config: { RATE_LIMIT_MAX: 1 } });
    await request(first).get('/api/v1/nope');
    expect((await request(first).get('/api/v1/nope')).status).toBe(429);
    expect((await request(second).get('/api/v1/nope')).status).toBe(404);
  });

  it('never rate-limits the health check', async () => {
    const app = buildTestApp({ config: { RATE_LIMIT_MAX: 1, WRITE_RATE_LIMIT_MAX: 1 } });
    for (let i = 0; i < 5; i += 1) {
      expect((await request(app).get('/health')).status).toBe(200);
    }
  });
});

describe('CORS', () => {
  const app = buildTestApp();

  it('allows a listed origin and echoes that exact origin, never *', async () => {
    const res = await request(app).get('/api/v1/nope').set('Origin', ALLOWED);
    expect(res.headers['access-control-allow-origin']).toBe(ALLOWED);
  });

  it('sends no CORS headers to an origin that is not listed', async () => {
    const res = await request(app).get('/api/v1/nope').set('Origin', EVIL);
    expect(res.headers['access-control-allow-origin']).toBeUndefined();
    expect(res.headers['access-control-allow-credentials']).toBeUndefined();
  });

  it('answers a preflight from a listed origin and permits X-Actor', async () => {
    const res = await request(app)
      .options('/api/v1/resources')
      .set('Origin', ALLOWED)
      .set('Access-Control-Request-Method', 'POST')
      .set('Access-Control-Request-Headers', 'content-type,x-actor');
    expect(res.status).toBe(204);
    expect(res.headers['access-control-allow-origin']).toBe(ALLOWED);
    expect(res.headers['access-control-allow-headers'].toLowerCase()).toContain('x-actor');
    expect(res.headers['access-control-allow-methods']).not.toMatch(/DELETE|PUT/);
  });

  it('gives a preflight from an unlisted origin no permission', async () => {
    const res = await request(app)
      .options('/api/v1/resources')
      .set('Origin', EVIL)
      .set('Access-Control-Request-Method', 'POST');
    expect(res.headers['access-control-allow-origin']).toBeUndefined();
  });

  it('allows nobody when the allowlist is empty', async () => {
    const closed = buildTestApp({ config: { CORS_ORIGINS: [] } });
    const res = await request(closed).get('/api/v1/nope').set('Origin', ALLOWED);
    expect(res.headers['access-control-allow-origin']).toBeUndefined();
  });
});

describe('security headers', () => {
  it('sets the Helmet protections and hides the framework', async () => {
    const res = await request(buildTestApp()).get('/health');
    expect(res.headers['x-content-type-options']).toBe('nosniff');
    expect(res.headers['strict-transport-security']).toBeDefined();
    expect(res.headers['content-security-policy']).toBeDefined();
    expect(res.headers['x-frame-options']).toBeDefined();
    expect(res.headers['x-powered-by']).toBeUndefined();
  });
});

describe('error responses never leak internals', () => {
  const app = buildTestApp();
  const LEAKS = /stack|node_modules|\bat \S+ \(|E11000|MongoServerError|mongodb:\/\/|index:|dup key|ECONN|hunter2/i;

  async function expectClean(res, status) {
    expect(res.status).toBe(status);
    expect(res.body.error).toBeDefined();
    expect(Object.keys(res.body.error).sort()).toEqual(['code', 'details', 'message', 'requestId']);
    expect(JSON.stringify(res.body)).not.toMatch(LEAKS);
  }

  it('covers 400, 404, 409, 413 and 500 responses', async () => {
    const body = {
      resourceName: 'leak-check',
      environment: 'dev',
      type: 'vm',
      owner: 'priya',
      purpose: 'leak check',
      monthlyCostCents: 100,
      expiresAt: new Date(Date.now() + 86_400_000).toISOString(),
    };
    const create = () => request(app).post('/api/v1/resources').set('X-Actor', 'priya').send(body);

    await expectClean(await request(app).post('/api/v1/resources').send({}), 400); // missing X-Actor
    await expectClean(await request(app).get('/api/v1/resources/not-an-id'), 400);
    await expectClean(await request(app).get('/api/v1/resources/507f1f77bcf86cd799439011'), 404);
    await expectClean(await request(app).get('/api/v1/nowhere'), 404);

    expect((await create()).status).toBe(201);
    await expectClean(await create(), 409); // duplicate key must not surface driver text

    await expectClean(
      await request(app)
        .post('/api/v1/resources')
        .set('Content-Type', 'application/json')
        .send(JSON.stringify({ blob: 'x'.repeat(11 * 1024) })),
      413,
    );

    vi.spyOn(Resource, 'find').mockImplementation(() => {
      throw new Error('MongoServerError: connect ECONNREFUSED mongodb://user:hunter2@db:27017 at Object.<anonymous> (node_modules/x.js:1:1)');
    });
    await expectClean(await request(app).get('/api/v1/resources'), 500);
  });
});

describe('request logging', () => {
  function captureLogger() {
    const lines = [];
    const logger = pino({ level: 'info' }, { write: (line) => lines.push(JSON.parse(line)) });
    return { logger, lines };
  }
  const flush = () => new Promise((resolve) => setTimeout(resolve, 30));

  it('writes one structured line per request with request id, status and actor', async () => {
    const { logger, lines } = captureLogger();
    const app = buildTestApp({ logger });

    const res = await request(app).post('/api/v1/resources').set('X-Actor', 'priya').send({});
    await flush();

    const entry = lines.find((line) => line.requestId === res.headers['x-request-id']);
    expect(entry).toMatchObject({ method: 'POST', status: 400, actor: 'priya', msg: 'request rejected' });
    expect(entry.path).toBe('/api/v1/resources');
    expect(typeof entry.durationMs).toBe('number');
  });

  it('does not log query strings or request bodies', async () => {
    const { logger, lines } = captureLogger();
    const app = buildTestApp({ logger });

    await request(app).get('/api/v1/resources?search=SECRET-QUERY');
    await request(app)
      .post('/api/v1/resources')
      .set('X-Actor', 'priya')
      .send({ purpose: 'SECRET-BODY-TEXT' });
    await flush();

    expect(lines.length).toBeGreaterThanOrEqual(2);
    expect(JSON.stringify(lines)).not.toContain('SECRET-QUERY');
    expect(JSON.stringify(lines)).not.toContain('SECRET-BODY-TEXT');
  });

  it('logs the cause of a 500 on the server only, and marks the line as an error', async () => {
    const { logger, lines } = captureLogger();
    const app = buildTestApp({ logger });
    vi.spyOn(Resource, 'find').mockImplementation(() => {
      throw new Error('boom-internal-detail');
    });

    const res = await request(app).get('/api/v1/resources');
    await flush();

    expect(res.status).toBe(500);
    expect(JSON.stringify(res.body)).not.toContain('boom-internal-detail');
    expect(lines.some((line) => line.level === 50 && JSON.stringify(line).includes('boom-internal-detail'))).toBe(true);
  });
});
