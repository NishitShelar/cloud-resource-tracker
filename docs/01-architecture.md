# 01 — System Architecture & Mental Model

This document explains the complete architecture of the **Cloud Resource & Staging Environment Tracker** (`cloud-resource-tracker`), strictly grounded in the actual codebase under `server/` and `client/`.

---

## 1. High-Level Mental Model

The application is a **manual shared sign-out ledger** for temporary cloud resources (VMs, databases, clusters, Redis instances, and other short-lived infrastructure). It is intentionally **not** a cloud controller:

- It does **not** talk to AWS/GCP/Azure SDKs.
- It does **not** run cron jobs or background workers.
- It does **not** implement login, sessions, or RBAC—writes use a self-reported `X-Actor` header for lightweight audit attribution.
- It stores everything in a **single MongoDB collection** (`resources`) with an embedded append-only `history` array, so every mutation and its audit record happen in **one atomic document write** without requiring transactions or a replica set.

### Tech Stack (Exact Locked Versions)

| Layer | Package | Locked Version | Role |
|---|---|---|---|
| Runtime | Node.js | `v24.9.0` (`engines: >=20`) | ESM (`"type": "module"`), built-in `node:crypto`, `--watch`, `--env-file` |
| Backend framework | `express` | `5.3.0` | HTTP routing, async error forwarding |
| ODM / DB driver | `mongoose` / `mongodb` | `8.24.15` / `6.22.0` | Schema, indexes, `sanitizeFilter`, aggregation |
| Validation | `zod` | `3.25.76` | Env config validation + strict request validation |
| Security headers | `helmet` | `8.3.1` | Standard HTTP defense headers |
| CORS | `cors` | `2.8.6` | Explicit origin allowlist |
| Rate limiting | `express-rate-limit` | `7.5.1` | In-memory per-IP general + write limiters |
| Logging | `pino` | `9.14.0` | Structured JSON logging |
| Server tests | `vitest`, `supertest`, `mongodb-memory-server` | `2.1.9`, `7.3.2`, `10.4.3` | Unit & integration tests against real in-memory MongoDB |
| Frontend framework | `react`, `react-dom` | `18.3.1`, `18.3.1` | Dashboard UI (plain hooks + state, no Redux/router) |
| Build & dev proxy | `vite`, `@vitejs/plugin-react` | `6.4.6`, `4.7.0` | Dev server on `:5173`, `/api` + `/health` proxy to `:4000`, production build |
| Client tests | `vitest` | `2.1.9` | Pure logic tests in Node environment (`prebuild` gate) |

### System Topology

```mermaid
flowchart LR
    Browser["Browser (React 18 SPA)"]
    Vite["Vite Dev Server (:5173)\nProxies /api & /health"]
    Express["Express 5 API (:4000)"]
    Mongo["MongoDB / Atlas\nCollection: resources"]

    Browser -->|"HTTP JSON\nX-Actor on writes"| Vite
    Vite -->|"http://localhost:4000"| Express
    Express -->|"Mongoose 8\n(sanitizeFilter + strictQuery)"| Mongo
```

In development, the browser talks to Vite on `http://localhost:5173`. `client/vite.config.js` proxies `/api` and `/health` to `http://localhost:4000`, so the client uses relative URLs (`/api/v1/resources`) with no hardcoded server host. In production, `client/dist` is built statically and must be served by a static host or reverse proxy that forwards `/api` to the Express server (and `CORS_ORIGINS` must list that origin if served cross-origin).

---

## 2. Repository Layout & Layering Rule

