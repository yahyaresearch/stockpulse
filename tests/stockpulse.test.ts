import assert from 'node:assert/strict';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, it } from 'node:test';
import { OrderAllocator } from '../src/allocator.ts';
import { OptimisticLockError, StockStorage } from '../src/storage.ts';
import { InventoryValuationService } from '../src/valuation.ts';

const MIGRATION_PATH = join(import.meta.dirname, '..', 'migrations', '001_init.sql');

describe('stockpulse multi-warehouse valuation, allocation & movement ledger', () => {
  let storage: StockStorage;
  let valuation: InventoryValuationService;
  let allocator: OrderAllocator;

  beforeEach(() => {
    storage = new StockStorage(':memory:');
    storage.runMigration(MIGRATION_PATH);
    valuation = new InventoryValuationService(storage);
    allocator = new OrderAllocator(storage);

    storage.insertWarehouse({
      id: 'wh-blr',
      code: 'BLR-01',
      name: 'Bengaluru Fulfillment Center',
      regionCode: 'KA',
      latitude: 12.9716,
      longitude: 77.5946,
      priorityRank: 1,
      isActive: true,
      createdAt: '2026-01-01T00:00:00Z',
    });

    storage.insertWarehouse({
      id: 'wh-bom',
      code: 'BOM-01',
      name: 'Mumbai West Hub',
      regionCode: 'MH',
      latitude: 19.076,
      longitude: 72.8777,
      priorityRank: 2,
      isActive: true,
      createdAt: '2026-01-01T00:00:00Z',
    });

    storage.insertWarehouse({
      id: 'wh-del',
      code: 'DEL-01',
      name: 'Delhi NCR Hub',
      regionCode: 'DL',
      latitude: 28.7041,
      longitude: 77.1025,
      priorityRank: 3,
      isActive: true,
      createdAt: '2026-01-01T00:00:00Z',
    });
  });

  afterEach(() => {
    storage.close();
  });

  it('enforces FEFO expiry ordering, skips expired lots, and computes COGS accurately', () => {
    storage.insertSku({
      sku: 'PHARMA-INSULIN',
      name: 'Insulin Vial 10ml',
      valuationMethod: 'FEFO',
      requiresExpiry: true,
      reorderPoint: 20,
      safetyStock: 10,
      createdAt: '2026-01-02T00:00:00Z',
    });

    // Expired batch must be ignored by allocator
    valuation.receiveStock({
      warehouseId: 'wh-blr',
      sku: 'PHARMA-INSULIN',
      lotNumber: 'LOT-EXPIRED',
      qty: 50,
      unitCostMinor: 1000,
      receivedAt: '2026-01-05T09:00:00Z',
      expiresAt: '2026-09-01T00:00:00Z',
      referenceId: 'PO-100',
      actorId: 'recv-1',
    });

    // Arrived later, expires sooner -> must be consumed FIRST under FEFO
    valuation.receiveStock({
      warehouseId: 'wh-blr',
      sku: 'PHARMA-INSULIN',
      lotNumber: 'LOT-SOON',
      qty: 5,
      unitCostMinor: 1200,
      receivedAt: '2026-06-10T09:00:00Z',
      expiresAt: '2026-11-15T00:00:00Z',
      referenceId: 'PO-101',
      actorId: 'recv-1',
    });

    // Arrived earlier, expires later -> consumed SECOND
    valuation.receiveStock({
      warehouseId: 'wh-blr',
      sku: 'PHARMA-INSULIN',
      lotNumber: 'LOT-LATER',
      qty: 10,
      unitCostMinor: 1500,
      receivedAt: '2026-05-01T09:00:00Z',
      expiresAt: '2027-03-01T00:00:00Z',
      referenceId: 'PO-102',
      actorId: 'recv-1',
    });

    const plan = allocator.reserveOrder(
      {
        orderId: 'ORD-501',
        latitude: 13.0,
        longitude: 77.6,
        allowSplitWarehouse: false,
      },
      [{ sku: 'PHARMA-INSULIN', qty: 8 }],
      '2026-10-10T12:00:00Z',
      'oms-checkout',
    );

    assert.equal(plan.fulfilled, true);
    assert.equal(plan.allocations.length, 2);
    assert.equal(plan.allocations[0].lotNumber, 'LOT-SOON');
    assert.equal(plan.allocations[0].qty, 5);
    assert.equal(plan.allocations[1].lotNumber, 'LOT-LATER');
    assert.equal(plan.allocations[1].qty, 3);
    assert.equal(plan.estimatedCogsMinor, 5 * 1200 + 3 * 1500);

    const shipped = allocator.commitShipment('ORD-501', 'packer-1', '2026-10-10T14:00:00Z');
    assert.equal(shipped, 8);

    const movements = storage.listMovementsForSku('PHARMA-INSULIN');
    assert.equal(movements.filter((m) => m.movementType === 'SHIPMENT').length, 2);
  });

  it('splits shipments across nearest warehouses when split policy is enabled', () => {
    storage.insertSku({
      sku: 'SKU-SERVER-PSU',
      name: 'Redundant 800W PSU',
      valuationMethod: 'FIFO',
      requiresExpiry: false,
      reorderPoint: 5,
      safetyStock: 2,
      createdAt: '2026-01-01T00:00:00Z',
    });

    valuation.receiveStock({
      warehouseId: 'wh-blr',
      sku: 'SKU-SERVER-PSU',
      lotNumber: 'BLR-A',
      qty: 4,
      unitCostMinor: 90000,
      receivedAt: '2026-09-01T10:00:00Z',
      referenceId: 'PO-201',
      actorId: 'recv-1',
    });

    valuation.receiveStock({
      warehouseId: 'wh-bom',
      sku: 'SKU-SERVER-PSU',
      lotNumber: 'BOM-A',
      qty: 6,
      unitCostMinor: 92000,
      receivedAt: '2026-09-02T10:00:00Z',
      referenceId: 'PO-202',
      actorId: 'recv-2',
    });

    // Customer near Bengaluru requesting 7 units; BLR has 4, BOM (next closest) has 6.
    const noSplitPlan = allocator.reserveOrder(
      {
        orderId: 'ORD-NOSPLIT',
        latitude: 12.95,
        longitude: 77.58,
        allowSplitWarehouse: false,
      },
      [{ sku: 'SKU-SERVER-PSU', qty: 7 }],
      '2026-10-12T10:00:00Z',
      'oms-api',
    );
    assert.equal(noSplitPlan.fulfilled, false);

    const splitPlan = allocator.reserveOrder(
      {
        orderId: 'ORD-SPLIT',
        latitude: 12.95,
        longitude: 77.58,
        allowSplitWarehouse: true,
      },
      [{ sku: 'SKU-SERVER-PSU', qty: 7 }],
      '2026-10-12T10:05:00Z',
      'oms-api',
    );

    assert.equal(splitPlan.fulfilled, true);
    assert.equal(splitPlan.splitAcrossWarehouses, true);
    assert.equal(splitPlan.allocations[0].warehouseCode, 'BLR-01');
    assert.equal(splitPlan.allocations[0].qty, 4);
    assert.equal(splitPlan.allocations[1].warehouseCode, 'BOM-01');
    assert.equal(splitPlan.allocations[1].qty, 3);
  });

  it('expires stale reservations back into available stock and reconciles cycle counts', () => {
    storage.insertSku({
      sku: 'SKU-FIBER-CABLE',
      name: 'LC-LC Fiber Patch 10m',
      valuationMethod: 'WAC',
      requiresExpiry: false,
      reorderPoint: 10,
      safetyStock: 5,
      createdAt: '2026-01-01T00:00:00Z',
    });

    const lot = valuation.receiveStock({
      warehouseId: 'wh-del',
      sku: 'SKU-FIBER-CABLE',
      lotNumber: 'DEL-LOT-1',
      qty: 20,
      unitCostMinor: 4500,
      receivedAt: '2026-10-01T08:00:00Z',
      referenceId: 'PO-300',
      actorId: 'recv-del',
    });

    allocator.reserveOrder(
      {
        orderId: 'ORD-ABANDONED',
        latitude: 28.6,
        longitude: 77.2,
        allowSplitWarehouse: false,
        reservationTtlMinutes: 15,
      },
      [{ sku: 'SKU-FIBER-CABLE', qty: 6 }],
      '2026-10-15T10:00:00Z',
      'checkout',
    );

    let lotAfterReserve = storage.getLotById(lot.id)!;
    assert.equal(lotAfterReserve.qtyAvailable, 14);
    assert.equal(lotAfterReserve.qtyReserved, 6);

    // Sweeper runs 20 minutes later -> releases the 6 reserved units
    const expiredCount = allocator.expireStaleReservations('2026-10-15T10:20:00Z', 'ttl-sweeper');
    assert.equal(expiredCount, 1);

    const lotAfterExpire = storage.getLotById(lot.id)!;
    assert.equal(lotAfterExpire.qtyAvailable, 20);
    assert.equal(lotAfterExpire.qtyReserved, 0);

    // Physical audit finds only 18 units on shelf -> records 2-unit shrinkage
    const cc = valuation.reconcileCycleCount({
      warehouseId: 'wh-del',
      sku: 'SKU-FIBER-CABLE',
      countedQty: 18,
      asOfIso: '2026-10-16T18:00:00Z',
      actorId: 'auditor-del',
      referenceId: 'CC-2026-10',
    });

    assert.equal(cc.varianceQty, -2);
    assert.equal(cc.financialImpactMinor, -9000);
    assert.equal(storage.getLotById(lot.id)!.qtyAvailable, 18);
  });

  it('rejects stale optimistic version updates on inventory lots', () => {
    storage.insertSku({
      sku: 'SKU-LOCK-TEST',
      name: 'Lock Check Item',
      valuationMethod: 'FIFO',
      requiresExpiry: false,
      reorderPoint: 1,
      safetyStock: 1,
      createdAt: '2026-01-01T00:00:00Z',
    });

    const lot = valuation.receiveStock({
      warehouseId: 'wh-blr',
      sku: 'SKU-LOCK-TEST',
      lotNumber: 'L1',
      qty: 10,
      unitCostMinor: 500,
      receivedAt: '2026-10-01T00:00:00Z',
      referenceId: 'PO-9',
      actorId: 'admin',
    });

    storage.updateLotQuantitiesOptimistic(lot.id, 1, 8, 2);
    assert.throws(
      () => storage.updateLotQuantitiesOptimistic(lot.id, 1, 5, 5),
      OptimisticLockError,
    );
  });
});

