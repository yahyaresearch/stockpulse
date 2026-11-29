import { randomUUID } from 'node:crypto';
import type { StockStorage } from './storage.ts';
import type { CycleCountResult, InventoryLotRecord, ValuationMethod } from './types.ts';

/**
 * Filters out expired lots and orders eligible lots according to the SKU's
 * configured costing/consumption rule (FIFO, FEFO, or WAC).
 */
export function sortEligibleLots(
  lots: InventoryLotRecord[],
  method: ValuationMethod,
  asOfIso: string,
): InventoryLotRecord[] {
  const nonExpired = lots.filter((lot) => {
    if (lot.qtyAvailable <= 0) {
      return false;
    }
    if (lot.expiresAt && lot.expiresAt <= asOfIso) {
      return false;
    }
    return true;
  });

  return [...nonExpired].sort((a, b) => {
    if (method === 'FEFO') {
      const expA = a.expiresAt ?? '9999-12-31T23:59:59Z';
      const expB = b.expiresAt ?? '9999-12-31T23:59:59Z';
      if (expA !== expB) {
        return expA.localeCompare(expB);
      }
    }
    return a.receivedAt.localeCompare(b.receivedAt);
  });
}

/**
 * Computes Weighted Average Cost (WAC) across all non-expired available lots
 * in minor currency units.
 */
export function computeWeightedAverageUnitCost(lots: InventoryLotRecord[], asOfIso: string): number {
  let totalQty = 0;
  let totalValueMinor = 0;

  for (const lot of lots) {
    if (lot.qtyAvailable <= 0) {
      continue;
    }
    if (lot.expiresAt && lot.expiresAt <= asOfIso) {
      continue;
    }
    totalQty += lot.qtyAvailable;
    totalValueMinor += lot.qtyAvailable * lot.unitCostMinor;
  }

  if (totalQty === 0) {
    return 0;
  }
  return Math.round(totalValueMinor / totalQty);
}

/**
 * Handles stock receiving, lot valuation calculations, and physical cycle-count
 * variance reconciliation while persisting every movement to the audit ledger.
 */
export class InventoryValuationService {
  private readonly storage: StockStorage;

  constructor(storage: StockStorage) {
    this.storage = storage;
  }

  public receiveStock(params: {
    warehouseId: string;
    sku: string;
    lotNumber: string;
    qty: number;
    unitCostMinor: number;
    receivedAt: string;
    expiresAt?: string | null;
    referenceId: string;
    actorId: string;
  }): InventoryLotRecord {
    if (!Number.isSafeInteger(params.qty) || params.qty <= 0) {
      throw new Error(`Received quantity must be a positive integer; got ${params.qty}`);
    }
    if (!Number.isSafeInteger(params.unitCostMinor) || params.unitCostMinor < 0) {
      throw new Error(`Unit cost must be non-negative integer minor units; got ${params.unitCostMinor}`);
    }

    const skuRecord = this.storage.getSku(params.sku);
    if (!skuRecord) {
      throw new Error(`Unknown SKU: ${params.sku}`);
    }
    if (skuRecord.requiresExpiry && !params.expiresAt) {
      throw new Error(`SKU ${params.sku} requires an expiration timestamp`);
    }

    const lot: InventoryLotRecord = {
      id: randomUUID(),
      warehouseId: params.warehouseId,
      sku: params.sku,
      lotNumber: params.lotNumber,
      receivedAt: params.receivedAt,
      expiresAt: params.expiresAt ?? null,
      unitCostMinor: params.unitCostMinor,
      qtyReceived: params.qty,
      qtyAvailable: params.qty,
      qtyReserved: 0,
      version: 1,
    };

    this.storage.transaction(() => {
      this.storage.insertLot(lot);
      this.storage.recordMovement({
        warehouseId: params.warehouseId,
        lotId: lot.id,
        sku: params.sku,
        movementType: 'RECEIPT',
        qtyDelta: params.qty,
        unitCostMinor: params.unitCostMinor,
        referenceId: params.referenceId,
        actorId: params.actorId,
        notes: `Received lot ${params.lotNumber}`,
        recordedAt: params.receivedAt,
      });
    });

    return lot;
  }