```text
cloud-resource-tracker/
├── plan.md                          # Agreed architecture decisions & 5-phase plan
├── README.md                        # Quick start, API summary, OWASP table, Known Limitations
├── .gitignore                       # Ignores node_modules/, .env, dist/, build/, .DS_Store
├── .code0/tasks/                    # Task checklist from plan 6b23e5e47db42e8b273a6ca7
├── server/
│   ├── package.json / package-lock.json
│   ├── .env.example                 # Template of all 9 env vars
│   ├── vitest.config.js             # Node env, 180s hookTimeout, 30s testTimeout
│   ├── src/
│   │   ├── server.js                # Process entrypoint: loadEnv -> connectDb -> Resource.init -> listen -> shutdown
│   │   ├── app.js                   # Factory createApp({ config, logger }) — importable by tests
│   │   ├── config/
│   │   │   ├── env.js               # Zod-validated, frozen config (fail-fast)
│   │   │   ├── db.js                # Mongoose global flags + connect/disconnect/isDbConnected
│   │   │   └── logger.js            # Pino factory
│   │   ├── domain/
│   │   │   ├── constants.js         # Shared enums, regex, limits
│   │   │   └── expiry.js            # Pure functions: computeExpiryState, maxAllowedExpiry
│   │   ├── errors/
│   │   │   └── AppError.js          # AppError + ValidationError, NotFoundError, RateLimitError, ConflictError
│   │   ├── middleware/
│   │   │   ├── requestId.js         # Generates UUID v4 per request -> req.id + X-Request-Id
│   │   │   ├── requestLogger.js     # Structured finish-event log (no query string, body, headers)
│   │   │   ├── rateLimit.js         # General + stricter write limiters with Retry-After
│   │   │   ├── actor.js             # requireActor: validates X-Actor header -> req.actor
│   │   │   ├── validate.js          # Zod middleware -> req.validated (params, query, body)
│   │   │   └── errorHandler.js      # notFoundHandler + central JSON errorHandler
│   │   ├── validators/
│   │   │   └── resource.schemas.js  # Strict Zod schemas for every route input
│   │   ├── models/
│   │   │   └── resource.model.js    # Mongoose schema, embedded history, 2 custom indexes
│   │   ├── routes/
│   │   │   ├── health.routes.js     # GET /health (outside /api)
│   │   │   └── resource.routes.js   # /api/v1/resources routes + middleware binding
│   │   ├── controllers/
│   │   │   └── resource.controller.js # Thin HTTP translators, no try/catch, no business rules
│   │   └── services/
│   │       └── resource.service.js  # All business rules, concurrency, diffing, queries, aggregation
│   └── tests/
│       ├── helpers/testApp.js       # buildTestApp({ config, logger })
│       ├── unit/                    # 3 files: env, expiry, resource.schemas
│       └── integration/             # 8 files: actor, errors, hardening, health, model, read, summary, write
└── client/
    ├── package.json / package-lock.json
    ├── vite.config.js               # Dev proxy + Vitest node config
    ├── index.html                   # SPA shell
    └── src/
        ├── main.jsx                 # React 18 createRoot + StrictMode
        ├── App.jsx                  # Top-level state (filters, dialog, actor, useResources)
        ├── styles.css               # Plain CSS with custom properties
        ├── api/client.js            # ONLY file calling fetch(); ApiError, describeError, isStaleError
        ├── format.js                # Cents <-> USD, local datetime <-> ISO
        ├── rules.js                 # Pure UI rules: isReleaseConfirmed, buildEditChanges
        ├── hooks/
        │   ├── useActor.js          # localStorage-backed actor name
        │   ├── useResources.js      # Parallel list + summary fetch with stale-response guard
        │   └── useSubmit.js         # Dialog busy/error state + automatic background refresh on stale 409/404
        └── components/
            ├── SummaryCards.jsx     # 4 KPI cards + per-environment cost breakdown
            ├── Filters.jsx          # Draft filter bar (applies on submit) + reset
            ├── ResourceTable.jsx    # Sortable/dimmable table + StatusBadge + renderActions slot
            ├── Pagination.jsx       # Page nav or singular/plural count
            ├── Modal.jsx            # Accessible dialog/drawer (Escape or Close button only)
            ├── ErrorNote.jsx        # Inline alert + stale-refresh explanation
            ├── ResourceForm.jsx     # Dual-mode Create / Edit modal
            ├── ExtendDialog.jsx     # Extend expiry modal with smart default + 90-day cap
            ├── ReleaseDialog.jsx    # Release modal with owner warning + prod name-typing gate
            └── HistoryDrawer.jsx    # Append-only audit log viewer (newest first)
```

### The Strict Responsibility Rule (Backend)

