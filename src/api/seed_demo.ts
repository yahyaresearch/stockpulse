import { randomUUID } from 'node:crypto';
import type { OrderAllocator } from '../allocator.ts';
import type { BackorderEngine } from '../modules/backorders/backorder_engine.ts';
import type { ReplenishmentEngine } from '../modules/reorders/replenishment.ts';
import type { TransferService } from '../modules/transfers/transfer_service.ts';
import type { WavePlanner } from '../modules/waves/wave_planner.ts';
import type { StockStorage } from '../storage.ts';
import type { InventoryValuationService } from '../valuation.ts';
import type { ExtendedRepo } from './extended_repo.ts';

export interface DemoServices {
  storage: StockStorage;
  repo: ExtendedRepo;
  valuation: InventoryValuationService;
  allocator: OrderAllocator;
  transfers: TransferService;
  waves: WavePlanner;
  backorders: BackorderEngine;
  replenishment: ReplenishmentEngine;
}

/**
 * Populates a realistic multi-hub synthetic dataset on fresh databases
 * so the Ops UI and API analytics work immediately out of the box.
 */
export function seedDemoCatalog(services: DemoServices): boolean {
  const { storage, repo, valuation, allocator, transfers, waves, backorders, replenishment } = services;
  if (repo.listAllWarehouses().length > 0) {
    return false;
  }

  const warehouses = [
    {
      id: 'wh-blr',
      code: 'BLR-01',
      name: 'Bengaluru South Fulfillment Hub',
      regionCode: 'KA',
      latitude: 12.9716,
      longitude: 77.5946,
      priorityRank: 1,
      isActive: true,
      createdAt: '2026-01-01T00:00:00Z',
    },
    {
      id: 'wh-bom',
      code: 'BOM-01',
      name: 'Mumbai Bhiwandi West Hub',
      regionCode: 'MH',
      latitude: 19.076,
      longitude: 72.8777,
      priorityRank: 2,
      isActive: true,
      createdAt: '2026-01-01T00:00:00Z',
    },
    {
      id: 'wh-del',
      code: 'DEL-01',
      name: 'Delhi NCR Manesar Hub',
      regionCode: 'DL',
      latitude: 28.7041,
      longitude: 77.1025,
      priorityRank: 3,
      isActive: true,
      createdAt: '2026-01-01T00:00:00Z',
    },
    {
      id: 'wh-maa',
      code: 'MAA-01',
      name: 'Chennai Sriperumbudur Hub',
      regionCode: 'TN',
      latitude: 13.0827,
      longitude: 80.2707,
      priorityRank: 4,
      isActive: true,
      createdAt: '2026-01-01T00:00:00Z',
    },
  ];
  for (const wh of warehouses) {
    storage.insertWarehouse(wh);
  }

  const skus = [
    {
      sku: 'SKU-SERVER-PSU',
      name: 'Redundant 800W Titanium PSU',
      valuationMethod: 'FIFO' as const,
      requiresExpiry: false,
      reorderPoint: 15,
      safetyStock: 6,
      createdAt: '2026-01-02T00:00:00Z',
    },
    {
      sku: 'SKU-NVME-4TB',
      name: 'Enterprise Gen5 NVMe 4TB',
      valuationMethod: 'FIFO' as const,
      requiresExpiry: false,
      reorderPoint: 20,
      safetyStock: 10,
      createdAt: '2026-01-02T00:00:00Z',
    },
    {
      sku: 'PHARMA-INSULIN',
      name: 'Cold-Chain Insulin Vial 10ml',
      valuationMethod: 'FEFO' as const,
      requiresExpiry: true,
      reorderPoint: 30,
      safetyStock: 15,
      createdAt: '2026-01-02T00:00:00Z',
    },
    {
      sku: 'PHARMA-BIOLOGIC',
      name: 'Monoclonal Bio-Cartridge 5ml',
      valuationMethod: 'FEFO' as const,
      requiresExpiry: true,
      reorderPoint: 12,
      safetyStock: 6,
      createdAt: '2026-01-02T00:00:00Z',
    },
    {
      sku: 'SKU-FIBER-10M',
      name: 'LC-LC OM4 Fiber Patch 10m',
      valuationMethod: 'WAC' as const,
      requiresExpiry: false,
      reorderPoint: 40,
      safetyStock: 15,
      createdAt: '2026-01-02T00:00:00Z',
    },
    {
      sku: 'SKU-PLC-SENSOR',
      name: 'Industrial Laser Barcode Node',
      valuationMethod: 'FIFO' as const,
      requiresExpiry: false,
      reorderPoint: 10,
      safetyStock: 5,
      createdAt: '2026-01-02T00:00:00Z',
    },
    {
      sku: 'SKU-THERMAL-LBL',
      name: '4x6 Cryo Thermal Label Roll',
      valuationMethod: 'WAC' as const,
      requiresExpiry: false,
      reorderPoint: 50,
      safetyStock: 20,
      createdAt: '2026-01-02T00:00:00Z',
    },
    {
      sku: 'SKU-COLD-PACK',
      name: 'Phase-Change Gel Pack 2-8C',
      valuationMethod: 'FEFO' as const,
      requiresExpiry: true,
      reorderPoint: 60,
      safetyStock: 25,
      createdAt: '2026-01-02T00:00:00Z',
    },
  ];
  for (const s of skus) {
    storage.insertSku(s);
  }

  const binMap: [string, string][] = [
    ['SKU-SERVER-PSU', 'A01-R01-S02'],
    ['SKU-NVME-4TB', 'A01-R04-S01'],
    ['PHARMA-INSULIN', 'A02-R01-S03'],
    ['PHARMA-BIOLOGIC', 'A02-R05-S02'],
    ['SKU-FIBER-10M', 'A03-R02-S01'],
    ['SKU-PLC-SENSOR', 'A03-R06-S04'],
    ['SKU-THERMAL-LBL', 'A04-R02-S02'],
    ['SKU-COLD-PACK', 'A04-R05-S01'],
  ];
  for (const wh of warehouses) {
    for (const [sku, binCode] of binMap) {
      waves.assignBinLocation({
        warehouseId: wh.id,
        sku,
        binCode,
        updatedAt: '2026-01-05T00:00:00Z',
      });
    }
  }

  const lotSeeds: Array<Parameters<InventoryValuationService['receiveStock']>[0]> = [
    { warehouseId: 'wh-blr', sku: 'SKU-SERVER-PSU', lotNumber: 'BLR-PSU-01', qty: 24, unitCostMinor: 89000, receivedAt: '2026-08-01T09:00:00Z', referenceId: 'PO-8001', actorId: 'seed' },
    { warehouseId: 'wh-blr', sku: 'SKU-SERVER-PSU', lotNumber: 'BLR-PSU-02', qty: 18, unitCostMinor: 92500, receivedAt: '2026-09-10T09:00:00Z', referenceId: 'PO-8045', actorId: 'seed' },
    { warehouseId: 'wh-bom', sku: 'SKU-SERVER-PSU', lotNumber: 'BOM-PSU-01', qty: 10, unitCostMinor: 91000, receivedAt: '2026-09-12T09:00:00Z', referenceId: 'PO-8051', actorId: 'seed' },
    { warehouseId: 'wh-blr', sku: 'SKU-NVME-4TB', lotNumber: 'BLR-NVME-01', qty: 32, unitCostMinor: 42000, receivedAt: '2026-09-01T10:00:00Z', referenceId: 'PO-8010', actorId: 'seed' },
    { warehouseId: 'wh-del', sku: 'SKU-NVME-4TB', lotNumber: 'DEL-NVME-01', qty: 14, unitCostMinor: 43500, receivedAt: '2026-10-01T10:00:00Z', referenceId: 'PO-8100', actorId: 'seed' },
    { warehouseId: 'wh-blr', sku: 'PHARMA-INSULIN', lotNumber: 'INS-EXP-SOON', qty: 18, unitCostMinor: 1450, receivedAt: '2026-07-15T08:00:00Z', expiresAt: '2027-01-15T00:00:00Z', referenceId: 'PO-7901', actorId: 'seed' },
    { warehouseId: 'wh-blr', sku: 'PHARMA-INSULIN', lotNumber: 'INS-EXP-LATE', qty: 40, unitCostMinor: 1520, receivedAt: '2026-08-20T08:00:00Z', expiresAt: '2027-08-20T00:00:00Z', referenceId: 'PO-7990', actorId: 'seed' },
    { warehouseId: 'wh-maa', sku: 'PHARMA-INSULIN', lotNumber: 'MAA-INS-01', qty: 12, unitCostMinor: 1490, receivedAt: '2026-09-05T08:00:00Z', expiresAt: '2027-06-01T00:00:00Z', referenceId: 'PO-8022', actorId: 'seed' },
    { warehouseId: 'wh-bom', sku: 'PHARMA-BIOLOGIC', lotNumber: 'BOM-BIO-01', qty: 16, unitCostMinor: 12500, receivedAt: '2026-09-18T08:00:00Z', expiresAt: '2027-04-01T00:00:00Z', referenceId: 'PO-8066', actorId: 'seed' },
    { warehouseId: 'wh-blr', sku: 'SKU-FIBER-10M', lotNumber: 'BLR-FIB-01', qty: 65, unitCostMinor: 1800, receivedAt: '2026-08-10T11:00:00Z', referenceId: 'PO-7950', actorId: 'seed' },
    { warehouseId: 'wh-blr', sku: 'SKU-FIBER-10M', lotNumber: 'BLR-FIB-02', qty: 45, unitCostMinor: 2100, receivedAt: '2026-10-05T11:00:00Z', referenceId: 'PO-8112', actorId: 'seed' },
    { warehouseId: 'wh-del', sku: 'SKU-FIBER-10M', lotNumber: 'DEL-FIB-01', qty: 22, unitCostMinor: 1950, receivedAt: '2026-10-10T11:00:00Z', referenceId: 'PO-8120', actorId: 'seed' },
    { warehouseId: 'wh-blr', sku: 'SKU-PLC-SENSOR', lotNumber: 'BLR-PLC-01', qty: 15, unitCostMinor: 16800, receivedAt: '2026-09-22T09:30:00Z', referenceId: 'PO-8080', actorId: 'seed' },
    { warehouseId: 'wh-blr', sku: 'SKU-THERMAL-LBL', lotNumber: 'BLR-LBL-01', qty: 120, unitCostMinor: 420, receivedAt: '2026-09-01T07:00:00Z', referenceId: 'PO-8005', actorId: 'seed' },
    { warehouseId: 'wh-maa', sku: 'SKU-THERMAL-LBL', lotNumber: 'MAA-LBL-01', qty: 35, unitCostMinor: 440, receivedAt: '2026-10-02T07:00:00Z', referenceId: 'PO-8102', actorId: 'seed' },
    { warehouseId: 'wh-blr', sku: 'SKU-COLD-PACK', lotNumber: 'BLR-GEL-01', qty: 90, unitCostMinor: 650, receivedAt: '2026-09-25T12:00:00Z', expiresAt: '2028-01-01T00:00:00Z', referenceId: 'PO-8091', actorId: 'seed' },
  ];
  for (const lot of lotSeeds) {
    valuation.receiveStock(lot);
  }

  // Historical shipment ledger entries across 4 months for ABC/XYZ analytics
  const historicalShipments: Array<[string, string, number, number, string]> = [
    ['wh-blr', 'SKU-SERVER-PSU', 14, 89000, '2026-08-15T14:00:00Z'],
    ['wh-blr', 'SKU-SERVER-PSU', 16, 89000, '2026-09-18T14:00:00Z'],
    ['wh-blr', 'SKU-SERVER-PSU', 15, 92500, '2026-10-20T14:00:00Z'],
    ['wh-blr', 'SKU-SERVER-PSU', 17, 92500, '2026-11-12T14:00:00Z'],
    ['wh-blr', 'SKU-NVME-4TB', 12, 42000, '2026-08-19T14:00:00Z'],
    ['wh-blr', 'SKU-NVME-4TB', 28, 42000, '2026-09-22T14:00:00Z'],
    ['wh-del', 'SKU-NVME-4TB', 9, 43500, '2026-10-25T14:00:00Z'],
    ['wh-blr', 'SKU-NVME-4TB', 31, 42000, '2026-11-14T14:00:00Z'],
    ['wh-bom', 'PHARMA-BIOLOGIC', 2, 12500, '2026-08-21T10:00:00Z'],
    ['wh-bom', 'PHARMA-BIOLOGIC', 14, 12500, '2026-10-08T10:00:00Z'],
    ['wh-bom', 'PHARMA-BIOLOGIC', 1, 12500, '2026-11-10T10:00:00Z'],
    ['wh-blr', 'PHARMA-INSULIN', 22, 1450, '2026-08-10T11:00:00Z'],
    ['wh-blr', 'PHARMA-INSULIN', 24, 1450, '2026-09-11T11:00:00Z'],
    ['wh-blr', 'PHARMA-INSULIN', 20, 1520, '2026-10-12T11:00:00Z'],
    ['wh-blr', 'PHARMA-INSULIN', 23, 1520, '2026-11-15T11:00:00Z'],
    ['wh-blr', 'SKU-FIBER-10M', 35, 1920, '2026-08-09T15:00:00Z'],
    ['wh-blr', 'SKU-FIBER-10M', 38, 1920, '2026-09-14T15:00:00Z'],
    ['wh-blr', 'SKU-FIBER-10M', 36, 1950, '2026-10-17T15:00:00Z'],
    ['wh-blr', 'SKU-FIBER-10M', 39, 1950, '2026-11-18T15:00:00Z'],
    ['wh-blr', 'SKU-PLC-SENSOR', 3, 16800, '2026-08-24T13:00:00Z'],
    ['wh-blr', 'SKU-PLC-SENSOR', 7, 16800, '2026-09-26T13:00:00Z'],
    ['wh-blr', 'SKU-PLC-SENSOR', 2, 16800, '2026-10-28T13:00:00Z'],
    ['wh-blr', 'SKU-PLC-SENSOR', 9, 16800, '2026-11-19T13:00:00Z'],
    ['wh-blr', 'SKU-THERMAL-LBL', 50, 420, '2026-08-05T09:00:00Z'],
    ['wh-blr', 'SKU-THERMAL-LBL', 52, 420, '2026-09-05T09:00:00Z'],
    ['wh-blr', 'SKU-THERMAL-LBL', 48, 420, '2026-10-05T09:00:00Z'],
    ['wh-blr', 'SKU-THERMAL-LBL', 51, 420, '2026-11-05T09:00:00Z'],
    ['wh-blr', 'SKU-COLD-PACK', 15, 650, '2026-08-29T16:00:00Z'],
    ['wh-blr', 'SKU-COLD-PACK', 45, 650, '2026-10-01T16:00:00Z'],
    ['wh-blr', 'SKU-COLD-PACK', 8, 650, '2026-11-09T16:00:00Z'],
  ];
  for (const [whId, sku, qty, cost, recordedAt] of historicalShipments) {
    storage.recordMovement({
      warehouseId: whId,
      lotId: null,
      sku,
      movementType: 'SHIPMENT',
      qtyDelta: -qty,
      unitCostMinor: cost,
      referenceId: `HIST-${randomUUID().slice(0, 6).toUpperCase()}`,
      actorId: 'seed-history',
      notes: 'Historical outbound demand',
      recordedAt,
    });
  }

  // Active reservations ready for wave picking in BLR-01
  allocator.reserveOrder(
    { orderId: 'ORD-BLR-901', latitude: 12.98, longitude: 77.6, allowSplitWarehouse: false, reservationTtlMinutes: 1440 },
    [
      { sku: 'SKU-THERMAL-LBL', qty: 10 },
      { sku: 'PHARMA-INSULIN', qty: 4 },
      { sku: 'SKU-SERVER-PSU', qty: 2 },
    ],
    '2026-11-29T06:00:00Z',
    'seed-oms',
  );

  // Sample in-transit inter-warehouse transfer BLR -> DEL
  const tx = transfers.createTransfer({
    transferNumber: 'TX-20261129-BLRDEL',
    sourceWarehouseId: 'wh-blr',
    destWarehouseId: 'wh-del',
    priority: 'HIGH',
    carrierCode: 'BLUEDART-AIR',
    trackingRef: 'BD-9981204',
    notes: 'Rebalancing Delhi NCR hub stock',
    createdBy: 'ops-lead',
    createdAt: '2026-11-28T08:00:00Z',
    lines: [
      { sku: 'SKU-SERVER-PSU', qty: 4 },
      { sku: 'SKU-FIBER-10M', qty: 10 },
    ],
  });
  transfers.dispatchTransfer(tx.transfer.id, 'dispatch-blr', '2026-11-28T10:30:00Z');

  // Open VIP backorder for BOM-01
  backorders.enqueueBackorder({
    orderId: 'ORD-VIP-404',
    sku: 'SKU-PLC-SENSOR',
    qtyRequested: 5,
    preferredWarehouseId: 'wh-bom',
    customerTier: 'VIP',
    notes: 'Awaiting inbound vendor shipment for Mumbai hub',
    createdAt: '2026-11-28T16:00:00Z',
  });

  replenishment.scanAndGenerateAlerts({ asOfIso: '2026-11-29T06:30:00Z' });
  return true;
}
