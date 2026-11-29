import type { DatabaseSync } from 'node:sqlite';
import type { StockStorage } from '../storage.ts';
import type {
  AlertSeverity, BackorderRecord, BackorderStatus, CustomerTier, InventoryLotRecord, MovementType,
  PickTaskRecord, PickTaskStatus, PickWaveRecord, ReorderAlertRecord, ReorderStatus,
  SkuBinLocationRecord, SkuRecord, StockMovementRecord, StockReservationRecord, SweeperRunRecord,
  TransferLineRecord, TransferPriority, TransferStatus, ValuationMethod, WarehouseRecord,
  WarehouseTransferRecord, WaveStatus, WaveStrategy,
} from '../types.ts';

type Row = Record<string, unknown>;

const mapWarehouse = (r: Row): WarehouseRecord => ({
  id: String(r.id), code: String(r.code), name: String(r.name), regionCode: String(r.region_code),
  latitude: Number(r.latitude), longitude: Number(r.longitude), priorityRank: Number(r.priority_rank),
  isActive: Number(r.is_active) === 1, createdAt: String(r.created_at),
});

const mapSku = (r: Row): SkuRecord => ({
  sku: String(r.sku), name: String(r.name), valuationMethod: r.valuation_method as ValuationMethod,
  requiresExpiry: Number(r.requires_expiry) === 1, reorderPoint: Number(r.reorder_point),
  safetyStock: Number(r.safety_stock), createdAt: String(r.created_at),
});

const mapLot = (r: Row): InventoryLotRecord => ({
  id: String(r.id), warehouseId: String(r.warehouse_id), sku: String(r.sku), lotNumber: String(r.lot_number),
  receivedAt: String(r.received_at), expiresAt: r.expires_at ? String(r.expires_at) : null,
  unitCostMinor: Number(r.unit_cost_minor), qtyReceived: Number(r.qty_received),
  qtyAvailable: Number(r.qty_available), qtyReserved: Number(r.qty_reserved), version: Number(r.version),
});

const mapMovement = (r: Row): StockMovementRecord => ({
  seq: Number(r.seq), movementId: String(r.movement_id), warehouseId: String(r.warehouse_id),
  lotId: r.lot_id ? String(r.lot_id) : null, sku: String(r.sku), movementType: r.movement_type as MovementType,
  qtyDelta: Number(r.qty_delta), unitCostMinor: Number(r.unit_cost_minor), referenceId: String(r.reference_id),
  actorId: String(r.actor_id), notes: r.notes ? String(r.notes) : null, recordedAt: String(r.recorded_at),
});

const mapReservation = (r: Row): StockReservationRecord => ({
  id: String(r.id), orderId: String(r.order_id), warehouseId: String(r.warehouse_id),
  lotId: String(r.lot_id), sku: String(r.sku), qty: Number(r.qty),
  status: r.status as StockReservationRecord['status'], expiresAt: String(r.expires_at),
  createdAt: String(r.created_at), updatedAt: String(r.updated_at),
});

const mapBin = (r: Row): SkuBinLocationRecord => ({
  id: String(r.id), warehouseId: String(r.warehouse_id), sku: String(r.sku), binCode: String(r.bin_code),
  aisle: String(r.aisle), rack: Number(r.rack), shelf: Number(r.shelf),
  isPrimary: Number(r.is_primary) === 1, updatedAt: String(r.updated_at),
});

const mapTransfer = (r: Row): WarehouseTransferRecord => ({
  id: String(r.id), transferNumber: String(r.transfer_number),
  sourceWarehouseId: String(r.source_warehouse_id), destWarehouseId: String(r.dest_warehouse_id),
  status: r.status as TransferStatus, priority: r.priority as TransferPriority,
  carrierCode: r.carrier_code ? String(r.carrier_code) : null,
  trackingRef: r.tracking_ref ? String(r.tracking_ref) : null, notes: r.notes ? String(r.notes) : null,
  createdBy: String(r.created_by), dispatchedBy: r.dispatched_by ? String(r.dispatched_by) : null,
  createdAt: String(r.created_at), dispatchedAt: r.dispatched_at ? String(r.dispatched_at) : null,
  completedAt: r.completed_at ? String(r.completed_at) : null, updatedAt: String(r.updated_at),
});