| Layer | Responsibility | Deliberately Forbidden |
|---|---|---|
| `routes/` | Map URL + HTTP method to middleware chain and controller | Business logic, DB calls |
| `middleware/` | Cross-cutting request concerns (ID, log, rate limit, actor, Zod, errors) | Resource-specific business rules |
| `validators/` | Structural & type legality of `params`, `query`, `body` | DB lookups, clock-dependent checks |
| `controllers/` | Read `req.validated` + `req.actor`, stamp `new Date()`, call service, write HTTP status/headers/JSON | `try/catch` (Express 5 handles async throws), business rules, direct Mongoose calls |
| `services/` | State machine, clock checks (`assertExpiryAllowed`), diffing, optimistic locking, `E11000` translation, queries, aggregation | Express `req`/`res`, HTTP status knowledge (throws `AppError` subclasses instead) |
| `domain/` | Pure deterministic functions & shared constants | I/O, `Date.now()` (clock `now` is always passed in) |
| `models/` | Persistence schema, subdocument shape, DB-level validators & indexes | HTTP formatting, business orchestration |

---

## 3. Boot Sequence (`server/src/server.js`)

The server follows a **fail-fast, guarantee-before-traffic** startup order:

1. **`loadEnv()`** (`server/src/config/env.js`): Parses `process.env` with Zod. If anything is missing or invalid (e.g. missing `MONGODB_URI`, bad `PORT`, `CORS_ORIGINS=*`), it prints all errors to `stderr` (since the logger itself depends on `config.LOG_LEVEL`) and calls `process.exit(1)`. Returns `Object.freeze(result.data)`.
2. **`createLogger(config.LOG_LEVEL)`** (`server/src/config/logger.js`): Initializes a Pino logger at the validated level.
3. **`connectDb(config.MONGODB_URI)`** (`server/src/config/db.js`): Connects to MongoDB with `serverSelectionTimeoutMS: 5000`. Note that importing `db.js` also executes `mongoose.set('sanitizeFilter', true)` and `mongoose.set('strictQuery', true)` at module load time. Failure logs `fatal` and exits `1`.
4. **`await Resource.init()`** (`server/src/server.js#L28`): **Critical step.** Waits for Mongoose to finish building all indexes—specifically the unique partial index `unique_active_name_per_environment`—*before* calling `app.listen()`. Without this, on a brand-new database the very first burst of concurrent creates could race before MongoDB creates the unique index, silently breaking the single-active-name guarantee. Failure logs `fatal` and exits `1`.
5. **`createApp({ config, logger })`** and **`app.listen(config.PORT)`**: Builds the Express 5 app and starts accepting traffic.
6. **Graceful shutdown (`SIGINT` / `SIGTERM`)**: Stops accepting new connections via `server.close(...)`, then calls `await disconnectDb()`, then `process.exit(0)`.

---

## 4. End-to-End Request Lifecycle

```mermaid
sequenceDiagram
    participant UI as React Component / Hook
    participant API as client/src/api/client.js
    participant MW as Express Global Middleware
    participant R as Router + Route Middleware
    participant C as Controller
    participant S as Service + Domain
    participant M as Mongoose Model
    participant DB as MongoDB
    participant EH as Error Handler

    UI->>API: createResource(body, actor) / updateResource(...)
    API->>MW: fetch('/api/v1/resources...', { headers: Content-Type, X-Actor })
    Note over MW: 1. requestId (UUID v4 -> req.id, X-Request-Id)<br/>2. requestLogger (hooks res.on('finish'))<br/>3. helmet() (security headers)<br/>4. cors(allowlist) (preflight/headers)<br/>5. GET /health exits early here (no rate limit)<br/>6. /api: general limiter -> write limiter -> json(10kb)
    MW->>R: Match /api/v1/resources/...
    Note over R: Writes: requireActor -> validate(schemas)<br/>Reads: validate(schemas)
    alt Validation / Actor / Rate Limit / JSON Error
        R->>EH: next(AppError) or parser error
        EH-->>API: HTTP 4xx { error: { code, message, details, requestId } }
    else Valid Request
        R->>C: Invoke async controller
        Note over C: Stamps one `now = new Date()` per request
        C->>S: Call service(validated, actor, now)
        S->>M: Resource.create / findOneAndUpdate / find / aggregate
        M->>DB: Query / atomic write / index check
        alt E11000 / Stale Version / Released / Not Found / Bad Date
            DB-->>M: Error or null
            M-->>S: Throw or return null
            S->>EH: Throw ConflictError / NotFoundError / ValidationError
            EH-->>API: HTTP 400/404/409 { error: { code, message, details, requestId } }
        else Success
            DB-->>M: Document(s) / Aggregation result
            M-->>S: Lean object(s)
            S-->>C: toResourceView(doc, now) (computes expiryState, strips history)
            C-->>API: HTTP 200/201 (+ Location on create) { data, meta? }
        end
    end
    Note over MW: res 'finish' fires -> Pino logs method, path,<br/>status, durationMs, requestId, actor (no query/body)
    API-->>UI: Parsed payload OR throws ApiError
```

