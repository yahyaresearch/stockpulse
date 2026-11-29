import { randomUUID } from 'node:crypto';
import type { ExtendedRepo } from '../../api/extended_repo.ts';
import type { StockStorage } from '../../storage.ts';
import type { BackorderRecord, CustomerTier, LotSliceAllocation } from '../../types.ts';
import { computeWeightedAverageUnitCost, sortEligibleLots } from '../../valuation.ts';

export type BackorderPriorityMode = 'VIP_WEIGHTED' | 'FIFO';

export interface EnqueueBackorderInput {
  orderId: string;
  sku: string;
  qtyRequested: number;
  preferredWarehouseId?: string | null;
  customerTier?: CustomerTier;
  notes?: string;
  createdAt?: string;
}

export interface BackorderReleaseResult {
  backorderId: string;
  orderId: string;
  sku: string;
  customerTier: CustomerTier;
  releasedQty: number;
  remainingShortQty: number;
  newStatus: BackorderRecord['status'];
  allocations: LotSliceAllocation[];
}

const TIER_BASE_WEIGHT: Record<CustomerTier, number> = {
  VIP: 100_000,
  PRIORITY: 25_000,
  STANDARD: 5_000,
};

/**
 * Calculates a deterministic priority score for queue sorting.
 * VIP_WEIGHTED balances customer SLA tier with wait-time aging;
 * FIFO orders strictly by earliest timestamp.
 */
export function computeBackorderPriorityScore(
  tier: CustomerTier,
  createdAtIso: string,
  asOfIso: string,
  mode: BackorderPriorityMode = 'VIP_WEIGHTED',
): number {
  const createdMs = Date.parse(createdAtIso);
  if (mode === 'FIFO') {
    return 10_000_000_000 - Math.floor(createdMs / 1000);
  }
  const ageHours = Math.max(0, (Date.parse(asOfIso) - createdMs) / 3_600_000);
  return TIER_BASE_WEIGHT[tier] + ageHours * 25;
}

/**
 * Manages out-of-stock backorder queues with FIFO vs VIP tier priority
 * and automatic reservation release when PO or transfer stock arrives.
 */
export class BackorderEngine {
  private readonly storage: StockStorage;
  private readonly repo: ExtendedRepo;

  constructor(storage: StockStorage, repo: ExtendedRepo) {
    this.storage = storage;
    this.repo = repo;
  }

  public enqueueBackorder(input: EnqueueBackorderInput): BackorderRecord {
    if (!Number.isSafeInteger(input.qtyRequested) || input.qtyRequested <= 0) {
      throw new Error(`Backorder quantity must be a positive integer; got ${input.qtyRequested}`);
    }
    if (!this.storage.getSku(input.sku)) {
      throw new Error(`Unknown SKU: ${input.sku}`);
    }
    const now = input.createdAt ?? new Date().toISOString();
    const tier: CustomerTier = input.customerTier ?? 'STANDARD';
    const record: BackorderRecord = {
      id: randomUUID(),
      orderId: input.orderId,
      sku: input.sku,
      preferredWarehouseId: input.preferredWarehouseId ?? null,
      qtyRequested: input.qtyRequested,
      qtyFulfilled: 0,
      customerTier: tier,
      priorityScore: computeBackorderPriorityScore(tier, now, now, 'VIP_WEIGHTED'),
      status: 'OPEN',
      notes: input.notes ?? null,
      createdAt: now,
      updatedAt: now,
      releasedAt: null,
    };
    this.repo.insertBackorder(record);
    return record;
  }

  public listQueue(params?: {
    sku?: string;
    mode?: BackorderPriorityMode;
    asOfIso?: string;
    includeClosed?: boolean;
  }): BackorderRecord[] {
    const mode = params?.mode ?? 'VIP_WEIGHTED';
    const asOfIso = params?.asOfIso ?? new Date().toISOString();
    const statuses = params?.includeClosed ? undefined : (['OPEN', 'PARTIAL'] as BackorderRecord['status'][]);
    const items = this.repo.listBackorders({ sku: params?.sku, statuses });

    return [...items]
      .map((bo) => ({
        ...bo,
        priorityScore: computeBackorderPriorityScore(bo.customerTier, bo.createdAt, asOfIso, mode),
      }))
      .sort((a, b) => {
        if (b.priorityScore !== a.priorityScore) {
          return b.priorityScore - a.priorityScore;
        }
        return a.createdAt.localeCompare(b.createdAt);
      });
  }

