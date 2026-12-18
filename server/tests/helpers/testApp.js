import { createApp } from '../../src/app.js';
import { createLogger } from '../../src/config/logger.js';

export const testConfig = Object.freeze({
  NODE_ENV: 'test',
  PORT: 0,
  LOG_LEVEL: 'silent',
  MONGODB_URI: 'mongodb://127.0.0.1:27017/unused-in-tests',
  CORS_ORIGINS: [],
});

/** A fresh, silent app for each test file. */
export function buildTestApp() {
  return createApp({ config: testConfig, logger: createLogger('silent') });
}