### Exact Express Middleware Order (`server/src/app.js`)

Order is security- and correctness-critical:

1. `app.disable('x-powered-by')` — removes Express fingerprint header.
2. `app.set('trust proxy', config.TRUST_PROXY > 0 ? config.TRUST_PROXY : false)` — prevents clients from spoofing `X-Forwarded-For` to bypass rate limits unless explicitly behind N proxies.
3. `app.locals.config = config; app.locals.logger = logger;` — attaches injected dependencies for middleware (like `requestLogger` and `errorHandler`).
4. `requestId` — generates `randomUUID()` on `req.id` and sets `X-Request-Id` response header. Runs first so every downstream log and error carries a traceable ID.
5. `requestLogger` — starts `process.hrtime.bigint()` timer and registers `res.on('finish', ...)`. Logs `req.originalUrl.split('?')[0].slice(0, 200)` (never query strings, bodies, or headers).
6. `helmet()` — sets `X-Content-Type-Options: nosniff`, `Strict-Transport-Security`, `Content-Security-Policy`, `X-Frame-Options`, etc.
7. `cors({ ... })` — enforces `config.CORS_ORIGINS` allowlist; allows only `GET, POST, PATCH, OPTIONS` and headers `Content-Type, X-Actor`; exposes `X-Request-Id, Retry-After, Location`; caches preflight `maxAge: 600` seconds.
8. `app.use(healthRoutes)` — registers `GET /health` **before** rate limiters and body parsing so Kubernetes/load balancer probes are never throttled.
9. `app.use('/api', limiters.general, limiters.writes, express.json({ limit: '10kb' }))` — rate limits execute **before** JSON parsing so abusive floods are rejected cheaply without burning CPU/memory parsing bodies. Also, invalid routes under `/api/*` and malformed writes still count toward rate limits.
10. `app.use('/api/v1/resources', resourceRoutes)` — mounts all 8 resource endpoints. Notice `GET /summary` is registered before `GET /:id` so `'summary'` is never interpreted as an `:id`.
11. `notFoundHandler` — catches any unmatched route and passes `NotFoundError('Route not found')` to `errorHandler`.
12. `errorHandler` — 4-argument Express error handler, always last. Maps `AppError`, `entity.too.large` (413), and `entity.parse.failed` (400) to the unified JSON contract; logs unexpected errors internally and returns generic `500 INTERNAL_ERROR`.

### Express 5 Specific Details Used in This Codebase

- **Automatic async error forwarding:** Controllers in `resource.controller.js` have zero `try/catch` blocks. In Express 5, rejected promises returned by `async` handlers automatically forward to `errorHandler`.
- **Read-only `req.query`:** In Express 5, `req.query` is a getter and cannot be reassigned. Therefore `middleware/validate.js` stores sanitized/parsed `params`, `query`, and `body` on `req.validated`, and controllers read *only* from `req.validated`.
- **Default simple query parser:** Express 5 does not parse bracket notation like `?owner[$ne]=x` into nested objects by default; it keeps the literal key `'owner[$ne]'`, which Zod's `.strict()` rejects as an unknown parameter with `400 VALIDATION_ERROR`.

---

## 5. Data Model & Embedded `history` Schema

Collection: **`resources`** (defined in `server/src/models/resource.model.js`).

### Top-Level Fields