  /**
   * Automatically allocates newly arrived or newly expired-back-to-available stock
   * to waiting backorders in priority order, creating active stock reservations.
   */
  public releaseForStockArrival(params: {
    sku?: string;
    warehouseId?: string;
    asOfIso?: string;
    actorId: string;
    priorityMode?: BackorderPriorityMode;
    reservationTtlMinutes?: number;
  }): BackorderReleaseResult[] {
    const asOfIso = params.asOfIso ?? new Date().toISOString();
    const mode = params.priorityMode ?? 'VIP_WEIGHTED';
    const ttlMinutes = params.reservationTtlMinutes ?? 60;
    const expiresAt = new Date(Date.parse(asOfIso) + ttlMinutes * 60_000).toISOString();

    return this.storage.transaction(() => {
      const queue = this.listQueue({
        sku: params.sku,
        mode,
        asOfIso,
        includeClosed: false,
      });
      if (queue.length === 0) {
        return [];
      }

      const activeWarehouses = this.storage.listActiveWarehouses();
      const results: BackorderReleaseResult[] = [];

      for (const bo of queue) {
        const skuRecord = this.storage.getSku(bo.sku);
        if (!skuRecord) {
          continue;
        }
        let needed = bo.qtyRequested - bo.qtyFulfilled;
        if (needed <= 0) {
          continue;
        }

        // Order candidate warehouses: requested arrival warehouse first, then preferred, then others
        const candidateWarehouses = [...activeWarehouses].sort((a, b) => {
          const score = (whId: string) => {
            if (params.warehouseId && whId === params.warehouseId) return 0;
            if (bo.preferredWarehouseId && whId === bo.preferredWarehouseId) return 1;
            return 2;
          };
          const diff = score(a.id) - score(b.id);
          return diff !== 0 ? diff : a.priorityRank - b.priorityRank;
        });

        const scopedWarehouses = bo.preferredWarehouseId
          ? candidateWarehouses.filter(
              (w) => w.id === bo.preferredWarehouseId || w.id === params.warehouseId,
            )
          : candidateWarehouses;

        const allocations: LotSliceAllocation[] = [];
        let releasedQty = 0;

        for (const wh of scopedWarehouses) {
          if (needed === 0) {
            break;
          }
          const rawLots = this.storage.listAvailableLots(wh.id, bo.sku);
          const wacCost =
            skuRecord.valuationMethod === 'WAC'
              ? computeWeightedAverageUnitCost(rawLots, asOfIso)
              : 0;
          const orderedLots = sortEligibleLots(rawLots, skuRecord.valuationMethod, asOfIso);

          for (const lot of orderedLots) {
            if (needed === 0) {
              break;
            }
            const take = Math.min(lot.qtyAvailable, needed);
            const unitCost = skuRecord.valuationMethod === 'WAC' ? wacCost : lot.unitCostMinor;
            const reservationId = randomUUID();

            this.storage.updateLotQuantitiesOptimistic(
              lot.id,
              lot.version,
              lot.qtyAvailable - take,
              lot.qtyReserved + take,
            );

            this.storage.insertReservation({
              id: reservationId,
              orderId: bo.orderId,
              warehouseId: wh.id,
              lotId: lot.id,
              sku: bo.sku,
              qty: take,
              status: 'ACTIVE',
              expiresAt,
              createdAt: asOfIso,
              updatedAt: asOfIso,
            });

            this.storage.recordMovement({
              warehouseId: wh.id,
              lotId: lot.id,
              sku: bo.sku,
              movementType: 'RESERVE',
              qtyDelta: -take,
              unitCostMinor: unitCost,
              referenceId: bo.orderId,
              actorId: params.actorId,
              notes: `Auto-released from backorder ${bo.id} (${bo.customerTier})`,
              recordedAt: asOfIso,
            });

            allocations.push({
              warehouseId: wh.id,
              warehouseCode: wh.code,
              lotId: lot.id,
              lotNumber: lot.lotNumber,
              sku: bo.sku,
              qty: take,
              unitCostMinor: unitCost,
              reservationId,
            });
            releasedQty += take;
            needed -= take;
          }
        }

        if (releasedQty > 0) {
          const newFulfilled = bo.qtyFulfilled + releasedQty;
          const newStatus: BackorderRecord['status'] =
            newFulfilled >= bo.qtyRequested ? 'RELEASED' : 'PARTIAL';
          this.repo.updateBackorderProgress(
            bo.id,
            newFulfilled,
            newStatus,
            asOfIso,
            newStatus === 'RELEASED' ? asOfIso : null,
          );
          results.push({
            backorderId: bo.id,
            orderId: bo.orderId,
            sku: bo.sku,
            customerTier: bo.customerTier,
            releasedQty,
            remainingShortQty: bo.qtyRequested - newFulfilled,
            newStatus,
            allocations,
          });
        }
      }

      return results;
    });
  }
}
