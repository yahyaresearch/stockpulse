import { randomUUID } from 'node:crypto';
import type { OrderAllocator } from '../allocator.ts';
import type { ExtendedRepo } from '../api/extended_repo.ts';
import type { BackorderEngine } from '../modules/backorders/backorder_engine.ts';
import type { ReplenishmentEngine } from '../modules/reorders/replenishment.ts';
import type { TransferService } from '../modules/transfers/transfer_service.ts';
import type { StockStorage } from '../storage.ts';
import type { SweeperRunRecord } from '../types.ts';

export interface SweeperPassReport {
  run: SweeperRunRecord;
  stuckTransferNumbers: string[];
  releasedBackorderIds: string[];
  generatedAlertIds: string[];
}

export interface SweeperOptions {
  stuckTransferThresholdHours?: number;
  autoReleaseBackorders?: boolean;
  autoScanReplenishment?: boolean;
}

/**
 * Coordinates periodic background maintenance:
 * 1. Expires TTL-lapsed stock reservations back to available inventory.
 * 2. Detects overdue in-transit inter-warehouse transfers.
 * 3. Triggers backorder release if expired reservations returned stock to shelf.
 * 4. Runs replenishment alert scans and records an audit row in sweeper_runs.
 */
export class SweeperCoordinator {
  private readonly storage: StockStorage;
  private readonly repo: ExtendedRepo;
  private readonly allocator: OrderAllocator;
  private readonly transferService: TransferService;
  private readonly backorderEngine: BackorderEngine;
  private readonly replenishment: ReplenishmentEngine;
  private timer: ReturnType<typeof setInterval> | null = null;

  constructor(params: {
    storage: StockStorage;
    repo: ExtendedRepo;
    allocator: OrderAllocator;
    transferService: TransferService;
    backorderEngine: BackorderEngine;
    replenishment: ReplenishmentEngine;
  }) {
    this.storage = params.storage;
    this.repo = params.repo;
    this.allocator = params.allocator;
    this.transferService = params.transferService;
    this.backorderEngine = params.backorderEngine;
    this.replenishment = params.replenishment;
  }

  public runPass(
    asOfIso: string = new Date().toISOString(),
    actorId: string = 'ttl-sweeper',
    options: SweeperOptions = {},
  ): SweeperPassReport {
    const thresholdHours = options.stuckTransferThresholdHours ?? 48;
    const autoRelease = options.autoReleaseBackorders ?? true;
    const autoScan = options.autoScanReplenishment ?? true;

    const preExpired = this.storage.listExpiredActiveReservations(asOfIso);
    const releasedUnits = preExpired.reduce((sum, r) => sum + r.qty, 0);
    const expiredReservations = this.allocator.expireStaleReservations(asOfIso, actorId);

    const stuckTransfers = this.transferService.listStuckTransfers(asOfIso, thresholdHours);
    const stuckTransferNumbers = stuckTransfers.map((t) => t.transferNumber);

    const releasedBackorderIds: string[] = [];
    if (autoRelease && expiredReservations > 0) {
      const impactedSkus = [...new Set(preExpired.map((r) => r.sku))];
      for (const sku of impactedSkus) {
        const res = this.backorderEngine.releaseForStockArrival({
          sku,
          asOfIso,
          actorId,
        });
        for (const item of res) {
          releasedBackorderIds.push(item.backorderId);
        }
      }
    }

    const generatedAlertIds: string[] = [];
    if (autoScan) {
      const scan = this.replenishment.scanAndGenerateAlerts({ asOfIso });
      for (const alert of scan.alertsTriggered) {
        generatedAlertIds.push(alert.id);
      }
    }

    const run: SweeperRunRecord = {
      id: randomUUID(),
      runAt: asOfIso,
      actorId,
      expiredReservations,
      releasedUnits,
      stuckTransfersFlagged: stuckTransferNumbers.length,
      backordersReleased: releasedBackorderIds.length,
      alertsGenerated: generatedAlertIds.length,
      detailsJson: JSON.stringify({
        stuckTransferNumbers,
        releasedBackorderIds,
        generatedAlertIds,
      }),
    };

    this.repo.insertSweeperRun(run);
    return {
      run,
      stuckTransferNumbers,
      releasedBackorderIds,
      generatedAlertIds,
    };
  }

  public start(intervalMs = 60_000): void {
    if (this.timer) {
      return;
    }
    this.timer = setInterval(() => {
      try {
        this.runPass(new Date().toISOString(), 'ttl-sweeper-daemon');
      } catch (err) {
        console.error('[ttl-sweeper] pass failed:', err);
      }
    }, intervalMs);
    this.timer.unref();
  }

  public stop(): void {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }
}
