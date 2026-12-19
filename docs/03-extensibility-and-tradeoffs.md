# 05 — Extensibility & Production Trade-Offs

This document records everything **intentionally kept out of scope** for the 72-hour internship assessment, the concrete trade-off behind each choice, and **code-referenced guides** for evolving the system into a multi-team production service.

---

## 1. Intentional Scope Cuts & Trade-Offs

| Area | Current Design | Trade-Off Accepted | What Changes in Production |
|---|---|---|---|
| **Authentication & RBAC** | Self-reported `X-Actor` header; anyone can edit/release any resource. | Zero login friction; teammates can clean up when someone is on leave. No real identity proof. | SSO / OIDC / JWT middleware or authenticating reverse proxy (OAuth2 Proxy / Cloudflare Access) + optional `prod` RBAC. |
| **Cloud Integration** | Manual ledger (no AWS/GCP/Azure SDKs). | Works across any provider and zero cloud IAM risk. Ledger can drift from real cloud state. | Read-only cloud inventory reconciliation job comparing active ledger entries against tagged cloud instances. |
| **Notifications & Expiry Enforcement** | Passive dashboard + `expiryState` computed on read. | Zero cron jobs, queues, or email infra to fail. Nobody is pinged before expiry. | Scheduled worker querying `{ status: 'active', expiresAt: { $lte: now + 24h } }` to send Slack/email reminders (and optional auto-stop for non-`prod`). |
| **Audit Storage** | Embedded `history` array on `resources` document. | Atomic single write without transactions or replica set. Bounded by MongoDB's 16 MB doc limit (suits tens–hundreds of events). | Separate append-only `resource_events` collection written via MongoDB multi-document transaction (requires replica set) or transactional outbox. |
| **Rate Limiting** | In-memory `express-rate-limit` per process. | Zero external dependencies for local/single-node deploy. Counters do not synchronize across multiple replicas or survive restarts. | Redis-backed store (`rate-limit-redis`) shared across all API instances. |
| **Pagination** | Offset (`page` / `limit`, max `100`) with `_id` tie-breaker. | Simple jump-to-page UI and `total`/`totalPages`. `skip(N)` degrades linearly on very deep pages (10k+ rows). | Keyset/cursor pagination on `(sortField, _id)` for deep scans + cached/approximate total counts. |
| **Currency** | Single currency (USD) stored as `monthlyCostCents`. | Simple integer math and exact `$sum` aggregations. No multi-currency billing. | Add `currency` enum field (ISO 4217) + group summary by currency or normalize via FX rates. |
| **Real-Time Refresh** | Manual reload on action/Retry; tab B learns of conflict on submit. | Fewer open connections and simpler client. Dashboard can sit stale if left open all day. | Lightweight polling (e.g., 30–60s when tab visible) or SSE/WebSocket push on write events. |
| **Production Serving** | Vite dev proxy only; `client/dist` built statically. | Clean separation between API and SPA. Needs proxy/host config to deploy. | Serve `client/dist` behind Nginx/CDN forwarding `/api` & `/health`, or mount `express.static` in `app.js` behind SPA fallback. |
| **Search & Secondary Indexes** | Only `unique_active_name_per_environment` and `status_expiresAt_id`. `search` is lowercased prefix `RegExp`. | Fast writes, tiny index footprint. `status: 'all'`, `environment`/`type`/`owner` filters, and `createdAt`/`resourceName` sorts do extra scanning. | Add targeted compound indexes guided by `explain('executionStats')` and real query patterns (e.g., `{ status: 1, environment: 1, expiresAt: 1, _id: 1 }`). |
| **Server Shutdown** | `server.close()` waits for open connections to drain. | Clean exit on `SIGINT`/`SIGTERM`. Keep-alive sockets can delay exit under load. | Add a forced exit timer (e.g., `setTimeout(() => process.exit(1), 10_000).unref()`). |
| **Observability** | Pino JSON logs + `X-Request-Id` + `GET /health`. | Clean structured logs & basic readiness probe. No metrics/tracing backend. | OpenTelemetry traces, Prometheus metrics (request latency histograms, 409 conflict counters, active resource gauges), and separate `/live` vs `/ready` probes. |
| **DB Admin Immutability** | Append-only via API (no `DELETE` or history edit route). | Simple for app scope. A DBA with write access can still alter `history`. | Restricted app DB role + optional WORM export / S3 archival / hash-chained audit records. |

---

## 2. Concrete Code-Referenced Extension Guides

### A. Adding Real Authentication (JWT / SSO Proxy)

**Option 1 — Authenticating Reverse Proxy (fastest, zero client auth code):**
1. Place Nginx + OAuth2 Proxy (or Cloudflare Access) in front of Express.
2. Have the proxy **strip** any incoming `X-Actor` header from users and inject `X-Authenticated-User` (verified email/SSO subject).
3. Update `server/src/middleware/actor.js` to read `req.get('X-Authenticated-User')` (and refuse requests missing it, returning `401 UNAUTHENTICATED`—new `UnauthorizedError` subclass in `server/src/errors/AppError.js`).
4. Remove the editable actor input from `client/src/App.jsx` and `client/src/hooks/useActor.js`; display the signed-in user from a `GET /api/v1/me` endpoint.

