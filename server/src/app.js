import express from 'express';
import helmet from 'helmet';
import { requestId } from './middleware/requestId.js';
import { notFoundHandler, errorHandler } from './middleware/errorHandler.js';
import healthRoutes from './routes/health.routes.js';
import resourceRoutes from './routes/resource.routes.js';

/**
 * Builds the Express app. It takes config and a logger as arguments instead of
 * importing them, so tests can create as many isolated apps as they like.
 * Order matters: request id first, then parsers, then routes, then 404, then errors last.
 */
export function createApp({ config, logger }) {
  const app = express();

  app.disable('x-powered-by');
  app.locals.config = config;
  app.locals.logger = logger;

  app.use(requestId);
  app.use(helmet());
  app.use(express.json({ limit: '10kb' }));

  app.use(healthRoutes);
  app.use('/api/v1/resources', resourceRoutes);

  app.use(notFoundHandler);
  app.use(errorHandler);

  return app;
}