| Field | Mongoose Type | Constraints / Defaults | Mutability |
|---|---|---|---|
| `_id` | `ObjectId` | Auto-generated; serialized as string `id` in API | Immutable |
| `resourceName` | `String` | Required, `trim`, `lowercase`, `match: /^[a-z0-9][a-z0-9._-]{1,62}$/` | Immutable identity |
| `environment` | `String` | Required, enum `['dev', 'staging', 'prod']` | Immutable identity |
| `type` | `String` | Required, enum `['vm', 'database', 'cluster', 'redis', 'other']` | Editable (`PATCH`) |
| `owner` | `String` | Required, `trim`, `minlength: 1`, `maxlength: 100` | Editable (`PATCH`) |
| `purpose` | `String` | Required, `trim`, `minlength: 1`, `maxlength: 500` | Editable (`PATCH`) |
| `monthlyCostCents` | `Number` | Required, `min: 0`, `max: 100_000_000`, `Number.isInteger` validator | Editable (`PATCH`) |
| `expiresAt` | `Date` (UTC) | Required; future & `<= now + 90 days` (enforced by service) | Only via `POST /:id/extend` |
| `status` | `String` | Required, enum `['active', 'released']`, default `'active'` | Only via `POST /:id/release` |
| `releasedAt` | `Date \| null` | Default `null`; set once to `now` on release | Server-only, set once |
| `version` | `Number` | Required, default `1`; incremented atomically (`$inc: { version: 1 }`) | Server-only |
| `history` | `[historySchema]` | Default `[]`; append-only via `$push` | Server-only |
| `createdAt`, `updatedAt` | `Date` | Mongoose `{ timestamps: true }` | Mongoose-managed |

Schema options: `{ timestamps: true, versionKey: false }`. Mongoose's default `__v` is disabled because the application manages its own explicit optimistic-lock counter `version` starting at `1`.

### Embedded Subdocuments

Both subschemas set `{ _id: false }` to keep documents compact and avoid meaningless subdocument ObjectIds.

```text
historySchema:
  action:  String (enum: 'created' | 'updated' | 'extended' | 'released', required)
  actor:   String (required, trimmed X-Actor header)
  at:      Date   (required, server clock `now`)
  changes: [changeSchema] (default: [])

changeSchema:
  field: String (required)
  from:  Mixed  (null on 'created', previous value otherwise)
  to:    Mixed  (new value)
```

Exact `changes` entries emitted by `server/src/services/resource.service.js`:

| Action | `changes` contents |
|---|---|
| `created` | 5 entries for `['type', 'owner', 'purpose', 'monthlyCostCents', 'expiresAt']`, each `{ field, from: null, to: input[field] }` (`resourceName` and `environment` are immutable identity fields and not in `changes`) |
| `updated` | Only editable fields where `input[field] !== undefined && input[field] !== current[field]` |
| `extended` | `[{ field: 'expiresAt', from: current.expiresAt, to: input.expiresAt }]` |
| `released` | `[{ field: 'status', from: 'active', to: 'released' }]` |

The `history` array is **never returned** by `listResources`, `getResource`, or any write response (stripped via `.select('-history')` on reads and explicit field projection in `toResourceView`). It is fetched only on demand via `GET /api/v1/resources/:id/history`, which reverses a copy (`[...doc.history].reverse()`) to return newest first.

### Why Integer Cents for Money?

Floating-point dollars suffer from binary representation errors (`0.29 * 100 === 28.999999999999996`, `0.1 + 0.2 === 0.30000000000000004`). Storing `monthlyCostCents` as an integer (`0` to `100_000_000`, i.e., `$0.00` to `$1,000,000.00`) guarantees exact arithmetic in MongoDB `$sum` aggregations and exact `!==` diff comparisons. On the client, `dollarsToCents` (`client/src/format.js`) validates `/^\d+(\.\d{1,2})?$/` and uses `Math.round(Number(trimmed) * 100)`.

---

## 6. Stored vs. Computed State (`expiryState`) & State Machine

### Stored vs. Computed

| Concept | Stored in MongoDB? | Source / Rule |
|---|---|---|
| `status` | **Yes** (`'active'` \| `'released'`) | Persisted; transitions once from `'active'` to `'released'` |
| `expiresAt` | **Yes** (`Date`, UTC) | Persisted; moves forward only via `/extend` |
| `expiryState` | **No** (computed on every read) | Derived from `{ status, expiresAt }` and one request-scoped `now` |

