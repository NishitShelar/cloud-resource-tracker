# Cloud Resource & Staging Environment Tracker

A full-stack **MERN** internal sign-out ledger that helps engineering and DevOps teams prevent forgotten test servers from burning money and stop teammates from overwriting each other's active staging environments.

---

## Table of Contents

 1. [Project Overview & Problem Statement](#project-overview--problem-statement)
 2. [Features & Functionality](#features--functionality)
 3. [Technologies Used](#technologies-used)
 4. [Application Architecture](#application-architecture)
 5. [Setup & Installation](#setup--installation)
 6. [Running the Application & Tests](#running-the-application--tests)
 7. [API Reference](#api-reference)
 8. [Screenshots & Demonstration](#screenshots--demonstration)
 9. [AI Development Experience (Code0)](#ai-development-experience-code0)
10. [Known Limitations & Security Notes](#known-limitations--security-notes)

---

## Project Overview & Problem Statement

In cloud and DevOps teams, engineers frequently spin up temporary infrastructure—staging VMs, test databases, Redis instances, and sandbox clusters. Without a shared tracker:

* **Orphaned resources waste money:** Temporary servers remain running long after a task finishes.
* **Teammates collide:** Two engineers accidentally deploy to or overwrite the same `staging` environment.
* **No accountability:** Nobody knows who owns a resource, why it exists, or when it should expire.

**Cloud Resource & Staging Environment Tracker** is a manual, shared sign-out ledger (no real AWS/GCP SDK credentials required). Engineers claim a resource, track its owner/cost/expiry in one dashboard, extend or release it safely, and inspect an append-only history trail of every change.

---

## Features & Functionality

* **Lightweight Actor Attribution (`X-Actor`):** Users enter their name once in the header (saved in `localStorage`). All write actions remain disabled until a name is provided, and every mutation records who made the change.
* **Live Summary Cards (Single-Pass DB Aggregation):** Displays:
  * **Active** resources (unreleased and not yet expired)
  * **Expiring within 24h**
  * **Expired, not released** (still counted in cost totals because they are still running)
  * **Estimated monthly cost** in USD, broken down by `dev`, `staging`, and `prod`
* **Filterable & Paginated Table:** Filter by `status` (`active`, `released`, `all`), `expiryState`, `environment`, `type`, `owner`, or search by name prefix, with stable pagination (`_id` tie-breaker).
* **Concurrency-Safe Claiming (`POST`):** MongoDB partial unique index prevents two users from claiming the same resource name in the same environment while active (`409 DUPLICATE_ACTIVE_RESOURCE`). Names are trimmed and lowercased so `Payments-API` and `payments-api` collide properly.
* **Optimistic Locking (`version`):** Every `Edit`, `Extend`, and `Release` sends the record's current `version`. If another teammate modified it first, the server returns `409 VERSION_CONFLICT` and the UI prompts a reload instead of silently overwriting their work.
* **No-Op Edit Protection:** Submitting an unchanged `PATCH` returns `200` without bumping `version` or polluting the audit history.
* **Release Safety & Immutability (No `DELETE`):**
  * Released resources are **never deleted**—they are permanently locked (`409 RESOURCE_RELEASED`) so audit history stays intact, while freeing the resource name to be claimed again.
  * Confirmation dialog explicitly names the owner (and warns if releasing someone else's resource).
  * Releasing a **`prod`** resource requires typing the exact resource name before the button enables.
* **Computed Expiry (No Cron Job Needed):** `expiryState` (`ok`, `expiring`, `expired`, or `null` for released) is computed dynamically on every read so status never goes stale.
* **Embedded Append-Only History Drawer:** Every create, update, extend, and release atomically appends a history entry (`action`, `actor`, `at`, `changes: [{ field, from, to }]`) inside the same MongoDB write.
* **Graceful Error States:** Handles loading states, empty states, validation errors, `409` conflicts, and a `"Cannot reach the server"` banner with Retry when the backend is offline.

---

## Technologies Used

| Layer | Technologies |
| :--- | :--- |
| **Frontend** | React, Vite, Fetch API wrapper (`client/src/api/client.js`) |
| **Backend** | Node.js (ESM), Express 5, Zod (strict validation), Helmet, `cors`, `express-rate-limit`, `pino` |
| **Database** | MongoDB (Atlas / Local / Docker), Mongoose 8 |
| **Testing** | Vitest, Supertest, `mongodb-memory-server` (in-memory DB for isolated tests) |
| **AI Tooling** | [CodeZero (Code0) VS Code Extension](https://marketplace.visualstudio.com/items?itemName=frigga.code0) (`frigga.code0`) |

---

## Application Architecture

### Folder Structure

```text
cloud-resource-tracker/
├── plan.md                         # Approved design & phased plan
├── README.md
├── Screenshot/                     # Demo screenshots (1.png, 2.png, ...)
├── server/
│   ├── .env.example
│   ├── src/
│   │   ├── config/                 # Fail-fast env validation (Zod), DB & logger
│   │   ├── errors/                 # AppError & typed subclasses
│   │   ├── middleware/             # validate, actor, rateLimit, requestId, requestLogger, errorHandler
│   │   ├── validators/             # Strict Zod schemas (body, query, params)
│   │   ├── routes/                 # URL -> middleware -> controller
│   │   ├── controllers/            # Thin HTTP in/out handlers (no try/catch clutter)
│   │   ├── services/               # All business rules, state machine, optimistic locking
│   │   ├── domain/                 # Pure expiry calculation functions (no DB/Express)
│   │   ├── models/                 # Mongoose schema + partial unique & compound indexes
│   │   ├── app.js                  # Express app builder (importable by tests)
│   │   └── server.js               # Connects DB, ensures indexes, listens
│   └── tests/
│       ├── unit/
│       └── integration/
└── client/
    └── src/
        ├── api/client.js           # Single module for HTTP calls & error mapping
        ├── hooks/useResources.js   # State management & data fetching
        ├── components/             # SummaryCards, Filters, ResourceTable, ResourceForm, HistoryDrawer
        ├── App.jsx
        └── main.jsx
```

### Request Flow

```text
React UI -> client/src/api/client.js -> Express 5 -> Middleware (requestId, logger, Helmet, CORS, rateLimit, actor)
  -> Zod Validator -> Route -> Controller -> Service -> Domain (expiry) -> Mongoose Model -> MongoDB
  -> Uniform JSON Response (or Central Error Handler)
```

### Key Data & Reliability Decisions

* **Single `resources` collection with embedded `history`:** Every update and its audit entry happen in **one atomic `findOneAndUpdate`** write—no replica set or multi-document transactions required.
* **Integer cents (`monthlyCostCents`):** Avoids floating-point rounding bugs in cost summaries (e.g., `$1240.0000000002`).
* **Partial unique index:** `{ environment: 1, resourceName: 1 }` with `{ unique: true, partialFilterExpression: { status: "active" } }`. Two simultaneous claims at the exact same millisecond result in exactly one `201` and one `409`.
* **Compound index:** `{ status: 1, expiresAt: 1, _id: 1 }` supports default sorting, expiry filters, summary `$match`, and stable pagination.
* **Startup index guarantee:** `server.js` awaits index creation before starting to listen, so uniqueness is guaranteed even on a fresh database.
* **Uniform Error Shape:** Every error returns `{ "error": { "code", "message", "details", "requestId" } }` with accurate HTTP codes (`400`, `404`, `409`, `413`, `429`, `500`) and zero stack traces or driver errors leaked to clients.

---

## Setup & Installation

### Prerequisites

* **Node.js** (v20+ recommended; built and verified on Node 24.9.0)
* **MongoDB** — use **any one** of the following:
  * **MongoDB Atlas** free tier (recommended for zero local setup)
  * **Local MongoDB Community Server** (`mongodb://127.0.0.1:27017/cloud-resource-tracker`)
  * **Docker one-liner (optional):** `docker run -d -p 27017:27017 --name mongo mongo`

### 1. Clone & Install Dependencies

```bash
git clone https://github.com/NishitShelar/cloud-resource-tracker.git
cd cloud-resource-tracker

cd server && npm install
cd ../client && npm install
```

### 2. Configure Environment Variables

Copy the example env file inside `server/` and set your `MONGODB_URI`:

```bash
cd server
cp .env.example .env   # On Windows PowerShell: copy .env.example .env
```

Example `server/.env`:

```env
MONGODB_URI=mongodb+srv://<username>:<password>@<cluster-url>/cloud-resource-tracker?retryWrites=true&w=majority
NODE_ENV=development
PORT=4000
LOG_LEVEL=info
RATE_LIMIT_WINDOW_MS=60000
RATE_LIMIT_MAX=300
WRITE_RATE_LIMIT_MAX=60
TRUST_PROXY=0
CORS_ORIGINS=http://localhost:5173
```

---

## Running the Application & Tests

### Start Backend & Frontend

Open two terminals:

```bash
# Terminal 1 — Backend API (http://localhost:4000)
cd server
npm run dev
```

```bash
# Terminal 2 — React Frontend (http://localhost:5173)
cd client
npm run dev
```

Verify the backend health check at `http://localhost:4000/health` (`200 { "status": "ok" }`).

### Run Automated Tests

```bash
# Server unit + integration tests (uses in-memory MongoDB — no external DB needed)
cd server && npm test

# Client tests + production build (client tests run automatically as prebuild)
cd client && npm run build
```

**Test Coverage Summary:**

* **Server:** **11 test files, 138 tests passing** — covers env validation, error shapes, 20 parallel creates race condition (`1 x 201`, `19 x 409`), optimistic locking conflicts, released-row immutability, name reuse after release, no-op `PATCH`, fixed-clock expiry boundaries (`-1s`, `+23h59m`, `+24h01m`), summary fixture accuracy, stable pagination, hostile query rejection (`?owner[$ne]=x`, unknown/repeated params, escaped regex), rate limiting (`429` + `Retry-After`), and CORS allowlist enforcement.
* **Client:** **21 tests passing** — covers API error mapping, network failures, non-JSON responses, query building, `X-Actor` header attachment, cents conversion, `prod` release confirmation rule, and edit diffs.

---

## API Reference

Base path: `/api/v1` (all write endpoints require the `X-Actor: <name>` header).

| Method | Endpoint | Purpose | Success |
| :--- | :--- | :--- | :--- |
| `GET` | `/health` | DB health check (outside `/api/v1`) | `200` (`503` if DB down) |
| `GET` | `/api/v1/resources` | List with filters (`status`, `expiryState`, `environment`, `type`, `owner`, `search`, `sort`, `page`, `limit`) | `200` |
| `GET` | `/api/v1/resources/summary` | Dashboard metrics & cost breakdown by environment | `200` |
| `GET` | `/api/v1/resources/:id` | Get a single resource | `200` |
| `GET` | `/api/v1/resources/:id/history` | Get append-only history (newest first) | `200` |
| `POST` | `/api/v1/resources` | Claim a new resource | `201` + `Location` |
| `PATCH` | `/api/v1/resources/:id` | Edit `type`, `owner`, `purpose`, or `monthlyCostCents` (requires `version`) | `200` |
| `POST` | `/api/v1/resources/:id/extend` | Extend `expiresAt` up to 90 days from now (requires `version`) | `200` |
| `POST` | `/api/v1/resources/:id/release` | Permanently release a resource (requires `version`) | `200` |

---

## Screenshots & Demonstration

> **Demo Video:** [▶ Watch Project Demo](https://drive.google.com/file/d/1YjsQzSV-LYadD-cfqY84oiDz9u4TGYPp/view?usp=sharing)

Screenshots are stored in the `Screenshot/` folder:

1. **Dashboard Overview & Summary Cards**

   ![Dashboard Overview](./Screenshot/1.jpeg)

2. **Claiming a Resource (`POST /api/v1/resources`)**

   ![Claim Resource Modal](./Screenshot/2.jpeg)

3. **Duplicate Active Resource Conflict (`409 DUPLICATE_ACTIVE_RESOURCE`)**

   ![Duplicate Conflict Error](./Screenshot/3.jpeg)

4. **Two-Tab Optimistic Locking Conflict (`409 VERSION_CONFLICT`)**

   ![Version Conflict Dialog](./Screenshot/4.jpeg)

5. **Production Release Safety Guard (Exact Name Confirmation)**

   ![Prod Release Confirmation](./Screenshot/5.jpeg)

6. **Append-Only History Drawer**

   ![History Drawer](./Screenshot/6.jpeg)

*(Update file extensions between `.png` / `.jpg` if needed to match your saved screenshots.)*

---

## AI Development Experience (Code0)

I used the **CodeZero (Code0) VS Code Extension** (`frigga.code0`) connected to **Claude Code** locally in **Planned Mode** to design, build, test, and harden this application phase by phase. Below are 5 specific development tasks:

### 1. Architecture Design & Pushback Analysis (Planned Mode)

* **How Code0 helped:** Before creating any files, Code0 reviewed my initial design goals and pushed back on five real-world flaws: embedding `history` inside the resource document (atomic single write without a replica set), keeping expired resources holding their unique name until explicitly released, adding a `version` field for optimistic locking, distinguishing self-reported `X-Actor` attribution from authenticated identity, and storing money as integer cents.
* **What I independently verified:** Reviewed every trade-off against the 72-hour scope and local testing requirements (avoiding replica-set complexity in `mongodb-memory-server`), and formally approved the updated architecture in `plan.md`.
* **Outcome:** A cleaner, concurrency-safe single-collection schema that stays simple enough to explain end-to-end.

### 2. Environment Quirk Detection & Audit Gate Handling (Phase 1)

* **How Code0 helped:** During scaffolding, Code0 caught that `npm --prefix server install` failed on my local **npm 9.6.7 / Node 24.9.0** environment (`ENOENT` looking for a root `package.json`), and paused rather than silently hacking around the approved command list. It also surfaced `npm audit --omit=dev` advisories on `mongoose` 8 and `zod` `< 4.6.6`.
* **What I independently verified:** Confirmed the `--prefix` behavior on Windows PowerShell/Git Bash, revised the allowed commands to `cd server && ...`, verified the `zod` DoS advisory is mitigated by our 10 KB body cap and `limit <= 100`, and decided *not* to run `npm audit fix --force` (which would force breaking major upgrades to Mongoose 9 and Zod 4).
* **Outcome:** Clean repo with no unnecessary root `package.json`, and documented risk acceptance in Known Limitations.

### 3. Write Path, Concurrency Safety & State Rules (Phase 2)

* **How Code0 helped:** Implemented the Mongoose partial unique index, conditional `findOneAndUpdate` optimistic locking, strict Zod validators, and integration tests covering racing claims and stale edits.
* **What I independently verified:** Reviewed the 94 passing tests (including 20 parallel creates yielding `1 x 201` + `19 x 409`, and two simultaneous edits/releases returning one success and one `409`), plus validated two thoughtful edge-case behaviors: no-op `PATCH` skipping version/history bumps, and allowing expired-but-unreleased resources to be extended.
* **Outcome:** Concurrency-safe write path with zero check-then-insert race conditions.

### 4. Read Path, Fixed-Clock Expiry & Hostile Query Protection (Phase 3)

* **How Code0 helped:** Built the list endpoint with allowlisted sorting, single-pass summary aggregation, and history retrieval alongside 30 new tests (bringing the server suite to 124 tests).
* **What I independently verified:** Confirmed expiry boundaries (`-1s`, `now`, `+23h59m`, `+24h01m`) match between list filters and `/summary`, verified pagination stability across 25 identical-expiry rows, and checked that hostile queries (`?owner[$ne]=x`, repeated/unknown params, `?sort=history`, `limit=101`, `page=0`, regex `.*`) are rejected with `400` or safely escaped.
* **Outcome:** Predictable, injection-safe read API with zero stale cron state.

### 5. Security Hardening & Request Logger Bug Fix (Phase 5)

* **How Code0 helped:** Added rate limiting, explicit CORS allowlist validation, Helmet verification, and hardening tests—and identified a bug where the request logger was recording every request path as `/`.
* **What I independently verified:** Reviewed the logger fix so it captures the real route path without leaking query strings, ran the full test suite (**138 server + 21 client tests passing**), and manually verified the live app against **MongoDB Atlas** across two browser tabs.
* **Outcome:** Production-minded hardening with clean logs, accurate `429` / `Retry-After` responses, and zero leaked stack traces.

---

## Known Limitations & Security Notes

* **No authentication or roles:** `X-Actor` is **self-reported attribution**, not authenticated identity. In production, this app should sit behind SSO/JWT auth or an internal VPN/proxy.
* **Manual ledger only:** No AWS/GCP SDK integration—releasing a resource does not verify that the actual cloud server was shut down.
* **No automated alerts:** No Slack or email notifications when resources approach expiry.
* **Embedded history scaling:** Works cleanly for tens to hundreds of events per resource; at very high event volume, history should move to a dedicated collection with transactions.
* **In-memory rate limiting:** Applies per server process; horizontal scaling across multiple instances requires a shared store such as Redis.
* **Single currency & offset pagination:** Costs are tracked in USD cents only, and list pagination uses offset-based paging.
* **Dependency audit (`npm audit --omit=dev`):** Reports 3 advisories (2 critical in `mongoose` 8's transitive `mongodb` driver, 1 high in `zod < 4.6.6`). Upgrading requires breaking major versions (`mongoose@9`, `zod@4`), which were intentionally deferred to avoid instability during this 72-hour build. Exposure to the `zod` memory issue is mitigated by the 10 KB body cap and lack of unconstrained array schemas; Mongoose should be upgraded before any real production deployment.
* **Database admin access:** History is append-only through the API, though a direct database administrator can still modify stored documents.