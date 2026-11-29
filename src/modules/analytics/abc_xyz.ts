import type { ExtendedRepo } from '../../api/extended_repo.ts';
import type { AbcClass, AbcXyzSkuAnalysis, XyzClass } from '../../types.ts';

export interface SkuDemandSeriesInput {
  sku: string;
  name: string;
  unitCostMinor: number;
  periodDemands: number[];
  leadTimeDays?: number;
  leadTimeStdDevDays?: number;
  orderingCostMinor?: number;
  annualHoldingRate?: number;
  periodsPerYear?: number;
}

export interface AbcXyzConfig {
  aThresholdPct?: number;
  bThresholdPct?: number;
  xMaxCv?: number;
  yMaxCv?: number;
  defaultLeadTimeDays?: number;
  defaultOrderingCostMinor?: number;
  defaultHoldingRate?: number;
  periodsPerYear?: number;
}

export interface AbcXyzReport {
  generatedAt: string;
  totalRevenueCogsMinor: number;
  items: AbcXyzSkuAnalysis[];
  matrixCounts: Record<string, number>;
}

const SERVICE_LEVEL_Z: Record<string, number> = {
  AX: 2.33,
  AY: 2.05,
  AZ: 1.88,
  BX: 1.88,
  BY: 1.65,
  BZ: 1.5,
  CX: 1.41,
  CY: 1.28,
  CZ: 1.04,
};

const POLICY_NOTES: Record<string, string> = {
  AX: 'High value, steady demand: automated JIT replenishment, tight cycle counts, 99% service level.',
  AY: 'High value, moderate variability: dynamic safety stock review weekly, 98% service level.',
  AZ: 'High value, erratic demand: make-to-order / vendor buffer preferred over deep stockholding.',
  BX: 'Medium value, steady demand: standard EOQ batching with automated reorder point.',
  BY: 'Medium value, variable demand: periodic review + moderate safety stock buffer.',
  BZ: 'Medium value, lumpy demand: conservative min-max bands with transfer rebalancing.',
  CX: 'Low value, steady demand: bulk EOQ ordering to minimize PO administrative overhead.',
  CY: 'Low value, variable demand: broad min-max bands, low-touch replenishment.',
  CZ: 'Low value, sporadic demand: order on backorder or minimal shelf allocation.',
};

/**
 * Computes population/sample standard deviation and Coefficient of Variation (CV = sigma / mu).
 */
export function computeDemandStats(periodDemands: number[]): {
  total: number;
  mean: number;
  stdDev: number;
  cv: number;
} {
  if (periodDemands.length === 0) {
    return { total: 0, mean: 0, stdDev: 0, cv: 0 };
  }
  const total = periodDemands.reduce((acc, v) => acc + Math.max(0, v), 0);
  const mean = total / periodDemands.length;
  if (mean === 0 || periodDemands.length === 1) {
    return { total, mean, stdDev: 0, cv: 0 };
  }
  const variance =
    periodDemands.reduce((acc, v) => acc + (Math.max(0, v) - mean) ** 2, 0) / periodDemands.length;
  const stdDev = Math.sqrt(variance);
  return {
    total,
    mean,
    stdDev,
    cv: stdDev / mean,
  };
}

/**
 * Computes dynamic safety stock accounting for both demand variability and optional lead-time jitter:
 * SS = Z * sqrt(L * sigma_d^2 + d_bar^2 * sigma_L^2)
 */
export function computeDynamicSafetyStock(params: {
  serviceLevelZ: number;
  meanDailyDemand: number;
  stdDevDailyDemand: number;
  leadTimeDays: number;
  leadTimeStdDevDays?: number;
}): number {
  const ltVar = params.leadTimeStdDevDays ?? 0;
  const combinedVariance =
    params.leadTimeDays * params.stdDevDailyDemand ** 2 +
    params.meanDailyDemand ** 2 * ltVar ** 2;
  return Math.max(0, Math.ceil(params.serviceLevelZ * Math.sqrt(Math.max(0, combinedVariance))));
}

