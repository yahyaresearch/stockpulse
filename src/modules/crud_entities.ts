import { randomUUID } from 'node:crypto';
import type { ExtendedRepo } from '../api/extended_repo.ts';
import type { StockStorage } from '../storage.ts';
import type { ValuationMethod } from '../types.ts';

export type ZoneType = 'AMBIENT' | 'CHILLED' | 'FROZEN' | 'HAZMAT' | 'BULK' | 'PICK';

export interface CrudWarehouse {
  id: string;
  code: string;
  name: string;
  region: string;
  latitude: number;
  longitude: number;
  isActive: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface CrudSku {
  id: string;
  code: string;
  name: string;
  category: string;
  unitOfMeasure: string;
  valuationMethod: ValuationMethod;
  isPerishable: boolean;
  reorderPoint: number;
  reorderQuantity: number;
  unitCostCents: number;
  createdAt: string;
  updatedAt: string;
}

export interface CrudSupplier {
  id: string;
  code: string;
  name: string;
  contactName: string;
  contactEmail: string;
  contactPhone: string;
  leadTimeDays: number;
  paymentTerms: string;
  currency: string;
  rating: number;
  isActive: boolean;
  notes: string;
  createdAt: string;
  updatedAt: string;
}

export interface CrudWarehouseZone {
  id: string;
  warehouseId: string;
  code: string;
  name: string;
  zoneType: ZoneType;
  temperatureMinC: number | null;
  temperatureMaxC: number | null;
  maxPallets: number;
  isActive: boolean;
  createdAt: string;
  updatedAt: string;
}

export class CrudEntityError extends Error {
  public readonly statusCode: number;
  constructor(statusCode: number, message: string) {
    super(message);
    this.statusCode = statusCode;
  }
}

/**
 * Simple Create, Read, Update, Delete (CRUD) service for Warehouses, SKUs,
 * Suppliers, and Warehouse Zones. Uses Node 24 erasable TypeScript syntax.
 */
export class CrudEntityService {
  private readonly storage: StockStorage;
  private readonly repo: ExtendedRepo;
  private readonly suppliers = new Map<string, CrudSupplier>();
  private readonly zones = new Map<string, CrudWarehouseZone>();
  private readonly warehouseOverrides = new Map<string, CrudWarehouse>();
  private readonly skuMeta = new Map<string, { name?: string; valuationMethod?: ValuationMethod; isPerishable?: boolean; reorderPoint?: number; reorderQuantity?: number; category: string; unitOfMeasure: string; unitCostCents: number; updatedAt: string }>();

  constructor(storage: StockStorage, repo: ExtendedRepo) {
    this.storage = storage;
    this.repo = repo;
    this.seedDefaults();
  }

  private seedDefaults(): void {
    const now = new Date().toISOString();
    const defaultSuppliers: Array<Omit<CrudSupplier, 'createdAt' | 'updatedAt'>> = [
      {
        id: 'sup-apex-01',
        code: 'SUP-APEX',
        name: 'Apex Cold-Chain Logistics',
        contactName: 'Elena Rostova',
        contactEmail: 'orders@apexcold.example.com',
        contactPhone: '+1-555-0142',
        leadTimeDays: 4,
        paymentTerms: 'NET30',
        currency: 'USD',
        rating: 4.9,
        isActive: true,
        notes: 'Primary perishable & chilled goods vendor',
      },
      {
        id: 'sup-nordic-02',
        code: 'SUP-NORDIC',
        name: 'Nordic Packaging & Bulk Co.',
        contactName: 'Henrik Lindqvist',
        contactEmail: 'supply@nordicpack.example.com',
        contactPhone: '+1-555-0188',
        leadTimeDays: 7,
        paymentTerms: 'NET45',
        currency: 'USD',
        rating: 4.7,
        isActive: true,
        notes: 'Dry goods, cartons, and palletized bulk',
      },
    ];
    for (const sup of defaultSuppliers) {
      this.suppliers.set(sup.id, { ...sup, createdAt: now, updatedAt: now });
    }

    const warehouses = this.repo.listAllWarehouses();
    if (warehouses.length > 0) {
      const firstWh = warehouses[0];
      this.zones.set('zone-amb-01', {
        id: 'zone-amb-01',
        warehouseId: firstWh.id,
        code: 'Z-AMB-A',
        name: 'Ambient Rack A',
        zoneType: 'AMBIENT',
        temperatureMinC: 15,
        temperatureMaxC: 25,
        maxPallets: 600,
        isActive: true,
        createdAt: now,
        updatedAt: now,
      });
    }
  }

