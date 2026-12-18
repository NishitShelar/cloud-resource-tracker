import { describe, it, expect, vi, afterEach } from 'vitest';
import {
  ApiError,
  listResources,
  createResource,
  releaseResource,
  describeError,
  isStaleError,
} from './client.js';

function mockFetch(status, body, { json = true } = {}) {
  const response = {
    ok: status >= 200 && status < 300,
    status,
    json: json ? async () => body : async () => { throw new SyntaxError('not json'); },
  };
  const fn = vi.fn().mockResolvedValue(response);
  vi.stubGlobal('fetch', fn);
  return fn;
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('request building', () => {
  it('leaves empty filters out of the query string', async () => {
    const fetchMock = mockFetch(200, { data: [], meta: {} });
    await listResources({ page: 2, environment: 'dev', owner: '', search: undefined, type: null });
    expect(fetchMock.mock.calls[0][0]).toBe('/api/v1/resources?page=2&environment=dev');
  });

  it('sends no query string when there are no filters', async () => {
    const fetchMock = mockFetch(200, { data: [] });
    await listResources({});
    expect(fetchMock.mock.calls[0][0]).toBe('/api/v1/resources');
  });

  it('sends X-Actor and a JSON body on writes', async () => {
    const fetchMock = mockFetch(201, { data: { id: '1' } });
    await createResource({ resourceName: 'a1' }, 'priya');
    const [url, options] = fetchMock.mock.calls[0];
    expect(url).toBe('/api/v1/resources');
    expect(options.method).toBe('POST');
    expect(options.headers).toMatchObject({ 'X-Actor': 'priya', 'Content-Type': 'application/json' });
    expect(JSON.parse(options.body)).toEqual({ resourceName: 'a1' });
  });

  it('sends the version when releasing', async () => {
    const fetchMock = mockFetch(200, { data: {} });
    await releaseResource('abc', { version: 4 }, 'sam');
    const [url, options] = fetchMock.mock.calls[0];
    expect(url).toBe('/api/v1/resources/abc/release');
    expect(JSON.parse(options.body)).toEqual({ version: 4 });
  });
});

describe('error mapping', () => {
  it('turns the server error contract into an ApiError', async () => {
    mockFetch(409, {
      error: { code: 'VERSION_CONFLICT', message: 'stale', details: [], requestId: 'req-1' },
    });
    const error = await releaseResource('abc', { version: 1 }, 'sam').catch((e) => e);
    expect(error).toBeInstanceOf(ApiError);
    expect(error).toMatchObject({ status: 409, code: 'VERSION_CONFLICT', requestId: 'req-1' });
    expect(isStaleError(error)).toBe(true);
  });

  it('reports an unreachable server as NETWORK_ERROR with status 0', async () => {
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new TypeError('Failed to fetch')));
    const error = await listResources({}).catch((e) => e);
    expect(error).toMatchObject({ status: 0, code: 'NETWORK_ERROR' });
    expect(describeError(error)).toMatch(/cannot reach the server/i);
  });

  it('handles a non-JSON error page (for example from a proxy) without crashing', async () => {
    mockFetch(502, null, { json: false });
    const error = await listResources({}).catch((e) => e);
    expect(error).toMatchObject({ status: 502, code: 'UNEXPECTED_RESPONSE' });
  });

  it('treats a 200 with a non-JSON body as an error', async () => {
    mockFetch(200, null, { json: false });
    const error = await listResources({}).catch((e) => e);
    expect(error).toMatchObject({ code: 'UNEXPECTED_RESPONSE' });
  });
});

describe('describeError', () => {
  const apiError = (code, details = []) => new ApiError({ status: 400, code, message: 'raw server text', details });

  it('explains a version conflict as "someone else changed this"', () => {
    expect(describeError(apiError('VERSION_CONFLICT'))).toMatch(/someone else changed/i);
  });

  it('explains a released resource, a duplicate name and rate limiting', () => {
    expect(describeError(apiError('RESOURCE_RELEASED'))).toMatch(/already been released/i);
    expect(describeError(apiError('DUPLICATE_ACTIVE_RESOURCE'))).toMatch(/already in use/i);
    expect(describeError(apiError('RATE_LIMITED'))).toMatch(/too many requests/i);
  });

  it('lists the fields a validation error names', () => {
    const error = apiError('VALIDATION_ERROR', [{ path: 'body.expiresAt', message: 'must be in the future' }]);
    expect(describeError(error)).toBe('Please fix: expiresAt must be in the future');
  });

  it('never shows raw server text for unknown errors', () => {
    expect(describeError(apiError('INTERNAL_ERROR'))).not.toContain('raw server text');
    expect(describeError(new Error('boom'))).toBe('Something went wrong');
  });

  it('flags only out-of-date errors as stale', () => {
    expect(isStaleError(apiError('RESOURCE_RELEASED'))).toBe(true);
    expect(isStaleError(apiError('VALIDATION_ERROR'))).toBe(false);
    expect(isStaleError(new Error('x'))).toBe(false);
  });
});
