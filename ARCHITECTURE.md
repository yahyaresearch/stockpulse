# Architecture Overview

## Feature-Sliced Vertical Architecture
- `src/storage.ts`, `src/valuation.ts`, `src/allocator.ts`: Core SQLite persistence, FIFO/FEFO/WAC lot costing, optimistic concurrency (`version`), Haversine proximity routing, and atomic reservation lifecycle.
- `src/modules/analytics/abc_xyz.ts`: ABC/XYZ demand & revenue matrix, dynamic safety stock, and EOQ.
- `src/modules/transfers/transfer_service.ts`: Cost-layered inter-warehouse transfer state machine (`DRAFT -> IN_TRANSIT -> PARTIAL_RECEIVED -> COMPLETED / CANCELLED`).
- `src/modules/waves/wave_planner.ts`: Bin coordinate topology (`aisle -> rack -> shelf`) and serpentine snake-path wave picking.
- `src/modules/backorders/backorder_engine.ts`: VIP-weighted vs FIFO priority queue with automatic stock arrival release.
- `src/modules/reorders/replenishment.ts`: Hub-level net-position vs `reorder_point + safety_stock` PR generator.
- `src/jobs/ttl_sweeper.ts`: Sweeper coordinator for TTL reservation expiry, stuck transfer flagging, and audit logging.
- `src/api/`: `extended_repo.ts`, `seed_demo.ts`, and `http_app.ts` serving REST endpoints and static `ui/` assets.
- `electron/`: Desktop `BrowserWindow` launcher (`main.cjs` + `preload.cjs`).
