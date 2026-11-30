-- StockPulse Migration 003: Suppliers, Warehouse Zones, and SKU Bundles
-- Clean CRUD tables for operational master data

CREATE TABLE IF NOT EXISTS suppliers (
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
  is_active INTEGER NOT NULL DEFAULT 1,
  notes TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX IF NOT EXISTS idx_suppliers_code ON suppliers(code);
CREATE INDEX IF NOT EXISTS idx_suppliers_active ON suppliers(is_active);

CREATE TABLE IF NOT EXISTS warehouse_zones (
  id TEXT PRIMARY KEY,
  warehouse_id TEXT NOT NULL REFERENCES warehouses(id) ON DELETE CASCADE,
  code TEXT NOT NULL,
  name TEXT NOT NULL,
  zone_type TEXT NOT NULL DEFAULT 'AMBIENT',
  temperature_min_c NUMERIC(5, 2),
  temperature_max_c NUMERIC(5, 2),
  max_pallets INTEGER NOT NULL DEFAULT 500,
  is_active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE(warehouse_id, code)
);

CREATE INDEX IF NOT EXISTS idx_warehouse_zones_wh ON warehouse_zones(warehouse_id);

CREATE TABLE IF NOT EXISTS sku_bundles (
  id TEXT PRIMARY KEY,
  bundle_sku_id TEXT NOT NULL REFERENCES skus(id) ON DELETE CASCADE,
  component_sku_id TEXT NOT NULL REFERENCES skus(id) ON DELETE CASCADE,
  quantity_per_bundle INTEGER NOT NULL CHECK (quantity_per_bundle > 0),
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE(bundle_sku_id, component_sku_id)
);
