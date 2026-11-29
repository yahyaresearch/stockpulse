import assert from 'node:assert/strict';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, it } from 'node:test';
import { OrderAllocator } from '../src/allocator.ts';
import { ExtendedRepo } from '../src/api/extended_repo.ts';
import { SweeperCoordinator } from '../src/jobs/ttl_sweeper.ts';
import {
  AbcXyzAnalyzer,
  analyzeAbcXyzFromSeries,
  computeDynamicSafetyStock,
  computeEoq,
} from '../src/modules/analytics/abc_xyz.ts';
import { BackorderEngine } from '../src/modules/backorders/backorder_engine.ts';
import { ReplenishmentEngine } from '../src/modules/reorders/replenishment.ts';
import { TransferService } from '../src/modules/transfers/transfer_service.ts';
import { WavePlanner, parseBinCode, sortPickTasksByPath } from '../src/modules/waves/wave_planner.ts';
import { StockStorage } from '../src/storage.ts';
import { InventoryValuationService } from '../src/valuation.ts';

const MIGRATION_001 = join(import.meta.dirname, '..', 'migrations', '001_init.sql');
const MIGRATION_002 = join(import.meta.dirname, '..', 'migrations', '002_transfers_waves.sql');

describe('stockpulse feature modules: ABC/XYZ, transfers, waves, backorders, replenishment & sweeper', () => {
  let storage: StockStorage;
  let repo: ExtendedRepo;
  let valuation: InventoryValuationService;
  let allocator: OrderAllocator;
  let transfers: TransferService;
  let waves: WavePlanner;
  let backorders: BackorderEngine;
  let replenishment: ReplenishmentEngine;
  let sweeper: SweeperCoordinator;

  beforeEach(() => {
    storage = new StockStorage(':memory:');
    storage.runMigration(MIGRATION_001);
    storage.runMigration(MIGRATION_002);
    repo = new ExtendedRepo(storage);
    valuation = new InventoryValuationService(storage);
    allocator = new OrderAllocator(storage);
    transfers = new TransferService(storage, repo);
    waves = new WavePlanner(storage, repo);
    backorders = new BackorderEngine(storage, repo);
    replenishment = new ReplenishmentEngine(storage, repo);
    sweeper = new SweeperCoordinator({
      storage,
      repo,
      allocator,
      transferService: transfers,
      backorderEngine: backorders,
      replenishment,
    });

    storage.insertWarehouse({
      id: 'wh-blr',
      code: 'BLR-01',
      name: 'Bengaluru Hub',
      regionCode: 'KA',
      latitude: 12.9716,
      longitude: 77.5946,
      priorityRank: 1,
      isActive: true,
      createdAt: '2026-01-01T00:00:00Z',
    });
    storage.insertWarehouse({
      id: 'wh-del',
      code: 'DEL-01',
      name: 'Delhi Hub',
      regionCode: 'DL',
      latitude: 28.7041,
      longitude: 77.1025,
      priorityRank: 2,
      isActive: true,
      createdAt: '2026-01-01T00:00:00Z',
    });
  });

  afterEach(() => {
    sweeper.stop();
    storage.close();
  });

  it('classifies ABC/XYZ matrix cells and computes dynamic safety stock and EOQ', () => {
    const report = analyzeAbcXyzFromSeries([
      { sku: 'SKU-HIGH-STEADY', name: 'Steady High', unitCostMinor: 50000, periodDemands: [100, 102, 98, 100] },
      { sku: 'SKU-MED-VAR', name: 'Mid Variable', unitCostMinor: 10000, periodDemands: [10, 45, 15, 50] },
      { sku: 'SKU-LOW-ERRATIC', name: 'Low Erratic', unitCostMinor: 500, periodDemands: [0, 0, 20, 0] },
    ]);

    assert.equal(report.items.length, 3);
    assert.equal(report.items[0].sku, 'SKU-HIGH-STEADY');
    assert.equal(report.items[0].abcClass, 'A');
    assert.equal(report.items[0].xyzClass, 'X');
    assert.equal(report.items[0].matrixCell, 'AX');
    assert.equal(report.items[1].xyzClass, 'Y');
    assert.equal(report.items[2].abcClass, 'C');
    assert.equal(report.items[2].xyzClass, 'Z');

    const ss = computeDynamicSafetyStock({
      serviceLevelZ: 2.33,
      meanDailyDemand: 10,
      stdDevDailyDemand: 2,
      leadTimeDays: 9,
      leadTimeStdDevDays: 1,
    });
    assert.ok(ss > 20);

    const eoq = computeEoq({
      annualDemandUnits: 1200,
      orderingCostMinor: 25000,
      unitCostMinor: 10000,
      annualHoldingRate: 0.25,
    });
    assert.equal(eoq, 155);
  });

  it('executes inter-warehouse transfer state machine preserving cost layers across partial receipts', () => {
    storage.insertSku({
      sku: 'PHARMA-FEFO',
      name: 'Cold Vial',
      valuationMethod: 'FEFO',
      requiresExpiry: true,
      reorderPoint: 10,
      safetyStock: 5,
      createdAt: '2026-01-01T00:00:00Z',
    });

    const lotSoon = valuation.receiveStock({
      warehouseId: 'wh-blr',
      sku: 'PHARMA-FEFO',
      lotNumber: 'LOT-A',
      qty: 6,
      unitCostMinor: 1100,
      receivedAt: '2026-09-01T08:00:00Z',
      expiresAt: '2027-01-01T00:00:00Z',
      referenceId: 'PO-1',
      actorId: 'recv',
    });
    const lotLater = valuation.receiveStock({
      warehouseId: 'wh-blr',
      sku: 'PHARMA-FEFO',
      lotNumber: 'LOT-B',
      qty: 10,
      unitCostMinor: 1400,
      receivedAt: '2026-09-02T08:00:00Z',
      expiresAt: '2027-09-01T00:00:00Z',
      referenceId: 'PO-2',
      actorId: 'recv',
    });

    const draft = transfers.createTransfer({
      transferNumber: 'TX-TEST-01',
      sourceWarehouseId: 'wh-blr',
      destWarehouseId: 'wh-del',
      createdBy: 'planner',
      lines: [{ sku: 'PHARMA-FEFO', qty: 9 }],
    });
    assert.equal(draft.transfer.status, 'DRAFT');

    const dispatched = transfers.dispatchTransfer(draft.transfer.id, 'dispatcher', '2026-10-01T10:00:00Z');
    assert.equal(dispatched.transfer.status, 'IN_TRANSIT');
    assert.equal(dispatched.lines.length, 2);
    assert.equal(dispatched.lines[0].unitCostMinor, 1100);
    assert.equal(dispatched.lines[0].qtyDispatched, 6);
    assert.equal(dispatched.lines[1].unitCostMinor, 1400);
    assert.equal(dispatched.lines[1].qtyDispatched, 3);
    assert.equal(storage.getLotById(lotSoon.id)!.qtyAvailable, 0);
    assert.equal(storage.getLotById(lotLater.id)!.qtyAvailable, 7);

    // Partial receive 6 units first
    const partial = transfers.receiveTransfer(
      draft.transfer.id,
      [{ sku: 'PHARMA-FEFO', qtyReceived: 6 }],
      'del-recv',
      '2026-10-02T09:00:00Z',
    );
    assert.equal(partial.transfer.status, 'PARTIAL_RECEIVED');

    // Receive remaining 3 units
    const completed = transfers.receiveTransfer(
      draft.transfer.id,
      [{ sku: 'PHARMA-FEFO', qtyReceived: 3 }],
      'del-recv',
      '2026-10-02T15:00:00Z',
    );
    assert.equal(completed.transfer.status, 'COMPLETED');

    const destLots = storage.listAllLotsForSku('wh-del', 'PHARMA-FEFO');
    assert.equal(destLots.length, 2);
    assert.equal(destLots[0].unitCostMinor, 1100);
    assert.equal(destLots[0].expiresAt, '2027-01-01T00:00:00Z');
    assert.equal(destLots[1].unitCostMinor, 1400);
    assert.equal(destLots[1].expiresAt, '2027-09-01T00:00:00Z');

    assert.throws(() => transfers.cancelTransfer(draft.transfer.id, 'planner'), /Only DRAFT/);
  });

  it('generates pick waves sorted by snake-path bin coordinates and tracks picking', () => {
    storage.insertSku({
      sku: 'SKU-A',
      name: 'Item A',
      valuationMethod: 'FIFO',
      requiresExpiry: false,
      reorderPoint: 5,
      safetyStock: 2,
      createdAt: '2026-01-01T00:00:00Z',
    });
    storage.insertSku({
      sku: 'SKU-B',
      name: 'Item B',
      valuationMethod: 'FIFO',
      requiresExpiry: false,
      reorderPoint: 5,
      safetyStock: 2,
      createdAt: '2026-01-01T00:00:00Z',
    });
    storage.insertSku({
      sku: 'SKU-C',
      name: 'Item C',
      valuationMethod: 'FIFO',
      requiresExpiry: false,
      reorderPoint: 5,
      safetyStock: 2,
      createdAt: '2026-01-01T00:00:00Z',
    });

    // Aisle A01 ascending, Aisle A02 (odd index) descending rack order under SNAKE_PATH
    waves.assignBinLocation({ warehouseId: 'wh-blr', sku: 'SKU-A', binCode: 'A01-R03-S01' });
    waves.assignBinLocation({ warehouseId: 'wh-blr', sku: 'SKU-B', binCode: 'A02-R01-S01' });
    waves.assignBinLocation({ warehouseId: 'wh-blr', sku: 'SKU-C', binCode: 'A02-R05-S02' });

    const parsed = parseBinCode('A02-R05-S02');
    assert.deepEqual(parsed, { binCode: 'A02-R05-S02', aisle: 'A02', rack: 5, shelf: 2 });

    const snake = sortPickTasksByPath(
      [
        { aisle: 'A02', rack: 1, shelf: 1, sku: 'SKU-B', orderId: 'O1' },
        { aisle: 'A01', rack: 3, shelf: 1, sku: 'SKU-A', orderId: 'O1' },
        { aisle: 'A02', rack: 5, shelf: 2, sku: 'SKU-C', orderId: 'O1' },
      ],
      'SNAKE_PATH',
    );
    assert.deepEqual(
      snake.map((t) => `${t.aisle}-${t.rack}`),
      ['A01-3', 'A02-5', 'A02-1'],
    );

    for (const sku of ['SKU-A', 'SKU-B', 'SKU-C']) {
      valuation.receiveStock({
        warehouseId: 'wh-blr',
        sku,
        lotNumber: `L-${sku}`,
        qty: 10,
        unitCostMinor: 1000,
        receivedAt: '2026-09-01T00:00:00Z',
        referenceId: 'PO-W',
        actorId: 'recv',
      });
    }

    allocator.reserveOrder(
      { orderId: 'ORD-W1', latitude: 12.97, longitude: 77.59, allowSplitWarehouse: false },
      [
        { sku: 'SKU-B', qty: 2 },
        { sku: 'SKU-C', qty: 2 },
        { sku: 'SKU-A', qty: 2 },
      ],
      '2026-10-05T10:00:00Z',
      'oms',
    );

    const waveRes = waves.generatePickWave({
      warehouseId: 'wh-blr',
      strategy: 'SNAKE_PATH',
      asOfIso: '2026-10-05T10:05:00Z',
    });
    assert.equal(waveRes.tasks.length, 3);
    assert.deepEqual(
      waveRes.tasks.map((t) => t.binCode),
      ['A01-R03-S01', 'A02-R05-S02', 'A02-R01-S01'],
    );

    waves.startWave(waveRes.wave.id, 'picker-9', '2026-10-05T10:10:00Z');
    for (const task of waveRes.tasks) {
      waves.recordPickTask({
        waveIdOrNumber: waveRes.wave.id,
        taskId: task.id,
        qtyPicked: task.qtyToPick,
        actorId: 'picker-9',
        pickedAtIso: '2026-10-05T10:15:00Z',
      });
    }
    const done = waves.getWaveWithTasks(waveRes.wave.id)!;
    assert.equal(done.wave.status, 'COMPLETED');
    assert.equal(done.wave.completedTasks, 3);
  });

  it('prioritizes VIP backorders over FIFO, auto-releases on arrival, and coordinates sweeper/PRs', () => {
    storage.insertSku({
      sku: 'SKU-HOT',
      name: 'Hot GPU',
      valuationMethod: 'FIFO',
      requiresExpiry: false,
      reorderPoint: 10,
      safetyStock: 5,
      createdAt: '2026-01-01T00:00:00Z',
    });

    backorders.enqueueBackorder({
      orderId: 'ORD-STD',
      sku: 'SKU-HOT',
      qtyRequested: 4,
      preferredWarehouseId: 'wh-blr',
      customerTier: 'STANDARD',
      createdAt: '2026-10-01T08:00:00Z',
    });
    backorders.enqueueBackorder({
      orderId: 'ORD-VIP',
      sku: 'SKU-HOT',
      qtyRequested: 4,
      preferredWarehouseId: 'wh-blr',
      customerTier: 'VIP',
      createdAt: '2026-10-01T12:00:00Z',
    });

    const fifoQueue = backorders.listQueue({ mode: 'FIFO', asOfIso: '2026-10-01T13:00:00Z' });
    assert.equal(fifoQueue[0].orderId, 'ORD-STD');

    const vipQueue = backorders.listQueue({ mode: 'VIP_WEIGHTED', asOfIso: '2026-10-01T13:00:00Z' });
    assert.equal(vipQueue[0].orderId, 'ORD-VIP');

    // Receive 5 units -> VIP gets 4, STD gets 1 (PARTIAL)
    valuation.receiveStock({
      warehouseId: 'wh-blr',
      sku: 'SKU-HOT',
      lotNumber: 'HOT-1',
      qty: 5,
      unitCostMinor: 50000,
      receivedAt: '2026-10-02T09:00:00Z',
      referenceId: 'PO-HOT',
      actorId: 'recv',
    });
    const released = backorders.releaseForStockArrival({
      warehouseId: 'wh-blr',
      sku: 'SKU-HOT',
      asOfIso: '2026-10-02T09:01:00Z',
      actorId: 'auto-release',
      priorityMode: 'VIP_WEIGHTED',
    });
    assert.equal(released.length, 2);
    assert.equal(released[0].orderId, 'ORD-VIP');
    assert.equal(released[0].newStatus, 'RELEASED');
    assert.equal(released[1].orderId, 'ORD-STD');
    assert.equal(released[1].releasedQty, 1);
    assert.equal(released[1].newStatus, 'PARTIAL');

    // Replenishment detects 0 available + open backorder -> CRITICAL PR
    const scan = replenishment.scanAndGenerateAlerts({ warehouseId: 'wh-blr', asOfIso: '2026-10-02T09:05:00Z' });
    assert.equal(scan.alertsTriggered.length, 1);
    assert.equal(scan.alertsTriggered[0].severity, 'CRITICAL');

    // TTL sweeper releases expired reservation from VIP after 65 mins and logs audit run
    const report = sweeper.runPass('2026-10-02T10:15:00Z', 'sweeper-test');
    assert.equal(report.run.expiredReservations, 2);
    assert.equal(report.run.releasedUnits, 5);
    assert.ok(repo.listSweeperRuns(5).length >= 1);

    const analyzer = new AbcXyzAnalyzer(repo);
    assert.equal(analyzer.generateReport({}, '2026-10-02T10:20:00Z').items.length, 1);
  });
});
