import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import request from 'supertest';
import { MongoMemoryServer } from 'mongodb-memory-server';
import { buildTestApp } from '../helpers/testApp.js';
import { connectDb, disconnectDb } from '../../src/config/db.js';

// Order matters in this file: the first block runs before any database connection exists.
describe('GET /health without a database', () => {
  it('returns 503', async () => {
    const res = await request(buildTestApp()).get('/health');
    expect(res.status).toBe(503);
    expect(res.body).toEqual({ status: 'unavailable' });
  });
});

describe('GET /health with a database', () => {
  let mongo;

  beforeAll(async () => {
    mongo = await MongoMemoryServer.create();
    await connectDb(mongo.getUri());
  });

  afterAll(async () => {
    await disconnectDb();
    await mongo.stop();
  });

  it('returns 200', async () => {
    const res = await request(buildTestApp()).get('/health');
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ status: 'ok' });
  });
});
