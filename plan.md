# Cloud Resource & Staging Environment Tracker (MERN)

Branch: main

## Context

Engineering teams spin up temporary cloud resources (staging VMs, test databases, Redis, sandbox clusters) and forget to shut them down, or overwrite a teammate's active staging environment. This builds a small internal shared sign-out ledger: claim a resource, see everything in one filterable dashboard with live metrics, extend/update/release it, and read an append-only audit trail. It is a manual ledger: no cloud SDKs, no cron jobs, no real authentication. The repo is greenfield (only a `.gitignore`). Engineering depth lives in the backend; the React client stays simple.

## Decisions (agreed with the user)

| # | Question | Decision |
|---|---|---|
| 1 | Name uniqueness | Unique per **environment** (not environment + type) |
| 2 | Who may release | Anyone, with a confirmation dialog naming the owner; recorded in history |
| 3 | `prod` | Allowed; releasing a prod row requires typing the resource name |
| 4 | Max lifetime | 90 days from now; renewable via `/extend` (each extend is also capped at 90 days from now) |
| 5 | MongoDB | Any `MONGODB_URI`; README documents Docker one-liner for local MongoDB |
| 6 | Audit trail | Embedded append-only `history` array on the resource document; README Known Limitations states that `X-Actor` is self-reported attribution, not authenticated identity |

Pushbacks the user accepted: embedded history (atomic single write, no replica set); expired resources keep holding their name until explicitly released; optimistic locking (`version`) on top of the unique index; attribution is not authentication; money stored as integer cents.

## Approach

### 1. Layout

```
cloud-resource-tracker/
├── plan.md                    (copy of this plan)
├── README.md
├── server/
│   ├── src/
│   │   ├── config/       env.js (Zod-validated, fail-fast), db.js
│   │   ├── routes/       resource.routes.js
│   │   ├── controllers/  resource.controller.js   (HTTP in/out only)
│   │   ├── services/     resource.service.js      (all business rules)
│   │   ├── domain/       expiry.js                (pure functions)
│   │   ├── models/       resource.model.js
│   │   ├── validators/   resource.schemas.js      (Zod, strict)
│   │   ├── middleware/   validate, actor, rateLimit, requestId, errorHandler
│   │   ├── errors/       AppError.js (+ typed subclasses)
│   │   ├── app.js        builds the Express app (importable by tests)
│   │   └── server.js     connect DB, ensure indexes, listen
│   ├── tests/{unit,integration}/
│   └── .env.example
└── client/  (Vite + React)
    └── src/ api/client.js, components/, hooks/useResources.js, App.jsx, main.jsx
```

Stack: Node, Express 5, Mongoose 8, Zod, Helmet, cors, express-rate-limit, pino; tests with Vitest + Supertest + mongodb-memory-server. Plain JavaScript. No repository layer, no DI framework, no Redux. Rule: routes decide where, validators decide if input is legal, controllers translate HTTP, services decide what happens, models decide storage. No business logic in routes or controllers.

### 2. Data model: collection `resources`

| Field | Type | Rules | Editable |
|---|---|---|---|
| `_id` | ObjectId | | no |
| `resourceName` | String | trimmed, lowercased, `^[a-z0-9][a-z0-9._-]{1,62}$` | no (identity) |
| `environment` | String | `dev` \| `staging` \| `prod` | no (identity) |
| `type` | String | `vm` \| `database` \| `cluster` \| `redis` \| `other` | yes |
| `owner` | String | 1-100 chars | yes |
| `purpose` | String | 1-500 chars | yes |
| `monthlyCostCents` | Number (integer) | 0 to 100,000,000 | yes |
| `expiresAt` | Date (UTC) | in the future, at most now + 90 days | only via `/extend` |
| `status` | String | `active` \| `released` | only via `/release` |
| `releasedAt` | Date \| null | set once | no |
| `version` | Number (integer) | starts at 1, +1 per write | server only |
| `history` | Array | append-only | server only |
| `createdAt`, `updatedAt` | Date | Mongoose timestamps | no |

History entry: `{ action: created|updated|extended|released, actor, at (server clock), changes: [{ field, from, to }] }`.

**Stored vs computed.** `status` and `expiresAt` are stored. `expiryState` is computed on every read from one `now` per request: released -> `null`; `expiresAt <= now` -> `expired`; `expiresAt <= now + 24h` -> `expiring`; else `ok`. Nothing can go stale, so no cron.

**Indexes**
1. `{ environment: 1, resourceName: 1 }`, **unique, partial** (`status: "active"`): the concurrency guarantee; released rows free the name.
2. `{ status: 1, expiresAt: 1, _id: 1 }`: default table sort (soonest expiry), expiry filters and summary `$match`; `_id` makes pagination stable.
3. Default `_id`.
No others until a real query needs one. `server.js` awaits index creation before listening so the guarantee exists on a fresh database.

### 3. API (`/api/v1`; every write requires `X-Actor`)

| Endpoint | Request | Success | Errors |
|---|---|---|---|
| `GET /resources` | `page`, `limit` (max 100), `status`, `expiryState`, `environment`, `type`, `owner`, `search` (escaped prefix on name), `sort` (allowlist) | 200 `{data, meta:{page,limit,total,totalPages}}` | 400, 429, 500 |
| `GET /resources/summary` | none | 200 `{data:{totalActive, expiringWithin24h, expired, monthlyCostCents:{total, byEnvironment}}}` | 429, 500 |
| `GET /resources/:id` | none | 200 `{data}` | 400, 404, 429, 500 |
| `GET /resources/:id/history` | none | 200 `{data:[...]}` newest first | 400, 404, 429, 500 |
| `POST /resources` | `resourceName, type, environment, owner, purpose, monthlyCostCents, expiresAt` | 201 + `Location` | 400, 409, 429, 500 |
| `PATCH /resources/:id` | `version` + at least one of `type, owner, purpose, monthlyCostCents` | 200 | 400, 404, 409, 429, 500 |
| `POST /resources/:id/extend` | `version, expiresAt` (later than current, within 90 days of now) | 200 | 400, 404, 409, 429, 500 |
| `POST /resources/:id/release` | `version` | 200 | 400, 404, 409, 429, 500 |
| `GET /health` | none | 200 | 503 if DB down |