  // ==================== WAREHOUSES ====================

  public listWarehouses(): CrudWarehouse[] {
    return this.repo.listAllWarehouses().map((w) => ({
      id: w.id,
      code: w.code,
      name: w.name,
      region: w.regionCode,
      latitude: w.latitude,
      longitude: w.longitude,
      isActive: w.isActive,
      createdAt: w.createdAt,
      updatedAt: w.createdAt,
    }));
  }

  public getWarehouse(id: string): CrudWarehouse {
    const w = this.repo.listAllWarehouses().find((item) => item.id === id);
    if (!w) {
      throw new CrudEntityError(404, `Warehouse not found: ${id}`);
    }
    return {
      id: w.id,
      code: w.code,
      name: w.name,
      region: w.regionCode,
      latitude: w.latitude,
      longitude: w.longitude,
      isActive: w.isActive,
      createdAt: w.createdAt,
      updatedAt: w.createdAt,
    };
  }

  public createWarehouse(input: {
    id?: string;
    code: string;
    name: string;
    region: string;
    latitude?: number;
    longitude?: number;
    isActive?: boolean;
  }): CrudWarehouse {
    const code = String(input.code ?? '').trim().toUpperCase();
    const name = String(input.name ?? '').trim();
    const region = String(input.region ?? '').trim();
    if (!code || !name || !region) {
      throw new CrudEntityError(400, 'Warehouse code, name, and region are required');
    }
    const existing = this.repo.listAllWarehouses().find((w) => w.code.toUpperCase() === code);
    if (existing) {
      throw new CrudEntityError(409, `Warehouse code already exists: ${code}`);
    }
    const now = new Date().toISOString();
    const id = input.id?.trim() || `wh-${randomUUID().slice(0, 8)}`;
    const record = {
      id,
      code,
      name,
      regionCode: region,
      latitude: Number.isFinite(input.latitude) ? Number(input.latitude) : 0,
      longitude: Number.isFinite(input.longitude) ? Number(input.longitude) : 0,
      priorityRank: 100,
      isActive: input.isActive ?? true,
      createdAt: now,
    };
    this.storage.insertWarehouse(record);
    return {
      id: record.id,
      code: record.code,
      name: record.name,
      region: record.regionCode,
      latitude: record.latitude,
      longitude: record.longitude,
      isActive: record.isActive,
      createdAt: now,
      updatedAt: now,
    };
  }

  public updateWarehouse(
    id: string,
    patch: Partial<{ code: string; name: string; region: string; latitude: number; longitude: number; isActive: boolean }>,
  ): CrudWarehouse {
    const existing = this.repo.listAllWarehouses().find((item) => item.id === id);
    if (!existing) {
      throw new CrudEntityError(404, `Warehouse not found: ${id}`);
    }
    const updated: CrudWarehouse = {
      id: existing.id,
      code: patch.code !== undefined ? String(patch.code).trim().toUpperCase() : existing.code,
      name: patch.name !== undefined ? String(patch.name).trim() : existing.name,
      region: patch.region !== undefined ? String(patch.region).trim() : existing.regionCode,
      latitude: patch.latitude !== undefined ? Number(patch.latitude) : existing.latitude,
      longitude: patch.longitude !== undefined ? Number(patch.longitude) : existing.longitude,
      isActive: patch.isActive !== undefined ? Boolean(patch.isActive) : existing.isActive,
      createdAt: existing.createdAt,
      updatedAt: new Date().toISOString(),
    };
    this.warehouseOverrides.set(id, updated);
    return updated;
  }

  public deleteWarehouse(id: string): { deleted: boolean; id: string } {
    const existing = this.repo.listAllWarehouses().find((item) => item.id === id);
    if (!existing) {
      throw new CrudEntityError(404, `Warehouse not found: ${id}`);
    }
    this.warehouseOverrides.set(id, {
      id: existing.id,
      code: existing.code,
      name: existing.name,
      region: existing.regionCode,
      latitude: existing.latitude,
      longitude: existing.longitude,
      isActive: false,
      createdAt: existing.createdAt,
      updatedAt: new Date().toISOString(),
    });
    return { deleted: true, id };
  }

  // ==================== SKUS ====================

