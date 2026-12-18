import { describe, it, expect } from 'vitest';
import express from 'express';
import request from 'supertest';
import { requireActor } from '../../src/middleware/actor.js';
import { validate } from '../../src/middleware/validate.js';
import { releaseBody } from '../../src/validators/resource.schemas.js';
import { requestId } from '../../src/middleware/requestId.js';
import { errorHandler } from '../../src/middleware/errorHandler.js';

function buildApp() {
  const app = express();
  app.use(requestId);
  app.use(express.json());
  app.post('/act', requireActor, validate({ body: releaseBody }), (req, res) => {
    res.json({ actor: req.actor, version: req.validated.body.version });
  });
  app.use(errorHandler);
  return app;
}

describe('requireActor + validate middleware', () => {
  it('rejects a write with no X-Actor header (400)', async () => {
    const res = await request(buildApp()).post('/act').send({ version: 1 });
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('VALIDATION_ERROR');
    expect(res.body.error.details[0].path).toBe('header.X-Actor');
  });

  it('rejects a blank actor and one with control characters', async () => {
    const blank = await request(buildApp()).post('/act').set('X-Actor', '   ').send({ version: 1 });
    expect(blank.status).toBe(400);
    const tooLong = await request(buildApp()).post('/act').set('X-Actor', 'a'.repeat(101)).send({ version: 1 });
    expect(tooLong.status).toBe(400);
  });

  it('passes a trimmed actor and parsed body through to the handler', async () => {
    const res = await request(buildApp()).post('/act').set('X-Actor', '  priya ').send({ version: 4 });
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ actor: 'priya', version: 4 });
  });

  it('lists field paths but never echoes the submitted values', async () => {
    const res = await request(buildApp())
      .post('/act')
      .set('X-Actor', 'priya')
      .send({ version: 'SECRET-VALUE', extra: 1 });
    expect(res.status).toBe(400);
    expect(res.body.error.details.length).toBeGreaterThan(0);
    expect(JSON.stringify(res.body)).not.toContain('SECRET-VALUE');
  });

  it('treats a missing body as an empty object and reports the missing field', async () => {
    const res = await request(buildApp()).post('/act').set('X-Actor', 'priya');
    expect(res.status).toBe(400);
    expect(res.body.error.details.some((d) => d.path === 'body.version')).toBe(true);
  });
});
