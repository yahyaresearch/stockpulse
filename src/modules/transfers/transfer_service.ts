import { randomUUID } from 'node:crypto';
import type { ExtendedRepo } from '../../api/extended_repo.ts';
import type { StockStorage } from '../../storage.ts';
import type {
  InventoryLotRecord,
  TransferLineRecord,
  TransferPriority,
  TransferWithLines,
  WarehouseTransferRecord,
} from '../../types.ts';
import { computeWeightedAverageUnitCost, sortEligibleLots } from '../../valuation.ts';

export interface CreateTransferLineInput {
  sku: string;
  qty: number;
  binCode?: string;
  notes?: string;
}

export interface CreateTransferInput {
  transferNumber?: string;
  sourceWarehouseId: string;
  destWarehouseId: string;
  priority?: TransferPriority;
  carrierCode?: string;
  trackingRef?: string;
  notes?: string;
  createdBy: string;
  createdAt?: string;
  lines: CreateTransferLineInput[];
}

export interface ReceiveTransferLineInput {
  lineId?: string;
  sku: string;
  qtyReceived: number;
  destLotNumber?: string;
  binCode?: string;
}

/**
 * Inter-warehouse stock transfer state machine:
 * DRAFT -> IN_TRANSIT -> PARTIAL_RECEIVED -> COMPLETED (or DRAFT -> CANCELLED).
 * Preserves cost layers and expiration dates from source lots to destination lots.
 */
export class TransferService {
  private readonly storage: StockStorage;
  private readonly repo: ExtendedRepo;

  constructor(storage: StockStorage, repo: ExtendedRepo) {
    this.storage = storage;
    this.repo = repo;
  }

  public createTransfer(input: CreateTransferInput): TransferWithLines {
    if (input.sourceWarehouseId === input.destWarehouseId) {
      throw new Error('Source and destination warehouses must be distinct');
    }
    if (input.lines.length === 0) {
      throw new Error('Transfer must include at least one line item');
    }

    const srcWh = this.repo.getWarehouseById(input.sourceWarehouseId);
    const dstWh = this.repo.getWarehouseById(input.destWarehouseId);
    if (!srcWh || !dstWh) {
      throw new Error('Both source and destination warehouses must exist');
    }

    const now = input.createdAt ?? new Date().toISOString();
    const transferId = randomUUID();
    const transferNumber =
      input.transferNumber ?? `TX-${now.slice(0, 10).replaceAll('-', '')}-${transferId.slice(0, 6).toUpperCase()}`;

    const lines: TransferLineRecord[] = input.lines.map((line) => {
      if (!Number.isSafeInteger(line.qty) || line.qty <= 0) {
        throw new Error(`Transfer quantity for ${line.sku} must be a positive integer`);
      }
      if (!this.storage.getSku(line.sku)) {
        throw new Error(`Unknown SKU: ${line.sku}`);
      }
      return {
        id: randomUUID(),
        transferId,
        sku: line.sku,
        sourceLotId: null,
        destLotId: null,
        qtyRequested: line.qty,
        qtyDispatched: 0,
        qtyReceived: 0,
        unitCostMinor: 0,
        expiresAt: null,
        binCode: line.binCode ?? null,
        notes: line.notes ?? null,
      };
    });

    const transfer: WarehouseTransferRecord = {
      id: transferId,
      transferNumber,
      sourceWarehouseId: input.sourceWarehouseId,
      destWarehouseId: input.destWarehouseId,
      status: 'DRAFT',
      priority: input.priority ?? 'NORMAL',
      carrierCode: input.carrierCode ?? null,
      trackingRef: input.trackingRef ?? null,
      notes: input.notes ?? null,
      createdBy: input.createdBy,
      dispatchedBy: null,
      createdAt: now,
      dispatchedAt: null,
      completedAt: null,
      updatedAt: now,
    };

    this.storage.transaction(() => {
      this.repo.insertTransfer(transfer, lines);
    });

    return { transfer, lines };
  }

