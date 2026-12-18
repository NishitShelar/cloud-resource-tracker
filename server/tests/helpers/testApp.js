import { createApp } from '../../src/app.js';
import { createLogger } from '../../src/config/logger.js';

export const testConfig = Object.freeze({
  NODE_ENV: 'test',
  PORT: 0,
  LOG_LEVEL: 'silent',
  MONGODB_URI: 'mongodb://127.0.0.1:27017/unused-in-tests',
  RATE_LIMIT_WINDOW_MS: 60_000,
  RATE_LIMIT_MAX: 100_000, // effectively off, so ordinary tests never trip it
  WRITE_RATE_LIMIT_MAX: 100_000,
  TRUST_PROXY: 0,
  CORS_ORIGINS: ['http://allowed.test'],
});

/** A fresh, silent app for each test file. Pass config overrides (or a logger) to change behaviour. */
export function buildTestApp({ config = {}, logger = createLogger('silent') } = {}) {
  return createApp({ config: { ...testConfig, ...config }, logger });
}
