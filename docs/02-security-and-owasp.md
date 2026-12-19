# 04 — Security Review & OWASP Mapping

This document audits the actual security controls implemented in `server/` and `client/`, maps them to OWASP risk categories, explains what breaks if each control is removed, addresses `X-Actor` honestly, and analyzes the `npm audit --omit=dev` advisories.

> **Important framing:** This project is intentionally a manual internal ledger with **no authentication** (`X-Actor` is self-reported attribution). It must not be exposed directly to the public/untrusted internet without placing it behind a VPN or authenticating SSO reverse proxy.

---

## 1. OWASP Control Matrix

| Risk Category | Control(s) in Code | Exact File(s) | What Breaks If Removed |
|---|---|---|---|
| **NoSQL Injection** (OWASP A03) | 1. Strict Zod schemas accept only plain strings/numbers (`{"$ne": null}` fails with `400`).<br/>2. Express 5 simple query parser + `.strict()` reject `?owner[$ne]=x` and repeated params `?owner=a&owner=b` with `400`.<br/>3. `mongoose.set('sanitizeFilter', true)` + `strictQuery: true` (server uses `mongoose.trusted(...)` only for its own expiry range operators).<br/>4. `search` is lowercased and passed through `escapeRegex(...)` (`.*` becomes `\.\*`, anchored with `^`).<br/>5. `sort` is restricted to `SORT_OPTIONS` allowlist (`history` / `owner` rejected with `400`). | `server/src/validators/resource.schemas.js`<br/>`server/src/config/db.js#L4-L5`<br/>`server/src/services/resource.service.js#L199-L227` | Attackers could send `{ "$ne": null }` or `?owner[$ne]=nobody` to bypass filters, dump all records, or cause ReDoS with crafted regex search patterns like `(a+)+$`. Removing `strict()` or allowlist sort could let attackers probe or sort by hidden fields like `history`. |
| **Mass Assignment** (OWASP A01 / A04) | 1. Every body schema (`createBody`, `updateBody`, `extendBody`, `releaseBody`) uses `.strict()`.<br/>2. `updateBody` excludes `resourceName`, `environment`, `expiresAt`, `status`, `releasedAt`, `version` (only accepts expected `version` for matching, never writing it), and `history`.<br/>3. Controllers read **only** from `req.validated`, never raw `req.body`.<br/>4. `toResourceView` uses an explicit output allowlist (never spreads DB docs). | `server/src/validators/resource.schemas.js`<br/>`server/src/middleware/validate.js`<br/>`server/src/controllers/resource.controller.js`<br/>`server/src/services/resource.service.js#L13-L30` | Attackers could smuggle `status: "released"`, `version: 999`, `releasedAt`, or forged `history` entries in `POST` or `PATCH` bodies, corrupting the state machine or audit trail. |
| **XSS & Security Headers** (OWASP A03 / A05) | 1. `helmet()` sets `X-Content-Type-Options: nosniff`, `Strict-Transport-Security`, `Content-Security-Policy`, `X-Frame-Options`, etc.<br/>2. `app.disable('x-powered-by')` hides Express fingerprint.<br/>3. React escapes all rendered JSX text by default; zero `dangerouslySetInnerHTML`, `innerHTML`, or `eval` anywhere in `client/src/`. | `server/src/app.js#L20,L30`<br/>`client/src/components/*.jsx` | Without `helmet()`, browsers face MIME-sniffing, clickjacking, and downgraded HTTP risks. Introducing raw HTML sinks would allow stored XSS via `purpose`, `owner`, or `actor` fields. |
| **CORS Misconfiguration** (OWASP A05) | 1. `CORS_ORIGINS` is validated at boot and explicitly rejects `'*'`.<br/>2. Empty allowlist allows **no** browser origins.<br/>3. Exact origin allowlist echoed per matching origin; unlisted origins receive zero CORS headers.<br/>4. Methods restricted to `['GET', 'POST', 'PATCH', 'OPTIONS']` (no `PUT`/`DELETE`).<br/>5. Allowed headers restricted to `['Content-Type', 'X-Actor']`; no `credentials: true`. | `server/src/config/env.js#L16-L25`<br/>`server/src/app.js#L32-L40` | A wildcard `*` or reflected arbitrary `Origin` would let malicious websites read internal ledger data or issue cross-origin writes from an engineer's browser session. |
| **Abuse, Flooding & DoS** (OWASP A04 / A05) | 1. Two-tier per-IP rate limiting via `express-rate-limit` (`RATE_LIMIT_MAX=300`, tighter `WRITE_RATE_LIMIT_MAX=60` per 60s window).<br/>2. Rate limiters run **before** `express.json({ limit: '10kb' })` and count invalid/404 `/api` calls too.<br/>3. `TRUST_PROXY` defaults to `0` (`false`) so clients cannot spoof `X-Forwarded-For`.<br/>4. JSON payload capped at `10kb` (`413 PAYLOAD_TOO_LARGE`).<br/>5. Pagination `limit` capped at `100`, `page` capped at `100000`, `search` capped at `63`, `owner` at `100`, `purpose` at `500`, `monthlyCostCents` at `100_000_000`.<br/>6. `GET /health` exempt from rate limits so orchestrator probes stay reliable.<br/>7. `requestLogger` caps logged path length to `200` chars. | `server/src/middleware/rateLimit.js`<br/>`server/src/app.js#L22,L42-L45`<br/>`server/src/validators/resource.schemas.js`<br/>`server/src/middleware/requestLogger.js#L14` | Removing body cap or rate limits allows memory/CPU exhaustion with huge JSON payloads or write spam. Setting `trust proxy: true` unconditionally lets attackers spoof `X-Forwarded-For: 1.2.3.4` to bypass rate limits. |
| **Log Injection & Sensitive Logging** (OWASP A09) | 1. `requestId` always generates a fresh server UUID v4 (ignores client `X-Request-Id`).<br/>2. `requireActor` rejects ASCII control characters `[\u0000-\u001F\u007F]` (no CR/LF log forging).<br/>3. `requestLogger` logs only `requestId`, `method`, truncated `path` (no query string), `status`, `durationMs`, `actor`—never query strings, bodies, or headers. | `server/src/middleware/requestId.js`<br/>`server/src/middleware/actor.js#L4`<br/>`server/src/middleware/requestLogger.js` | Attackers could inject fake newline log lines via `X-Request-Id` or `X-Actor`, or leak sensitive data placed in URL query strings or request bodies into log aggregators. |
| **Information Disclosure** (OWASP A01 / A05) | 1. Single central `errorHandler`; non-`AppError` exceptions return generic `500 INTERNAL_ERROR: "Something went wrong"`.<br/>2. MongoDB error messages (`E11000`, `dup key`, index names, URIs, credentials) and stack traces stay strictly in server logs.<br/>3. `validate` middleware returns `{ path, message }` only—never echoes submitted invalid values.<br/>4. Client `describeError` never displays raw server text for unknown/internal errors. | `server/src/middleware/errorHandler.js`<br/>`server/src/middleware/validate.js#L22-L25`<br/>`server/src/services/resource.service.js#L45-L50`<br/>`client/src/api/client.js#L77-L100` | Attackers could learn database topology, Mongoose/MongoDB versions, schema internals, connection strings, or reflect sensitive payloads back in error responses. |
| **Security Misconfiguration** (OWASP A05) | 1. Boot-time Zod env validation (`loadEnv`) refuses to start if any variable is missing or invalid (e.g., bad `MONGODB_URI`, wildcard CORS, bad `PORT`).<br/>2. `server.js` awaits `Resource.init()` before accepting traffic.<br/>3. `Object.freeze(result.data)` prevents accidental runtime config mutation.<br/>4. `.env` is ignored in `.gitignore`. | `server/src/config/env.js`<br/>`server/src/server.js#L7-L32`<br/>`.gitignore` | Misconfigured deployments could boot silently with missing DB indexes (allowing double claims) or permissive `CORS_ORIGINS: *`. |
| **Audit Trail Integrity & Race Conditions** (OWASP A04 / A09) | 1. No `DELETE` endpoint exists (tested to return `404`).<br/>2. `released` is terminal (`409 RESOURCE_RELEASED`).<br/>3. Unique partial index prevents double claims.<br/>4. Atomic conditional `findOneAndUpdate` couples field edits, `$inc version`, and `$push history`. | `server/src/models/resource.model.js#L74-L77`<br/>`server/src/services/resource.service.js#L252-L287`<br/>`server/src/routes/resource.routes.js` | Concurrent requests could double-claim names, lose updates, or leave state inconsistent with audit logs. |