  /**
   * Transitions DRAFT -> IN_TRANSIT, deducting eligible lots in the source warehouse
   * according to each SKU's valuation method (FIFO/FEFO/WAC) and preserving lot cost layers.
   */
  public dispatchTransfer(
    transferIdOrNumber: string,
    actorId: string,
    dispatchedAtIso: string = new Date().toISOString(),
  ): TransferWithLines {
    return this.storage.transaction(() => {
      const tx = this.repo.getTransfer(transferIdOrNumber);
      if (!tx) {
        throw new Error(`Transfer not found: ${transferIdOrNumber}`);
      }
      if (tx.status !== 'DRAFT') {
        throw new Error(`Cannot dispatch transfer ${tx.transferNumber} from status ${tx.status}`);
      }

      const dstWh = this.repo.getWarehouseById(tx.destWarehouseId);
      const requestedLines = this.repo.listTransferLines(tx.id);
      const dispatchedLines: TransferLineRecord[] = [];

      for (const reqLine of requestedLines) {
        const sku = this.storage.getSku(reqLine.sku);
        if (!sku) {
          throw new Error(`Unknown SKU: ${reqLine.sku}`);
        }
        const rawLots = this.storage.listAvailableLots(tx.sourceWarehouseId, reqLine.sku);
        const wacUnitCost =
          sku.valuationMethod === 'WAC' ? computeWeightedAverageUnitCost(rawLots, dispatchedAtIso) : 0;
        const orderedLots = sortEligibleLots(rawLots, sku.valuationMethod, dispatchedAtIso);

        let remaining = reqLine.qtyRequested;
        const totalAvail = orderedLots.reduce((sum, lot) => sum + lot.qtyAvailable, 0);
        if (totalAvail < remaining) {
          throw new Error(
            `Insufficient stock at source warehouse for ${reqLine.sku}: requested ${remaining}, available ${totalAvail}`,
          );
        }

        for (const lot of orderedLots) {
          if (remaining === 0) {
            break;
          }
          const take = Math.min(lot.qtyAvailable, remaining);
          const layerCost = sku.valuationMethod === 'WAC' ? wacUnitCost : lot.unitCostMinor;

          this.storage.updateLotQuantitiesOptimistic(
            lot.id,
            lot.version,
            lot.qtyAvailable - take,
            lot.qtyReserved,
          );

          this.storage.recordMovement({
            warehouseId: tx.sourceWarehouseId,
            lotId: lot.id,
            sku: reqLine.sku,
            movementType: 'SHIPMENT',
            qtyDelta: -take,
            unitCostMinor: layerCost,
            referenceId: tx.transferNumber,
            actorId,
            notes: `Transfer dispatch to ${dstWh?.code ?? tx.destWarehouseId} (lot ${lot.lotNumber})`,
            recordedAt: dispatchedAtIso,
          });

          dispatchedLines.push({
            id: randomUUID(),
            transferId: tx.id,
            sku: reqLine.sku,
            sourceLotId: lot.id,
            destLotId: null,
            qtyRequested: take,
            qtyDispatched: take,
            qtyReceived: 0,
            unitCostMinor: layerCost,
            expiresAt: lot.expiresAt,
            binCode: reqLine.binCode,
            notes: `From source lot ${lot.lotNumber}`,
          });
          remaining -= take;
        }
      }

      this.repo.deleteTransferLines(tx.id);
      for (const line of dispatchedLines) {
        this.repo.insertTransferLine(line);
      }

      const updated: WarehouseTransferRecord = {
        ...tx,
        status: 'IN_TRANSIT',
        dispatchedBy: actorId,
        dispatchedAt: dispatchedAtIso,
        updatedAt: dispatchedAtIso,
      };
      this.repo.updateTransferHeader(updated);

      return { transfer: updated, lines: dispatchedLines };
    });
  }

