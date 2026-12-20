# Overlock

A concurrency-safe **inventory allocation state engine** built with **TSOA** (contract-first OpenAPI 3.0), **PostgreSQL 16** (row-level locking), **Redis 7** (idempotency shield), **WebSockets**, and a **Next.js** dark-mode operational dashboard.

## Origin Story

Overlock grew out of **Rodar** — extracted as a focused, reusable state engine from the hard concurrency problems encountered when managing contested inventory and financial-style allocations in production. Instead of keeping row-locking, idempotency, and auditability buried inside a larger app, Overlock isolates the core ledger pattern into a standalone, contract-first reference implementation that can be stress-tested and verified end to end.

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
  UI["Next.js Dashboard\n(Concurrency Controller + ACID Auditor)"] -->|REST + JWT + X-Idempotency-Key| API["Express + TSOA API"]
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
│   │   └── lib/              # api-client.ts & acid-validator.ts (7 ACID checks)
│   └── __tests__/            # Unit tests for ACID validator & API client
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
| `GET` | `/api/v1/audit` | Public | Ledger aggregate snapshot for ACID checks |
| `GET` | `/api/v1/telemetry/anomalies` | Public | Recent anomaly records |
| `GET` | `/api/v1/telemetry/summary` | Public | Anomaly counts & uptime |
| `GET` | `/docs` | Public | Interactive Swagger UI (OpenAPI 3.0) |

## Verification

```bash
# Backend unit tests (allocation, idempotency, anomaly services)
npm test --workspace=backend

# Backend concurrency proof (10 concurrent writes via Promise.allSettled — requires Docker)
npm run test:integration --workspace=backend

# Frontend unit tests (all 7 ACID checks + API client error handling)
npm test --workspace=frontend

# 1000-concurrent allocation & same-key idempotency benchmark (requires Docker)
npm run benchmark --workspace=backend
```

## Benchmark Results

Measured in GitHub Actions (`ubuntu-latest`, PostgreSQL 16 + Redis 7 service containers, run [`50671585720`](https://github.com/StarksDOOM/overlock/actions/runs/50671585720)):

| Scenario (1000 concurrent, stock=250) | Fulfilled | Rejected | Final Stock | Oversells | Duration | Throughput | Latency (p50 / p95 / p99) |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | --- |
| `unique-keys` (row-lock contention) | 250 | 750 | 0 avail / 250 res | **0** | 996.5 ms | 1,003.5 req/s | 735.3 / 940.5 / 957.3 ms |
| `same-key-idempotency` (Redis `SET NX`) | 1 | 999 | 249 avail / 1 res | **0** | 57.7 ms | 17,337.5 req/s | 35.7 / 46.4 / 47.4 ms |

## License

MIT
