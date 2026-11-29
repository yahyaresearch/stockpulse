import { randomUUID } from 'node:crypto';
import type { ExtendedRepo } from '../../api/extended_repo.ts';
import type { StockStorage } from '../../storage.ts';
import type { AlertSeverity, ReorderAlertRecord, ReorderStatus } from '../../types.ts';
import { AbcXyzAnalyzer, computeEoq } from '../analytics/abc_xyz.ts';

export interface ReplenishmentScanOptions {
  warehouseId?: string;
  sku?: string;
  asOfIso?: string;
  defaultOrderingCostMinor?: number;
  defaultAnnualHoldingRate?: number;
}

export interface ReplenishmentScanResult {
  scannedAt: string;
  scannedPairs: number;
  alertsTriggered: ReorderAlertRecord[];
}

function classifySeverity(
  netPosition: number,
  reorderPoint: number,
  safetyStock: number,
): AlertSeverity {
  if (netPosition <= 0 || netPosition < Math.floor(safetyStock * 0.5)) {
    return 'CRITICAL';
  }
  if (netPosition <= safetyStock) {
    return 'HIGH';
  }
  if (netPosition <= reorderPoint) {
    return 'MEDIUM';
  }
  return 'LOW';
}

/**
 * Automated Purchase Requisition (PR) generator scanning net available stock
 * plus inbound transfer quantities minus open backorders against reorder_point + safety_stock.
 */
export class ReplenishmentEngine {
  private readonly storage: StockStorage;
  private readonly repo: ExtendedRepo;
  private readonly analyzer: AbcXyzAnalyzer;

  constructor(storage: StockStorage, repo: ExtendedRepo) {
    this.storage = storage;
    this.repo = repo;
    this.analyzer = new AbcXyzAnalyzer(repo);
  }

  public scanAndGenerateAlerts(options: ReplenishmentScanOptions = {}): ReplenishmentScanResult {
    const asOfIso = options.asOfIso ?? new Date().toISOString();
    const orderingCostMinor = options.defaultOrderingCostMinor ?? 25000;
    const holdingRate = options.defaultAnnualHoldingRate ?? 0.22;

    const warehouses = options.warehouseId
      ? this.storage.listActiveWarehouses().filter((w) => w.id === options.warehouseId)
      : this.storage.listActiveWarehouses();
    const skus = options.sku
      ? this.repo.listSkus().filter((s) => s.sku === options.sku)
      : this.repo.listSkus();

    const abcReport = this.analyzer.generateReport({}, asOfIso);
    const abcBySku = new Map(abcReport.items.map((i) => [i.sku, i]));

    const alertsTriggered: ReorderAlertRecord[] = [];
    let scannedPairs = 0;

    for (const wh of warehouses) {
      for (const sku of skus) {
        scannedPairs += 1;
        const triggerThreshold = sku.reorderPoint + sku.safetyStock;
        if (triggerThreshold <= 0) {
          continue;
        }

        const lots = this.storage.listAllLotsForSku(wh.id, sku.sku);
        const currentAvailable = lots.reduce((sum, lot) => {
          if (lot.expiresAt && lot.expiresAt <= asOfIso) {
            return sum;
          }
          return sum + lot.qtyAvailable;
        }, 0);

        const inTransitQty = this.repo.getInTransitInboundQty(wh.id, sku.sku);
        const openBackorderQty = this.repo.getOpenBackorderQty(sku.sku, wh.id);
        const netPosition = currentAvailable + inTransitQty - openBackorderQty;

        if (netPosition > triggerThreshold) {
          continue;
        }

        const latestCost = lots.length > 0 ? lots[lots.length - 1].unitCostMinor : 1000;
        const analytics = abcBySku.get(sku.sku);
        const estimatedAnnualDemand = Math.max(
          (analytics?.meanPeriodDemand ?? 0) * 12,
          triggerThreshold * 4,
        );
        const eoqQty =
          analytics && analytics.recommendedEoq > 0
            ? analytics.recommendedEoq
            : computeEoq({
                annualDemandUnits: estimatedAnnualDemand,
                orderingCostMinor,
                unitCostMinor: latestCost,
                annualHoldingRate: holdingRate,
              });

        const deficitToCover = Math.max(1, triggerThreshold + sku.safetyStock - netPosition);
        const recommendedQty = Math.max(eoqQty, deficitToCover);
        const severity = classifySeverity(netPosition, sku.reorderPoint, sku.safetyStock);
        const id = randomUUID();
        const reqNum = `PR-${wh.code}-${sku.sku.slice(0, 8)}-${id.slice(0, 4).toUpperCase()}`;

        const alert = this.repo.upsertReorderAlert({
          id,
          requisitionNumber: reqNum,
          warehouseId: wh.id,
          sku: sku.sku,
          currentAvailable,
          inTransitQty,
          openBackorderQty,
          reorderPoint: sku.reorderPoint,
          safetyStock: sku.safetyStock,
          recommendedQty,
          eoqQty,
          estimatedCostMinor: recommendedQty * latestCost,
          severity,
          status: 'OPEN',
          createdAt: asOfIso,
          updatedAt: asOfIso,
        });

        alertsTriggered.push(alert);
      }
    }

    return {
      scannedAt: asOfIso,
      scannedPairs,
      alertsTriggered,
    };
  }

  public updateRequisitionStatus(
    alertId: string,
    status: ReorderStatus,
    updatedAt: string = new Date().toISOString(),
  ): boolean {
    return this.repo.updateReorderAlertStatus(alertId, status, updatedAt);
  }
}
