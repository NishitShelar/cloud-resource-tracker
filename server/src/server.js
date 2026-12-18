import { loadEnv } from './config/env.js';
import { connectDb, disconnectDb } from './config/db.js';
import { createLogger } from './config/logger.js';
import { Resource } from './models/resource.model.js';
import { createApp } from './app.js';

let config;
try {
  config = loadEnv();
} catch (error) {
  // Logger needs config, so fall back to stderr for this one boot-time failure.
  console.error(error.message);
  process.exit(1);
}

const logger = createLogger(config.LOG_LEVEL);

try {
  await connectDb(config.MONGODB_URI);
} catch (error) {
  logger.fatal({ err: error }, 'Could not connect to MongoDB');
  process.exit(1);
}

// Make sure the unique partial index exists BEFORE accepting traffic. Without it the
// "one active name per environment" guarantee would silently not exist on a fresh database.
try {
  await Resource.init();
} catch (error) {
  logger.fatal({ err: error }, 'Could not create database indexes');
  process.exit(1);
}

const app = createApp({ config, logger });
const server = app.listen(config.PORT, () => {
  logger.info({ port: config.PORT }, 'Server listening');
});

async function shutdown(signal) {
  logger.info({ signal }, 'Shutting down');
  server.close(async () => {
    await disconnectDb();
    process.exit(0);
  });
}

process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));