/**
 * Computes classic Economic Order Quantity: EOQ = sqrt((2 * D * S) / H).
 */
export function computeEoq(params: {
  annualDemandUnits: number;
  orderingCostMinor: number;
  unitCostMinor: number;
  annualHoldingRate: number;
}): number {
  if (params.annualDemandUnits <= 0 || params.orderingCostMinor <= 0) {
    return 0;
  }
  const holdingCostMinor = Math.max(1, params.unitCostMinor * params.annualHoldingRate);
  const raw = Math.sqrt((2 * params.annualDemandUnits * params.orderingCostMinor) / holdingCostMinor);
  return Math.max(1, Math.ceil(raw));
}

export function classifyXyz(cv: number, totalDemand: number, xMaxCv = 0.5, yMaxCv = 1.0): XyzClass {
  if (totalDemand === 0) {
    return 'Z';
  }
  if (cv <= xMaxCv) {
    return 'X';
  }
  if (cv <= yMaxCv) {
    return 'Y';
  }
  return 'Z';
}

export function analyzeAbcXyzFromSeries(
  inputs: SkuDemandSeriesInput[],
  config: AbcXyzConfig = {},
  asOfIso: string = new Date().toISOString(),
): AbcXyzReport {
  const aThreshold = config.aThresholdPct ?? 80;
  const bThreshold = config.bThresholdPct ?? 95;
  const xMaxCv = config.xMaxCv ?? 0.5;
  const yMaxCv = config.yMaxCv ?? 1.0;
  const defaultLeadTimeDays = config.defaultLeadTimeDays ?? 7;
  const defaultOrderingCostMinor = config.defaultOrderingCostMinor ?? 25000;
  const defaultHoldingRate = config.defaultHoldingRate ?? 0.22;
  const periodsPerYear = config.periodsPerYear ?? 12;

  const enriched = inputs.map((item) => {
    const stats = computeDemandStats(item.periodDemands);
    const totalRevenueCogsMinor = Math.round(stats.total * item.unitCostMinor);
    return { item, stats, totalRevenueCogsMinor };
  });

  enriched.sort((a, b) => b.totalRevenueCogsMinor - a.totalRevenueCogsMinor || a.item.sku.localeCompare(b.item.sku));

  const totalRevenueCogsMinor = enriched.reduce((sum, e) => sum + e.totalRevenueCogsMinor, 0);
  const matrixCounts: Record<string, number> = {
    AX: 0, AY: 0, AZ: 0,
    BX: 0, BY: 0, BZ: 0,
    CX: 0, CY: 0, CZ: 0,
  };

  let runningRevenue = 0;
  const items: AbcXyzSkuAnalysis[] = enriched.map(({ item, stats, totalRevenueCogsMinor: skuRev }) => {
    runningRevenue += skuRev;
    const revenueSharePct = totalRevenueCogsMinor > 0 ? (skuRev / totalRevenueCogsMinor) * 100 : 0;
    const cumulativeRevenuePct = totalRevenueCogsMinor > 0 ? (runningRevenue / totalRevenueCogsMinor) * 100 : 100;

    let abcClass: AbcClass = 'C';
    if (skuRev > 0) {
      if (cumulativeRevenuePct <= aThreshold || runningRevenue === skuRev) {
        abcClass = 'A';
      } else if (cumulativeRevenuePct <= bThreshold) {
        abcClass = 'B';
      }
    }

    const xyzClass = classifyXyz(stats.cv, stats.total, xMaxCv, yMaxCv);
    const matrixCell = `${abcClass}${xyzClass}`;
    matrixCounts[matrixCell] = (matrixCounts[matrixCell] ?? 0) + 1;

    const serviceLevelZ = SERVICE_LEVEL_Z[matrixCell] ?? 1.65;
    const daysPerPeriod = 365 / periodsPerYear;
    const meanDailyDemand = stats.mean / daysPerPeriod;
    const stdDevDailyDemand = stats.stdDev / Math.sqrt(daysPerPeriod);
    const leadTimeDays = item.leadTimeDays ?? defaultLeadTimeDays;

    const recommendedSafetyStock = computeDynamicSafetyStock({
      serviceLevelZ,
      meanDailyDemand,
      stdDevDailyDemand,
      leadTimeDays,
      leadTimeStdDevDays: item.leadTimeStdDevDays ?? 1,
    });

    const annualDemandUnits = stats.mean * periodsPerYear;
    const recommendedEoq = computeEoq({
      annualDemandUnits,
      orderingCostMinor: item.orderingCostMinor ?? defaultOrderingCostMinor,
      unitCostMinor: item.unitCostMinor,
      annualHoldingRate: item.annualHoldingRate ?? defaultHoldingRate,
    });

    return {
      sku: item.sku,
      name: item.name,
      totalDemandUnits: stats.total,
      totalRevenueCogsMinor: skuRev,
      revenueSharePct: Number(revenueSharePct.toFixed(2)),
      cumulativeRevenuePct: Number(cumulativeRevenuePct.toFixed(2)),
      meanPeriodDemand: Number(stats.mean.toFixed(2)),
      stdDevPeriodDemand: Number(stats.stdDev.toFixed(2)),
      coefficientOfVariation: Number(stats.cv.toFixed(3)),
      abcClass,
      xyzClass,
      matrixCell,
      serviceLevelZ,
      recommendedSafetyStock,
      recommendedEoq,
      policyNote: POLICY_NOTES[matrixCell] ?? '',
    };
  });

  return {
    generatedAt: asOfIso,
    totalRevenueCogsMinor,
    items,
    matrixCounts,
  };
}

