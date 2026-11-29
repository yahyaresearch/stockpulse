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

export type TransferStatus = 'DRAFT' | 'IN_TRANSIT' | 'PARTIAL_RECEIVED' | 'COMPLETED' | 'CANCELLED';
export type TransferPriority = 'LOW' | 'NORMAL' | 'HIGH' | 'URGENT';

export interface WarehouseTransferRecord {
  id: string;
  transferNumber: string;
  sourceWarehouseId: string;
  destWarehouseId: string;
  status: TransferStatus;
  priority: TransferPriority;
  carrierCode: string | null;
  trackingRef: string | null;
  notes: string | null;
  createdBy: string;
  dispatchedBy: string | null;
  createdAt: string;
  dispatchedAt: string | null;
  completedAt: string | null;
  updatedAt: string;
}

export interface TransferLineRecord {
  id: string;
  transferId: string;
  sku: string;
  sourceLotId: string | null;
  destLotId: string | null;
  qtyRequested: number;
  qtyDispatched: number;
  qtyReceived: number;
  unitCostMinor: number;
  expiresAt: string | null;
  binCode: string | null;
  notes: string | null;
}

export interface TransferWithLines {
  transfer: WarehouseTransferRecord;
  lines: TransferLineRecord[];
}

export interface SkuBinLocationRecord {
  id: string;
  warehouseId: string;
  sku: string;
  binCode: string;
  aisle: string;
  rack: number;
  shelf: number;
  isPrimary: boolean;
  updatedAt: string;
}

export type WaveStatus = 'PLANNED' | 'IN_PROGRESS' | 'COMPLETED' | 'CANCELLED';
export type WaveStrategy = 'SNAKE_PATH' | 'STANDARD';
export type PickTaskStatus = 'PENDING' | 'PICKED' | 'SHORT' | 'CANCELLED';

export interface PickWaveRecord {
  id: string;
  waveNumber: string;
  warehouseId: string;
  status: WaveStatus;
  strategy: WaveStrategy;
  pickerId: string | null;
  totalTasks: number;
  completedTasks: number;
  createdAt: string;
  startedAt: string | null;
  completedAt: string | null;
}

export interface PickTaskRecord {
  id: string;
  waveId: string;
  orderId: string;
  reservationId: string | null;
  sku: string;
  lotId: string;
  lotNumber: string;
  binCode: string;
  aisle: string;
  rack: number;
  shelf: number;
  sequenceNo: number;
  qtyToPick: number;
  qtyPicked: number;
  status: PickTaskStatus;
  pickedBy: string | null;
  pickedAt: string | null;
}

export interface WaveWithTasks {
  wave: PickWaveRecord;
  tasks: PickTaskRecord[];
}

export type CustomerTier = 'STANDARD' | 'PRIORITY' | 'VIP';
export type BackorderStatus = 'OPEN' | 'PARTIAL' | 'RELEASED' | 'CANCELLED';

export interface BackorderRecord {
  id: string;
  orderId: string;
  sku: string;
  preferredWarehouseId: string | null;
  qtyRequested: number;
  qtyFulfilled: number;
  customerTier: CustomerTier;
  priorityScore: number;
  status: BackorderStatus;
  notes: string | null;
  createdAt: string;
  updatedAt: string;
  releasedAt: string | null;
}

export type AlertSeverity = 'LOW' | 'MEDIUM' | 'HIGH' | 'CRITICAL';
export type ReorderStatus = 'OPEN' | 'APPROVED' | 'ORDERED' | 'DISMISSED';

export interface ReorderAlertRecord {
  id: string;
  requisitionNumber: string;
  warehouseId: string;
  sku: string;
  currentAvailable: number;
  inTransitQty: number;
  openBackorderQty: number;
  reorderPoint: number;
  safetyStock: number;
  recommendedQty: number;
  eoqQty: number;
  estimatedCostMinor: number;
  severity: AlertSeverity;
  status: ReorderStatus;
  createdAt: string;
  updatedAt: string;
}

export interface SweeperRunRecord {
  id: string;
  runAt: string;
  actorId: string;
  expiredReservations: number;
  releasedUnits: number;
  stuckTransfersFlagged: number;
  backordersReleased: number;
  alertsGenerated: number;
  detailsJson: string;
}

export type AbcClass = 'A' | 'B' | 'C';
export type XyzClass = 'X' | 'Y' | 'Z';

export interface AbcXyzSkuAnalysis {
  sku: string;
  name: string;
  totalDemandUnits: number;
  totalRevenueCogsMinor: number;
  revenueSharePct: number;
  cumulativeRevenuePct: number;
  meanPeriodDemand: number;
  stdDevPeriodDemand: number;
  coefficientOfVariation: number;
  abcClass: AbcClass;
  xyzClass: XyzClass;
  matrixCell: string;
  serviceLevelZ: number;
  recommendedSafetyStock: number;
  recommendedEoq: number;
  policyNote: string;
}
