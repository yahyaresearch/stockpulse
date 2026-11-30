-- Supabase Migration: Suppliers, Warehouse Zones, and SKU Bundles with RLS

CREATE TABLE IF NOT EXISTS public.suppliers (
  id TEXT PRIMARY KEY,
  code TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  contact_name TEXT NOT NULL DEFAULT '',
  contact_email TEXT NOT NULL DEFAULT '',
  contact_phone TEXT NOT NULL DEFAULT '',
  lead_time_days INTEGER NOT NULL DEFAULT 7,
  payment_terms TEXT NOT NULL DEFAULT 'NET30',
  currency TEXT NOT NULL DEFAULT 'USD',
  rating NUMERIC(3, 2) NOT NULL DEFAULT 5.00,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  notes TEXT NOT NULL DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_suppliers_code ON public.suppliers(code);
CREATE INDEX IF NOT EXISTS idx_suppliers_active ON public.suppliers(is_active);

CREATE TABLE IF NOT EXISTS public.warehouse_zones (
  id TEXT PRIMARY KEY,
  warehouse_id TEXT NOT NULL REFERENCES public.warehouses(id) ON DELETE CASCADE,
  code TEXT NOT NULL,
  name TEXT NOT NULL,
  zone_type TEXT NOT NULL DEFAULT 'AMBIENT',
  temperature_min_c NUMERIC(5, 2),
  temperature_max_c NUMERIC(5, 2),
  max_pallets INTEGER NOT NULL DEFAULT 500,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE(warehouse_id, code)
);

CREATE INDEX IF NOT EXISTS idx_warehouse_zones_wh ON public.warehouse_zones(warehouse_id);

CREATE TABLE IF NOT EXISTS public.sku_bundles (
  id TEXT PRIMARY KEY,
  bundle_sku_id TEXT NOT NULL REFERENCES public.skus(id) ON DELETE CASCADE,
  component_sku_id TEXT NOT NULL REFERENCES public.skus(id) ON DELETE CASCADE,
  quantity_per_bundle INTEGER NOT NULL CHECK (quantity_per_bundle > 0),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE(bundle_sku_id, component_sku_id)
);

ALTER TABLE public.suppliers ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.warehouse_zones ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.sku_bundles ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Allow authenticated read suppliers" ON public.suppliers
  FOR SELECT TO authenticated USING (TRUE);

CREATE POLICY "Allow authenticated write suppliers" ON public.suppliers
  FOR ALL TO authenticated USING (TRUE) WITH CHECK (TRUE);

CREATE POLICY "Allow authenticated read warehouse_zones" ON public.warehouse_zones
  FOR SELECT TO authenticated USING (TRUE);

CREATE POLICY "Allow authenticated write warehouse_zones" ON public.warehouse_zones
  FOR ALL TO authenticated USING (TRUE) WITH CHECK (TRUE);

CREATE POLICY "Allow authenticated read sku_bundles" ON public.sku_bundles
  FOR SELECT TO authenticated USING (TRUE);

CREATE POLICY "Allow authenticated write sku_bundles" ON public.sku_bundles
  FOR ALL TO authenticated USING (TRUE) WITH CHECK (TRUE);
