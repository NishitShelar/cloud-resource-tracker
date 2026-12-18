import { describe, it, expect } from 'vitest';
import express from 'express';
import request from 'supertest';
import { buildTestApp } from '../helpers/testApp.js';
import { requestId } from '../../src/middleware/requestId.js';
import { errorHandler } from '../../src/middleware/errorHandler.js';
import { ConflictError } from '../../src/errors/AppError.js';

describe('error contract', () => {
  const app = buildTestApp();

  it('answers an unknown route with the JSON 404 shape', async () => {
    const res = await request(app).get('/api/v1/nope');
    expect(res.status).toBe(404);
    expect(res.body.error).toMatchObject({ code: 'NOT_FOUND', details: [] });
    expect(typeof res.body.error.message).toBe('string');
    expect(res.body.error.requestId).toBe(res.headers['x-request-id']);
  });

  it('gives each request its own id', async () => {
    const a = await request(app).get('/nope');
    const b = await request(app).get('/nope');
    expect(a.headers['x-request-id']).not.toBe(b.headers['x-request-id']);
  });

  it('ignores a client-supplied request id', async () => {
    const res = await request(app).get('/nope').set('X-Request-Id', 'forged');
    expect(res.headers['x-request-id']).not.toBe('forged');
  });

  it('answers malformed JSON with 400 VALIDATION_ERROR', async () => {
    const res = await request(app)
      .post('/api/v1/nope')
      .set('Content-Type', 'application/json')
      .send('{"broken":');
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('VALIDATION_ERROR');
  });

  it('answers a body over 10 KB with 413 PAYLOAD_TOO_LARGE', async () => {
    const res = await request(app)
      .post('/api/v1/nope')
      .set('Content-Type', 'application/json')
      .send(JSON.stringify({ blob: 'x'.repeat(11 * 1024) }));
    expect(res.status).toBe(413);
    expect(res.body.error.code).toBe('PAYLOAD_TOO_LARGE');
  });

  it('does not send security-sensitive headers or fingerprints', async () => {
    const res = await request(app).get('/nope');
    expect(res.headers['x-powered-by']).toBeUndefined();
    expect(res.headers['x-content-type-options']).toBe('nosniff');
  });
});

describe('error handler in isolation', () => {
  function appThatThrows(error) {
    const app = express();
    app.use(requestId);
    app.get('/boom', () => {
      throw error;
    });
    app.use(errorHandler);
    return app;
  }

  it('hides the message and stack of an unexpected error behind a generic 500', async () => {
    const secret = new Error('connection string mongodb://user:hunter2@db failed');
    const res = await request(appThatThrows(secret)).get('/boom');
    expect(res.status).toBe(500);
    expect(res.body.error.code).toBe('INTERNAL_ERROR');
    expect(res.body.error.message).toBe('Something went wrong');
    const text = JSON.stringify(res.body);
    expect(text).not.toContain('hunter2');
    expect(text).not.toContain('at ');
    expect(text).not.toContain('stack');
  });

  it('passes a deliberate AppError through with its status and code', async () => {
    const res = await request(appThatThrows(new ConflictError('VERSION_CONFLICT', 'stale'))).get('/boom');
    expect(res.status).toBe(409);
    expect(res.body.error).toMatchObject({ code: 'VERSION_CONFLICT', message: 'stale' });
  });
});