Exact boundaries (`server/src/domain/expiry.js`):

```text
status === 'released'         -> null
expiresAt <= now              -> 'expired'
expiresAt <= now + 24 hours   -> 'expiring'
otherwise (> now + 24 hours)  -> 'ok'
```

Because `listResources` and `getSummary` use the **exact same boundary inequalities** (`$lte: now`, `$gt: now && $lte: soon`, `$gt: soon`) against a single `now = new Date()` stamped once in the controller:

- A row returned by `?expiryState=expired` is guaranteed to have `expiryState: 'expired'`.
- Summary counts never drift from list filter counts within the same request clock.
- Zero background jobs or cron sweepers are needed to flip expired rows.

### Subtle Summary Metric Definition (`getSummary`)

In `server/src/services/resource.service.js#L150-L187`:

- `totalActive` = `ok + expiring` (**excludes** expired-but-unreleased resources, which are reported separately in `expired`).
- `expiringWithin24h` = `expiring` (`now < expiresAt <= now + 24h`).
- `expired` = `expired` (`expiresAt <= now`, still `status: 'active'`).
- `monthlyCostCents.total` and `monthlyCostCents.byEnvironment` sum **all** `status: 'active'` documents—**including expired-but-unreleased ones**—because an expired VM/DB that nobody released is still running and still burning budget. Released documents are excluded from all counts and costs.

### State Machine

```mermaid
stateDiagram-v2
    [*] --> Active: POST /resources\n(unique partial index check)
    Active --> Active: PATCH /:id\n(version match, diff > 0, $inc version, $push history)
    Active --> Active: POST /:id/extend\n(version match, > current, <= now+90d, $inc, $push)
    Active --> Released: POST /:id/release\n(version match, status='released', releasedAt=now, $inc, $push)
    Released --> [*]: Terminal (locked)\nName freed for new active claim

    note right of Active
        expiryState is computed, NOT a state:
        ok | expiring | expired
        Expired resources remain 'active'
        so they hold their name, accrue cost,
        and can still be extended or released.
    end note

    note right of Released
        PATCH, /extend, and /release all return
        409 RESOURCE_RELEASED (even if version is stale).
        Old document + history remain forever.
    end note
```

Notice the precedence rule in `assertMutable(doc, version)` (`server/src/services/resource.service.js#L252-L265`):
1. If `!doc` → `404 NOT_FOUND`
2. If `doc.status === 'released'` → `409 RESOURCE_RELEASED` (checked **before** version!)
3. If `doc.version !== version` → `409 VERSION_CONFLICT`

Checking `released` before `version` gives users a much clearer message when someone else released the resource while they had an edit dialog open.

---

## 7. Concurrency Guarantees

The system enforces two distinct concurrency invariants inside MongoDB itself (no check-then-act races):

### Guarantee 1: No Double Claims (Unique Partial Index)

```js
resourceSchema.index(
  { environment: 1, resourceName: 1 },
  {
    unique: true,
    partialFilterExpression: { status: 'active' },
    name: 'unique_active_name_per_environment',
  },
);
```

- `createResource` performs a direct `Resource.create(...)`—it does **not** run `findOne()` first.
- If 20 simultaneous requests claim `payments-api` in `staging`, MongoDB's unique partial index guarantees exactly **1 insert succeeds** (`201`) and **19 throw `E11000`**, which `createResource` translates to `409 DUPLICATE_ACTIVE_RESOURCE`.
- Case variants (`Payments-API` vs `payments-api`) collide because Zod and Mongoose both trim and lowercase `resourceName`.
- Released rows (`status: 'released'`) fall outside `partialFilterExpression: { status: 'active' }`, so the name is immediately free to claim again as a **new document** with a new `_id`, leaving the old document and its full audit trail intact.
- Expired-but-unreleased rows still have `status: 'active'`, so they keep holding their name until explicitly released.

### Guarantee 2: No Silent Overwrites (Optimistic Locking + Atomic Write)

Every mutation (`updateResource`, `extendResource`, `releaseResource`) calls `applyChange`:

