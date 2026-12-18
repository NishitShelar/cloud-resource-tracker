import express from 'express';
import helmet from 'helmet';
import cors from 'cors';
import { requestId } from './middleware/requestId.js';
import { requestLogger } from './middleware/requestLogger.js';
import { createRateLimiters } from './middleware/rateLimit.js';
import { notFoundHandler, errorHandler } from './middleware/errorHandler.js';
import healthRoutes from './routes/health.routes.js';
import resourceRoutes from './routes/resource.routes.js';

/**
 * Builds the Express app. It takes config and a logger as arguments instead of
 * importing them, so tests can create as many isolated apps as they like.
 * Order matters: request id and logging first, then headers/CORS, then limits and parsers,
 * then routes, then 404, then the error handler last.
 */
export function createApp({ config, logger }) {
  const app = express();

  app.disable('x-powered-by');
  // Only trust X-Forwarded-For when told how many proxies sit in front; otherwise clients could fake their IP.
  app.set('trust proxy', config.TRUST_PROXY > 0 ? config.TRUST_PROXY : false);
  app.locals.config = config;
  app.locals.logger = logger;

  const limiters = createRateLimiters(config);

  app.use(requestId);
  app.use(requestLogger);
  app.use(helmet());
  // Browsers may call the API only from origins on the allowlist. Others get no CORS headers and are blocked.
  app.use(
    cors({
      origin: config.CORS_ORIGINS,
      methods: ['GET', 'POST', 'PATCH', 'OPTIONS'],
      allowedHeaders: ['Content-Type', 'X-Actor'],
      exposedHeaders: ['X-Request-Id', 'Retry-After', 'Location'],
      maxAge: 600,
    }),
  );

  app.use(healthRoutes);

  // Limits run before body parsing, so a flood is turned away cheaply.
  app.use('/api', limiters.general, limiters.writes, express.json({ limit: '10kb' }));
  app.use('/api/v1/resources', resourceRoutes);

  app.use(notFoundHandler);
  app.use(errorHandler);

  return app;
}
