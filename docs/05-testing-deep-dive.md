# 08 — Testing Deep Dive

Both packages use **Vitest `2.1.9`** in Node environment. There are **14 test files and 159 passing tests** in total (**138 server + 21 client**), verified directly against this workspace.

---

## 1. Running the Suites

> Remember: on Windows PowerShell where script execution policy blocks `npm.ps1`, use `npm.cmd`. Always `cd` into `server` or `client` first because `npm 9.6.7` cannot run `--prefix` from a repo root without a `package.json`.

```powershell
# Server tests (11 files, 138 tests, ~4.7s after Mongo binary is cached)
cd C:\UTL\placement_project\frigga\cloud-resource-tracker\server
npm.cmd test

# Client tests (3 files, 21 tests, ~0.9s)
cd C:\UTL\placement_project\frigga\cloud-resource-tracker\client
npm.cmd test

# Client production build (automatically runs `vitest run` via `prebuild`!)
npm.cmd run build
```

---

## 2. Actual Latest Run Summary

| Suite | Files | Tests | Duration | Environment |
|---|---:|---:|---:|---|
| Server (`server/`) | 11 | **138** | 4.68s | Node + `mongodb-memory-server@10.4.3` + `supertest@7.3.2` |
| Client (`client/`) | 3 | **21** | 895ms | Node + `vi.stubGlobal('fetch', ...)` |
| **Total** | **14** | **159** | ~5.6s | — |

---

## 3. Server Test Infrastructure

### `server/tests/helpers/testApp.js`
- Exports `testConfig` (frozen):
  - `NODE_ENV: 'test'`, `PORT: 0`, `LOG_LEVEL: 'silent'`
  - `RATE_LIMIT_MAX: 100_000`, `WRITE_RATE_LIMIT_MAX: 100_000` (effectively disabled so ordinary tests never trip rate limits; `hardening.test.js` overrides them to `1`–`3`!)
  - `TRUST_PROXY: 0`, `CORS_ORIGINS: ['http://allowed.test']`
- Exports `buildTestApp({ config = {}, logger = createLogger('silent') } = {})` — calls `createApp(...)` with merged overrides so every test file gets an isolated Express app with its own rate-limit counters and logger.

### How MongoDB Integration Tests Work
- Each integration suite spins up its own `MongoMemoryServer.create()` in `beforeAll`, calls `connectDb(mongo.getUri())` and `await Resource.init()`, clears the collection with `Resource.deleteMany({})` in `beforeEach`, and disconnects + stops in `afterAll`.
- Note: `server/vitest.config.js` sets `hookTimeout: 180000` (3 min) for the one-time MongoDB binary download and `testTimeout: 30000`.
- **Subtle test pattern:** In `health.test.js`, test ordering matters deliberately—the first `describe` runs *before* any DB connection exists to assert `503 { status: 'unavailable' }`, and the second starts `MongoMemoryServer` to assert `200 { status: 'ok' }`.

---

## 4. Complete Server Test Inventory (11 Files, 138 Tests)

### Unit Tests (3 Files, 39 Tests)

| File | Tests | What It Verifies |
|---|---:|---|
| `tests/unit/env.test.js` | 7 | Defaults applied when only `MONGODB_URI` is set; missing/non-Mongo URI fails naming `MONGODB_URI`; out-of-range `PORT`; trimmed `CORS_ORIGINS` list; wildcard `*` refused; reports **every** bad variable in one error. |
| `tests/unit/expiry.test.js` | 5 | `null` for released regardless of date; `'expired'` at `0ms` and `-1s`; `'expiring'` at `+1s`, `+23h59m`, and exact `+24h`; `'ok'` at `+24h01m`; `maxAllowedExpiry` exact +90 days (`2027-03-18T12:00:00.000Z`). |
| `tests/unit/resource.schemas.test.js` | 27 | `createBody` normalization (`resourceName`, `owner`, `Date`), 14 rejection cases (unknown field, smuggled `version`/`history`, bad env/type, spaces, 1-char name, float/negative/string cost, blank owner, date without offset, numeric date, missing field), NoSQL operator objects; `updateBody` (valid edit, version-only rejected, identity fields / `expiresAt` / `status` / missing or string version rejected); `extendBody`, `releaseBody` (rejects `force: true`), `idParams` (24-hex check). |

