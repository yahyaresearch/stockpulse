# stockpulse

Feature-sliced **Multi-Warehouse Inventory & Order Management System (OMS)** built on Node 24 native erasable TypeScript, built-in `node:sqlite`, `node:http`, zero runtime dependencies (`node_modules`-free), an Industrial Dark Warehouse Ops web UI, and an Electron desktop wrapper.

## Capabilities
- **Core Valuation & OMS (`src/valuation.ts`, `src/allocator.ts`, `src/storage.ts`)**: FIFO, FEFO (expiry-aware), and Weighted Average Cost (WAC) costing, optimistic lot locking (`version`), Haversine proximity routing, single-hub vs split-warehouse allocation, TTL reservation expiry, cycle-count reconciliation, and immutable `stock_movements` ledger.
- **Analytics (`src/modules/analytics/abc_xyz.ts`)**: Pareto ABC revenue classification, XYZ demand-variability Coefficient of Variation ($CV = \sigma / \mu$), 9-cell policy matrix, dynamic safety stock, and EOQ calculator.
- **Inter-Warehouse Transfers (`src/modules/transfers/transfer_service.ts`)**: `DRAFT -> IN_TRANSIT -> PARTIAL_RECEIVED -> COMPLETED / CANCELLED` state machine preserving source lot cost layers and expiration dates on destination receipt.
- **Pick-Wave Planner (`src/modules/waves/wave_planner.ts`)**: Groups active reservations into pick waves sorted via bin-coordinate snake-path routing (`aisle -> rack -> shelf`).
- **Backorders & Replenishment (`src/modules/backorders/backorder_engine.ts`, `src/modules/reorders/replenishment.ts`)**: FIFO vs VIP-weighted backorder queue with automatic release on PO arrival, plus automated Purchase Requisition scanning (`reorder_point + safety_stock`).
- **Background Sweeper (`src/jobs/ttl_sweeper.ts`)**: Periodic reservation expiration, stuck transfer detection, backorder release, and replenishment scan with `sweeper_runs` audit log.
- **Database Schemas**: SQLite (`migrations/001_init.sql`, `migrations/002_transfers_waves.sql`) and Production PostgreSQL/Supabase (`supabase/migrations/202611290001_supabase_init.sql` with `UUID`, `BIGINT`, `TIMESTAMPTZ`, `JSONB`, and RLS policies).
- **Web & Desktop UI (`ui/`, `electron/`)**: Responsive mobile scanner + desktop warehouse ops console served directly from `node:http` and runnable inside Electron.

## Quick Start

```bash
# Run full unit + E2E HTTP test suite
npm test

# Launch local server & Industrial Warehouse Ops UI (http://127.0.0.1:4170)
npm start
```

## Containerized Verification

```bash
docker build -t stockpulse .
docker run --rm stockpulse
```
