import { randomUUID } from 'node:crypto';
import type { StockStorage } from './storage.ts';
import type {
  AllocationPlan,
  AllocationRequestLine,
  LotSliceAllocation,
  OrderDestination,
  WarehouseRecord,
} from './types.ts';
import { computeWeightedAverageUnitCost, sortEligibleLots } from './valuation.ts';

/**
 * Great-circle Haversine distance in kilometers between two coordinates.
 * Used to rank fulfillment centers by proximity to customer shipping destinations.
 */
export function haversineDistanceKm(
  lat1: number,
  lon1: number,
  lat2: number,
  lon2: number,
): number {
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const earthRadiusKm = 6371;
  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) ** 2;
  return 2 * earthRadiusKm * Math.asin(Math.sqrt(a));
}

/**
 * Multi-warehouse Order Management allocator. Handles proximity routing, single-node
 * vs split-shipment policies, atomic lot reservation, commit-to-ship, and TTL expiry.
 */
export class OrderAllocator {
  private readonly storage: StockStorage;

  constructor(storage: StockStorage) {
    this.storage = storage;
  }

  public reserveOrder(
    destination: OrderDestination,
    lines: AllocationRequestLine[],
    asOfIso: string,
    actorId: string,
  ): AllocationPlan {
    if (lines.length === 0) {
      throw new Error('Cannot allocate an order with zero line items');
    }

    const ttlMinutes = destination.reservationTtlMinutes ?? 30;
    const expiresAt = new Date(Date.parse(asOfIso) + ttlMinutes * 60_000).toISOString();

    return this.storage.transaction(() => {
      const warehouses = this.rankWarehousesByProximity(
        this.storage.listActiveWarehouses(),
        destination.latitude,
        destination.longitude,
      );

      // When split shipments are disallowed, locate one warehouse that can satisfy
      // every requested SKU completely before touching any lot rows.
      if (!destination.allowSplitWarehouse) {
        const singleWh = this.findSingleFulfillingWarehouse(warehouses, lines, asOfIso);
        if (!singleWh) {
          return {
            orderId: destination.orderId,
            fulfilled: false,
            splitAcrossWarehouses: false,
            allocations: [],
            unfulfilledLines: lines.map((l) => ({
              sku: l.sku,
              requested: l.qty,
              shortBy: l.qty,
            })),
            estimatedCogsMinor: 0,
          };
        }
        return this.executeAllocation(destination.orderId, [singleWh], lines, asOfIso, expiresAt, actorId);
      }

      return this.executeAllocation(destination.orderId, warehouses, lines, asOfIso, expiresAt, actorId);
    });
  }

  /**
   * Transitions active reservations for an order into committed shipment deductions,
   * recording outbound SHIPMENT rows in the immutable movement ledger.
   */
  public commitShipment(orderId: string, actorId: string, shippedAtIso: string): number {
    return this.storage.transaction(() => {
      const reservations = this.storage.listReservationsByOrder(orderId, 'ACTIVE');
      if (reservations.length === 0) {
        throw new Error(`No active reservations found for order ${orderId}`);
      }

      let totalUnitsShipped = 0;
      for (const res of reservations) {
        const lot = this.storage.getLotById(res.lotId);
        if (!lot) {
          throw new Error(`Missing lot ${res.lotId} referenced by reservation ${res.id}`);
        }
        this.storage.updateLotQuantitiesOptimistic(
          lot.id,
          lot.version,
          lot.qtyAvailable,
          lot.qtyReserved - res.qty,
        );
        this.storage.updateReservationStatus(res.id, 'COMMITTED', shippedAtIso);
        this.storage.recordMovement({
          warehouseId: res.warehouseId,
          lotId: lot.id,
          sku: res.sku,
          movementType: 'SHIPMENT',
          qtyDelta: -res.qty,
          unitCostMinor: lot.unitCostMinor,
          referenceId: orderId,
          actorId,
          notes: `Shipped reservation ${res.id}`,
          recordedAt: shippedAtIso,
        });
        totalUnitsShipped += res.qty;
      }
      return totalUnitsShipped;
    });
  }

  /**
   * Releases abandoned cart/order reservations whose TTL has elapsed so held stock
   * returns cleanly to `qty_available` with a corresponding RELEASE ledger entry.
   */
  public expireStaleReservations(asOfIso: string, actorId: string): number {
    return this.storage.transaction(() => {
      const expired = this.storage.listExpiredActiveReservations(asOfIso);
      for (const res of expired) {
        const lot = this.storage.getLotById(res.lotId);
        if (!lot) {
          continue;
        }
        this.storage.updateLotQuantitiesOptimistic(
          lot.id,
          lot.version,
          lot.qtyAvailable + res.qty,
          lot.qtyReserved - res.qty,
        );
        this.storage.updateReservationStatus(res.id, 'EXPIRED', asOfIso);
        this.storage.recordMovement({
          warehouseId: res.warehouseId,
          lotId: lot.id,
          sku: res.sku,
          movementType: 'RELEASE',
          qtyDelta: res.qty,
          unitCostMinor: lot.unitCostMinor,
          referenceId: res.orderId,
          actorId,
          notes: `TTL expired for reservation ${res.id}`,
          recordedAt: asOfIso,
        });
      }
      return expired.length;
    });
  }

