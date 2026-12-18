// The only file in the client that calls fetch. Everything the UI needs from the server goes
// through here, and every failure comes out as one kind of error: ApiError.

const BASE = '/api/v1/resources';

export class ApiError extends Error {
  constructor({ status, code, message, details = [], requestId = null }) {
    super(message);
    this.name = 'ApiError';
    this.status = status; // HTTP status, or 0 when the server could not be reached
    this.code = code; // e.g. VERSION_CONFLICT, or NETWORK_ERROR
    this.details = details;
    this.requestId = requestId;
  }
}

/** Sends one request and returns the parsed JSON body, or throws ApiError. */
async function request(path, { method = 'GET', body, actor } = {}) {
  const headers = {};
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  if (actor) headers['X-Actor'] = actor;

  let response;
  try {
    response = await fetch(path, {
      method,
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  } catch {
    throw new ApiError({ status: 0, code: 'NETWORK_ERROR', message: 'Could not reach the server' });
  }

  let payload = null;
  try {
    payload = await response.json();
  } catch {
    // Not JSON (for example a proxy error page). Handled below.
  }

  if (response.ok) {
    if (payload === null) {
      throw new ApiError({ status: response.status, code: 'UNEXPECTED_RESPONSE', message: 'Unexpected server response' });
    }
    return payload;
  }

  const error = payload?.error;
  throw new ApiError({
    status: response.status,
    code: error?.code ?? 'UNEXPECTED_RESPONSE',
    message: error?.message ?? 'Unexpected server response',
    details: error?.details ?? [],
    requestId: error?.requestId ?? null,
  });
}

function toQueryString(params = {}) {
  const search = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (value !== undefined && value !== null && value !== '') search.set(key, String(value));
  }
  const text = search.toString();
  return text ? `?${text}` : '';
}

export const listResources = (params) => request(`${BASE}${toQueryString(params)}`);
export const getSummary = () => request(`${BASE}/summary`);
export const getHistory = (id) => request(`${BASE}/${id}/history`);

export const createResource = (body, actor) => request(BASE, { method: 'POST', body, actor });
export const updateResource = (id, body, actor) => request(`${BASE}/${id}`, { method: 'PATCH', body, actor });
export const extendResource = (id, body, actor) => request(`${BASE}/${id}/extend`, { method: 'POST', body, actor });
export const releaseResource = (id, body, actor) => request(`${BASE}/${id}/release`, { method: 'POST', body, actor });

/** Turns any thrown error into a sentence a person can act on. */
export function describeError(error) {
  if (!(error instanceof ApiError)) return 'Something went wrong';

  switch (error.code) {
    case 'VERSION_CONFLICT':
      return 'Someone else changed this resource while you were looking at it. Reload and try again.';
    case 'RESOURCE_RELEASED':
      return 'This resource has already been released, so it can no longer be changed.';
    case 'DUPLICATE_ACTIVE_RESOURCE':
      return 'That name is already in use in this environment. Pick another name, or wait until it is released.';
    case 'NOT_FOUND':
      return 'That resource no longer exists.';
    case 'RATE_LIMITED':
      return 'Too many requests. Wait a moment and try again.';
    case 'NETWORK_ERROR':
      return 'Cannot reach the server. Check that it is running and try again.';
    case 'VALIDATION_ERROR': {
      const reasons = error.details.map((d) => `${lastSegment(d.path)} ${d.message}`);
      return reasons.length ? `Please fix: ${reasons.join('; ')}` : error.message;
    }
    default:
      return 'The server had a problem. Try again in a moment.';
  }
}

/** Errors that mean "what you see is out of date" and so call for a refresh. */
export function isStaleError(error) {
  return error instanceof ApiError && (error.code === 'VERSION_CONFLICT' || error.code === 'RESOURCE_RELEASED' || error.code === 'NOT_FOUND');
}

function lastSegment(path = '') {
  return path.split('.').pop();
}