const mapTransferLine = (r: Row): TransferLineRecord => ({
  id: String(r.id), transferId: String(r.transfer_id), sku: String(r.sku),
  sourceLotId: r.source_lot_id ? String(r.source_lot_id) : null,
  destLotId: r.dest_lot_id ? String(r.dest_lot_id) : null,
  qtyRequested: Number(r.qty_requested), qtyDispatched: Number(r.qty_dispatched),
  qtyReceived: Number(r.qty_received), unitCostMinor: Number(r.unit_cost_minor),
  expiresAt: r.expires_at ? String(r.expires_at) : null,
  binCode: r.bin_code ? String(r.bin_code) : null, notes: r.notes ? String(r.notes) : null,
});

const mapWave = (r: Row): PickWaveRecord => ({
  id: String(r.id), waveNumber: String(r.wave_number), warehouseId: String(r.warehouse_id),
  status: r.status as WaveStatus, strategy: r.strategy as WaveStrategy,
  pickerId: r.picker_id ? String(r.picker_id) : null, totalTasks: Number(r.total_tasks),
  completedTasks: Number(r.completed_tasks), createdAt: String(r.created_at),
  startedAt: r.started_at ? String(r.started_at) : null,
  completedAt: r.completed_at ? String(r.completed_at) : null,
});

const mapWaveTask = (r: Row): PickTaskRecord => ({
  id: String(r.id), waveId: String(r.wave_id), orderId: String(r.order_id),
  reservationId: r.reservation_id ? String(r.reservation_id) : null, sku: String(r.sku),
  lotId: String(r.lot_id), lotNumber: String(r.lot_number), binCode: String(r.bin_code),
  aisle: String(r.aisle), rack: Number(r.rack), shelf: Number(r.shelf),
  sequenceNo: Number(r.sequence_no), qtyToPick: Number(r.qty_to_pick), qtyPicked: Number(r.qty_picked),
  status: r.status as PickTaskStatus, pickedBy: r.picked_by ? String(r.picked_by) : null,
  pickedAt: r.picked_at ? String(r.picked_at) : null,
});

const mapBackorder = (r: Row): BackorderRecord => ({
  id: String(r.id), orderId: String(r.order_id), sku: String(r.sku),
  preferredWarehouseId: r.preferred_warehouse_id ? String(r.preferred_warehouse_id) : null,
  qtyRequested: Number(r.qty_requested), qtyFulfilled: Number(r.qty_fulfilled),
  customerTier: r.customer_tier as CustomerTier, priorityScore: Number(r.priority_score),
  status: r.status as BackorderStatus, notes: r.notes ? String(r.notes) : null,
  createdAt: String(r.created_at), updatedAt: String(r.updated_at),
  releasedAt: r.released_at ? String(r.released_at) : null,
});

const mapAlert = (r: Row): ReorderAlertRecord => ({
  id: String(r.id), requisitionNumber: String(r.requisition_number), warehouseId: String(r.warehouse_id),
  sku: String(r.sku), currentAvailable: Number(r.current_available), inTransitQty: Number(r.in_transit_qty),
  openBackorderQty: Number(r.open_backorder_qty), reorderPoint: Number(r.reorder_point),
  safetyStock: Number(r.safety_stock), recommendedQty: Number(r.recommended_qty),
  eoqQty: Number(r.eoq_qty), estimatedCostMinor: Number(r.estimated_cost_minor),
  severity: r.severity as AlertSeverity, status: r.status as ReorderStatus,
  createdAt: String(r.created_at), updatedAt: String(r.updated_at),
});

