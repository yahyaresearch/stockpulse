import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { extname, join, resolve } from 'node:path';
import { OrderAllocator } from '../allocator.ts';
import { SweeperCoordinator } from '../jobs/ttl_sweeper.ts';
import { AbcXyzAnalyzer } from '../modules/analytics/abc_xyz.ts';
import { BackorderEngine, type BackorderPriorityMode } from '../modules/backorders/backorder_engine.ts';
import { CrudEntityService } from '../modules/crud_entities.ts';
import { ReplenishmentEngine } from '../modules/reorders/replenishment.ts';
import { TransferService } from '../modules/transfers/transfer_service.ts';
import { WavePlanner } from '../modules/waves/wave_planner.ts';
import { OptimisticLockError, StockStorage } from '../storage.ts';
import type {
  CustomerTier, MovementType, ReorderStatus, TransferPriority, TransferStatus, ValuationMethod, WaveStrategy,
} from '../types.ts';
import { InventoryValuationService } from '../valuation.ts';
import { handleCrudRoutes } from './crud_routes.ts';
import { ExtendedRepo } from './extended_repo.ts';

export interface StockPulseAppContext {
  storage: StockStorage;
  repo: ExtendedRepo;
  crud: CrudEntityService;
  valuation: InventoryValuationService;
  allocator: OrderAllocator;
  transfers: TransferService;
  waves: WavePlanner;
  backorders: BackorderEngine;
  replenishment: ReplenishmentEngine;
  analytics: AbcXyzAnalyzer;
  sweeper: SweeperCoordinator;
  uiDir: string;
}

export function buildAppContext(storage: StockStorage, uiDir?: string): StockPulseAppContext {
  const repo = new ExtendedRepo(storage);
  const crud = new CrudEntityService(storage, repo);
  const valuation = new InventoryValuationService(storage);
  const allocator = new OrderAllocator(storage);
  const transfers = new TransferService(storage, repo);
  const waves = new WavePlanner(storage, repo);
  const backorders = new BackorderEngine(storage, repo);
  const replenishment = new ReplenishmentEngine(storage, repo);
  const analytics = new AbcXyzAnalyzer(repo);
  const sweeper = new SweeperCoordinator({
    storage, repo, allocator, transferService: transfers, backorderEngine: backorders, replenishment,
  });
  return {
    storage, repo, crud, valuation, allocator, transfers, waves, backorders, replenishment, analytics, sweeper,
    uiDir: uiDir ?? join(import.meta.dirname, '..', '..', 'ui'),
  };
}

class HttpError extends Error {
  public readonly statusCode: number;
  constructor(statusCode: number, message: string) {
    super(message);
    this.statusCode = statusCode;
  }
}

const MIME_TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
};

const sendJson = (res: ServerResponse, statusCode: number, payload: unknown): void => {
  res.writeHead(statusCode, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
  });
  res.end(JSON.stringify(payload));
};

async function readJsonBody<T = Record<string, unknown>>(req: IncomingMessage): Promise<T> {
  const chunks: Buffer[] = [];
  let totalBytes = 0;
  for await (const chunk of req) {
    const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    totalBytes += buf.length;
    if (totalBytes > 1_048_576) throw new HttpError(413, 'Request payload exceeds 1MB limit');
    chunks.push(buf);
  }
  const raw = Buffer.concat(chunks).toString('utf8').trim();
  if (!raw) return {} as T;
  try {
    return JSON.parse(raw) as T;
  } catch {
    throw new HttpError(400, 'Malformed JSON request body');
  }
}

function serveStaticUi(uiDir: string, pathname: string, res: ServerResponse): void {
  const relPath = pathname === '/' ? 'index.html' : pathname.replace(/^\/+/, '');
  const rootDir = resolve(uiDir);
  const target = resolve(rootDir, relPath);
  if (!target.startsWith(rootDir)) {
    sendJson(res, 403, { error: 'Forbidden static path' });
    return;
  }
  try {
    const content = readFileSync(target);
    res.writeHead(200, { 'Content-Type': MIME_TYPES[extname(target)] ?? 'application/octet-stream', 'X-Content-Type-Options': 'nosniff' });
    res.end(content);
  } catch {
    sendJson(res, 404, { error: `Asset not found: ${pathname}` });
  }
}

