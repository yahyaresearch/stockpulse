import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import type {
  InventoryLotRecord,
  MovementType,
  ReservationStatus,
  SkuRecord,
  StockMovementRecord,
  StockReservationRecord,
  ValuationMethod,
  WarehouseRecord,
} from './types.ts';

export class OptimisticLockError extends Error {
  constructor(lotId: string) {
    super(`Concurrent modification detected on inventory lot ${lotId}`);
    this.name = 'OptimisticLockError';
  }
}

/**
 * SQLite persistence layer for warehouses, inventory lots, reservations,
 * and immutable stock movement history.
 */
export class StockStorage {
  private readonly db: DatabaseSync;

  constructor(dbPath: string = ':memory:') {
    this.db = new DatabaseSync(dbPath);
    this.db.exec('PRAGMA foreign_keys = ON;');
    this.db.exec('PRAGMA busy_timeout = 5000;');
  }

  public runMigration(sqlPath: string): void {
    const sql = readFileSync(sqlPath, 'utf8');
    this.db.exec(sql);
  }

  public getDatabase(): DatabaseSync {
    return this.db;
  }

  public close(): void {
    this.db.close();
  }

  public transaction<T>(fn: () => T): T {
    this.db.exec('BEGIN IMMEDIATE;');
    try {
      const result = fn();
      this.db.exec('COMMIT;');
      return result;
    } catch (err) {
      this.db.exec('ROLLBACK;');
      throw err;
    }
  }