/**
 * Repository-backed ABC/XYZ analyzer reading historical SHIPMENT movements
 * grouped by calendar month (YYYY-MM) and current lot valuation costs.
 */
export class AbcXyzAnalyzer {
  private readonly repo: ExtendedRepo;

  constructor(repo: ExtendedRepo) {
    this.repo = repo;
  }

  public generateReport(config: AbcXyzConfig = {}, asOfIso: string = new Date().toISOString()): AbcXyzReport {
    const skus = this.repo.listSkus();
    const lots = this.repo.listLots({ includeDepleted: true });
    const shipments = this.repo.listMovements({ movementType: 'SHIPMENT', limit: 1000 });

    const months = new Set<string>();
    const demandMap = new Map<string, Map<string, number>>();
    for (const mv of shipments) {
      const monthKey = mv.recordedAt.slice(0, 7);
      months.add(monthKey);
      let skuBuckets = demandMap.get(mv.sku);
      if (!skuBuckets) {
        skuBuckets = new Map<string, number>();
        demandMap.set(mv.sku, skuBuckets);
      }
      skuBuckets.set(monthKey, (skuBuckets.get(monthKey) ?? 0) + Math.abs(mv.qtyDelta));
    }

    const sortedMonths = [...months].sort();
    const avgCostBySku = new Map<string, number>();
    const costAcc = new Map<string, { totalCost: number; count: number }>();
    for (const lot of lots) {
      const cur = costAcc.get(lot.sku) ?? { totalCost: 0, count: 0 };
      cur.totalCost += lot.unitCostMinor;
      cur.count += 1;
      costAcc.set(lot.sku, cur);
    }
    for (const [sku, acc] of costAcc) {
      avgCostBySku.set(sku, Math.round(acc.totalCost / acc.count));
    }

    const series: SkuDemandSeriesInput[] = skus.map((s) => {
      const skuBuckets = demandMap.get(s.sku);
      const periodDemands =
        sortedMonths.length > 0
          ? sortedMonths.map((m) => skuBuckets?.get(m) ?? 0)
          : [0];
      return {
        sku: s.sku,
        name: s.name,
        unitCostMinor: avgCostBySku.get(s.sku) ?? 1000,
        periodDemands,
      };
    });

    return analyzeAbcXyzFromSeries(series, config, asOfIso);
  }
}