const mapSweeperRun = (r: Row): SweeperRunRecord => ({
  id: String(r.id), runAt: String(r.run_at), actorId: String(r.actor_id),
  expiredReservations: Number(r.expired_reservations), releasedUnits: Number(r.released_units),
  stuckTransfersFlagged: Number(r.stuck_transfers_flagged),
  backordersReleased: Number(r.backorders_released), alertsGenerated: Number(r.alerts_generated),
  detailsJson: String(r.details_json),
});

/**
 * Extended SQLite repository for feature-sliced OMS modules:
 * transfers, pick waves, bin topology, backorders, replenishment PRs, and sweeper runs.
 */
export class ExtendedRepo {
  private readonly storage: StockStorage;
  private readonly db: DatabaseSync;

  constructor(storage: StockStorage) {
    this.storage = storage;
    this.db = storage.getDatabase();
  }

  public getWarehouseById(id: string): WarehouseRecord | null {
    const r = this.db.prepare('SELECT * FROM warehouses WHERE id = ?').get(id) as Row | undefined;
    return r ? mapWarehouse(r) : null;
  }

  public listAllWarehouses(): WarehouseRecord[] {
    return (this.db.prepare('SELECT * FROM warehouses ORDER BY priority_rank ASC, code ASC').all() as Row[]).map(mapWarehouse);
  }

  public listSkus(): SkuRecord[] {
    return (this.db.prepare('SELECT * FROM sku_catalog ORDER BY sku ASC').all() as Row[]).map(mapSku);
  }

  public listLots(filters?: { warehouseId?: string; sku?: string; includeDepleted?: boolean }): InventoryLotRecord[] {
    const clauses: string[] = [];
    const params: string[] = [];
    if (filters?.warehouseId) { clauses.push('warehouse_id = ?'); params.push(filters.warehouseId); }
    if (filters?.sku) { clauses.push('sku = ?'); params.push(filters.sku); }
    if (!filters?.includeDepleted) clauses.push('(qty_available > 0 OR qty_reserved > 0)');
    const where = clauses.length ? `WHERE ${clauses.join(' AND ')}` : '';
    return (this.db.prepare(`SELECT * FROM inventory_lots ${where} ORDER BY received_at ASC, lot_number ASC`).all(...params) as Row[]).map(mapLot);
  }

  public listMovements(filters?: { warehouseId?: string; sku?: string; movementType?: MovementType; limit?: number }): StockMovementRecord[] {
    const clauses: string[] = [];
    const params: (string | number)[] = [];
    if (filters?.warehouseId) { clauses.push('warehouse_id = ?'); params.push(filters.warehouseId); }
    if (filters?.sku) { clauses.push('sku = ?'); params.push(filters.sku); }
    if (filters?.movementType) { clauses.push('movement_type = ?'); params.push(filters.movementType); }
    const where = clauses.length ? `WHERE ${clauses.join(' AND ')}` : '';
    const limit = Math.min(Math.max(filters?.limit ?? 150, 1), 1000);
    return (this.db.prepare(`SELECT * FROM stock_movements ${where} ORDER BY seq DESC LIMIT ?`).all(...params, limit) as Row[]).map(mapMovement);
  }

  public listActiveReservations(warehouseId?: string): StockReservationRecord[] {
    const rows = warehouseId
      ? this.db.prepare("SELECT * FROM stock_reservations WHERE warehouse_id = ? AND status = 'ACTIVE' ORDER BY created_at ASC").all(warehouseId)
      : this.db.prepare("SELECT * FROM stock_reservations WHERE status = 'ACTIVE' ORDER BY created_at ASC").all();
    return (rows as Row[]).map(mapReservation);
  }

