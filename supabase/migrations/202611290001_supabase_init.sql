-- Production PostgreSQL / Supabase schema for StockPulse Multi-Warehouse OMS.
-- Uses UUID primary keys, BIGINT integer quantities & minor currency units,
-- TIMESTAMPTZ audit timestamps, JSONB telemetry payloads, and RLS policies.

CREATE EXTENSION IF NOT EXISTS pgcrypto;

CREATE OR REPLACE FUNCTION public.stockpulse_set_updated_at()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
    NEW.updated_at = NOW();
    RETURN NEW;
END;
$$;

CREATE TABLE IF NOT EXISTS public.warehouses (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    code TEXT NOT NULL UNIQUE,
    name TEXT NOT NULL,
    region_code TEXT NOT NULL,
    latitude DOUBLE PRECISION NOT NULL,
    longitude DOUBLE PRECISION NOT NULL,
    priority_rank INTEGER NOT NULL DEFAULT 100,
    is_active BOOLEAN NOT NULL DEFAULT TRUE,
    metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.sku_catalog (
    sku TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    valuation_method TEXT NOT NULL CHECK (valuation_method IN ('FIFO', 'FEFO', 'WAC')),
    requires_expiry BOOLEAN NOT NULL DEFAULT FALSE,
    reorder_point BIGINT NOT NULL DEFAULT 0 CHECK (reorder_point >= 0),
    safety_stock BIGINT NOT NULL DEFAULT 0 CHECK (safety_stock >= 0),
    attributes JSONB NOT NULL DEFAULT '{}'::jsonb,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.inventory_lots (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    warehouse_id UUID NOT NULL REFERENCES public.warehouses(id) ON DELETE RESTRICT,
    sku TEXT NOT NULL REFERENCES public.sku_catalog(sku) ON DELETE RESTRICT,
    lot_number TEXT NOT NULL,
    received_at TIMESTAMPTZ NOT NULL,
    expires_at TIMESTAMPTZ,
    unit_cost_minor BIGINT NOT NULL CHECK (unit_cost_minor >= 0),
    qty_received BIGINT NOT NULL CHECK (qty_received > 0),
    qty_available BIGINT NOT NULL CHECK (qty_available >= 0),
    qty_reserved BIGINT NOT NULL CHECK (qty_reserved >= 0),
    version BIGINT NOT NULL DEFAULT 1,
    CONSTRAINT uq_inventory_lot UNIQUE (warehouse_id, sku, lot_number)
);

CREATE INDEX IF NOT EXISTS idx_pg_lots_lookup
    ON public.inventory_lots (warehouse_id, sku, qty_available);

CREATE TABLE IF NOT EXISTS public.stock_reservations (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    order_id TEXT NOT NULL,
    warehouse_id UUID NOT NULL REFERENCES public.warehouses(id),
    lot_id UUID NOT NULL REFERENCES public.inventory_lots(id),
    sku TEXT NOT NULL REFERENCES public.sku_catalog(sku),
    qty BIGINT NOT NULL CHECK (qty > 0),
    status TEXT NOT NULL CHECK (status IN ('ACTIVE', 'COMMITTED', 'RELEASED', 'EXPIRED')),
    expires_at TIMESTAMPTZ NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_pg_res_order ON public.stock_reservations (order_id, status);
CREATE INDEX IF NOT EXISTS idx_pg_res_expiry ON public.stock_reservations (status, expires_at);

CREATE TRIGGER trg_stock_reservations_updated
    BEFORE UPDATE ON public.stock_reservations
    FOR EACH ROW EXECUTE FUNCTION public.stockpulse_set_updated_at();

CREATE TABLE IF NOT EXISTS public.stock_movements (
    seq BIGSERIAL PRIMARY KEY,
    movement_id UUID NOT NULL UNIQUE DEFAULT gen_random_uuid(),
    warehouse_id UUID NOT NULL REFERENCES public.warehouses(id),
    lot_id UUID REFERENCES public.inventory_lots(id),
    sku TEXT NOT NULL REFERENCES public.sku_catalog(sku),
    movement_type TEXT NOT NULL CHECK (
        movement_type IN ('RECEIPT', 'RESERVE', 'RELEASE', 'SHIPMENT', 'ADJUSTMENT_GAIN', 'ADJUSTMENT_LOSS')
    ),
    qty_delta BIGINT NOT NULL,
    unit_cost_minor BIGINT NOT NULL,
    reference_id TEXT NOT NULL,
    actor_id TEXT NOT NULL,
    notes TEXT,
    recorded_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_pg_movements_sku_wh
    ON public.stock_movements (sku, warehouse_id, seq);

CREATE TABLE IF NOT EXISTS public.sku_bin_locations (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    warehouse_id UUID NOT NULL REFERENCES public.warehouses(id),
    sku TEXT NOT NULL REFERENCES public.sku_catalog(sku),
    bin_code TEXT NOT NULL,
    aisle TEXT NOT NULL,
    rack INTEGER NOT NULL CHECK (rack >= 0),
    shelf INTEGER NOT NULL CHECK (shelf >= 0),
    is_primary BOOLEAN NOT NULL DEFAULT TRUE,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT uq_sku_bin UNIQUE (warehouse_id, sku, bin_code)
);

CREATE TABLE IF NOT EXISTS public.warehouse_transfers (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    transfer_number TEXT NOT NULL UNIQUE,
    source_warehouse_id UUID NOT NULL REFERENCES public.warehouses(id),
    dest_warehouse_id UUID NOT NULL REFERENCES public.warehouses(id),
    status TEXT NOT NULL CHECK (status IN ('DRAFT', 'IN_TRANSIT', 'PARTIAL_RECEIVED', 'COMPLETED', 'CANCELLED')),
    priority TEXT NOT NULL DEFAULT 'NORMAL' CHECK (priority IN ('LOW', 'NORMAL', 'HIGH', 'URGENT')),
    carrier_code TEXT,
    tracking_ref TEXT,
    notes TEXT,
    created_by TEXT NOT NULL,
    dispatched_by TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    dispatched_at TIMESTAMPTZ,
    completed_at TIMESTAMPTZ,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT chk_transfer_diff_wh CHECK (source_warehouse_id <> dest_warehouse_id)
);

CREATE TRIGGER trg_warehouse_transfers_updated
    BEFORE UPDATE ON public.warehouse_transfers
    FOR EACH ROW EXECUTE FUNCTION public.stockpulse_set_updated_at();

CREATE TABLE IF NOT EXISTS public.transfer_lines (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    transfer_id UUID NOT NULL REFERENCES public.warehouse_transfers(id) ON DELETE CASCADE,
    sku TEXT NOT NULL REFERENCES public.sku_catalog(sku),
    source_lot_id UUID REFERENCES public.inventory_lots(id),
    dest_lot_id UUID REFERENCES public.inventory_lots(id),
    qty_requested BIGINT NOT NULL CHECK (qty_requested > 0),
    qty_dispatched BIGINT NOT NULL DEFAULT 0 CHECK (qty_dispatched >= 0),
    qty_received BIGINT NOT NULL DEFAULT 0 CHECK (qty_received >= 0),
    unit_cost_minor BIGINT NOT NULL DEFAULT 0 CHECK (unit_cost_minor >= 0),
    expires_at TIMESTAMPTZ,
    bin_code TEXT,
    notes TEXT
);

CREATE TABLE IF NOT EXISTS public.pick_waves (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    wave_number TEXT NOT NULL UNIQUE,
    warehouse_id UUID NOT NULL REFERENCES public.warehouses(id),
    status TEXT NOT NULL CHECK (status IN ('PLANNED', 'IN_PROGRESS', 'COMPLETED', 'CANCELLED')),
    strategy TEXT NOT NULL DEFAULT 'SNAKE_PATH' CHECK (strategy IN ('SNAKE_PATH', 'STANDARD')),
    picker_id TEXT,
    total_tasks INTEGER NOT NULL DEFAULT 0,
    completed_tasks INTEGER NOT NULL DEFAULT 0,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    started_at TIMESTAMPTZ,
    completed_at TIMESTAMPTZ
);

CREATE TABLE IF NOT EXISTS public.pick_tasks (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    wave_id UUID NOT NULL REFERENCES public.pick_waves(id) ON DELETE CASCADE,
    order_id TEXT NOT NULL,
    reservation_id UUID REFERENCES public.stock_reservations(id),
    sku TEXT NOT NULL REFERENCES public.sku_catalog(sku),
    lot_id UUID NOT NULL REFERENCES public.inventory_lots(id),
    lot_number TEXT NOT NULL,
    bin_code TEXT NOT NULL,
    aisle TEXT NOT NULL,
    rack INTEGER NOT NULL CHECK (rack >= 0),
    shelf INTEGER NOT NULL CHECK (shelf >= 0),
    sequence_no INTEGER NOT NULL CHECK (sequence_no > 0),
    qty_to_pick BIGINT NOT NULL CHECK (qty_to_pick > 0),
    qty_picked BIGINT NOT NULL DEFAULT 0 CHECK (qty_picked >= 0),
    status TEXT NOT NULL CHECK (status IN ('PENDING', 'PICKED', 'SHORT', 'CANCELLED')),
    picked_by TEXT,
    picked_at TIMESTAMPTZ
);

CREATE TABLE IF NOT EXISTS public.backorders (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    order_id TEXT NOT NULL,
    sku TEXT NOT NULL REFERENCES public.sku_catalog(sku),
    preferred_warehouse_id UUID REFERENCES public.warehouses(id),
    qty_requested BIGINT NOT NULL CHECK (qty_requested > 0),
    qty_fulfilled BIGINT NOT NULL DEFAULT 0 CHECK (qty_fulfilled >= 0),
    customer_tier TEXT NOT NULL DEFAULT 'STANDARD' CHECK (customer_tier IN ('STANDARD', 'PRIORITY', 'VIP')),
    priority_score DOUBLE PRECISION NOT NULL DEFAULT 0,
    status TEXT NOT NULL CHECK (status IN ('OPEN', 'PARTIAL', 'RELEASED', 'CANCELLED')),
    notes TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    released_at TIMESTAMPTZ
);

CREATE TRIGGER trg_backorders_updated
    BEFORE UPDATE ON public.backorders
    FOR EACH ROW EXECUTE FUNCTION public.stockpulse_set_updated_at();

CREATE TABLE IF NOT EXISTS public.reorder_alerts (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    requisition_number TEXT NOT NULL UNIQUE,
    warehouse_id UUID NOT NULL REFERENCES public.warehouses(id),
    sku TEXT NOT NULL REFERENCES public.sku_catalog(sku),
    current_available BIGINT NOT NULL,
    in_transit_qty BIGINT NOT NULL DEFAULT 0,
    open_backorder_qty BIGINT NOT NULL DEFAULT 0,
    reorder_point BIGINT NOT NULL,
    safety_stock BIGINT NOT NULL,
    recommended_qty BIGINT NOT NULL CHECK (recommended_qty > 0),
    eoq_qty BIGINT NOT NULL DEFAULT 0,
    estimated_cost_minor BIGINT NOT NULL DEFAULT 0,
    severity TEXT NOT NULL CHECK (severity IN ('LOW', 'MEDIUM', 'HIGH', 'CRITICAL')),
    status TEXT NOT NULL CHECK (status IN ('OPEN', 'APPROVED', 'ORDERED', 'DISMISSED')),
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.sweeper_runs (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    run_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    actor_id TEXT NOT NULL,
    expired_reservations INTEGER NOT NULL DEFAULT 0,
    released_units BIGINT NOT NULL DEFAULT 0,
    stuck_transfers_flagged INTEGER NOT NULL DEFAULT 0,
    backorders_released INTEGER NOT NULL DEFAULT 0,
    alerts_generated INTEGER NOT NULL DEFAULT 0,
    details JSONB NOT NULL DEFAULT '{}'::jsonb
);

-- Enable Row-Level Security across all operational tables
ALTER TABLE public.warehouses ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.sku_catalog ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.inventory_lots ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.stock_reservations ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.stock_movements ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.sku_bin_locations ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.warehouse_transfers ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.transfer_lines ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.pick_waves ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.pick_tasks ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.backorders ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.reorder_alerts ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.sweeper_runs ENABLE ROW LEVEL SECURITY;

-- Service role full access & authenticated warehouse operator read/write policies
DO $$
DECLARE
    tbl TEXT;
BEGIN
    FOREACH tbl IN ARRAY ARRAY[
        'warehouses', 'sku_catalog', 'inventory_lots', 'stock_reservations',
        'stock_movements', 'sku_bin_locations', 'warehouse_transfers', 'transfer_lines',
        'pick_waves', 'pick_tasks', 'backorders', 'reorder_alerts', 'sweeper_runs'
    ]
    LOOP
        EXECUTE format(
            'CREATE POLICY %I ON public.%I FOR ALL TO service_role USING (true) WITH CHECK (true);',
            'p_service_' || tbl, tbl
        );
        EXECUTE format(
            'CREATE POLICY %I ON public.%I FOR SELECT TO authenticated USING (true);',
            'p_auth_read_' || tbl, tbl
        );
    END LOOP;
END $$;

CREATE POLICY p_auth_write_transfers ON public.warehouse_transfers
    FOR INSERT TO authenticated WITH CHECK (auth.role() = 'authenticated');
CREATE POLICY p_auth_update_picks ON public.pick_tasks
    FOR UPDATE TO authenticated USING (auth.role() = 'authenticated') WITH CHECK (auth.role() = 'authenticated');