  public insertWarehouse(wh: WarehouseRecord): void {
    this.db
      .prepare(
        `INSERT INTO warehouses (id, code, name, region_code, latitude, longitude, priority_rank, is_active, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        wh.id,
        wh.code,
        wh.name,
        wh.regionCode,
        wh.latitude,
        wh.longitude,
        wh.priorityRank,
        wh.isActive ? 1 : 0,
        wh.createdAt,
      );
  }

  public listActiveWarehouses(): WarehouseRecord[] {
    const rows = this.db
      .prepare(
        `SELECT id, code, name, region_code, latitude, longitude, priority_rank, is_active, created_at
         FROM warehouses WHERE is_active = 1 ORDER BY priority_rank ASC`,
      )
      .all() as Record<string, unknown>[];

    return rows.map((r) => ({
      id: String(r.id),
      code: String(r.code),
      name: String(r.name),
      regionCode: String(r.region_code),
      latitude: Number(r.latitude),
      longitude: Number(r.longitude),
      priorityRank: Number(r.priority_rank),
      isActive: Number(r.is_active) === 1,
      createdAt: String(r.created_at),
    }));
  }

  public insertSku(sku: SkuRecord): void {
    this.db
      .prepare(
        `INSERT INTO sku_catalog (sku, name, valuation_method, requires_expiry, reorder_point, safety_stock, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        sku.sku,
        sku.name,
        sku.valuationMethod,
        sku.requiresExpiry ? 1 : 0,
        sku.reorderPoint,
        sku.safetyStock,
        sku.createdAt,
      );
  }

  public getSku(sku: string): SkuRecord | null {
    const r = this.db
      .prepare(
        `SELECT sku, name, valuation_method, requires_expiry, reorder_point, safety_stock, created_at
         FROM sku_catalog WHERE sku = ?`,
      )
      .get(sku) as Record<string, unknown> | undefined;
    if (!r) {
      return null;
    }
    return {
      sku: String(r.sku),
      name: String(r.name),
      valuationMethod: r.valuation_method as ValuationMethod,
      requiresExpiry: Number(r.requires_expiry) === 1,
      reorderPoint: Number(r.reorder_point),
      safetyStock: Number(r.safety_stock),
      createdAt: String(r.created_at),
    };
  }

  public insertLot(lot: InventoryLotRecord): void {
    this.db
      .prepare(
        `INSERT INTO inventory_lots (
           id, warehouse_id, sku, lot_number, received_at, expires_at,
           unit_cost_minor, qty_received, qty_available, qty_reserved, version
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        lot.id,
        lot.warehouseId,
        lot.sku,
        lot.lotNumber,
        lot.receivedAt,
        lot.expiresAt,
        lot.unitCostMinor,
        lot.qtyReceived,
        lot.qtyAvailable,
        lot.qtyReserved,
        lot.version,
      );
  }

  public getLotById(lotId: string): InventoryLotRecord | null {
    const r = this.db
      .prepare(
        `SELECT id, warehouse_id, sku, lot_number, received_at, expires_at,
                unit_cost_minor, qty_received, qty_available, qty_reserved, version
         FROM inventory_lots WHERE id = ?`,
      )
      .get(lotId) as Record<string, unknown> | undefined;
    return r ? this.mapLot(r) : null;
  }

  public listAvailableLots(warehouseId: string, sku: string): InventoryLotRecord[] {
    const rows = this.db
      .prepare(
        `SELECT id, warehouse_id, sku, lot_number, received_at, expires_at,
                unit_cost_minor, qty_received, qty_available, qty_reserved, version
         FROM inventory_lots
         WHERE warehouse_id = ? AND sku = ? AND qty_available > 0`,
      )
      .all(warehouseId, sku) as Record<string, unknown>[];
    return rows.map((r) => this.mapLot(r));
  }

  public listAllLotsForSku(warehouseId: string, sku: string): InventoryLotRecord[] {
    const rows = this.db
      .prepare(
        `SELECT id, warehouse_id, sku, lot_number, received_at, expires_at,
                unit_cost_minor, qty_received, qty_available, qty_reserved, version
         FROM inventory_lots
         WHERE warehouse_id = ? AND sku = ?
         ORDER BY received_at ASC`,
      )
      .all(warehouseId, sku) as Record<string, unknown>[];
    return rows.map((r) => this.mapLot(r));
  }

  /**
   * Atomically mutates lot quantities while verifying the expected row version
   * so parallel checkout workers cannot double-allocate the same physical stock.
   */
  public updateLotQuantitiesOptimistic(
    lotId: string,
    expectedVersion: number,
    newAvailable: number,
    newReserved: number,
  ): void {
    const res = this.db
      .prepare(
        `UPDATE inventory_lots
         SET qty_available = ?, qty_reserved = ?, version = version + 1
         WHERE id = ? AND version = ?`,
      )
      .run(newAvailable, newReserved, lotId, expectedVersion);

    if (res.changes === 0) {
      throw new OptimisticLockError(lotId);
    }
  }

  public insertReservation(resRecord: StockReservationRecord): void {
    this.db
      .prepare(
        `INSERT INTO stock_reservations (
           id, order_id, warehouse_id, lot_id, sku, qty, status, expires_at, created_at, updated_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        resRecord.id,
        resRecord.orderId,
        resRecord.warehouseId,
        resRecord.lotId,
        resRecord.sku,
        resRecord.qty,
        resRecord.status,
        resRecord.expiresAt,
        resRecord.createdAt,
        resRecord.updatedAt,
      );
  }

  public listReservationsByOrder(orderId: string, status?: ReservationStatus): StockReservationRecord[] {
    const query = status
      ? `SELECT id, order_id, warehouse_id, lot_id, sku, qty, status, expires_at, created_at, updated_at
         FROM stock_reservations WHERE order_id = ? AND status = ?`
      : `SELECT id, order_id, warehouse_id, lot_id, sku, qty, status, expires_at, created_at, updated_at
         FROM stock_reservations WHERE order_id = ?`;

    const rows = (status
      ? this.db.prepare(query).all(orderId, status)
      : this.db.prepare(query).all(orderId)) as Record<string, unknown>[];
    return rows.map((r) => this.mapReservation(r));
  }

  public listExpiredActiveReservations(asOfIso: string): StockReservationRecord[] {
    const rows = this.db
      .prepare(
        `SELECT id, order_id, warehouse_id, lot_id, sku, qty, status, expires_at, created_at, updated_at
         FROM stock_reservations
         WHERE status = 'ACTIVE' AND expires_at <= ?`,
      )
      .all(asOfIso) as Record<string, unknown>[];
    return rows.map((r) => this.mapReservation(r));
  }

  public updateReservationStatus(reservationId: string, status: ReservationStatus, updatedAt: string): void {
    this.db
      .prepare('UPDATE stock_reservations SET status = ?, updated_at = ? WHERE id = ?')
      .run(status, updatedAt, reservationId);
  }

  public recordMovement(params: {
    warehouseId: string;
    lotId: string | null;
    sku: string;
    movementType: MovementType;
    qtyDelta: number;
    unitCostMinor: number;
    referenceId: string;
    actorId: string;
    notes?: string;
    recordedAt?: string;
  }): StockMovementRecord {
    const movementId = randomUUID();
    const recordedAt = params.recordedAt ?? new Date().toISOString();
    const res = this.db
      .prepare(
        `INSERT INTO stock_movements (
           movement_id, warehouse_id, lot_id, sku, movement_type,
           qty_delta, unit_cost_minor, reference_id, actor_id, notes, recorded_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        movementId,
        params.warehouseId,
        params.lotId,
        params.sku,
        params.movementType,
        params.qtyDelta,
        params.unitCostMinor,
        params.referenceId,
        params.actorId,
        params.notes ?? null,
        recordedAt,
      );

    return {
      seq: Number(res.lastInsertRowid),
      movementId,
      warehouseId: params.warehouseId,
      lotId: params.lotId,
      sku: params.sku,
      movementType: params.movementType,
      qtyDelta: params.qtyDelta,
      unitCostMinor: params.unitCostMinor,
      referenceId: params.referenceId,
      actorId: params.actorId,
      notes: params.notes ?? null,
      recordedAt,
    };
  }

  public listMovementsForSku(sku: string): StockMovementRecord[] {
    const rows = this.db
      .prepare(
        `SELECT seq, movement_id, warehouse_id, lot_id, sku, movement_type,
                qty_delta, unit_cost_minor, reference_id, actor_id, notes, recorded_at
         FROM stock_movements WHERE sku = ? ORDER BY seq ASC`,
      )
      .all(sku) as Record<string, unknown>[];

    return rows.map((r) => ({
      seq: Number(r.seq),
      movementId: String(r.movement_id),
      warehouseId: String(r.warehouse_id),
      lotId: r.lot_id ? String(r.lot_id) : null,
      sku: String(r.sku),
      movementType: r.movement_type as MovementType,
      qtyDelta: Number(r.qty_delta),
      unitCostMinor: Number(r.unit_cost_minor),
      referenceId: String(r.reference_id),
      actorId: String(r.actor_id),
      notes: r.notes ? String(r.notes) : null,
      recordedAt: String(r.recorded_at),
    }));
  }

  private mapLot(r: Record<string, unknown>): InventoryLotRecord {
    return {
      id: String(r.id),
      warehouseId: String(r.warehouse_id),
      sku: String(r.sku),
      lotNumber: String(r.lot_number),
      receivedAt: String(r.received_at),
      expiresAt: r.expires_at ? String(r.expires_at) : null,
      unitCostMinor: Number(r.unit_cost_minor),
      qtyReceived: Number(r.qty_received),
      qtyAvailable: Number(r.qty_available),
      qtyReserved: Number(r.qty_reserved),
      version: Number(r.version),
    };
  }

  private mapReservation(r: Record<string, unknown>): StockReservationRecord {
    return {
      id: String(r.id),
      orderId: String(r.order_id),
      warehouseId: String(r.warehouse_id),
      lotId: String(r.lot_id),
      sku: String(r.sku),
      qty: Number(r.qty),
      status: r.status as ReservationStatus,
      expiresAt: String(r.expires_at),
      createdAt: String(r.created_at),
      updatedAt: String(r.updated_at),
    };
  }
}