  public upsertBinLocation(bin: SkuBinLocationRecord): void {
    this.db.prepare(
      `INSERT INTO sku_bin_locations (id, warehouse_id, sku, bin_code, aisle, rack, shelf, is_primary, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT (warehouse_id, sku, bin_code)
       DO UPDATE SET aisle = excluded.aisle, rack = excluded.rack, shelf = excluded.shelf,
                     is_primary = excluded.is_primary, updated_at = excluded.updated_at`,
    ).run(bin.id, bin.warehouseId, bin.sku, bin.binCode, bin.aisle, bin.rack, bin.shelf, bin.isPrimary ? 1 : 0, bin.updatedAt);
  }

  public getPrimaryBin(warehouseId: string, sku: string): SkuBinLocationRecord | null {
    const r = this.db.prepare(
      'SELECT * FROM sku_bin_locations WHERE warehouse_id = ? AND sku = ? ORDER BY is_primary DESC, bin_code ASC LIMIT 1',
    ).get(warehouseId, sku) as Row | undefined;
    return r ? mapBin(r) : null;
  }

  public listBins(warehouseId?: string): SkuBinLocationRecord[] {
    const rows = warehouseId
      ? this.db.prepare('SELECT * FROM sku_bin_locations WHERE warehouse_id = ? ORDER BY aisle ASC, rack ASC, shelf ASC').all(warehouseId)
      : this.db.prepare('SELECT * FROM sku_bin_locations ORDER BY warehouse_id ASC, aisle ASC, rack ASC, shelf ASC').all();
    return (rows as Row[]).map(mapBin);
  }

