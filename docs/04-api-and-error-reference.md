# 07 — Complete API & Error-Code Reference

This is the exact HTTP contract implemented by `server/src/routes/`, `server/src/validators/resource.schemas.js`, `server/src/controllers/resource.controller.js`, `server/src/middleware/errorHandler.js`, and consumed by `client/src/api/client.js`.

---

## 1. Global Conventions

- **Base URL (dev):** `http://localhost:4000` (proxied from `http://localhost:5173` for `/api` and `/health`).
- **Resource API prefix:** `/api/v1/resources`
- **Health endpoint:** `GET /health` (outside `/api`; never rate-limited, never JSON-parsed).
- **Content type:** `application/json` (request bodies capped at **`10kb`**).
- **Write attribution header:** Every `POST` and `PATCH` requires `X-Actor: <name>` (trimmed, 1–100 printable chars, no ASCII control characters `0x00–0x1F` or `0x7F`).
- **Response headers:**
  - `X-Request-Id`: Server-generated UUID v4 (client-supplied values ignored).
  - `RateLimit`, `RateLimit-Policy`: Draft-7 standard headers on all `/api/*` responses.
  - `Retry-After`: Integer seconds (`>= 1`) on `429 RATE_LIMITED`.
  - `Location`: `/api/v1/resources/<id>` on `201 Created`.
  - Helmet headers: `X-Content-Type-Options: nosniff`, `Strict-Transport-Security`, `Content-Security-Policy`, `X-Frame-Options`, etc. (`X-Powered-By` disabled).
- **CORS exposed headers:** `X-Request-Id`, `Retry-After`, `Location`.
- **CORS allowed methods:** `GET`, `POST`, `PATCH`, `OPTIONS` (no `PUT`, no `DELETE`).
- **CORS allowed headers:** `Content-Type`, `X-Actor`.
- **CORS preflight cache:** `maxAge: 600` seconds.

---

## 2. Shared Data Shapes

### `ResourceView` (returned by `list`, `getOne`, `create`, `update`, `extend`, `release`)

```json
{
  "id": "67630a1b2c3d4e5f67890123",
  "resourceName": "payments-api",
  "environment": "staging",
  "type": "vm",
  "owner": "priya",
  "purpose": "Load testing the refund flow",
  "monthlyCostCents": 4500,
  "expiresAt": "2026-12-25T12:00:00.000Z",
  "status": "active",
  "expiryState": "ok",
  "releasedAt": null,
  "version": 1,
  "createdAt": "2026-12-18T12:00:00.000Z",
  "updatedAt": "2026-12-18T12:00:00.000Z"
}
```

- Never includes `_id` or `history`.
- `expiryState`: `'ok' | 'expiring' | 'expired' | null` (`null` when `status === 'released'`).

### `HistoryEntry` (returned in array by `GET /:id/history`, newest first)

```json
{
  "action": "updated",
  "actor": "sam",
  "at": "2026-12-18T12:05:00.000Z",
  "changes": [
    { "field": "owner", "from": "priya", "to": "sam" },
    { "field": "monthlyCostCents", "from": 4500, "to": 9900 }
  ]
}
```

### Error Body (always identical shape across all 4xx / 5xx)

```json
{
  "error": {
    "code": "VALIDATION_ERROR",
    "message": "Request validation failed",
    "details": [
      { "path": "body.expiresAt", "message": "must be in the future" }
    ],
    "requestId": "9f8c1d7e-3a2b-4c5d-8e9f-0a1b2c3d4e5f"
  }
}
```

---

## 3. Endpoint Reference

### `GET /health`
- **Auth / Actor:** None.
- **Rate limit:** Exempt.
- **Responses:**
  - `200 OK`: `{ "status": "ok" }` (`mongoose.connection.readyState === 1`).
  - `503 Service Unavailable`: `{ "status": "unavailable" }` (DB disconnected/connecting/disconnecting).

---

### `GET /api/v1/resources`
- **Actor required:** No.
- **Query parameters (`.strict()` — unknown keys & repeated keys return `400`):**

