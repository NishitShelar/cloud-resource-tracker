/**
 * One structured log line per finished request: method, path, status, duration, request id, actor.
 * Deliberately NOT logged: query strings, request bodies and headers, which could hold sensitive text.
 */
export function requestLogger(req, res, next) {
  const startedAt = process.hrtime.bigint();

  res.on('finish', () => {
    const durationMs = Number(process.hrtime.bigint() - startedAt) / 1e6;
    const entry = {
      requestId: req.id,
      method: req.method,
      // Path only: the query string is cut off, and length is capped so a huge URL cannot flood the log.
      path: req.originalUrl.split('?')[0].slice(0, 200),
      status: res.statusCode,
      durationMs: Math.round(durationMs * 10) / 10,
      actor: req.actor,
    };

    const logger = req.app.locals.logger;
    if (res.statusCode >= 500) logger.error(entry, 'request failed');
    else if (res.statusCode >= 400) logger.warn(entry, 'request rejected');
    else logger.info(entry, 'request completed');
  });

  next();
}
