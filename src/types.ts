export type ValuationMethod = 'FIFO' | 'FEFO' | 'WAC';

export type ReservationStatus = 'ACTIVE' | 'COMMITTED' | 'RELEASED' | 'EXPIRED';

export type MovementType =
  | 'RECEIPT'
  | 'RESERVE'
  | 'RELEASE'
  | 'SHIPMENT'
  | 'ADJUSTMENT_GAIN'
  | 'ADJUSTMENT_LOSS';

export interface WarehouseRecord {
  id: string;
  code: string;
  name: string;
  regionCode: string;
  latitude: number;
  longitude: number;
  priorityRank: number;
  isActive: boolean;
  createdAt: string;
}

export interface SkuRecord {
  sku: string;
  name: string;
  valuationMethod: ValuationMethod;
  requiresExpiry: boolean;
  reorderPoint: number;
  safetyStock: number;
  createdAt: string;
}

export interface InventoryLotRecord {
  id: string;
  warehouseId: string;
  sku: string;
  lotNumber: string;
  receivedAt: string;
  expiresAt: string | null;
  unitCostMinor: number;
  qtyReceived: number;
  qtyAvailable: number;
  qtyReserved: number;
  version: number;
}

export interface StockReservationRecord {
  id: string;
  orderId: string;
  warehouseId: string;
  lotId: string;
  sku: string;
  qty: number;
  status: ReservationStatus;
  expiresAt: string;
  createdAt: string;
  updatedAt: string;
}

export interface StockMovementRecord {
  seq: number;
  movementId: string;
  warehouseId: string;
  lotId: string | null;
  sku: string;
  movementType: MovementType;
  qtyDelta: number;
  unitCostMinor: number;
  referenceId: string;
  actorId: string;
  notes: string | null;
  recordedAt: string;
}

export interface AllocationRequestLine {
  sku: string;
  qty: number;
}

export interface OrderDestination {
  orderId: string;
  latitude: number;
  longitude: number;
  allowSplitWarehouse: boolean;
  reservationTtlMinutes?: number;
}

export interface LotSliceAllocation {
  warehouseId: string;
  warehouseCode: string;
  lotId: string;
  lotNumber: string;
  sku: string;
  qty: number;
  unitCostMinor: number;
  reservationId: string;
}

export interface AllocationPlan {
  orderId: string;
  fulfilled: boolean;
  splitAcrossWarehouses: boolean;
  allocations: LotSliceAllocation[];
  unfulfilledLines: { sku: string; requested: number; shortBy: number }[];
  estimatedCogsMinor: number;
}

export interface CycleCountResult {
  warehouseId: string;
  sku: string;
  systemQty: number;
  countedQty: number;
  varianceQty: number;
  financialImpactMinor: number;
}