  private rankWarehousesByProximity(
    warehouses: WarehouseRecord[],
    destLat: number,
    destLon: number,
  ): WarehouseRecord[] {
    return [...warehouses].sort((a, b) => {
      const distA = haversineDistanceKm(destLat, destLon, a.latitude, a.longitude);
      const distB = haversineDistanceKm(destLat, destLon, b.latitude, b.longitude);
      if (Math.abs(distA - distB) > 1) {
        return distA - distB;
      }
      return a.priorityRank - b.priorityRank;
    });
  }

  private findSingleFulfillingWarehouse(
    warehouses: WarehouseRecord[],
    lines: AllocationRequestLine[],
    asOfIso: string,
  ): WarehouseRecord | null {
    for (const wh of warehouses) {
      let coversAll = true;
      for (const line of lines) {
        const sku = this.storage.getSku(line.sku);
        if (!sku) {
          coversAll = false;
          break;
        }
        const eligible = sortEligibleLots(
          this.storage.listAvailableLots(wh.id, line.sku),
          sku.valuationMethod,
          asOfIso,
        );
        const totalAvail = eligible.reduce((s, lot) => s + lot.qtyAvailable, 0);
        if (totalAvail < line.qty) {
          coversAll = false;
          break;
        }
      }
      if (coversAll) {
        return wh;
      }
    }
    return null;
  }

  private executeAllocation(
    orderId: string,
    warehouses: WarehouseRecord[],
    lines: AllocationRequestLine[],
    asOfIso: string,
    expiresAt: string,
    actorId: string,
  ): AllocationPlan {
    const allocations: LotSliceAllocation[] = [];
    const unfulfilledLines: { sku: string; requested: number; shortBy: number }[] = [];
    const touchedWarehouses = new Set<string>();
    let estimatedCogsMinor = 0;

    for (const line of lines) {
      const sku = this.storage.getSku(line.sku);
      if (!sku) {
        throw new Error(`Unknown SKU: ${line.sku}`);
      }

      let remaining = line.qty;
      for (const wh of warehouses) {
        if (remaining === 0) {
          break;
        }
        const rawLots = this.storage.listAvailableLots(wh.id, line.sku);
        const wacUnitCost =
          sku.valuationMethod === 'WAC' ? computeWeightedAverageUnitCost(rawLots, asOfIso) : 0;
        const orderedLots = sortEligibleLots(rawLots, sku.valuationMethod, asOfIso);

        for (const lot of orderedLots) {
          if (remaining === 0) {
            break;
          }
          const take = Math.min(lot.qtyAvailable, remaining);
          const unitCost = sku.valuationMethod === 'WAC' ? wacUnitCost : lot.unitCostMinor;
          const reservationId = randomUUID();

          this.storage.updateLotQuantitiesOptimistic(
            lot.id,
            lot.version,
            lot.qtyAvailable - take,
            lot.qtyReserved + take,
          );

          this.storage.insertReservation({
            id: reservationId,
            orderId,
            warehouseId: wh.id,
            lotId: lot.id,
            sku: line.sku,
            qty: take,
            status: 'ACTIVE',
            expiresAt,
            createdAt: asOfIso,
            updatedAt: asOfIso,
          });

          this.storage.recordMovement({
            warehouseId: wh.id,
            lotId: lot.id,
            sku: line.sku,
            movementType: 'RESERVE',
            qtyDelta: -take,
            unitCostMinor: unitCost,
            referenceId: orderId,
            actorId,
            notes: `Reserved for order ${orderId}`,
            recordedAt: asOfIso,
          });

          touchedWarehouses.add(wh.id);
          estimatedCogsMinor += take * unitCost;
          allocations.push({
            warehouseId: wh.id,
            warehouseCode: wh.code,
            lotId: lot.id,
            lotNumber: lot.lotNumber,
            sku: line.sku,
            qty: take,
            unitCostMinor: unitCost,
            reservationId,
          });
          remaining -= take;
        }
      }

      if (remaining > 0) {
        unfulfilledLines.push({ sku: line.sku, requested: line.qty, shortBy: remaining });
      }
    }

    return {
      orderId,
      fulfilled: unfulfilledLines.length === 0,
      splitAcrossWarehouses: touchedWarehouses.size > 1,
      allocations,
      unfulfilledLines,
      estimatedCogsMinor,
    };
  }
}

