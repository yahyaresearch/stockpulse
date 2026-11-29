-- Migration 002: Inter-warehouse transfers, pick waves, bin topology,
-- backorder priority queues, replenishment alerts, and sweeper audit runs.

PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS sku_bin_locations (
    id TEXT PRIMARY KEY,
    warehouse_id TEXT NOT NULL REFERENCES warehouses(id),
    sku TEXT NOT NULL REFERENCES sku_catalog(sku),
    bin_code TEXT NOT NULL,
    aisle TEXT NOT NULL,
    rack INTEGER NOT NULL CHECK (rack >= 0),
    shelf INTEGER NOT NULL CHECK (shelf >= 0),
    is_primary INTEGER NOT NULL DEFAULT 1,
    updated_at TEXT NOT NULL,
    UNIQUE (warehouse_id, sku, bin_code)
);

CREATE INDEX IF NOT EXISTS idx_bins_wh_sku ON sku_bin_locations (warehouse_id, sku, is_primary);

CREATE TABLE IF NOT EXISTS warehouse_transfers (
    id TEXT PRIMARY KEY,
    transfer_number TEXT NOT NULL UNIQUE,
    source_warehouse_id TEXT NOT NULL REFERENCES warehouses(id),
    dest_warehouse_id TEXT NOT NULL REFERENCES warehouses(id),
    status TEXT NOT NULL CHECK (
        status IN ('DRAFT', 'IN_TRANSIT', 'PARTIAL_RECEIVED', 'COMPLETED', 'CANCELLED')
    ),
    priority TEXT NOT NULL DEFAULT 'NORMAL' CHECK (
        priority IN ('LOW', 'NORMAL', 'HIGH', 'URGENT')
    ),
    carrier_code TEXT,
    tracking_ref TEXT,
    notes TEXT,
    created_by TEXT NOT NULL,
    dispatched_by TEXT,
    created_at TEXT NOT NULL,
    dispatched_at TEXT,
    completed_at TEXT,
    updated_at TEXT NOT NULL,
    CHECK (source_warehouse_id <> dest_warehouse_id)
);

CREATE INDEX IF NOT EXISTS idx_transfers_status ON warehouse_transfers (status, dispatched_at);
CREATE INDEX IF NOT EXISTS idx_transfers_wh ON warehouse_transfers (source_warehouse_id, dest_warehouse_id);

CREATE TABLE IF NOT EXISTS transfer_lines (
    id TEXT PRIMARY KEY,
    transfer_id TEXT NOT NULL REFERENCES warehouse_transfers(id) ON DELETE CASCADE,
    sku TEXT NOT NULL REFERENCES sku_catalog(sku),
    source_lot_id TEXT REFERENCES inventory_lots(id),
    dest_lot_id TEXT REFERENCES inventory_lots(id),
    qty_requested INTEGER NOT NULL CHECK (qty_requested > 0),
    qty_dispatched INTEGER NOT NULL DEFAULT 0 CHECK (qty_dispatched >= 0),
    qty_received INTEGER NOT NULL DEFAULT 0 CHECK (qty_received >= 0),
    unit_cost_minor INTEGER NOT NULL DEFAULT 0 CHECK (unit_cost_minor >= 0),
    expires_at TEXT,
    bin_code TEXT,
    notes TEXT
);

CREATE INDEX IF NOT EXISTS idx_transfer_lines_tx ON transfer_lines (transfer_id, sku);

CREATE TABLE IF NOT EXISTS pick_waves (
    id TEXT PRIMARY KEY,
    wave_number TEXT NOT NULL UNIQUE,
    warehouse_id TEXT NOT NULL REFERENCES warehouses(id),
    status TEXT NOT NULL CHECK (
        status IN ('PLANNED', 'IN_PROGRESS', 'COMPLETED', 'CANCELLED')
    ),
    strategy TEXT NOT NULL DEFAULT 'SNAKE_PATH' CHECK (
        strategy IN ('SNAKE_PATH', 'STANDARD')
    ),
    picker_id TEXT,
    total_tasks INTEGER NOT NULL DEFAULT 0,
    completed_tasks INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL,
    started_at TEXT,
    completed_at TEXT
);

CREATE INDEX IF NOT EXISTS idx_waves_wh_status ON pick_waves (warehouse_id, status);