---

## 2. Subtle Security Nuances Worth Knowing

1. **`sanitizeFilter: true` vs. `mongoose.trusted(...)`:**
   Setting `mongoose.set('sanitizeFilter', true)` in `db.js` automatically wraps operator-containing objects passed into filters as `{ $eq: ... }`, neutralizing accidental operator injection. Because `buildListFilter` legitimately needs `{ $lte: now }`, `{ $gt: now, $lte: soon }`, and `{ $gt: soon }` for `expiryState`, it wraps those server-constructed objects with `mongoose.trusted(...)`. Only server-hardcoded operators ever enter `mongoose.trusted()`.
2. **Error Details Still Validate on `POST` Before `express.json()`? No—After Rate Limit:**
   `app.use('/api', limiters.general, limiters.writes, express.json({ limit: '10kb' }))` guarantees an oversized payload (`> 10kb`) is rejected by `body-parser` with `413 PAYLOAD_TOO_LARGE` *and* still counted against the sender's write rate limit.
3. **Why `requireActor` Checks `[^\u0000-\u001F\u007F]`:**
   It permits normal printable Unicode names (e.g., accented characters, spaces, hyphens, emails) while blocking ASCII control characters like `\r`, `\n`, `\t`, and `\0` that can forge log entries or corrupt downstream exports.