  /**
   * Reconciles physical warehouse shelf counts against recorded available units.
   * Gains are posted onto the most recent lot; shrinkages deduct from lots using
   * the SKU's valuation order so COGS write-offs remain consistent.
   */
  public reconcileCycleCount(params: {
    warehouseId: string;
    sku: string;
    countedQty: number;
    asOfIso: string;
    actorId: string;
    referenceId: string;
  }): CycleCountResult {
    if (!Number.isSafeInteger(params.countedQty) || params.countedQty < 0) {
      throw new Error(`Counted quantity must be a non-negative integer; got ${params.countedQty}`);
    }

    const skuRecord = this.storage.getSku(params.sku);
    if (!skuRecord) {
      throw new Error(`Unknown SKU: ${params.sku}`);
    }

    return this.storage.transaction(() => {
      const lots = this.storage.listAllLotsForSku(params.warehouseId, params.sku);
      const systemQty = lots.reduce((sum, lot) => sum + lot.qtyAvailable, 0);
      const varianceQty = params.countedQty - systemQty;

      if (varianceQty === 0) {
        return {
          warehouseId: params.warehouseId,
          sku: params.sku,
          systemQty,
          countedQty: params.countedQty,
          varianceQty: 0,
          financialImpactMinor: 0,
        };
      }

      let financialImpactMinor = 0;

      if (varianceQty > 0) {
        if (lots.length === 0) {
          throw new Error(`Cannot record positive cycle count gain for ${params.sku} with no prior lots`);
        }
        const latestLot = lots[lots.length - 1];
        this.storage.updateLotQuantitiesOptimistic(
          latestLot.id,
          latestLot.version,
          latestLot.qtyAvailable + varianceQty,
          latestLot.qtyReserved,
        );
        financialImpactMinor = varianceQty * latestLot.unitCostMinor;
        this.storage.recordMovement({
          warehouseId: params.warehouseId,
          lotId: latestLot.id,
          sku: params.sku,
          movementType: 'ADJUSTMENT_GAIN',
          qtyDelta: varianceQty,
          unitCostMinor: latestLot.unitCostMinor,
          referenceId: params.referenceId,
          actorId: params.actorId,
          notes: `Cycle count gain: system=${systemQty}, counted=${params.countedQty}`,
          recordedAt: params.asOfIso,
        });
      } else {
        let toDeduct = Math.abs(varianceQty);
        const orderedLots = sortEligibleLots(lots, skuRecord.valuationMethod, params.asOfIso);
        for (const lot of orderedLots) {
          if (toDeduct === 0) {
            break;
          }
          const take = Math.min(lot.qtyAvailable, toDeduct);
          this.storage.updateLotQuantitiesOptimistic(
            lot.id,
            lot.version,
            lot.qtyAvailable - take,
            lot.qtyReserved,
          );
          financialImpactMinor -= take * lot.unitCostMinor;
          this.storage.recordMovement({
            warehouseId: params.warehouseId,
            lotId: lot.id,
            sku: params.sku,
            movementType: 'ADJUSTMENT_LOSS',
            qtyDelta: -take,
            unitCostMinor: lot.unitCostMinor,
            referenceId: params.referenceId,
            actorId: params.actorId,
            notes: `Cycle count shrinkage on lot ${lot.lotNumber}`,
            recordedAt: params.asOfIso,
          });
          toDeduct -= take;
        }
      }

      return {
        warehouseId: params.warehouseId,
        sku: params.sku,
        systemQty,
        countedQty: params.countedQty,
        varianceQty,
        financialImpactMinor,
      };
    });
  }
}

