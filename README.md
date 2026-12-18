# Cloud Resource & Staging Environment Tracker

A small internal shared sign-out ledger for temporary cloud resources (staging VMs, test databases,
Redis instances, sandbox clusters). Engineers **claim** a resource, see everything in one filterable
dashboard with live totals, **extend** or **release** it, and read an append-only **history** of who did what.

It is intentionally a manual ledger: no cloud SDKs, no background jobs, no login. The design and the
decisions behind it are in [plan.md](plan.md).

## What it guarantees

- **No double claims.** Two people cannot hold the same name in the same environment. MongoDB itself enforces
  this with a unique partial index, so it holds even when two requests arrive in the same millisecond.
- **No silent overwrites.** Every change carries the `version` the editor was looking at. If someone else
  changed the resource first, the second change is refused with `409 VERSION_CONFLICT`.
- **Released means locked.** A released resource can no longer be edited, extended or released again.
  Its name becomes free to claim again.
- **An audit trail you cannot edit through the API.** Each create, update, extend and release adds exactly one
  history entry, written in the same atomic operation as the change. There is no delete endpoint.
- **Expiry is always accurate.** It is computed from the stored expiry date whenever it is read, so no
  background job is needed.

## Quick start

You need Node 20+ and a MongoDB.

### 1. MongoDB

Any MongoDB works; point `MONGODB_URI` at it. For a local one with Docker:

```bash
docker run -d --name tracker-mongo -p 27017:27017 mongo:7
```

### 2. Server

```bash
cd server
cp .env.example .env     # defaults work with the Docker command above
npm install
npm run dev              # http://localhost:4000  (check: http://localhost:4000/health)
```

The server refuses to start if a setting is missing or invalid, and says which one.

### 3. Client

```bash
cd client
npm install
npm run dev              # http://localhost:5173 (forwards /api and /health to the server)
```

Open http://localhost:5173, type your name in the box at the top (it is recorded in the history), then
**Claim a resource**.

### Tests

```bash
cd server && npm test    # unit + integration tests; uses an in-memory MongoDB
cd client && npm test    # API client and UI rule tests (also run automatically before `npm run build`)
```

The first server test run downloads a MongoDB binary once, so it needs network access.

## Configuration (`server/.env`)

| Variable | Default | Meaning |
|---|---|---|
| `MONGODB_URI` | required | MongoDB connection string |
| `PORT` | `4000` | Port to listen on |
| `NODE_ENV` | `development` | `development`, `test` or `production` |
| `LOG_LEVEL` | `info` | pino log level |
| `CORS_ORIGINS` | empty | Comma-separated browser origins allowed to call the API. `*` is refused. Empty means no browser origin is allowed |
| `RATE_LIMIT_WINDOW_MS` | `60000` | Rate-limit window |
| `RATE_LIMIT_MAX` | `300` | Requests per window per IP, all `/api` calls |
| `WRITE_RATE_LIMIT_MAX` | `60` | Writes (POST/PATCH) per window per IP |
| `TRUST_PROXY` | `0` | Number of reverse proxies in front of the server. Set to `1` behind one proxy, or every client looks like the proxy's IP |

## How the code is organised

```
server/src
  routes/        which URL, which checks, which controller
  validators/    what input is legal (strict Zod schemas)
  controllers/   translate HTTP in and out; no business rules
  services/      all business rules (state machine, versions, history)
  models/        how a resource is stored, and its indexes
  domain/        pure functions: expiry maths, constants
  middleware/    request id, logging, rate limits, X-Actor, validation, error handler
  config/        validated environment, database connection, logger
client/src       React dashboard (api/client.js is the only file that calls fetch)
```

Data model: one `resources` collection. Money is stored as integer cents. History is an embedded array on the
resource, so a change and its audit entry are one atomic write (no transactions or replica set needed).

## API

Base path `/api/v1/resources`. Every write needs an `X-Actor: <name>` header. Bodies are JSON, at most 10 KB.

| Method and path | Body / query | Success |
|---|---|---|
| `GET /` | `page`, `limit` (max 100), `status` (`active` default, `released`, `all`), `expiryState` (`ok`, `expiring`, `expired`; active only), `environment`, `type`, `owner`, `search` (name prefix), `sort` (`expiresAt`, `-expiresAt`, `createdAt`, `-createdAt`, `resourceName`, `-resourceName`) | `200 { data, meta }` |
| `GET /summary` | none | `200 { data: { totalActive, expiringWithin24h, expired, monthlyCostCents: { total, byEnvironment } } }` |
| `GET /:id` | none | `200 { data }` |
| `GET /:id/history` | none | `200 { data }`, newest first |
| `POST /` | `resourceName, environment, type, owner, purpose, monthlyCostCents, expiresAt` | `201 { data }` + `Location` |
| `PATCH /:id` | `version` + at least one of `type, owner, purpose, monthlyCostCents` | `200 { data }` |
| `POST /:id/extend` | `version, expiresAt` (later than current, at most 90 days from now) | `200 { data }` |
| `POST /:id/release` | `version` | `200 { data }` |