```js
const updated = await Resource.findOneAndUpdate(
  { _id: current._id, status: 'active', version: current.version },
  { ...update, $inc: { version: 1 }, $push: { history: historyEntry } },
  { new: true, lean: true, runValidators: true },
);
```

- The precondition (`status: 'active'` AND `version: current.version`), the field update, the version increment (`$inc`), and the history append (`$push`) execute as **one atomic MongoDB operation**.
- A field edit and its history entry can never drift apart, and two concurrent edits carrying `version: 1` cannot both succeed.
- If `updated` is `null`, someone else won the race between `loadMutable` and `findOneAndUpdate`. `applyChange` re-reads the document and calls `assertMutable(latest, current.version)` to report the exact reason (`404 NOT_FOUND`, `409 RESOURCE_RELEASED`, or `409 VERSION_CONFLICT`).

---

## 8. MongoDB Indexes

| Index Name | Key Pattern | Options | Queries Served |
|---|---|---|---|
| `_id_` | `{ _id: 1 }` | Default unique | `getResource`, `getHistory`, `loadMutable`, `findOneAndUpdate` |
| `unique_active_name_per_environment` | `{ environment: 1, resourceName: 1 }` | `unique: true`, `partialFilterExpression: { status: 'active' }` | Enforces single active claim per name per environment |
| `status_expiresAt_id` | `{ status: 1, expiresAt: 1, _id: 1 }` | Standard compound | Default list query (`status: 'active'`, sort `expiresAt`), `expiryState` range filters, summary `$match: { status: 'active' }`, stable pagination tie-breaking on `_id` |

### Subtle Index Observation

Not every filter/sort combination is covered by `status_expiresAt_id`:
- Filtering by `status: 'all'` omits the leading `status` equality.
- Filtering by `environment`, `type`, `owner`, or `search` filters after the index scan or requires a collection/partial scan.
- Sorting by `createdAt` or `resourceName` cannot use `status_expiresAt_id` for sort order.

This is deliberate for the project's scale (`plan.md`: *"No others until a real query needs one"*).

---

## 9. API & Error Contract Summary

Base path: `/api/v1/resources`. Health check: `GET /health`. All writes require `X-Actor: <name>`. Bodies are JSON, capped at `10kb`. No `DELETE` endpoint exists.

| Method & Path | Middleware | Success |
|---|---|---|
| `GET /health` | none (unthrottled) | `200 { status: 'ok' }` or `503 { status: 'unavailable' }` |
| `GET /api/v1/resources` | `validate({ query: listQuery })` | `200 { data: ResourceView[], meta }` |
| `GET /api/v1/resources/summary` | none | `200 { data: Summary }` |
| `GET /api/v1/resources/:id` | `validate({ params: idParams })` | `200 { data: ResourceView }` |
| `GET /api/v1/resources/:id/history` | `validate({ params: idParams })` | `200 { data: HistoryEntry[] }` (newest first) |
| `POST /api/v1/resources` | `requireActor`, `validate({ body: createBody })` | `201 { data: ResourceView }` + `Location` |
| `PATCH /api/v1/resources/:id` | `requireActor`, `validate({ params: idParams, body: updateBody })` | `200 { data: ResourceView }` |
| `POST /api/v1/resources/:id/extend` | `requireActor`, `validate({ params: idParams, body: extendBody })` | `200 { data: ResourceView }` |
| `POST /api/v1/resources/:id/release` | `requireActor`, `validate({ params: idParams, body: releaseBody })` | `200 { data: ResourceView }` |

### Unified Error Contract

Every error (400, 404, 409, 413, 429, 500) returns:

```json
{
  "error": {
    "code": "VERSION_CONFLICT",
    "message": "This resource was changed by someone else. Reload it and try again",
    "details": [],
    "requestId": "550e8400-e29b-41d4-a716-446655440000"
  }
}
```

