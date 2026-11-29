# Architecture Overview

## Lot Costing & Expiration Safety
- `inventory_lots` tracks `qty_available`, `qty_reserved`, and an integer `version` column.
- Reservations verify the expected `version` in SQLite `BEGIN IMMEDIATE` transactions to prevent overselling under concurrent allocation requests.
- Depleted lots remain stored for historical COGS verification and cycle-count shrinkage attribution.

## Immutable Movement Ledger
Every receipt, reservation hold, TTL expiry release, shipment deduction, and cycle-count variance writes an append-only row to `stock_movements`.