4. **Why `owner` Filter Doesn't Use `RegExp`:**
   `filter.owner = query.owner` is a plain string equality match—zero regex overhead, zero ReDoS risk. Meanwhile `search` uses `escapeRegex` + lowercasing + `^` anchor.
5. **Client `localStorage` Note:**
   `useActor` stores the actor name in `localStorage` under `tracker.actor`. This holds **only** a display name (no tokens, cookies, or secrets), so XSS exposure would not leak session credentials—though keeping React free of raw HTML sinks prevents XSS in the first place.
6. **Subtle Gap — `owner` / `purpose` Allow Control Characters?:**
   Notice `requireActor` validates `ACTOR_PATTERN = /^[^\u0000-\u001F\u007F]{1,100}$/`, whereas `owner` and `purpose` in `resource.schemas.js` only check `.trim().min(1).max(100/500)` (for `purpose`, newlines inside a textarea are legitimate; for `owner`, adding control-char filtering would be an easy hardening improvement).

---

## 3. `X-Actor` Attribution vs. Real Authentication

| Aspect | Current (`X-Actor` header) | Real Authentication / SSO |
|---|---|---|
| Proof of identity | **None.** Any client can send `X-Actor: ceo` via `curl` or DevTools. | Cryptographically verified token/session (OIDC/SAML/JWT/mTLS). |
| Non-repudiation | No — history records what the caller *claimed*. | Yes — server derives `actor` from verified identity claim (`sub`/`email`). |
| Authorization / RBAC | Anyone can edit or release any resource (intentional for clean-up when someone is on leave). | Optional ownership/role checks (e.g., only owners or SRE admins can release `prod`). |
| Production requirement | Acceptable **only** behind VPN / corporate SSO auth proxy (e.g., Cloudflare Access, OAuth2 Proxy) that strips client `X-Actor` and injects a trusted identity header. | Required for any multi-team or untrusted-network deployment. |

**Be direct about this in interviews:** Do **not** call `X-Actor` "authentication." Call it **"self-reported attribution for the audit trail"** and explain the exact 2-step upgrade path (see `05-extensibility-and-tradeoffs.md`).

---

## 4. `npm audit --omit=dev` Advisory Analysis

At project completion, `cd server && npm audit --omit=dev` reported advisories tied to **major-version upgrades**, intentionally not forced via `npm audit fix --force`:

### 1. `mongodb` Driver (`6.22.0`, pulled in by `mongoose@8.24.15`) — 3 Advisories
- **Reported categories (per `README.md#L170-L172`):**
  1. SRV validation
  2. Timeout behavior that can expose other users' replies
  3. OIDC host handling
- **Upgrade fix:** Upgrade to **Mongoose 9** (breaking major version).
- **Mitigation in this codebase / deployment:**
  - Uses a trusted `MONGODB_URI` configured by operators (never user-supplied).
  - Does **not** use MongoDB OIDC authentication.
  - Only connects via a single application identity (no per-user DB credentials passed over the driver).
- **Action before production:** Upgrade to Mongoose 9 in a dedicated branch and run the full 138-test server suite against it.

### 2. `zod` (`3.25.76`, below `4.6.6`) — High
- **Reported issue (per `README.md#L173-L174`):** Excess memory usage when validating very large constrained collections.
- **Upgrade fix:** Upgrade to **Zod 4** (breaking major version — API differences in `.datetime()`, error formatting, etc.).
- **Mitigation in this codebase:**
  - Every schema in `server/src/validators/resource.schemas.js` and `server/src/config/env.js` contains **zero arrays/collections**.
  - Request JSON bodies are strictly capped at **`10kb`** in `app.js#L45`.
  - Actual exposure in this app is low.
- **Action before production:** Migrate schemas to Zod 4 (or upgrade once compatible) and re-run `npm test` + `npm audit --omit=dev`.

### Why `--force` Was NOT Run
Running `npm audit fix --force` late in a 72-hour assessment silently pulls breaking major versions (Mongoose 9 and Zod 4), risking subtle behavioral regressions across schemas, error formats, and query behavior. Evaluating actual reachability, applying compensating controls (`10kb` cap, no array schemas, trusted URI, no OIDC), and documenting the exact upgrade path transparently is standard senior-engineering judgment.