Codes: `VALIDATION_ERROR` (400), `NOT_FOUND` (404), `DUPLICATE_ACTIVE_RESOURCE` (409), `VERSION_CONFLICT` (409), `RESOURCE_RELEASED` (409), `PAYLOAD_TOO_LARGE` (413), `RATE_LIMITED` (429, with `Retry-After`), `INTERNAL_ERROR` (500). See [07-api-and-error-reference.md](file:///C:/UTL/placement_project/frigga/docs/07-api-and-error-reference.md) for the complete specification.

---

## 10. Key Architectural Decisions & Rejected Alternatives

| Decision | Chosen Approach | Rejected Alternative | Why Chosen |
|---|---|---|---|
| Audit trail storage | Embedded `history` array on `resources` | Separate `audit_logs` collection + multi-doc transactions | Atomic single-document write (`$set` + `$inc` + `$push`) without requiring a MongoDB replica set or session/transaction overhead. Right-sized for tens-to-hundreds of events per resource. |
| Expiry status | Computed on read from `expiresAt` and `now` | Cron job flipping `status: 'expired'` | Never goes stale, zero background worker to operate/crash, exact agreement between list filters, row badges, and summary counts. |
| Uniqueness scope | Per `(environment, resourceName)` where `status: 'active'` | Per `(environment, type, resourceName)` or application-level `findOne` before insert | Prevents naming confusion inside an environment regardless of type; DB partial index prevents race conditions that check-then-insert misses. |
| Expired name holding | Expired resources remain `status: 'active'` | Auto-free names when `expiresAt` passes | An expired resource may still be running in the cloud; freeing its name silently risks double-allocation or billing confusion. |
| Concurrency control | Explicit `version` + conditional `findOneAndUpdate` | Last-write-wins or Mongoose `__v` | Explicit `version` is exposed in the API contract and increments on every semantic write (including `extend`/`release`), preventing silent overwrites across browser tabs. |
| Deletion | No `DELETE` endpoint; soft state `released` | Hard delete (`DELETE /:id`) | Hard delete destroys the audit trail and breaks historical cost/ownership traceability. |
| Money format | Integer cents (`monthlyCostCents`) | Float dollars (`monthlyCost`) | Avoids IEEE-754 floating-point drift in `$sum` aggregations and equality diffs. |
| Request sanitization | Strict Zod schemas + Mongoose `sanitizeFilter` + regex escape + sort allowlist | `express-mongo-sanitize` | Poor compatibility with Express 5's read-only `req.query`; strict Zod rejects operator objects cleanly with `400` rather than silently stripping keys. |
| App/server split | `createApp({ config, logger })` in `app.js`, boot in `server.js` | Single monolithic `index.js` calling `app.listen()` | Tests spin up completely isolated Express apps with custom rate limits, CORS origins, and in-memory loggers with zero shared global state. |
| Dependency injection | Plain factory arguments (`createApp`) + direct ES module imports | DI container framework (Inversify/Awilix) + Repository layer | Overkill for a single-collection service; keeps code readable and fast to trace. |
| Client state | Built-in React hooks (`useResources`, `useActor`, `useSubmit`) + single `fetch` wrapper | Redux / TanStack Query / Axios | Only one resource domain exists; 3 tiny hooks give loading, error, stale-refresh, and out-of-order request cancellation in ~77 lines total. |
| Client styling | Plain CSS (`styles.css`) with custom properties | Tailwind / MUI / Chakra | Zero extra bundle weight or build config; clean, crisp dashboard in 88 lines of CSS. |
| Authentication | Self-reported `X-Actor` header (attribution only) | Half-baked password login / JWT | Explicitly scoped out for a 72-hour internal ledger assessment; documented honestly under Known Limitations rather than building insecure fake auth. |
| Rate limiting | In-memory `express-rate-limit` (general + write) | Redis store | Avoids extra infra dependency for local/single-process run; documented clearly as per-process in Known Limitations. |
| Pagination | Offset (`page` / `limit`) with `_id` tie-breaker | Cursor-based pagination | Directly supports jump-to-page UI and `total`/`totalPages` display; `_id` tie-breaker prevents duplicates/skips across equal `expiresAt` values. |
| `npm audit` major bumps | Keep Mongoose 8 + Zod 3, document advisories & mitigations | Running `npm audit fix --force` | Avoids breaking major upgrades (Mongoose 9 / Zod 4) late in assessment; both advisories are analyzed and mitigated in code (see `04-security-and-owasp.md`). |