| Param | Validation / Type | Default | Behavior |
|---|---|---|---|
| `page` | String matching `/^\d{1,6}$/`, `1..100000` | `'1'` → `1` | 1-based page number |
| `limit` | String matching `/^\d{1,6}$/`, `1..100` | `'20'` → `20` | Items per page |
| `status` | `'active' \| 'released' \| 'all'` | `'active'` | Filters `status` (`'all'` omits filter) |
| `expiryState` | `'ok' \| 'expiring' \| 'expired'` | omitted | Only valid when `status === 'active'` (else `400`) |
| `environment` | `'dev' \| 'staging' \| 'prod'` | omitted | Exact match |
| `type` | `'vm' \| 'database' \| 'cluster' \| 'redis' \| 'other'` | omitted | Exact match |
| `owner` | Trimmed string `1..100` | omitted | **Exact, case-sensitive** match |
| `search` | Trimmed string `1..63` | omitted | Lowercased, regex-escaped **prefix** match on `resourceName` |
| `sort` | `'expiresAt' \| '-expiresAt' \| 'createdAt' \| '-createdAt' \| 'resourceName' \| '-resourceName'` | `'expiresAt'` | Leading `-` = descending; `_id` tie-breaker matches direction |

- **Success `200 OK`:**
  ```json
  {
    "data": [ /* ResourceView[] */ ],
    "meta": { "page": 1, "limit": 20, "total": 42, "totalPages": 3 }
  }
  ```
- **Errors:** `400 VALIDATION_ERROR`, `429 RATE_LIMITED`, `500 INTERNAL_ERROR`.

---

### `GET /api/v1/resources/summary`
- **Actor required:** No.
- **Route ordering note:** Registered before `GET /:id`.
- **Success `200 OK`:**
  ```json
  {
    "data": {
      "totalActive": 3,
      "expiringWithin24h": 1,
      "expired": 1,
      "monthlyCostCents": {
        "total": 77500,
        "byEnvironment": { "dev": 1000, "staging": 6500, "prod": 70000 }
      }
    }
  }
  ```
- **Exact metric definitions:**
  - `totalActive` = `ok + expiring` (unreleased & not yet expired).
  - `expiringWithin24h` = unreleased with `now < expiresAt <= now + 24h`.
  - `expired` = unreleased with `expiresAt <= now`.
  - `monthlyCostCents` = sum of all `status: 'active'` docs (**includes** expired-but-unreleased; **excludes** released).
- **Errors:** `429 RATE_LIMITED`, `500 INTERNAL_ERROR`.

---

### `GET /api/v1/resources/:id`
- **Actor required:** No.
- **Path param:** `id` matching `/^[0-9a-fA-F]{24}$/`.
- **Success `200 OK`:** `{ "data": ResourceView }`.
- **Errors:** `400 VALIDATION_ERROR`, `404 NOT_FOUND`, `429 RATE_LIMITED`, `500 INTERNAL_ERROR`.

---

### `GET /api/v1/resources/:id/history`
- **Actor required:** No.
- **Path param:** `id` matching `/^[0-9a-fA-F]{24}$/`.
- **Success `200 OK`:** `{ "data": HistoryEntry[] }` (ordered **newest first**).
- **Errors:** `400 VALIDATION_ERROR`, `404 NOT_FOUND`, `429 RATE_LIMITED`, `500 INTERNAL_ERROR`.

---

### `POST /api/v1/resources`
- **Actor required:** Yes (`X-Actor`).
- **Request body (`.strict()`, all required):**

| Field | Schema Rule |
|---|---|
| `resourceName` | String, trimmed, lowercased, `/^[a-z0-9][a-z0-9._-]{1,62}$/` |
| `environment` | `'dev' \| 'staging' \| 'prod'` |
| `type` | `'vm' \| 'database' \| 'cluster' \| 'redis' \| 'other'` |
| `owner` | Trimmed string `1..100` |
| `purpose` | Trimmed string `1..500` |
| `monthlyCostCents` | Integer `0..100_000_000` |
| `expiresAt` | ISO-8601 string with explicit offset (`Z` or `±HH:MM`); must be `> now` and `<= now + 90 days` |

- **Success `201 Created`:** Header `Location: /api/v1/resources/<id>`, body `{ "data": ResourceView }` (`version: 1`, `status: 'active'`).
- **Errors:** `400 VALIDATION_ERROR`, `409 DUPLICATE_ACTIVE_RESOURCE`, `413 PAYLOAD_TOO_LARGE`, `429 RATE_LIMITED`, `500 INTERNAL_ERROR`.

---