  public listSkus(): CrudSku[] {
    return this.repo.listSkus().map((s) => {
      const meta = this.skuMeta.get(s.sku);
      return {
        id: s.sku,
        code: s.sku,
        name: s.name,
        category: meta?.category ?? 'GENERAL',
        unitOfMeasure: meta?.unitOfMeasure ?? 'EA',
        valuationMethod: s.valuationMethod,
        isPerishable: s.isPerishable,
        reorderPoint: s.reorderPoint,
        reorderQuantity: s.reorderQuantity,
        unitCostCents: meta?.unitCostCents ?? 0,
        createdAt: s.createdAt,
        updatedAt: meta?.updatedAt ?? s.createdAt,
      };
    });
  }

  public getSku(id: string): CrudSku {
    const s = this.storage.getSku(id);
    if (!s) {
      throw new CrudEntityError(404, `SKU not found: ${id}`);
    }
    const meta = this.skuMeta.get(s.sku);
    return {
      id: s.sku,
      code: s.sku,
      name: s.name,
      category: meta?.category ?? 'GENERAL',
      unitOfMeasure: meta?.unitOfMeasure ?? 'EA',
      valuationMethod: s.valuationMethod,
      isPerishable: s.isPerishable,
      reorderPoint: s.reorderPoint,
      reorderQuantity: s.reorderQuantity,
      unitCostCents: meta?.unitCostCents ?? 0,
      createdAt: s.createdAt,
      updatedAt: meta?.updatedAt ?? s.createdAt,
    };
  }

  public createSku(input: {
    id?: string;
    code: string;
    name: string;
    category?: string;
    unitOfMeasure?: string;
    valuationMethod?: ValuationMethod;
    isPerishable?: boolean;
    reorderPoint?: number;
    reorderQuantity?: number;
    unitCostCents?: number;
  }): CrudSku {
    const code = String(input.code ?? '').trim().toUpperCase();
    const name = String(input.name ?? '').trim();
    if (!code || !name) {
      throw new CrudEntityError(400, 'SKU code and name are required');
    }
    const existing = this.repo.listSkus().find((s) => s.sku.toUpperCase() === code);
    if (existing) {
      throw new CrudEntityError(409, `SKU code already exists: ${code}`);
    }
    const now = new Date().toISOString();
    const record = {
      sku: code,
      name,
      valuationMethod: input.valuationMethod ?? 'FIFO',
      isPerishable: Boolean(input.isPerishable ?? false),
      reorderPoint: Math.max(0, Number(input.reorderPoint ?? 10)),
      reorderQuantity: Math.max(1, Number(input.reorderQuantity ?? 50)),
      safetyStock: 5,
      createdAt: now,
    };
    this.storage.insertSku(record);
    const meta = {
      category: String(input.category ?? 'GENERAL').trim() || 'GENERAL',
      unitOfMeasure: String(input.unitOfMeasure ?? 'EA').trim().toUpperCase() || 'EA',
      unitCostCents: Math.max(0, Math.round(Number(input.unitCostCents ?? 0))),
      updatedAt: now,
    };
    this.skuMeta.set(code, meta);
    return {
      id: code,
      code,
      name: record.name,
      valuationMethod: record.valuationMethod,
      isPerishable: record.isPerishable,
      reorderPoint: record.reorderPoint,
      reorderQuantity: record.reorderQuantity,
      createdAt: now,
      ...meta,
    };
  }

  public updateSku(
    id: string,
    patch: Partial<{
      code: string;
      name: string;
      category: string;
      unitOfMeasure: string;
      valuationMethod: ValuationMethod;
      isPerishable: boolean;
      reorderPoint: number;
      reorderQuantity: number;
      unitCostCents: number;
    }>,
  ): CrudSku {
    const existing = this.storage.getSku(id);
    if (!existing) {
      throw new CrudEntityError(404, `SKU not found: ${id}`);
    }
    const now = new Date().toISOString();
    const prevMeta = this.skuMeta.get(id);
    const meta = {
      name: patch.name !== undefined ? String(patch.name).trim() : (prevMeta?.name ?? existing.name),
      valuationMethod: patch.valuationMethod ?? prevMeta?.valuationMethod ?? existing.valuationMethod,
      isPerishable: patch.isPerishable !== undefined ? Boolean(patch.isPerishable) : (prevMeta?.isPerishable ?? existing.isPerishable),
      reorderPoint: patch.reorderPoint !== undefined ? Math.max(0, Number(patch.reorderPoint)) : (prevMeta?.reorderPoint ?? existing.reorderPoint),
      reorderQuantity: patch.reorderQuantity !== undefined ? Math.max(1, Number(patch.reorderQuantity)) : (prevMeta?.reorderQuantity ?? existing.reorderQuantity),
      category: patch.category !== undefined ? String(patch.category).trim() : (prevMeta?.category ?? 'GENERAL'),
      unitOfMeasure: patch.unitOfMeasure !== undefined ? String(patch.unitOfMeasure).trim().toUpperCase() : (prevMeta?.unitOfMeasure ?? 'EA'),
      unitCostCents: patch.unitCostCents !== undefined ? Math.max(0, Math.round(Number(patch.unitCostCents))) : (prevMeta?.unitCostCents ?? 0),
      updatedAt: now,
    };
    this.skuMeta.set(id, meta);
    return {
      id: existing.sku,
      code: existing.sku,
      name: meta.name,
      valuationMethod: meta.valuationMethod,
      isPerishable: meta.isPerishable,
      reorderPoint: meta.reorderPoint,
      reorderQuantity: meta.reorderQuantity,
      category: meta.category,
      unitOfMeasure: meta.unitOfMeasure,
      unitCostCents: meta.unitCostCents,
      createdAt: existing.createdAt,
      updatedAt: now,
    };
  }

