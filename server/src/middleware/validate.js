import { ValidationError } from '../errors/AppError.js';

/**
 * validate({ body, params, query }) checks each part against a Zod schema.
 * Parsed (trimmed, converted) values land on req.validated; controllers read only from there,
 * so unvalidated input can never reach a service. (req.query is read-only in Express 5.)
 * Error details name the field and the rule, never the value the client sent.
 */
export function validate(schemas) {
  return (req, res, next) => {
    const validated = {};
    const details = [];

    for (const part of ['params', 'query', 'body']) {
      const schema = schemas[part];
      if (!schema) continue;

      const result = schema.safeParse(req[part] ?? {});
      if (result.success) {
        validated[part] = result.data;
      } else {
        for (const issue of result.error.issues) {
          const path = [part, ...issue.path].join('.');
          details.push({ path, message: issue.message });
        }
      }
    }

    if (details.length > 0) {
      return next(new ValidationError('Request validation failed', details));
    }

    req.validated = validated;
    return next();
  };
}
