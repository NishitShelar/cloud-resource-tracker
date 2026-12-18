# Cloud Resource & Staging Environment Tracker

A small internal shared sign-out ledger for temporary cloud resources (staging VMs, test databases,
Redis instances, sandbox clusters). Engineers claim a resource, see everything in one dashboard,
extend or release it, and read an append-only history of who did what. It is a manual ledger: no
cloud SDKs and no background jobs.

The full design and phased build plan is in [plan.md](plan.md).

> Status: Phase 1 (scaffold) — the server starts, validates its environment and answers `/health`.
> The resource API and the dashboard arrive in the next phases.

## Quick start

### 1. MongoDB

Any MongoDB works; point `MONGODB_URI` at it. For a local one:

```bash
docker run -d --name tracker-mongo -p 27017:27017 mongo:7
```

### 2. Server

```bash
cd server
cp .env.example .env     # then edit if needed
npm install
npm run dev              # http://localhost:4000/health
npm test                 # unit + integration tests (downloads a MongoDB binary on first run)
```

The server refuses to start if `MONGODB_URI` or another variable is missing or invalid, and says which.

### 3. Client

```bash
cd client
npm install
npm run dev              # http://localhost:5173 (proxies /api and /health to the server)
```

## Project layout

```
server/   Express API: routes -> controllers -> services -> models (+ middleware, config)
client/   React dashboard (Vite)
plan.md   Design decisions and phased plan
```

## Known Limitations

To be completed in Phase 5. The key one to remember: there is no authentication, so the `X-Actor`
name recorded in the history is self-reported attribution, not authenticated identity.