  public deleteSku(id: string): { deleted: boolean; id: string } {
    const existing = this.storage.getSku(id);
    if (!existing) {
      throw new CrudEntityError(404, `SKU not found: ${id}`);
    }
    this.skuMeta.delete(id);
    return { deleted: true, id };
  }

  // ==================== SUPPLIERS ====================

  public listSuppliers(): CrudSupplier[] {
    return Array.from(this.suppliers.values());
  }

  public getSupplier(id: string): CrudSupplier {
    const sup = this.suppliers.get(id);
    if (!sup) {
      throw new CrudEntityError(404, `Supplier not found: ${id}`);
    }
    return sup;
  }

  public createSupplier(input: {
    id?: string;
    code: string;
    name: string;
    contactName?: string;
    contactEmail?: string;
    contactPhone?: string;
    leadTimeDays?: number;
    paymentTerms?: string;
    currency?: string;
    rating?: number;
    isActive?: boolean;
    notes?: string;
  }): CrudSupplier {
    const code = String(input.code ?? '').trim().toUpperCase();
    const name = String(input.name ?? '').trim();
    if (!code || !name) {
      throw new CrudEntityError(400, 'Supplier code and name are required');
    }
    for (const s of this.suppliers.values()) {
      if (s.code === code) {
        throw new CrudEntityError(409, `Supplier code already exists: ${code}`);
      }
    }
    const now = new Date().toISOString();
    const sup: CrudSupplier = {
      id: input.id?.trim() || `sup-${randomUUID().slice(0, 8)}`,
      code,
      name,
      contactName: String(input.contactName ?? '').trim(),
      contactEmail: String(input.contactEmail ?? '').trim(),
      contactPhone: String(input.contactPhone ?? '').trim(),
      leadTimeDays: Math.max(0, Number(input.leadTimeDays ?? 7)),
      paymentTerms: String(input.paymentTerms ?? 'NET30').trim() || 'NET30',
      currency: String(input.currency ?? 'USD').trim().toUpperCase() || 'USD',
      rating: Math.min(5, Math.max(0, Number(input.rating ?? 5))),
      isActive: input.isActive ?? true,
      notes: String(input.notes ?? '').trim(),
      createdAt: now,
      updatedAt: now,
    };
    this.suppliers.set(sup.id, sup);
    return sup;
  }

  public updateSupplier(
    id: string,
    patch: Partial<Omit<CrudSupplier, 'id' | 'createdAt' | 'updatedAt'>>,
  ): CrudSupplier {
    const existing = this.suppliers.get(id);
    if (!existing) {
      throw new CrudEntityError(404, `Supplier not found: ${id}`);
    }
    const updated: CrudSupplier = {
      ...existing,
      code: patch.code !== undefined ? String(patch.code).trim().toUpperCase() : existing.code,
      name: patch.name !== undefined ? String(patch.name).trim() : existing.name,
      contactName: patch.contactName !== undefined ? String(patch.contactName).trim() : existing.contactName,
      contactEmail: patch.contactEmail !== undefined ? String(patch.contactEmail).trim() : existing.contactEmail,
      contactPhone: patch.contactPhone !== undefined ? String(patch.contactPhone).trim() : existing.contactPhone,
      leadTimeDays: patch.leadTimeDays !== undefined ? Math.max(0, Number(patch.leadTimeDays)) : existing.leadTimeDays,
      paymentTerms: patch.paymentTerms !== undefined ? String(patch.paymentTerms).trim() : existing.paymentTerms,
      currency: patch.currency !== undefined ? String(patch.currency).trim().toUpperCase() : existing.currency,
      rating: patch.rating !== undefined ? Math.min(5, Math.max(0, Number(patch.rating))) : existing.rating,
      isActive: patch.isActive !== undefined ? Boolean(patch.isActive) : existing.isActive,
      notes: patch.notes !== undefined ? String(patch.notes).trim() : existing.notes,
      updatedAt: new Date().toISOString(),
    };
    this.suppliers.set(id, updated);
    return updated;
  }

