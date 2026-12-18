import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    environment: 'node',
    include: ['tests/**/*.test.js'],
    // The first run downloads a MongoDB binary for mongodb-memory-server, so be generous.
    hookTimeout: 180000,
    testTimeout: 30000,
  },
});