  public insertTransfer(tx: WarehouseTransferRecord, lines: TransferLineRecord[]): void {
    this.db.prepare(
      `INSERT INTO warehouse_transfers (
         id, transfer_number, source_warehouse_id, dest_warehouse_id, status, priority,
         carrier_code, tracking_ref, notes, created_by, dispatched_by,
         created_at, dispatched_at, completed_at, updated_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run(
      tx.id, tx.transferNumber, tx.sourceWarehouseId, tx.destWarehouseId, tx.status, tx.priority,
      tx.carrierCode, tx.trackingRef, tx.notes, tx.createdBy, tx.dispatchedBy,
      tx.createdAt, tx.dispatchedAt, tx.completedAt, tx.updatedAt,
    );
    for (const line of lines) this.insertTransferLine(line);
  }

  public insertTransferLine(line: TransferLineRecord): void {
    this.db.prepare(
      `INSERT INTO transfer_lines (
         id, transfer_id, sku, source_lot_id, dest_lot_id, qty_requested,
         qty_dispatched, qty_received, unit_cost_minor, expires_at, bin_code, notes
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run(
      line.id, line.transferId, line.sku, line.sourceLotId, line.destLotId, line.qtyRequested,
      line.qtyDispatched, line.qtyReceived, line.unitCostMinor, line.expiresAt, line.binCode, line.notes,
    );
  }

  public deleteTransferLines(transferId: string): void {
    this.db.prepare('DELETE FROM transfer_lines WHERE transfer_id = ?').run(transferId);
  }

  public getTransfer(idOrNumber: string): WarehouseTransferRecord | null {
    const r = this.db.prepare('SELECT * FROM warehouse_transfers WHERE id = ? OR transfer_number = ?').get(idOrNumber, idOrNumber) as Row | undefined;
    return r ? mapTransfer(r) : null;
  }

  public listTransfers(status?: TransferStatus): WarehouseTransferRecord[] {
    const rows = status
      ? this.db.prepare('SELECT * FROM warehouse_transfers WHERE status = ? ORDER BY created_at DESC').all(status)
      : this.db.prepare('SELECT * FROM warehouse_transfers ORDER BY created_at DESC').all();
    return (rows as Row[]).map(mapTransfer);
  }

  public listTransferLines(transferId: string): TransferLineRecord[] {
    return (this.db.prepare('SELECT * FROM transfer_lines WHERE transfer_id = ?').all(transferId) as Row[]).map(mapTransferLine);
  }

  public updateTransferHeader(tx: WarehouseTransferRecord): void {
    this.db.prepare(
      'UPDATE warehouse_transfers SET status = ?, dispatched_by = ?, dispatched_at = ?, completed_at = ?, updated_at = ?, notes = ? WHERE id = ?',
    ).run(tx.status, tx.dispatchedBy, tx.dispatchedAt, tx.completedAt, tx.updatedAt, tx.notes, tx.id);
  }

  public updateTransferLineReceipt(lineId: string, qtyReceived: number, destLotId: string | null): void {
    this.db.prepare('UPDATE transfer_lines SET qty_received = ?, dest_lot_id = ? WHERE id = ?').run(qtyReceived, destLotId, lineId);
  }

  public getInTransitInboundQty(warehouseId: string, sku: string): number {
    const r = this.db.prepare(
      `SELECT COALESCE(SUM(tl.qty_dispatched - tl.qty_received), 0) AS in_transit
       FROM transfer_lines tl JOIN warehouse_transfers wt ON wt.id = tl.transfer_id
       WHERE wt.dest_warehouse_id = ? AND tl.sku = ? AND wt.status IN ('IN_TRANSIT', 'PARTIAL_RECEIVED')`,
    ).get(warehouseId, sku) as Row;
    return Number(r.in_transit ?? 0);
  }

  public insertPickWave(wave: PickWaveRecord, tasks: PickTaskRecord[]): void {
    this.db.prepare(
      `INSERT INTO pick_waves (
         id, wave_number, warehouse_id, status, strategy, picker_id,
         total_tasks, completed_tasks, created_at, started_at, completed_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run(
      wave.id, wave.waveNumber, wave.warehouseId, wave.status, wave.strategy, wave.pickerId,
      wave.totalTasks, wave.completedTasks, wave.createdAt, wave.startedAt, wave.completedAt,
    );
    const stmt = this.db.prepare(
      `INSERT INTO pick_tasks (
         id, wave_id, order_id, reservation_id, sku, lot_id, lot_number, bin_code,
         aisle, rack, shelf, sequence_no, qty_to_pick, qty_picked, status, picked_by, picked_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    );
    for (const t of tasks) {
      stmt.run(
        t.id, t.waveId, t.orderId, t.reservationId, t.sku, t.lotId, t.lotNumber, t.binCode,
        t.aisle, t.rack, t.shelf, t.sequenceNo, t.qtyToPick, t.qtyPicked, t.status, t.pickedBy, t.pickedAt,
      );
    }
  }

  public listAssignedReservationIds(): Set<string> {
    const rows = this.db.prepare(
      "SELECT reservation_id FROM pick_tasks WHERE reservation_id IS NOT NULL AND status IN ('PENDING', 'PICKED')",
    ).all() as Row[];
    return new Set(rows.map((r) => String(r.reservation_id)));
  }

  public getWave(idOrNumber: string): PickWaveRecord | null {
    const r = this.db.prepare('SELECT * FROM pick_waves WHERE id = ? OR wave_number = ?').get(idOrNumber, idOrNumber) as Row | undefined;
    return r ? mapWave(r) : null;
  }

  public listWaves(warehouseId?: string): PickWaveRecord[] {
    const rows = warehouseId
      ? this.db.prepare('SELECT * FROM pick_waves WHERE warehouse_id = ? ORDER BY created_at DESC').all(warehouseId)
      : this.db.prepare('SELECT * FROM pick_waves ORDER BY created_at DESC').all();
    return (rows as Row[]).map(mapWave);
  }

  public listWaveTasks(waveId: string): PickTaskRecord[] {
    return (this.db.prepare('SELECT * FROM pick_tasks WHERE wave_id = ? ORDER BY sequence_no ASC').all(waveId) as Row[]).map(mapWaveTask);
  }

  public updateWaveStatus(wave: PickWaveRecord): void {
    this.db.prepare(
      'UPDATE pick_waves SET status = ?, picker_id = ?, completed_tasks = ?, started_at = ?, completed_at = ? WHERE id = ?',
    ).run(wave.status, wave.pickerId, wave.completedTasks, wave.startedAt, wave.completedAt, wave.id);
  }

  public updatePickTask(task: PickTaskRecord): void {
    this.db.prepare(
      'UPDATE pick_tasks SET qty_picked = ?, status = ?, picked_by = ?, picked_at = ? WHERE id = ?',
    ).run(task.qtyPicked, task.status, task.pickedBy, task.pickedAt, task.id);
  }

  public insertBackorder(bo: BackorderRecord): void {
    this.db.prepare(
      `INSERT INTO backorders (
         id, order_id, sku, preferred_warehouse_id, qty_requested, qty_fulfilled,
         customer_tier, priority_score, status, notes, created_at, updated_at, released_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run(
      bo.id, bo.orderId, bo.sku, bo.preferredWarehouseId, bo.qtyRequested, bo.qtyFulfilled,
      bo.customerTier, bo.priorityScore, bo.status, bo.notes, bo.createdAt, bo.updatedAt, bo.releasedAt,
    );
  }

  public listBackorders(filters?: { sku?: string; statuses?: BackorderStatus[] }): BackorderRecord[] {
    const clauses: string[] = [];
    const params: string[] = [];
    if (filters?.sku) { clauses.push('sku = ?'); params.push(filters.sku); }
    if (filters?.statuses?.length) {
      clauses.push(`status IN (${filters.statuses.map(() => '?').join(',')})`);
      params.push(...filters.statuses);
    }
    const where = clauses.length ? `WHERE ${clauses.join(' AND ')}` : '';
    return (this.db.prepare(`SELECT * FROM backorders ${where} ORDER BY priority_score DESC, created_at ASC`).all(...params) as Row[]).map(mapBackorder);
  }

  public updateBackorderProgress(id: string, qtyFulfilled: number, status: BackorderStatus, updatedAt: string, releasedAt: string | null): void {
    this.db.prepare('UPDATE backorders SET qty_fulfilled = ?, status = ?, updated_at = ?, released_at = ? WHERE id = ?')
      .run(qtyFulfilled, status, updatedAt, releasedAt, id);
  }

  public getOpenBackorderQty(sku: string, warehouseId?: string): number {
    const row = (warehouseId
      ? this.db.prepare(
          "SELECT COALESCE(SUM(qty_requested - qty_fulfilled), 0) AS qty FROM backorders WHERE sku = ? AND status IN ('OPEN', 'PARTIAL') AND (preferred_warehouse_id IS NULL OR preferred_warehouse_id = ?)",
        ).get(sku, warehouseId)
      : this.db.prepare(
          "SELECT COALESCE(SUM(qty_requested - qty_fulfilled), 0) AS qty FROM backorders WHERE sku = ? AND status IN ('OPEN', 'PARTIAL')",
        ).get(sku)) as Row;
    return Number(row.qty ?? 0);
  }

  public upsertReorderAlert(alert: ReorderAlertRecord): ReorderAlertRecord {
    const existing = this.db.prepare(
      "SELECT id, requisition_number FROM reorder_alerts WHERE warehouse_id = ? AND sku = ? AND status IN ('OPEN', 'APPROVED')",
    ).get(alert.warehouseId, alert.sku) as Row | undefined;

    if (existing) {
      this.db.prepare(
        `UPDATE reorder_alerts
         SET current_available = ?, in_transit_qty = ?, open_backorder_qty = ?, reorder_point = ?,
             safety_stock = ?, recommended_qty = ?, eoq_qty = ?, estimated_cost_minor = ?, severity = ?, updated_at = ?
         WHERE id = ?`,
      ).run(
        alert.currentAvailable, alert.inTransitQty, alert.openBackorderQty, alert.reorderPoint,
        alert.safetyStock, alert.recommendedQty, alert.eoqQty, alert.estimatedCostMinor,
        alert.severity, alert.updatedAt, String(existing.id),
      );
      return { ...alert, id: String(existing.id), requisitionNumber: String(existing.requisition_number) };
    }

    this.db.prepare(
      `INSERT INTO reorder_alerts (
         id, requisition_number, warehouse_id, sku, current_available, in_transit_qty,
         open_backorder_qty, reorder_point, safety_stock, recommended_qty, eoq_qty,
         estimated_cost_minor, severity, status, created_at, updated_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run(
      alert.id, alert.requisitionNumber, alert.warehouseId, alert.sku, alert.currentAvailable,
      alert.inTransitQty, alert.openBackorderQty, alert.reorderPoint, alert.safetyStock,
      alert.recommendedQty, alert.eoqQty, alert.estimatedCostMinor, alert.severity,
      alert.status, alert.createdAt, alert.updatedAt,
    );
    return alert;
  }

  public listReorderAlerts(status?: ReorderStatus): ReorderAlertRecord[] {
    const rows = status
      ? this.db.prepare('SELECT * FROM reorder_alerts WHERE status = ? ORDER BY updated_at DESC').all(status)
      : this.db.prepare('SELECT * FROM reorder_alerts ORDER BY updated_at DESC').all();
    return (rows as Row[]).map(mapAlert);
  }

  public updateReorderAlertStatus(id: string, status: ReorderStatus, updatedAt: string): boolean {
    return Number(this.db.prepare('UPDATE reorder_alerts SET status = ?, updated_at = ? WHERE id = ?').run(status, updatedAt, id).changes) > 0;
  }

  public insertSweeperRun(run: SweeperRunRecord): void {
    this.db.prepare(
      `INSERT INTO sweeper_runs (
         id, run_at, actor_id, expired_reservations, released_units,
         stuck_transfers_flagged, backorders_released, alerts_generated, details_json
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run(
      run.id, run.runAt, run.actorId, run.expiredReservations, run.releasedUnits,
      run.stuckTransfersFlagged, run.backordersReleased, run.alertsGenerated, run.detailsJson,
    );
  }

  public listSweeperRuns(limit = 20): SweeperRunRecord[] {
    return (this.db.prepare('SELECT * FROM sweeper_runs ORDER BY run_at DESC LIMIT ?').all(limit) as Row[]).map(mapSweeperRun);
  }

  public getDashboardSummary() {
    const lotAgg = this.db.prepare(
      'SELECT COALESCE(SUM(qty_available),0) AS avail, COALESCE(SUM(qty_reserved),0) AS resv, COALESCE(SUM((qty_available+qty_reserved)*unit_cost_minor),0) AS val FROM inventory_lots',
    ).get() as Row;
    const count = (sql: string) => Number((this.db.prepare(sql).get() as Row).cnt ?? 0);
    return {
      warehouses: count('SELECT COUNT(*) AS cnt FROM warehouses WHERE is_active = 1'),
      skus: count('SELECT COUNT(*) AS cnt FROM sku_catalog'),
      totalAvailableUnits: Number(lotAgg.avail ?? 0),
      totalReservedUnits: Number(lotAgg.resv ?? 0),
      totalInventoryValueMinor: Number(lotAgg.val ?? 0),
      activeTransfers: count("SELECT COUNT(*) AS cnt FROM warehouse_transfers WHERE status IN ('DRAFT','IN_TRANSIT','PARTIAL_RECEIVED')"),
      openPickWaves: count("SELECT COUNT(*) AS cnt FROM pick_waves WHERE status IN ('PLANNED','IN_PROGRESS')"),
      openBackorders: count("SELECT COUNT(*) AS cnt FROM backorders WHERE status IN ('OPEN','PARTIAL')"),
      openReorderAlerts: count("SELECT COUNT(*) AS cnt FROM reorder_alerts WHERE status IN ('OPEN','APPROVED')"),
    };
  }

  public transaction<T>(fn: () => T): T {
    return this.storage.transaction(fn);
  }
}
