/**
 * An error the service layer is allowed to show to the client.
 * Anything that is NOT an AppError is treated as a bug and answered with a generic 500.
 */
export class AppError extends Error {
  constructor(status, code, message, details = []) {
    super(message);
    this.name = this.constructor.name;
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

export class ValidationError extends AppError {
  constructor(message = 'Request validation failed', details = []) {
    super(400, 'VALIDATION_ERROR', message, details);
  }
}

export class NotFoundError extends AppError {
  constructor(message = 'Resource not found') {
    super(404, 'NOT_FOUND', message);
  }
}

export class RateLimitError extends AppError {
  constructor(message = 'Too many requests. Please slow down') {
    super(429, 'RATE_LIMITED', message);
  }
}

/** 409 with a specific code: DUPLICATE_ACTIVE_RESOURCE, VERSION_CONFLICT or RESOURCE_RELEASED. */
export class ConflictError extends AppError {
  constructor(code, message) {
    super(409, code, message);
  }
}