### Integration Tests (8 Files, 99 Tests)

| File | Tests | What It Verifies |
|---|---:|---|
| `tests/integration/actor.test.js` | 5 | Tests `requireActor` + `validate` on a minimal Express app: missing `X-Actor` (`400`, `path: 'header.X-Actor'`), blank/101-char actor rejected, trimmed actor + parsed body passed through, error details never echo submitted `SECRET-VALUE`, missing body treated as `{}`. |
| `tests/integration/errors.test.js` | 8 | JSON `404` contract with matching `X-Request-Id`, unique IDs per request, client-supplied `X-Request-Id` ignored, malformed JSON (`400`), >10 KB body (`413 PAYLOAD_TOO_LARGE`), no `x-powered-by`, `nosniff` present; isolated `errorHandler` hides internal Mongo URI/`hunter2`/stack behind generic `500`, passes deliberate `AppError` through. |
| `tests/integration/health.test.js` | 2 | `GET /health` returns `503 { status: 'unavailable' }` without DB, `200 { status: 'ok' }` with DB. |
| `tests/integration/resource.model.test.js` | 7 | Both custom indexes exist with exact keys/options (`partialFilterExpression: { status: 'active' }`); schema defaults (`active`, `version: 1`, `releasedAt: null`, `history: []`); case-variant collision (`11000`); same name allowed in different env; name reusable after release; expired-but-unreleased still holds name; non-integer cost & invalid env rejected. |
| `tests/integration/hardening.test.js` | 14 | **Rate limiting:** N+1 → `429 RATE_LIMITED` + `Retry-After`; writes limited tighter than reads (invalid `400` writes still count!); counters isolated per app instance; `/health` never rate-limited.<br/>**CORS:** exact origin echoed (never `*`); unlisted origin gets no CORS headers; preflight allows `X-Actor` and omits `DELETE`/`PUT`; empty allowlist blocks all.<br/>**Headers:** Helmet headers (`nosniff`, HSTS, CSP, `x-frame-options`), no `x-powered-by`.<br/>**No leaks:** `400`, `404`, `409` (`E11000`), `413`, `500` (via `vi.spyOn(Resource, 'find')`) checked against regex `/stack|node_modules|\bat \S+ \(|E11000|MongoServerError|mongodb:\/\/|index:|dup key|ECONN|hunter2/i`.<br/>**Logging:** captures Pino JSON lines in memory; verifies `path === '/api/v1/resources'` (prefix regression test!), `durationMs`, `actor`, no `SECRET-QUERY` / `SECRET-BODY-TEXT`, and `level === 50` server-only logging on `500`. |
| `tests/integration/read-path.test.js` | 21 | Empty ledger, default shape (no `history`, no `X-Actor`), `status=active/released/all`, sorting (`expiresAt`, `-resourceName`, `resourceName`), filters (`environment`, `type`, `owner`, combined), `search` prefix/case-insensitive/`.*` literal regex escape, 25-row tied pagination (zero duplicates/gaps across 3 pages + empty page 4), `expiryState` filter + rejects with `status=released`.<br/>11 hostile query cases (`?owner[$ne]=x`, `?owner=a&owner=b`, `?password=1`, `?sort=owner`, `?sort=history`, `limit=101`, `limit=0`, `page=0`, `page=abc`, `environment=qa`, `search=`) + explicit operator widening test.<br/>**Fixed-clock boundary test** (`2026-12-18T12:00:00.000Z`): `-1s`, `0ms`, `+1s`, `+23h59m`, `+24h`, `+24h01m` — proves list filters and computed row `expiryState` agree 100%. |
| `tests/integration/read-path-summary.test.js` | 9 | Empty summary zeros; hand-computed multi-env fixture (expired cost counted, released ignored, `totalActive` excludes expired); fixed-clock boundary agreement; drops resource after release; `/summary` not mistaken for `:id`; `GET /:id` (valid, `404`, `400`); `GET /:id/history` (4-step lifecycle `created` → `updated` → `extended` → `released` returned newest first with exact keys & diffs; `404`, `400`). |
| `tests/integration/write-path.test.js` | 33 | **Create:** `201` + `Location` + normalization + no `history`/`_id`, history entry recorded, missing `X-Actor` (`400`), **20 parallel creates → exactly 1× `201` and 19× `409 DUPLICATE_ACTIVE_RESOURCE`**, case collision, different env allowed, 7 validation rejections.<br/>**Update:** diff + `$inc` + history `from`/`to`, stale version `409`, **2 parallel edits → exactly 1× `200` and 1× `409`**, no-op edit keeps version & history unchanged, 5 forbidden-field rejections, `404`/`400`.<br/>**Extend:** forward move + history, rejects earlier/same or >90 days, **renews already-expired active resource back to `ok`**, stale version `409`.<br/>**Release:** sets `released` + `releasedAt` + history + `expiryState: null`, **locks released resource (`update`, `extend`, `release` all → `409 RESOURCE_RELEASED` even with stale version)**, frees name while keeping old row (`countDocuments === 2`), **2 parallel releases → exactly 1× `200` and 1× `409`**.<br/>**No DELETE:** `DELETE /:id` returns `404` and keeps document count at `1`. |