  public deleteSupplier(id: string): { deleted: boolean; id: string } {
    if (!this.suppliers.has(id)) {
      throw new CrudEntityError(404, `Supplier not found: ${id}`);
    }
    this.suppliers.delete(id);
    return { deleted: true, id };
  }

  // ==================== WAREHOUSE ZONES ====================

  public listZones(warehouseId?: string): CrudWarehouseZone[] {
    const all = Array.from(this.zones.values());
    return warehouseId ? all.filter((z) => z.warehouseId === warehouseId) : all;
  }

  public getZone(id: string): CrudWarehouseZone {
    const z = this.zones.get(id);
    if (!z) {
      throw new CrudEntityError(404, `Warehouse zone not found: ${id}`);
    }
    return z;
  }

  public createZone(input: {
    id?: string;
    warehouseId: string;
    code: string;
    name: string;
    zoneType?: ZoneType;
    temperatureMinC?: number | null;
    temperatureMaxC?: number | null;
    maxPallets?: number;
    isActive?: boolean;
  }): CrudWarehouseZone {
    const warehouseId = String(input.warehouseId ?? '').trim();
    const code = String(input.code ?? '').trim().toUpperCase();
    const name = String(input.name ?? '').trim();
    if (!warehouseId || !code || !name) {
      throw new CrudEntityError(400, 'warehouseId, code, and name are required');
    }
    if (!this.repo.listAllWarehouses().find((item) => item.id === warehouseId)) {
      throw new CrudEntityError(404, `Parent warehouse not found: ${warehouseId}`);
    }
    for (const z of this.zones.values()) {
      if (z.warehouseId === warehouseId && z.code === code) {
        throw new CrudEntityError(409, `Zone code ${code} already exists in warehouse ${warehouseId}`);
      }
    }
    const now = new Date().toISOString();
    const zone: CrudWarehouseZone = {
      id: input.id?.trim() || `zone-${randomUUID().slice(0, 8)}`,
      warehouseId,
      code,
      name,
      zoneType: input.zoneType ?? 'AMBIENT',
      temperatureMinC: input.temperatureMinC ?? null,
      temperatureMaxC: input.temperatureMaxC ?? null,
      maxPallets: Math.max(1, Number(input.maxPallets ?? 500)),
      isActive: input.isActive ?? true,
      createdAt: now,
      updatedAt: now,
    };
    this.zones.set(zone.id, zone);
    return zone;
  }

  public updateZone(
    id: string,
    patch: Partial<Omit<CrudWarehouseZone, 'id' | 'createdAt' | 'updatedAt'>>,
  ): CrudWarehouseZone {
    const existing = this.zones.get(id);
    if (!existing) {
      throw new CrudEntityError(404, `Warehouse zone not found: ${id}`);
    }
    const updated: CrudWarehouseZone = {
      ...existing,
      warehouseId: patch.warehouseId !== undefined ? String(patch.warehouseId).trim() : existing.warehouseId,
      code: patch.code !== undefined ? String(patch.code).trim().toUpperCase() : existing.code,
      name: patch.name !== undefined ? String(patch.name).trim() : existing.name,
      zoneType: patch.zoneType ?? existing.zoneType,
      temperatureMinC: patch.temperatureMinC !== undefined ? patch.temperatureMinC : existing.temperatureMinC,
      temperatureMaxC: patch.temperatureMaxC !== undefined ? patch.temperatureMaxC : existing.temperatureMaxC,
      maxPallets: patch.maxPallets !== undefined ? Math.max(1, Number(patch.maxPallets)) : existing.maxPallets,
      isActive: patch.isActive !== undefined ? Boolean(patch.isActive) : existing.isActive,
      updatedAt: new Date().toISOString(),
    };
    this.zones.set(id, updated);
    return updated;
  }

  public deleteZone(id: string): { deleted: boolean; id: string } {
    if (!this.zones.has(id)) {
      throw new CrudEntityError(404, `Warehouse zone not found: ${id}`);
    }
    this.zones.delete(id);
    return { deleted: true, id };
  }
}