`GET /health` (outside `/api`) returns `200`, or `503` while the database is unreachable.

Rules worth knowing: `resourceName` and `environment` never change; the expiry changes only through
`/extend`; no expiry may be more than 90 days away; "active" in the summary means unreleased and not expired,
while cost totals include expired-but-unreleased resources because they still cost money.

### Errors

Every error has the same shape:

```json
{ "error": { "code": "VERSION_CONFLICT", "message": "...", "details": [], "requestId": "..." } }
```

| HTTP | `code` | Meaning |
|---|---|---|
| 400 | `VALIDATION_ERROR` | Bad body, query, id or header; unknown fields; missing `X-Actor` |
| 404 | `NOT_FOUND` | No such resource or route |
| 409 | `DUPLICATE_ACTIVE_RESOURCE` | The name is already claimed in that environment |
| 409 | `VERSION_CONFLICT` | Someone changed it since you loaded it |
| 409 | `RESOURCE_RELEASED` | The resource is released and locked |
| 413 | `PAYLOAD_TOO_LARGE` | Body over 10 KB |
| 429 | `RATE_LIMITED` | Too many requests; see the `Retry-After` header |
| 500 | `INTERNAL_ERROR` | Unexpected; the cause is only in the server log |

## Security checklist (OWASP)

| Risk | What is done | Where |
|---|---|---|
| NoSQL injection | Strict schemas accept only plain strings and numbers (`{"$ne": null}` is a 400); query strings with operators or repeated keys are 400; Mongoose `sanitizeFilter`; search text is regex-escaped; sort fields are an allowlist | `validators/`, `config/db.js`, `services/` |
| Mass assignment | Body schemas are strict: `status`, `version`, `history` and identity fields cannot be sent | `validators/` |
| XSS and headers | Helmet; React escapes all output; no raw HTML rendering | `app.js`, `client/` |
| CORS | Explicit origin allowlist from config, never `*`; only the methods and headers the app uses | `app.js` |
| Abuse and DoS | Per-IP rate limits (tighter for writes), 10 KB body cap, page size cap of 100 | `middleware/rateLimit.js`, `app.js` |
| Information disclosure | One error handler; 500s say only "Something went wrong"; stacks and driver text go to the log; error details name fields, never echo submitted values; query strings and bodies are never logged | `middleware/errorHandler.js`, `requestLogger.js` |
| Misconfiguration | Environment validated at start; the process exits naming the bad variable | `config/env.js` |
| Concurrency | Unique partial index and versioned conditional updates | `models/`, `services/` |

## Known Limitations

These are deliberate, to keep the project small and explainable. Do not deploy it to a hostile network as is.

- **No authentication: the name in the history is attribution, not identity.** The `X-Actor` name is typed by
  the person and sent as a header. Anyone who can reach the server can claim to be anyone, and the history
  records what they said, not who they proved to be. Run it behind a VPN or an SSO/auth proxy if that matters,
  and treat "who did it" as a convenience for teammates, not as evidence.
- **Anyone can release or edit anyone's resource.** This is intentional (so a colleague on leave does not block
  clean-up). The UI confirms with the owner's name, and prod needs the name typed. Everything is in the history.
- **The ledger is not the cloud.** Nothing checks that a released resource was really shut down, and nothing
  creates or stops anything. There are no reminders or notifications for expiring resources.
- **History can be edited by a database administrator.** It is append-only through this API only.
- **History lives inside each resource document.** That suits tens to hundreds of entries per resource. At far
  larger volumes it should move to its own collection.
- **Rate limiting is in memory and per server process.** Several instances need a shared store such as Redis.
- **Offset pagination** (`page`/`limit`); a single currency (USD); the dashboard does not auto-refresh.
- **Dependency audit (`npm audit --omit=dev`, run when this was written)** reported 3 issues whose fixes are
  major-version upgrades, not applied here:
  - `mongodb` driver (pulled in by Mongoose 8), 3 advisories: SRV validation, a timeout that can expose other
    users' replies, and OIDC host handling. Fix: upgrade to Mongoose 9. Until then, use a trusted
    `MONGODB_URI` and do not use MongoDB OIDC.
  - `zod` below 4.6.6, high: memory use when validating very large constrained collections. This app's
    schemas contain no arrays and bodies are capped at 10 KB, so exposure is low. Fix: upgrade to Zod 4.
  Re-run the audit before any real deployment.
- **Production serving is not set up.** The client builds to `client/dist`; serve it from any static host or
  reverse proxy that forwards `/api` to the server, and add that site's origin to `CORS_ORIGINS` if it is on a
  different origin.