---

## 5. Complete Client Test Inventory (3 Files, 21 Tests)

| File | Tests | What It Verifies |
|---|---:|---|
| `src/api/client.test.js` | 13 | Strips empty/null/undefined filters from query string; omits `?` when empty; sends `X-Actor` + JSON body on writes; sends `version` on release; maps server error contract to `ApiError` + `requestId` + `isStaleError`; unreachable server (`fetch` rejects) → `status: 0, NETWORK_ERROR`; non-JSON `502` and non-JSON `200` → `UNEXPECTED_RESPONSE`; `describeError` wording for `VERSION_CONFLICT`, `RESOURCE_RELEASED`, `DUPLICATE_ACTIVE_RESOURCE`, `RATE_LIMITED`, `VALIDATION_ERROR` field formatting; never leaks raw server text on unknown errors; `isStaleError` true only for stale codes. |
| `src/format.test.js` | 4 | `dollarsToCents` exact integer conversion (`12.50`, `0.29`, `19.99`, `' 100 '`); rejects `''`, `'abc'`, `'-5'`, `'1.234'`, `'1,50'`, `'$5'`, `'1e3'`; `formatCents` & `centsToDollars`; `toLocalInputValue` / `localInputToIso` round-trip. |
| `src/rules.test.js` | 4 | `isReleaseConfirmed`: non-`prod` needs nothing typed; `prod` rejects empty, partial, uppercase (`BILLING-DB`), accepts exact and padded (`'  billing-db '`). `buildEditChanges`: empty on whitespace-only diff; returns only modified fields. |

---

## 6. Known Testing Gaps (Honest Assessment)

1. **No React component / DOM rendering tests** (e.g., React Testing Library + jsdom) — client tests cover plain logic (`api/client.js`, `format.js`, `rules.js`) only; UI flows are verified manually.
2. **No automated browser E2E tests** (e.g., Playwright/Cypress) for the two-tab conflict flow or `prod` confirmation dialog.
3. **No `server/src/server.js` boot test** (signal shutdown, `Resource.init()` failure exit, Mongo unreachable exit) — covered via unit tests of `loadEnv()` and manual verification.
4. **No explicit test for `TRUST_PROXY > 0`** header forwarding behavior (`X-Forwarded-For`).
5. **No code coverage threshold configured** in `vitest.config.js` (easy to add with `@vitest/coverage-v8`).