No `DELETE` (it would destroy the audit trail). `/summary` is registered before `/:id`. "Total active" = unreleased and not expired; cost totals include expired-but-unreleased resources because they still cost money. The list response excludes `history`.

Error contract (always): `{ "error": { "code", "message", "details", "requestId" } }`.

| HTTP | code | When |
|---|---|---|
| 400 | `VALIDATION_ERROR` | bad body/query/id/header, unknown fields, missing `X-Actor` |
| 404 | `NOT_FOUND` | unknown resource or route |
| 409 | `DUPLICATE_ACTIVE_RESOURCE` | name already claimed in that environment |
| 409 | `VERSION_CONFLICT` | stale `version` |
| 409 | `RESOURCE_RELEASED` | any mutation on a released resource |
| 413 | `PAYLOAD_TOO_LARGE` | body over 10 KB |
| 429 | `RATE_LIMITED` | over limit, `Retry-After` set |
| 500 | `INTERNAL_ERROR` | anything unexpected; generic message, stack only in logs |

### 4. Strategies

- **State machine:** `active` (update/extend loop) -> `released` (terminal). Expired is computed, not a state, so an expired resource can still be extended or released.
- **Concurrency:** create is a plain insert; `E11000` is mapped to 409 (no check-then-insert). Every mutation is one conditional `findOneAndUpdate({_id, status:"active", version}, {$set, $inc:{version:1}, $push:{history}})`; on no match, re-read only to choose 404 / `RESOURCE_RELEASED` / `VERSION_CONFLICT`. Extend takes an absolute date, so retries are safe.
- **OWASP:** strict Zod schemas (operator objects like `{"$ne":null}` fail as non-strings), Mongoose `sanitizeFilter`, escaped search, allowlisted sort, `.strict()` against mass assignment, Helmet, explicit CORS allowlist from env (never `*`), body cap, `limit` cap, stricter write rate limit, central error handler, env validated at boot. Not `express-mongo-sanitize` (poor Express 5 fit).
- **Errors:** services throw typed errors; Express 5 forwards async throws; one error middleware maps to HTTP. Controllers have no try/catch.
- **Client UX:** prod release asks the user to type the resource name; every release confirmation names the owner; a 409 `VERSION_CONFLICT` shows "changed by someone else, reload"; empty/loading/server-down states.

### 5. Phases (each ends working, each is its own commit so it can be reverted alone)

1. **Scaffold & config.** Folders, env validation, DB connection, `/health`, request id, error middleware, JSON 404, test harness, `.env.example`, `plan.md` at repo root, README skeleton.
2. **Write path.** Model + indexes, validators, create/update/extend/release, history, version locking, actor middleware.
3. **Read path.** List with filters/pagination/sort, summary aggregation, get one, history endpoint.
4. **React dashboard.** Summary cards, filterable paginated table, create/edit/extend/release, history drawer, conflict and prod-confirm UX.
5. **Harden & document.** Rate limits, CORS, Helmet check, logging, README (run, Docker one-liner, API, Known Limitations), OWASP pass, `npm audit`.

## Risks

- First test run downloads a MongoDB binary for mongodb-memory-server (needs network once).
- In-memory rate limiting is per process.
- Embedded history suits tens to hundreds of events per resource.
- Out of scope / Known Limitations (documented in README): no authentication or roles (`X-Actor` is self-reported attribution, not authenticated identity; deploy behind VPN/SSO proxy); no check that a released resource is truly shut down in the cloud; no reminders/notifications; history immutable via API but editable by a database admin; offset pagination; single currency (USD); multi-instance rate limiting needs a shared store.

## Undo

Each phase is one commit; revert that commit. The change adds files only; no existing code or stored data is touched.

## Verification

Automated (each command changes into its package directory first, because npm 9 on this machine cannot use `--prefix` from a repo root that has no package.json): `cd server && npm install`, `cd client && npm install`, `cd server && npm test` (unit + integration), `cd client && npm run build`, `cd server && npm audit --omit=dev`.

Per phase:
1. Missing/invalid env var fails boot naming the variable; unknown route returns the JSON 404; a thrown error returns 500 with no stack. Manual: start server, `GET /health`.
2. **20 parallel creates of one name -> exactly one 201 and nineteen 409**; stale version -> 409; released resource locked (409 `RESOURCE_RELEASED`); name reusable after release; each write adds exactly one history entry; expiry over 90 days -> 400; unknown/operator fields -> 400. Manual: curl register/extend/release, inspect document in Compass.
3. Expiry boundaries with a fixed clock (-1s, +23h59m, +24h01m); summary matches a known fixture; no duplicate/missing rows across pages; `?owner[$ne]=x` harmless; bad `sort` -> 400. Manual: seed ~30 rows, try filter combinations, hand-sum one environment's cost.
4. Production build passes; API client error-mapping tests. Manual: two browser tabs, edit in A then edit the stale row in B and see the conflict message; prod release requires typing the name; empty/loading/server-down states.
5. Request N+1 returns 429 with `Retry-After`; disallowed origin gets no CORS header; no stack or driver text in any 4xx/5xx body; full suite green. Manual: fresh clone, follow only the README (including the Docker MongoDB one-liner) to a working demo.
