# Overlock

A concurrency-safe **inventory allocation state engine** built with **TSOA** (contract-first OpenAPI 3.0), **PostgreSQL 16** (row-level locking), **Redis 7** (idempotency shield), **WebSockets**, and a **Next.js** dark-mode operational dashboard.

## Origin Story

Overlock grew out of **Rodar** — extracted as a focused, reusable state engine from the hard concurrency problems encountered when managing contested inventory and financial-style allocations. Instead of keeping row-locking, idempotency, and auditability buried inside a larger app, Overlock isolates the core ledger pattern into a standalone, contract-first reference implementation that can be stress-tested and verified end to end.

## Why Overlock?

Under bursty traffic, naive check-then-update inventory APIs oversell stock and duplicate mutations on retry. Overlock guarantees **zero oversells** and **exactly-once allocation semantics** by combining:

- **PostgreSQL `SELECT ... FOR UPDATE`** row-level exclusive locks inside ACID transactions + `CHECK (available_stock >= 0)` database constraints.
- **Redis `SET NX EX` Idempotency Shield** on `X-Idempotency-Key` to deduplicate concurrent retries and replay cached responses.
- **Contract-First API (TSOA)** auto-generating OpenAPI 3.0 specs, runtime validation, and Swagger UI directly from TypeScript decorators.
- **JWT Bearer Authentication** via `@Security("jwt")` decorators and `expressAuthentication`.
- **Real-Time Telemetry** streaming allocation lifecycle events and anomalies over WebSockets (`/ws`).

## System Topology

```mermaid
flowchart LR
  UI["Next.js Dashboard\n(Concurrency Controller + Ledger Invariant Checks)"] -->|REST + JWT + X-Idempotency-Key| API["Express + TSOA API"]
  API --> WS["WebSocket Broadcaster (/ws)"]
  WS -.->|Live Events| UI
  API -->|SET NX EX / Replay| Redis[("Redis 7\nIdempotency Layer")]
  API -->|SELECT ... FOR UPDATE| PG[("PostgreSQL 16\nPhysical Inventory & Allocations")]
```

## Monorepo Structure

```
overlock/
├── backend/                  # @overlock/backend — Express + TSOA + pg + ioredis + ws
│   ├── migrations/           # Raw SQL schema migrations
│   ├── src/
│   │   ├── auth/             # JWT expressAuthentication module
│   │   ├── config/           # Postgres pool, Redis client, migrate & seed scripts
│   │   ├── domains/
│   │   │   ├── allocation/   # Types, controller, allocation & idempotency services
│   │   │   ├── health/       # Readiness check (/api/health)
│   │   │   └── telemetry/    # Anomaly tracking & diagnostic endpoints
│   │   ├── realtime/         # WebSocket event broadcaster
│   │   ├── app.ts            # Express app, CORS, Swagger UI (/docs), error handler
│   │   └── server.ts         # HTTP + WS server with graceful shutdown
│   └── tests/                # Jest unit tests + 10x concurrency integration proof
├── frontend/                 # @overlock/frontend — Next.js App Router + Tailwind
│   ├── src/
│   │   ├── app/              # Dark-mode operational dashboard
│   │   └── lib/              # api-client.ts & acid-validator.ts (7 ledger invariant checks)
│   └── __tests__/            # Unit tests for ledger invariant validator & API client
├── .github/workflows/ci.yml  # CI: Postgres 16 + Redis 7 services, build & test suites
└── docker-compose.yml        # Local Postgres 16 + Redis 7 stack
```

## Quick Start

```bash
# 1. Start PostgreSQL 16 and Redis 7
docker compose up -d

# 2. Install dependencies
npm install

# 3. Configure environment
cp backend/.env.example backend/.env

# 4. Build backend, run migrations, and seed demo inventory
npm run build --workspace=backend
npm run db:migrate --workspace=backend
node backend/build/src/config/seed.js

# 5. Start API (http://localhost:4000, Swagger UI: /docs, WS: /ws)
npm run dev --workspace=backend

# 6. Start Frontend Dashboard (http://localhost:3000)
npm run dev --workspace=frontend
```