**Option 2 — Direct JWT Bearer Auth:**
1. Add `JWT_ISSUER`, `JWT_AUDIENCE`, `JWKS_URI` to `server/src/config/env.js`.
2. Replace `requireActor` in `server/src/middleware/actor.js` with `requireAuth` (verify signature, expiry, audience, issuer using `jose`; set `req.actor = payload.email` and `req.userRoles = payload.roles`).
3. Add `'Authorization'` to `allowedHeaders` in `server/src/app.js#L36`.
4. Optionally add `requireRole('sre')` inside `releaseResource` when `current.environment === 'prod'`.
5. Update `client/src/api/client.js` to attach `Authorization: Bearer <token>`.

### B. Moving `history` to a Separate Audit Collection (High Scale)

1. Create `server/src/models/auditEvent.model.js`:
   - Fields: `resourceId` (indexed `ObjectId`), `action`, `actor`, `at`, `changes`, `version`.
   - Index: `{ resourceId: 1, at: -1, _id: -1 }`.
2. Run MongoDB as a **replica set** (Atlas already is; local Docker uses `--replSet rs0`).
3. Update `createResource` and `applyChange` in `server/src/services/resource.service.js`:
   - Wrap the `Resource` write and `AuditEvent.create([entry], { session })` inside `mongoose.startSession()` + `session.withTransaction(...)`.
4. Update `getHistory(id)` to query `AuditEvent.find({ resourceId: id }).sort({ at: -1, _id: -1 }).lean()`. (Also verify resource exists first if preserving `404` on unknown IDs.)
5. Remove `history` from `resourceSchema` after a one-time backfill script migrates existing embedded arrays.

### C. Redis-Backed Rate Limiting (Multi-Instance Scaling)

1. Install `redis` and `rate-limit-redis`.
2. Add `REDIS_URL` to `server/src/config/env.js` (optional in dev, required when `NODE_ENV === 'production'`).
3. Pass a shared Redis `store` option into `shared` inside `server/src/middleware/rateLimit.js#L19-L24`, using distinct prefixes (`rl:general:` and `rl:writes:`) so the two limiters don't collide on the same Redis key!
4. Set `TRUST_PROXY` in `.env` to match the exact number of reverse proxies/load balancers in front of the app (`1` for a single ALB/Nginx).

### D. Adding Scheduled Expiry Reminders (Slack / Email)

1. Add a separate worker entrypoint `server/src/worker.js` (do **not** run cron inside web processes, or N replicas send N duplicate alerts!).
2. Add a `lastNotifiedWindow` or `notifiedAt` field on `resourceSchema` (or a separate `notification_log` collection with unique `{ resourceId, window }`) for idempotency.
3. Query `{ status: 'active', expiresAt: { $gt: now, $lte: now + 24h } }` using the existing `status_expiresAt_id` index.
4. Send webhook/email notifications and mark `notifiedAt` so retries don't spam teams.

### E. Switching to Cursor Pagination

1. In `server/src/validators/resource.schemas.js`, replace `page` with optional opaque `cursor` string (base64url-encoded `{ v, id }`).
2. In `server/src/services/resource.service.js`:
   - Decode and validate `cursor` (400 if malformed).
   - Add compound cursor predicate matching sort direction (e.g., for `expiresAt` asc: `{ $or: [{ expiresAt: { $gt: cursor.v } }, { expiresAt: cursor.v, _id: { $gt: cursor.id } }] }`), wrapped in `mongoose.trusted(...)`.
   - Fetch `limit + 1` docs; if length `> limit`, slice to `limit` and set `hasMore: true`, `nextCursor`.
3. Note: with `sort: 'expiresAt'`, this pairs cleanly with the existing `{ status: 1, expiresAt: 1, _id: 1 }` index—O(limit) at any depth!

### F. Serving `client/dist` Directly from Express

If deploying as a single container instead of separate static host + API:
1. Build client: `cd client && npm run build` (runs Vitest via `prebuild` first).
2. In `server/src/app.js`, after `/api/v1/resources` and `/health` (and **before** `notFoundHandler`):
   - Serve static assets from `path.resolve('..', 'client', 'dist')` with `express.static(...)`.
   - Add an Express 5 SPA fallback **only** for non-`/api` `GET` routes (note: in Express 5, wildcard syntax is `/{*splat}`, NOT `*`!).
3. Ensure `notFoundHandler` still returns JSON `404` for unknown `/api/*` paths.

### G. Adding New Resource Types, Fields, or Lifecycle Rules

See the step-by-step **Live Tweak Guide** in [02-demo-and-walkthrough-mastery.md](file:///C:/UTL/placement_project/frigga/docs/02-demo-and-walkthrough-mastery.md#L331-L374) for exact file-by-file steps for:
- Adding a new `RESOURCE_TYPES` value
- Changing `EXPIRING_WINDOW_HOURS`
- Adding an editable field
- Changing `MAX_LIFETIME_DAYS`
- Making `owner` filter case-insensitive

### H. Upgrading Mongoose 9 & Zod 4 (Clearing `npm audit --omit=dev`)

1. Create a dedicated branch (`chore/upgrade-mongoose9-zod4`).
2. Upgrade `zod` to `^4` and update `env.js`, `resource.schemas.js`, and `validate.js` for Zod 4 API changes (e.g., error customization / ISO datetime helpers).
3. Upgrade `mongoose` to `^9` and verify `sanitizeFilter`, `mongoose.trusted(...)`, `findOneAndUpdate`, and `Resource.init()` behavior.
4. Run `cd server && npm test` (all 138 tests) and `npm audit --omit=dev`.