const reqStr = (value: unknown, field: string): string => {
  if (typeof value !== 'string' || value.trim().length === 0) throw new HttpError(400, `Field "${field}" must be a non-empty string`);
  return value.trim();
};

const optStr = (value: unknown, fallback?: string): string | undefined =>
  typeof value === 'string' && value.trim().length > 0 ? value.trim() : fallback;

export function createHttpServer(ctx: StockPulseAppContext): Server {
  return createServer(async (req, res) => {
    const method = (req.method ?? 'GET').toUpperCase();
    const url = new URL(req.url ?? '/', 'http://127.0.0.1');
    const path = url.pathname;

    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, DELETE, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
    if (method === 'OPTIONS') { res.writeHead(204); res.end(); return; }

    try {
      if (!path.startsWith('/api/')) {
        if (method !== 'GET') throw new HttpError(405, 'Method not allowed');
        serveStaticUi(ctx.uiDir, path, res);
        return;
      }

      if (await handleCrudRoutes({ method, path, url, req, res, crud: ctx.crud, sendJson, readJsonBody })) {
        return;
      }

      if (method === 'GET' && path === '/api/health') {
        sendJson(res, 200, { status: 'ok', service: 'stockpulse', nodeVersion: process.version, timestamp: new Date().toISOString(), summary: ctx.repo.getDashboardSummary() });
        return;
      }
      if (method === 'GET' && path === '/api/dashboard') {
        sendJson(res, 200, { summary: ctx.repo.getDashboardSummary(), recentSweeperRuns: ctx.repo.listSweeperRuns(5) });
        return;
      }
      if (method === 'GET' && path === '/api/warehouses') {
        sendJson(res, 200, { warehouses: ctx.repo.listAllWarehouses() });
        return;
      }
      if (method === 'POST' && path === '/api/warehouses') {
        const b = await readJsonBody(req);
        const wh = {
          id: optStr(b.id) ?? `wh-${randomUUID().slice(0, 6)}`, code: reqStr(b.code, 'code').toUpperCase(),
          name: reqStr(b.name, 'name'), regionCode: reqStr(b.regionCode ?? 'IN', 'regionCode'),
          latitude: Number(b.latitude ?? 12.97), longitude: Number(b.longitude ?? 77.59),
          priorityRank: Number(b.priorityRank ?? 100), isActive: b.isActive !== false, createdAt: new Date().toISOString(),
        };
        ctx.storage.insertWarehouse(wh);
        sendJson(res, 201, { warehouse: wh });
        return;
      }
      if (method === 'GET' && path === '/api/skus') {
        sendJson(res, 200, { skus: ctx.repo.listSkus() });
        return;
      }
      if (method === 'POST' && path === '/api/skus') {
        const b = await readJsonBody(req);
        const sku = {
          sku: reqStr(b.sku, 'sku').toUpperCase(), name: reqStr(b.name, 'name'),
          valuationMethod: (b.valuationMethod ?? 'FIFO') as ValuationMethod, requiresExpiry: Boolean(b.requiresExpiry),
          reorderPoint: Number(b.reorderPoint ?? 10), safetyStock: Number(b.safetyStock ?? 5), createdAt: new Date().toISOString(),
        };
        ctx.storage.insertSku(sku);
        sendJson(res, 201, { sku });
        return;
      }
      if (method === 'GET' && path === '/api/lots') {
        sendJson(res, 200, {
          lots: ctx.repo.listLots({
            warehouseId: url.searchParams.get('warehouseId') ?? undefined,
            sku: url.searchParams.get('sku') ?? undefined,
            includeDepleted: url.searchParams.get('includeDepleted') === 'true',
          }),
        });
        return;
      }
      if (method === 'POST' && path === '/api/lots/receive') {
        const b = await readJsonBody(req);
        const receivedAt = optStr(b.receivedAt) ?? new Date().toISOString();
        const warehouseId = reqStr(b.warehouseId, 'warehouseId');
        const sku = reqStr(b.sku, 'sku');
        const lot = ctx.valuation.receiveStock({
          warehouseId, sku, lotNumber: reqStr(b.lotNumber, 'lotNumber'),
          qty: Number(b.qty), unitCostMinor: Number(b.unitCostMinor), receivedAt,
          expiresAt: optStr(b.expiresAt) ?? null, referenceId: optStr(b.referenceId) ?? `PO-${Date.now()}`,
          actorId: optStr(b.actorId) ?? 'ops-receiver',
        });
        const binCode = optStr(b.binCode);
        if (binCode) ctx.waves.assignBinLocation({ warehouseId, sku, binCode });
        const releasedBackorders = b.autoReleaseBackorders === false
          ? []
          : ctx.backorders.releaseForStockArrival({ warehouseId, sku, asOfIso: receivedAt, actorId: 'auto-backorder-release' });
        sendJson(res, 201, { lot, releasedBackorders });
        return;
      }
      if (method === 'POST' && path === '/api/orders/allocate') {
        const b = await readJsonBody(req);
        const lines = Array.isArray(b.lines)
          ? b.lines.map((l: Record<string, unknown>) => ({ sku: reqStr(l.sku, 'lines[].sku'), qty: Number(l.qty) }))
          : [];
        const asOfIso = optStr(b.asOfIso) ?? new Date().toISOString();
        const orderId = reqStr(b.orderId, 'orderId');
        const plan = ctx.allocator.reserveOrder(
          {
            orderId, latitude: Number(b.latitude ?? 12.97), longitude: Number(b.longitude ?? 77.59),
            allowSplitWarehouse: b.allowSplitWarehouse !== false,
            reservationTtlMinutes: b.reservationTtlMinutes ? Number(b.reservationTtlMinutes) : 30,
          },
          lines, asOfIso, optStr(b.actorId) ?? 'oms-api',
        );
        const createdBackorders = !plan.fulfilled && b.enqueueBackorderOnShortfall
          ? plan.unfulfilledLines.map((short) => ctx.backorders.enqueueBackorder({
              orderId, sku: short.sku, qtyRequested: short.shortBy,
              customerTier: (b.customerTier ?? 'STANDARD') as CustomerTier, createdAt: asOfIso,
            }))
          : [];
        sendJson(res, plan.fulfilled ? 200 : 207, { plan, createdBackorders });
        return;
      }
      if (method === 'POST' && path === '/api/orders/ship') {
        const b = await readJsonBody(req);
        const unitsShipped = ctx.allocator.commitShipment(
          reqStr(b.orderId, 'orderId'), optStr(b.actorId) ?? 'packer-ops', optStr(b.shippedAtIso) ?? new Date().toISOString(),
        );
        sendJson(res, 200, { orderId: b.orderId, unitsShipped });
        return;
      }
      if (method === 'POST' && path === '/api/sweeper/run') {
        const b = await readJsonBody(req);
        const report = ctx.sweeper.runPass(
          optStr(b.asOfIso) ?? new Date().toISOString(), optStr(b.actorId) ?? 'manual-sweeper',
          { stuckTransferThresholdHours: b.stuckTransferThresholdHours ? Number(b.stuckTransferThresholdHours) : 48 },
        );
        sendJson(res, 200, report);
        return;
      }
      if (method === 'GET' && path === '/api/sweeper/runs') {
        sendJson(res, 200, { runs: ctx.repo.listSweeperRuns(25) });
        return;
      }
      if (method === 'POST' && path === '/api/cycle-count') {
        const b = await readJsonBody(req);
        const cycleCount = ctx.valuation.reconcileCycleCount({
          warehouseId: reqStr(b.warehouseId, 'warehouseId'), sku: reqStr(b.sku, 'sku'),
          countedQty: Number(b.countedQty), asOfIso: optStr(b.asOfIso) ?? new Date().toISOString(),
          actorId: optStr(b.actorId) ?? 'cycle-auditor', referenceId: optStr(b.referenceId) ?? `CC-${Date.now()}`,
        });
        sendJson(res, 200, { cycleCount });
        return;
      }
      if (method === 'GET' && path === '/api/transfers') {
        const status = (url.searchParams.get('status') ?? undefined) as TransferStatus | undefined;
        sendJson(res, 200, { transfers: ctx.repo.listTransfers(status).map((t) => ({ ...t, lines: ctx.repo.listTransferLines(t.id) })) });
        return;
      }
      if (method === 'POST' && path === '/api/transfers') {
        const b = await readJsonBody(req);
        const lines = Array.isArray(b.lines)
          ? b.lines.map((l: Record<string, unknown>) => ({ sku: reqStr(l.sku, 'lines[].sku'), qty: Number(l.qty) }))
          : [];
        sendJson(res, 201, ctx.transfers.createTransfer({
          sourceWarehouseId: reqStr(b.sourceWarehouseId, 'sourceWarehouseId'),
          destWarehouseId: reqStr(b.destWarehouseId, 'destWarehouseId'),
          priority: (b.priority ?? 'NORMAL') as TransferPriority,
          carrierCode: optStr(b.carrierCode), trackingRef: optStr(b.trackingRef),
          notes: optStr(b.notes), createdBy: optStr(b.createdBy) ?? 'ops-planner', lines,
        }));
        return;
      }
      const txAction = path.match(/^\/api\/transfers\/([^/]+)\/(dispatch|receive|cancel)$/);
      if (method === 'POST' && txAction) {
        const id = decodeURIComponent(txAction[1]);
        const b = await readJsonBody(req);
        if (txAction[2] === 'dispatch') {
          sendJson(res, 200, ctx.transfers.dispatchTransfer(id, optStr(b.actorId) ?? 'dispatcher', optStr(b.dispatchedAtIso) ?? new Date().toISOString()));
          return;
        }
        if (txAction[2] === 'receive') {
          const receipts = Array.isArray(b.receipts)
            ? b.receipts.map((r: Record<string, unknown>) => ({
                lineId: optStr(r.lineId), sku: reqStr(r.sku, 'receipts[].sku'),
                qtyReceived: Number(r.qtyReceived), destLotNumber: optStr(r.destLotNumber),
              }))
            : [];
          sendJson(res, 200, ctx.transfers.receiveTransfer(id, receipts, optStr(b.actorId) ?? 'dest-receiver', optStr(b.receivedAtIso) ?? new Date().toISOString()));
          return;
        }
        sendJson(res, 200, { transfer: ctx.transfers.cancelTransfer(id, optStr(b.actorId) ?? 'ops-planner', new Date().toISOString(), optStr(b.reason)) });
        return;
      }
      if (method === 'GET' && path === '/api/waves') {
        const warehouseId = url.searchParams.get('warehouseId') ?? undefined;
        sendJson(res, 200, { waves: ctx.repo.listWaves(warehouseId).map((w) => ({ ...w, tasks: ctx.repo.listWaveTasks(w.id) })) });
        return;
      }
      if (method === 'POST' && path === '/api/waves/generate') {
        const b = await readJsonBody(req);
        sendJson(res, 201, ctx.waves.generatePickWave({
          warehouseId: reqStr(b.warehouseId, 'warehouseId'),
          orderIds: Array.isArray(b.orderIds) ? b.orderIds.map(String) : undefined,
          maxTasks: b.maxTasks ? Number(b.maxTasks) : undefined,
          strategy: (b.strategy ?? 'SNAKE_PATH') as WaveStrategy,
          pickerId: optStr(b.pickerId), asOfIso: optStr(b.asOfIso) ?? new Date().toISOString(),
        }));
        return;
      }
      const waveMatch = path.match(/^\/api\/waves\/([^/]+)\/(start|pick)$/);
      if (method === 'POST' && waveMatch) {
        const waveId = decodeURIComponent(waveMatch[1]);
        const b = await readJsonBody(req);
        if (waveMatch[2] === 'start') {
          sendJson(res, 200, { wave: ctx.waves.startWave(waveId, reqStr(b.pickerId, 'pickerId'), optStr(b.startedAtIso) ?? new Date().toISOString()) });
          return;
        }
        sendJson(res, 200, ctx.waves.recordPickTask({
          waveIdOrNumber: waveId, taskId: reqStr(b.taskId, 'taskId'), qtyPicked: Number(b.qtyPicked),
          actorId: optStr(b.actorId) ?? 'picker-1', pickedAtIso: optStr(b.pickedAtIso) ?? new Date().toISOString(),
        }));
        return;
      }
      if (method === 'GET' && path === '/api/bins') {
        sendJson(res, 200, { bins: ctx.repo.listBins(url.searchParams.get('warehouseId') ?? undefined) });
        return;
      }
      if (method === 'POST' && path === '/api/bins') {
        const b = await readJsonBody(req);
        sendJson(res, 201, { bin: ctx.waves.assignBinLocation({ warehouseId: reqStr(b.warehouseId, 'warehouseId'), sku: reqStr(b.sku, 'sku'), binCode: reqStr(b.binCode, 'binCode'), isPrimary: b.isPrimary !== false }) });
        return;
      }
      if (method === 'GET' && path === '/api/backorders') {
        sendJson(res, 200, {
          backorders: ctx.backorders.listQueue({
            mode: (url.searchParams.get('mode') ?? 'VIP_WEIGHTED') as BackorderPriorityMode,
            sku: url.searchParams.get('sku') ?? undefined,
            includeClosed: url.searchParams.get('includeClosed') === 'true',
          }),
        });
        return;
      }
      if (method === 'POST' && path === '/api/backorders') {
        const b = await readJsonBody(req);
        sendJson(res, 201, {
          backorder: ctx.backorders.enqueueBackorder({
            orderId: reqStr(b.orderId, 'orderId'), sku: reqStr(b.sku, 'sku'), qtyRequested: Number(b.qtyRequested),
            preferredWarehouseId: optStr(b.preferredWarehouseId) ?? null,
            customerTier: (b.customerTier ?? 'STANDARD') as CustomerTier, notes: optStr(b.notes),
          }),
        });
        return;
      }
      if (method === 'POST' && path === '/api/backorders/release') {
        const b = await readJsonBody(req);
        sendJson(res, 200, {
          released: ctx.backorders.releaseForStockArrival({
            sku: optStr(b.sku), warehouseId: optStr(b.warehouseId),
            priorityMode: (b.priorityMode ?? 'VIP_WEIGHTED') as BackorderPriorityMode,
            actorId: optStr(b.actorId) ?? 'backorder-releaser',
          }),
        });
        return;
      }
      if (method === 'GET' && path === '/api/analytics/abc-xyz') {
        sendJson(res, 200, ctx.analytics.generateReport({}, new Date().toISOString()));
        return;
      }
      if (method === 'GET' && path === '/api/replenishment') {
        const status = (url.searchParams.get('status') ?? undefined) as ReorderStatus | undefined;
        sendJson(res, 200, { alerts: ctx.repo.listReorderAlerts(status) });
        return;
      }
      if (method === 'POST' && path === '/api/replenishment/scan') {
        const b = await readJsonBody(req);
        sendJson(res, 200, ctx.replenishment.scanAndGenerateAlerts({ warehouseId: optStr(b.warehouseId), sku: optStr(b.sku) }));
        return;
      }
      const reorderMatch = path.match(/^\/api\/replenishment\/([^/]+)\/status$/);
      if (method === 'POST' && reorderMatch) {
        const b = await readJsonBody(req);
        if (!ctx.replenishment.updateRequisitionStatus(decodeURIComponent(reorderMatch[1]), reqStr(b.status, 'status') as ReorderStatus)) {
          throw new HttpError(404, 'Replenishment alert not found');
        }
        sendJson(res, 200, { updated: true });
        return;
      }
      if (method === 'GET' && path === '/api/movements') {
        sendJson(res, 200, {
          movements: ctx.repo.listMovements({
            warehouseId: url.searchParams.get('warehouseId') ?? undefined,
            sku: url.searchParams.get('sku') ?? undefined,
            movementType: (url.searchParams.get('movementType') ?? undefined) as MovementType | undefined,
            limit: Number(url.searchParams.get('limit') ?? 120),
          }),
        });
        return;
      }
      throw new HttpError(404, `Unknown API route: ${method} ${path}`);
    } catch (err) {
      if (err instanceof HttpError) { sendJson(res, err.statusCode, { error: err.message }); return; }
      if (err instanceof OptimisticLockError) { sendJson(res, 409, { error: err.message }); return; }
      const message = err instanceof Error ? err.message : 'Internal server error';
      sendJson(res, /not found|Unknown/i.test(message) ? 404 : 400, { error: message });
    }
  });
}