## API Endpoints

| Method | Path | Auth | Description |
| --- | --- | --- | --- |
| `GET` | `/api/health` | Public | Postgres & Redis readiness probe |
| `GET` | `/api/v1/inventory` | Public | List inventory items |
| `GET` | `/api/v1/inventory/{id}` | Public | Get inventory item by ID |
| `POST` | `/api/v1/inventory` | JWT | Create inventory item |
| `GET` | `/api/v1/allocations` | Public | List allocations (filter by `inventoryId`) |
| `POST` | `/api/v1/allocations` | JWT | Allocate stock (`X-Idempotency-Key` supported) |
| `POST` | `/api/v1/allocations/{id}/settle` | JWT | Settle a `LOCKED` allocation |
| `POST` | `/api/v1/allocations/{id}/release` | JWT | Release a `LOCKED` allocation back to stock |
| `GET` | `/api/v1/audit` | Public | Ledger aggregate snapshot for invariant checks |
| `GET` | `/api/v1/telemetry/anomalies` | Public | Recent anomaly records |
| `GET` | `/api/v1/telemetry/summary` | Public | Anomaly counts & uptime |
| `GET` | `/docs` | Public | Interactive Swagger UI (OpenAPI 3.0) |

## Verification

```bash
# Backend unit tests (allocation, idempotency, anomaly services)
npm test --workspace=backend

# Backend concurrency proof (10 concurrent writes via Promise.allSettled — requires Docker)
npm run test:integration --workspace=backend

# Frontend unit tests (all 7 ledger invariant checks + API client error handling)
npm test --workspace=frontend

# 1,000 / 5,000 / 10,000 concurrent allocation & same-key idempotency benchmark (requires Docker)
npm run benchmark --workspace=backend
```

## Benchmark Results

Measured in GitHub Actions (`ubuntu-latest`, PostgreSQL 16 + Redis 7 service containers, run [`50671938179`](https://github.com/StarksDOOM/overlock/actions/runs/50671938179), `stock=250` per scenario):

| Scenario | Concurrency | Fulfilled | Rejected | Final Stock | Oversells | Duration | Throughput | Latency (p50 / p95 / p99) |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | --- |
| `unique-keys` (row-lock) | 1,000 | 250 | 750 | 0 avail / 250 res | **0** | 730.8 ms | 1,368.4 req/s | 569.7 / 703.9 / 714.4 ms |
| `same-key-idempotency` | 1,000 | 1 | 999 | 249 avail / 1 res | **0** | 34.8 ms | 28,747.3 req/s | 24.2 / 29.2 / 29.6 ms |
| `unique-keys` (row-lock) | 5,000 | 250 | 4,750 | 0 avail / 250 res | **0** | 1,731.5 ms | 2,887.7 req/s | 1,025.1 / 1,614.5 / 1,666.7 ms |
| `same-key-idempotency` | 5,000 | 1 | 4,999 | 249 avail / 1 res | **0** | 125.8 ms | 39,760.4 req/s | 100.1 / 118.6 / 120.2 ms |
| `unique-keys` (row-lock) | 10,000 | 250 | 9,750 | 0 avail / 250 res | **0** | 3,210.2 ms | 3,115.0 req/s | 1,787.5 / 2,985.4 / 3,089.2 ms |
| `same-key-idempotency` | 10,000 | 1 | 9,999 | 249 avail / 1 res | **0** | 260.1 ms | 38,443.9 req/s | 197.3 / 237.7 / 240.9 ms |

*Latency methodology: each request (fulfilled or rejected) is timed end-to-end with `performance.now()` inside `backend/src/scripts/benchmark.ts`, sorted ascending, and reported as nearest-rank percentiles (`Math.ceil((p / 100) * n) - 1`). Because all requests fire simultaneously in-process, times include `pg` pool queueing and Postgres row-lock wait — not just raw SQL execution time.*

## License

MIT
