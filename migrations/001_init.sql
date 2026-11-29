-- Schema for stockpulse multi-warehouse inventory, lot valuation, and OMS allocation.
-- All quantity fields store integer base units to eliminate fractional unit drift,
-- while cost fields store integer minor units (e.g., paise/cents).

PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS warehouses (
    id TEXT PRIMARY KEY,
    code TEXT NOT NULL UNIQUE,
    name TEXT NOT NULL,
    region_code TEXT NOT NULL,
    latitude REAL NOT NULL,
    longitude REAL NOT NULL,
    priority_rank INTEGER NOT NULL DEFAULT 100,
    is_active INTEGER NOT NULL DEFAULT 1,
    created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS sku_catalog (
    sku TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    valuation_method TEXT NOT NULL CHECK (valuation_method IN ('FIFO', 'FEFO', 'WAC')),
    requires_expiry INTEGER NOT NULL DEFAULT 0,
    reorder_point INTEGER NOT NULL DEFAULT 0,
    safety_stock INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL
);

-- Tracks physical inventory batches with optimistic concurrency version numbers.
-- Retaining depleted lots (qty_available = 0) preserves historical cost layers for COGS audits.
CREATE TABLE IF NOT EXISTS inventory_lots (
    id TEXT PRIMARY KEY,
    warehouse_id TEXT NOT NULL REFERENCES warehouses(id),
    sku TEXT NOT NULL REFERENCES sku_catalog(sku),
    lot_number TEXT NOT NULL,
    received_at TEXT NOT NULL,
    expires_at TEXT,
    unit_cost_minor INTEGER NOT NULL CHECK (unit_cost_minor >= 0),
    qty_received INTEGER NOT NULL CHECK (qty_received > 0),
    qty_available INTEGER NOT NULL CHECK (qty_available >= 0),
    qty_reserved INTEGER NOT NULL CHECK (qty_reserved >= 0),
    version INTEGER NOT NULL DEFAULT 1,
    UNIQUE (warehouse_id, sku, lot_number)
);

CREATE INDEX IF NOT EXISTS idx_lots_lookup ON inventory_lots (warehouse_id, sku, qty_available);

CREATE TABLE IF NOT EXISTS stock_reservations (
    id TEXT PRIMARY KEY,
    order_id TEXT NOT NULL,
    warehouse_id TEXT NOT NULL REFERENCES warehouses(id),
    lot_id TEXT NOT NULL REFERENCES inventory_lots(id),
    sku TEXT NOT NULL REFERENCES sku_catalog(sku),
    qty INTEGER NOT NULL CHECK (qty > 0),
    status TEXT NOT NULL CHECK (status IN ('ACTIVE', 'COMMITTED', 'RELEASED', 'EXPIRED')),
    expires_at TEXT NOT NULL,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_res_order ON stock_reservations (order_id, status);
CREATE INDEX IF NOT EXISTS idx_res_expiry ON stock_reservations (status, expires_at);

-- Immutable stock movement ledger recording every receipt, reservation, shipment,
-- release, and cycle-count variance adjustment for full physical traceability.
CREATE TABLE IF NOT EXISTS stock_movements (
    seq INTEGER PRIMARY KEY AUTOINCREMENT,
    movement_id TEXT NOT NULL UNIQUE,
    warehouse_id TEXT NOT NULL REFERENCES warehouses(id),
    lot_id TEXT REFERENCES inventory_lots(id),
    sku TEXT NOT NULL REFERENCES sku_catalog(sku),
    movement_type TEXT NOT NULL CHECK (
        movement_type IN ('RECEIPT', 'RESERVE', 'RELEASE', 'SHIPMENT', 'ADJUSTMENT_GAIN', 'ADJUSTMENT_LOSS')
    ),
    qty_delta INTEGER NOT NULL,
    unit_cost_minor INTEGER NOT NULL,
    reference_id TEXT NOT NULL,
    actor_id TEXT NOT NULL,
    notes TEXT,
    recorded_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_movements_sku_wh ON stock_movements (sku, warehouse_id, seq);