CREATE TABLE IF NOT EXISTS pick_tasks (
    id TEXT PRIMARY KEY,
    wave_id TEXT NOT NULL REFERENCES pick_waves(id) ON DELETE CASCADE,
    order_id TEXT NOT NULL,
    reservation_id TEXT REFERENCES stock_reservations(id),
    sku TEXT NOT NULL REFERENCES sku_catalog(sku),
    lot_id TEXT NOT NULL REFERENCES inventory_lots(id),
    lot_number TEXT NOT NULL,
    bin_code TEXT NOT NULL,
    aisle TEXT NOT NULL,
    rack INTEGER NOT NULL CHECK (rack >= 0),
    shelf INTEGER NOT NULL CHECK (shelf >= 0),
    sequence_no INTEGER NOT NULL CHECK (sequence_no > 0),
    qty_to_pick INTEGER NOT NULL CHECK (qty_to_pick > 0),
    qty_picked INTEGER NOT NULL DEFAULT 0 CHECK (qty_picked >= 0),
    status TEXT NOT NULL CHECK (
        status IN ('PENDING', 'PICKED', 'SHORT', 'CANCELLED')
    ),
    picked_by TEXT,
    picked_at TEXT
);

CREATE INDEX IF NOT EXISTS idx_pick_tasks_wave ON pick_tasks (wave_id, sequence_no);
CREATE INDEX IF NOT EXISTS idx_pick_tasks_res ON pick_tasks (reservation_id, status);

CREATE TABLE IF NOT EXISTS backorders (
    id TEXT PRIMARY KEY,
    order_id TEXT NOT NULL,
    sku TEXT NOT NULL REFERENCES sku_catalog(sku),
    preferred_warehouse_id TEXT REFERENCES warehouses(id),
    qty_requested INTEGER NOT NULL CHECK (qty_requested > 0),
    qty_fulfilled INTEGER NOT NULL DEFAULT 0 CHECK (qty_fulfilled >= 0),
    customer_tier TEXT NOT NULL DEFAULT 'STANDARD' CHECK (
        customer_tier IN ('STANDARD', 'PRIORITY', 'VIP')
    ),
    priority_score REAL NOT NULL DEFAULT 0,
    status TEXT NOT NULL CHECK (
        status IN ('OPEN', 'PARTIAL', 'RELEASED', 'CANCELLED')
    ),
    notes TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    released_at TEXT
);

CREATE INDEX IF NOT EXISTS idx_backorders_sku_status ON backorders (sku, status, priority_score DESC);
CREATE INDEX IF NOT EXISTS idx_backorders_order ON backorders (order_id);

CREATE TABLE IF NOT EXISTS reorder_alerts (
    id TEXT PRIMARY KEY,
    requisition_number TEXT NOT NULL UNIQUE,
    warehouse_id TEXT NOT NULL REFERENCES warehouses(id),
    sku TEXT NOT NULL REFERENCES sku_catalog(sku),
    current_available INTEGER NOT NULL,
    in_transit_qty INTEGER NOT NULL DEFAULT 0,
    open_backorder_qty INTEGER NOT NULL DEFAULT 0,
    reorder_point INTEGER NOT NULL,
    safety_stock INTEGER NOT NULL,
    recommended_qty INTEGER NOT NULL CHECK (recommended_qty > 0),
    eoq_qty INTEGER NOT NULL DEFAULT 0,
    estimated_cost_minor INTEGER NOT NULL DEFAULT 0,
    severity TEXT NOT NULL CHECK (severity IN ('LOW', 'MEDIUM', 'HIGH', 'CRITICAL')),
    status TEXT NOT NULL CHECK (status IN ('OPEN', 'APPROVED', 'ORDERED', 'DISMISSED')),
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_reorder_wh_sku ON reorder_alerts (warehouse_id, sku, status);

CREATE TABLE IF NOT EXISTS sweeper_runs (
    id TEXT PRIMARY KEY,
    run_at TEXT NOT NULL,
    actor_id TEXT NOT NULL,
    expired_reservations INTEGER NOT NULL DEFAULT 0,
    released_units INTEGER NOT NULL DEFAULT 0,
    stuck_transfers_flagged INTEGER NOT NULL DEFAULT 0,
    backorders_released INTEGER NOT NULL DEFAULT 0,
    alerts_generated INTEGER NOT NULL DEFAULT 0,
    details_json TEXT NOT NULL DEFAULT '{}'
);

CREATE INDEX IF NOT EXISTS idx_sweeper_runs_at ON sweeper_runs (run_at DESC);