  /**
   * Receives partial or full quantities at the destination warehouse, creating new
   * cost-layered inventory lots carrying the exact unit cost and expiry from source lots.
   */
  public receiveTransfer(
    transferIdOrNumber: string,
    receipts: ReceiveTransferLineInput[],
    actorId: string,
    receivedAtIso: string = new Date().toISOString(),
  ): TransferWithLines {
    if (receipts.length === 0) {
      throw new Error('At least one receipt line is required');
    }

    return this.storage.transaction(() => {
      const tx = this.repo.getTransfer(transferIdOrNumber);
      if (!tx) {
        throw new Error(`Transfer not found: ${transferIdOrNumber}`);
      }
      if (tx.status !== 'IN_TRANSIT' && tx.status !== 'PARTIAL_RECEIVED') {
        throw new Error(`Cannot receive transfer ${tx.transferNumber} in status ${tx.status}`);
      }

      const lines = this.repo.listTransferLines(tx.id);

      for (const receipt of receipts) {
        if (!Number.isSafeInteger(receipt.qtyReceived) || receipt.qtyReceived <= 0) {
          throw new Error(`Received quantity for ${receipt.sku} must be a positive integer`);
        }

        const candidateLines = receipt.lineId
          ? lines.filter((l) => l.id === receipt.lineId)
          : lines.filter((l) => l.sku === receipt.sku && l.qtyReceived < l.qtyDispatched);

        const totalOpen = candidateLines.reduce((sum, l) => sum + (l.qtyDispatched - l.qtyReceived), 0);
        if (totalOpen < receipt.qtyReceived) {
          throw new Error(
            `Receipt quantity ${receipt.qtyReceived} for ${receipt.sku} exceeds open in-transit quantity ${totalOpen}`,
          );
        }

        let remainingToApply = receipt.qtyReceived;
        let partIdx = 0;

        for (const line of candidateLines) {
          if (remainingToApply === 0) {
            break;
          }
          const openQty = line.qtyDispatched - line.qtyReceived;
          if (openQty <= 0) {
            continue;
          }
          const applyQty = Math.min(openQty, remainingToApply);
          partIdx += 1;

          const sourceLot = line.sourceLotId ? this.storage.getLotById(line.sourceLotId) : null;
          const baseLotLabel = receipt.destLotNumber ?? `${sourceLot?.lotNumber ?? line.sku}-${tx.transferNumber}`;
          const uniqueSuffix = partIdx > 1 || line.qtyReceived > 0 ? `-R${line.qtyReceived + applyQty}-${partIdx}` : '';
          const destLotNumber = `${baseLotLabel}${uniqueSuffix}`;

          const destLot: InventoryLotRecord = {
            id: randomUUID(),
            warehouseId: tx.destWarehouseId,
            sku: line.sku,
            lotNumber: destLotNumber,
            receivedAt: receivedAtIso,
            expiresAt: line.expiresAt,
            unitCostMinor: line.unitCostMinor,
            qtyReceived: applyQty,
            qtyAvailable: applyQty,
            qtyReserved: 0,
            version: 1,
          };

          this.storage.insertLot(destLot);
          this.storage.recordMovement({
            warehouseId: tx.destWarehouseId,
            lotId: destLot.id,
            sku: line.sku,
            movementType: 'RECEIPT',
            qtyDelta: applyQty,
            unitCostMinor: line.unitCostMinor,
            referenceId: tx.transferNumber,
            actorId,
            notes: `Transfer receipt from ${tx.sourceWarehouseId} (lot ${destLotNumber})`,
            recordedAt: receivedAtIso,
          });

          line.qtyReceived += applyQty;
          line.destLotId = destLot.id;
          this.repo.updateTransferLineReceipt(line.id, line.qtyReceived, destLot.id);
          remainingToApply -= applyQty;
        }
      }

      const allComplete = lines.every((l) => l.qtyReceived >= l.qtyDispatched);
      const updated: WarehouseTransferRecord = {
        ...tx,
        status: allComplete ? 'COMPLETED' : 'PARTIAL_RECEIVED',
        completedAt: allComplete ? receivedAtIso : null,
        updatedAt: receivedAtIso,
      };
      this.repo.updateTransferHeader(updated);

      return { transfer: updated, lines };
    });
  }

  public cancelTransfer(
    transferIdOrNumber: string,
    actorId: string,
    cancelledAtIso: string = new Date().toISOString(),
    reason?: string,
  ): WarehouseTransferRecord {
    return this.storage.transaction(() => {
      const tx = this.repo.getTransfer(transferIdOrNumber);
      if (!tx) {
        throw new Error(`Transfer not found: ${transferIdOrNumber}`);
      }
      if (tx.status !== 'DRAFT') {
        throw new Error(`Only DRAFT transfers can be cancelled; current status is ${tx.status}`);
      }
      const updated: WarehouseTransferRecord = {
        ...tx,
        status: 'CANCELLED',
        notes: reason ? `${tx.notes ? `${tx.notes} | ` : ''}Cancelled by ${actorId}: ${reason}` : tx.notes,
        updatedAt: cancelledAtIso,
      };
      this.repo.updateTransferHeader(updated);
      return updated;
    });
  }

  public listStuckTransfers(asOfIso: string, thresholdHours = 48): WarehouseTransferRecord[] {
    const asOfMs = Date.parse(asOfIso);
    const active = [
      ...this.repo.listTransfers('IN_TRANSIT'),
      ...this.repo.listTransfers('PARTIAL_RECEIVED'),
    ];
    return active.filter((tx) => {
      if (!tx.dispatchedAt) {
        return false;
      }
      const elapsedHours = (asOfMs - Date.parse(tx.dispatchedAt)) / 3_600_000;
      return elapsedHours >= thresholdHours;
    });
  }

  public getTransferWithLines(idOrNumber: string): TransferWithLines | null {
    const tx = this.repo.getTransfer(idOrNumber);
    if (!tx) {
      return null;
    }
    return {
      transfer: tx,
      lines: this.repo.listTransferLines(tx.id),
    };
  }
}