### `PATCH /api/v1/resources/:id`
- **Actor required:** Yes (`X-Actor`).
- **Path param:** `id` (24-char hex).
- **Request body (`.strict()`):**
  - `version`: required integer `>= 1`.
  - At least **one** optional editable field: `type`, `owner`, `purpose`, `monthlyCostCents`.
  - Forbidden: `resourceName`, `environment`, `expiresAt`, `status`, `releasedAt`, `history`, or any unknown key.
- **No-op behavior:** If all submitted editable fields already equal current stored values, returns `200 OK` with **no** version bump and **no** history entry (stale `version` still returns `409 VERSION_CONFLICT` first!).
- **Success `200 OK`:** `{ "data": ResourceView }`.
- **Errors:** `400 VALIDATION_ERROR`, `404 NOT_FOUND`, `409 RESOURCE_RELEASED`, `409 VERSION_CONFLICT`, `413 PAYLOAD_TOO_LARGE`, `429 RATE_LIMITED`, `500 INTERNAL_ERROR`.

---

### `POST /api/v1/resources/:id/extend`
- **Actor required:** Yes (`X-Actor`).
- **Path param:** `id` (24-char hex).
- **Request body (`.strict()`):**
  - `version`: required integer `>= 1`.
  - `expiresAt`: required ISO-8601 with offset; must be **strictly later** than current `expiresAt`, `> now`, and `<= now + 90 days`.
- **Note:** Works on **expired-but-unreleased** active resources (renews them back to `ok`/`expiring`).
- **Success `200 OK`:** `{ "data": ResourceView }`.
- **Errors:** `400 VALIDATION_ERROR`, `404 NOT_FOUND`, `409 RESOURCE_RELEASED`, `409 VERSION_CONFLICT`, `413 PAYLOAD_TOO_LARGE`, `429 RATE_LIMITED`, `500 INTERNAL_ERROR`.

---

### `POST /api/v1/resources/:id/release`
- **Actor required:** Yes (`X-Actor`).
- **Path param:** `id` (24-char hex).
- **Request body (`.strict()`):** `{ "version": <int >= 1> }`.
- **Side effects:** Sets `status: 'released'`, `releasedAt: now`, increments `version`, pushes `released` history entry, and removes document from the partial unique index so `resourceName` is immediately claimable again.
- **Success `200 OK`:** `{ "data": ResourceView }` (`expiryState: null`).
- **Errors:** `400 VALIDATION_ERROR`, `404 NOT_FOUND`, `409 RESOURCE_RELEASED`, `409 VERSION_CONFLICT`, `413 PAYLOAD_TOO_LARGE`, `429 RATE_LIMITED`, `500 INTERNAL_ERROR`.

---

## 4. Complete Error Code Matrix & Client Mapping

| HTTP | Server `code` | Client `isStaleError` | Client `describeError` Output |
|---|---|---|---|
| `400` | `VALIDATION_ERROR` | `false` | `Please fix: <field> <msg>; ...` (falls back to `error.message` if `details` is empty, e.g., malformed JSON) |
| `404` | `NOT_FOUND` | **`true`** | `That resource no longer exists.` |
| `409` | `DUPLICATE_ACTIVE_RESOURCE` | `false` | `That name is already in use in this environment. Pick another name, or wait until it is released.` |
| `409` | `VERSION_CONFLICT` | **`true`** | `Someone else changed this resource while you were looking at it. Reload and try again.` |
| `409` | `RESOURCE_RELEASED` | **`true`** | `This resource has already been released, so it can no longer be changed.` |
| `413` | `PAYLOAD_TOO_LARGE` | `false` | Falls to `default`: `The server had a problem. Try again in a moment.` *(minor UX note!)* |
| `429` | `RATE_LIMITED` | `false` | `Too many requests. Wait a moment and try again.` |
| `500` | `INTERNAL_ERROR` | `false` | `The server had a problem. Try again in a moment.` (never exposes server text) |
| `0` | `NETWORK_ERROR` *(client-only)* | `false` | `Cannot reach the server. Check that it is running and try again.` |
| any | `UNEXPECTED_RESPONSE` *(client-only)* | `false` | `The server had a problem. Try again in a moment.` |

> **Small UX discovery in `client/src/api/client.js`:** Notice `PAYLOAD_TOO_LARGE` (413) doesn't have an explicit `case` in `describeError()`, so it hits `default` (`"The server had a problem. Try again in a moment."`). Adding a dedicated `case 'PAYLOAD_TOO_LARGE':` is a clean minor polish item if ever requested!
