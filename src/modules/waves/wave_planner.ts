import { randomUUID } from 'node:crypto';
import type { ExtendedRepo } from '../../api/extended_repo.ts';
import type { StockStorage } from '../../storage.ts';
import type {
  PickTaskRecord,
  PickWaveRecord,
  SkuBinLocationRecord,
  WaveStrategy,
  WaveWithTasks,
} from '../../types.ts';

export interface ParsedBinLocation {
  binCode: string;
  aisle: string;
  rack: number;
  shelf: number;
}

export interface GenerateWaveInput {
  warehouseId: string;
  orderIds?: string[];
  maxTasks?: number;
  strategy?: WaveStrategy;
  pickerId?: string;
  asOfIso?: string;
}

/**
 * Parses standard warehouse bin coordinates such as "A02-R04-S03" or "B1-2-3"
 * into sortable aisle -> rack -> shelf segments.
 */
export function parseBinCode(binCode: string): ParsedBinLocation {
  const normalized = binCode.trim().toUpperCase();
  const match = normalized.match(/^([A-Z]+\d*)-R?(\d+)-S?(\d+)$/);
  if (match) {
    return {
      binCode: normalized,
      aisle: match[1],
      rack: Number(match[2]),
      shelf: Number(match[3]),
    };
  }
  return {
    binCode: normalized || 'Z99-R00-S00',
    aisle: normalized.slice(0, 3) || 'Z99',
    rack: 0,
    shelf: 0,
  };
}

/**
 * Orders pick tasks along a warehouse floor path.
 * In SNAKE_PATH mode, odd-indexed aisles reverse rack/shelf order so pickers
 * serpentine back up adjacent aisles without deadheading.
 */
export function sortPickTasksByPath<T extends { aisle: string; rack: number; shelf: number; sku: string; orderId: string }>(
  tasks: T[],
  strategy: WaveStrategy = 'SNAKE_PATH',
): T[] {
  const uniqueAisles = [...new Set(tasks.map((t) => t.aisle))].sort((a, b) =>
    a.localeCompare(b, undefined, { numeric: true }),
  );
  const aisleIndex = new Map<string, number>();
  uniqueAisles.forEach((aisle, idx) => aisleIndex.set(aisle, idx));

  return [...tasks].sort((a, b) => {
    const idxA = aisleIndex.get(a.aisle) ?? 0;
    const idxB = aisleIndex.get(b.aisle) ?? 0;
    if (idxA !== idxB) {
      return idxA - idxB;
    }

    const reverseDirection = strategy === 'SNAKE_PATH' && idxA % 2 === 1;
    if (a.rack !== b.rack) {
      return reverseDirection ? b.rack - a.rack : a.rack - b.rack;
    }
    if (a.shelf !== b.shelf) {
      return reverseDirection ? b.shelf - a.shelf : a.shelf - b.shelf;
    }
    if (a.sku !== b.sku) {
      return a.sku.localeCompare(b.sku);
    }
    return a.orderId.localeCompare(b.orderId);
  });
}

/**
 * Warehouse Pick-Wave Planner: groups active reservations into floor pick waves,
 * resolves bin coordinates, sorts tasks via snake-path routing, and tracks execution.
 */
export class WavePlanner {
  private readonly storage: StockStorage;
  private readonly repo: ExtendedRepo;

  constructor(storage: StockStorage, repo: ExtendedRepo) {
    this.storage = storage;
    this.repo = repo;
  }

  public assignBinLocation(params: {
    warehouseId: string;
    sku: string;
    binCode: string;
    isPrimary?: boolean;
    updatedAt?: string;
  }): SkuBinLocationRecord {
    const parsed = parseBinCode(params.binCode);
    const record: SkuBinLocationRecord = {
      id: randomUUID(),
      warehouseId: params.warehouseId,
      sku: params.sku,
      binCode: parsed.binCode,
      aisle: parsed.aisle,
      rack: parsed.rack,
      shelf: parsed.shelf,
      isPrimary: params.isPrimary ?? true,
      updatedAt: params.updatedAt ?? new Date().toISOString(),
    };
    this.repo.upsertBinLocation(record);
    return record;
  }

  public generatePickWave(input: GenerateWaveInput): WaveWithTasks {
    const wh = this.repo.getWarehouseById(input.warehouseId);
    if (!wh) {
      throw new Error(`Unknown warehouse: ${input.warehouseId}`);
    }

    const now = input.asOfIso ?? new Date().toISOString();
    const strategy: WaveStrategy = input.strategy ?? 'SNAKE_PATH';
    const maxTasks = input.maxTasks ?? 50;
    const filterOrderSet = input.orderIds && input.orderIds.length > 0 ? new Set(input.orderIds) : null;

    return this.storage.transaction(() => {
      const assignedResIds = this.repo.listAssignedReservationIds();
      const activeReservations = this.repo
        .listActiveReservations(input.warehouseId)
        .filter((res) => !assignedResIds.has(res.id))
        .filter((res) => !filterOrderSet || filterOrderSet.has(res.orderId))
        .slice(0, maxTasks);

      if (activeReservations.length === 0) {
        throw new Error(`No unassigned active reservations available for wave in ${wh.code}`);
      }

      const waveId = randomUUID();
      const waveNumber = `WV-${wh.code}-${now.slice(11, 19).replaceAll(':', '')}-${waveId.slice(0, 4).toUpperCase()}`;

      const draftTasks = activeReservations.map((res) => {
        const lot = this.storage.getLotById(res.lotId);
        const bin = this.repo.getPrimaryBin(input.warehouseId, res.sku);
        const parsed = bin
          ? { binCode: bin.binCode, aisle: bin.aisle, rack: bin.rack, shelf: bin.shelf }
          : parseBinCode('Z99-R00-S00');

        return {
          id: randomUUID(),
          waveId,
          orderId: res.orderId,
          reservationId: res.id,
          sku: res.sku,
          lotId: res.lotId,
          lotNumber: lot?.lotNumber ?? 'UNKNOWN-LOT',
          binCode: parsed.binCode,
          aisle: parsed.aisle,
          rack: parsed.rack,
          shelf: parsed.shelf,
          sequenceNo: 1,
          qtyToPick: res.qty,
          qtyPicked: 0,
          status: 'PENDING' as const,
          pickedBy: null,
          pickedAt: null,
        };
      });

      const sortedTasks: PickTaskRecord[] = sortPickTasksByPath(draftTasks, strategy).map((task, idx) => ({
        ...task,
        sequenceNo: idx + 1,
      }));

      const wave: PickWaveRecord = {
        id: waveId,
        waveNumber,
        warehouseId: input.warehouseId,
        status: input.pickerId ? 'IN_PROGRESS' : 'PLANNED',
        strategy,
        pickerId: input.pickerId ?? null,
        totalTasks: sortedTasks.length,
        completedTasks: 0,
        createdAt: now,
        startedAt: input.pickerId ? now : null,
        completedAt: null,
      };

      this.repo.insertPickWave(wave, sortedTasks);
      return { wave, tasks: sortedTasks };
    });
  }

  public startWave(waveIdOrNumber: string, pickerId: string, startedAtIso: string = new Date().toISOString()): PickWaveRecord {
    const wave = this.repo.getWave(waveIdOrNumber);
    if (!wave) {
      throw new Error(`Wave not found: ${waveIdOrNumber}`);
    }
    if (wave.status !== 'PLANNED') {
      throw new Error(`Wave ${wave.waveNumber} cannot start from status ${wave.status}`);
    }
    const updated: PickWaveRecord = {
      ...wave,
      status: 'IN_PROGRESS',
      pickerId,
      startedAt: startedAtIso,
    };
    this.repo.updateWaveStatus(updated);
    return updated;
  }

  public recordPickTask(params: {
    waveIdOrNumber: string;
    taskId: string;
    qtyPicked: number;
    actorId: string;
    pickedAtIso?: string;
  }): WaveWithTasks {
    const pickedAt = params.pickedAtIso ?? new Date().toISOString();
    return this.storage.transaction(() => {
      const wave = this.repo.getWave(params.waveIdOrNumber);
      if (!wave) {
        throw new Error(`Wave not found: ${params.waveIdOrNumber}`);
      }
      if (wave.status === 'COMPLETED' || wave.status === 'CANCELLED') {
        throw new Error(`Wave ${wave.waveNumber} is already ${wave.status}`);
      }
      const tasks = this.repo.listWaveTasks(wave.id);
      const task = tasks.find((t) => t.id === params.taskId);
      if (!task) {
        throw new Error(`Pick task ${params.taskId} not found in wave ${wave.waveNumber}`);
      }
      if (!Number.isSafeInteger(params.qtyPicked) || params.qtyPicked < 0 || params.qtyPicked > task.qtyToPick) {
        throw new Error(`Invalid picked quantity ${params.qtyPicked} for task expecting ${task.qtyToPick}`);
      }

      task.qtyPicked = params.qtyPicked;
      task.status = params.qtyPicked === task.qtyToPick ? 'PICKED' : 'SHORT';
      task.pickedBy = params.actorId;
      task.pickedAt = pickedAt;
      this.repo.updatePickTask(task);

      const completedTasks = tasks.filter((t) => t.status === 'PICKED' || t.status === 'SHORT').length;
      const allDone = completedTasks === tasks.length;
      const updatedWave: PickWaveRecord = {
        ...wave,
        status: allDone ? 'COMPLETED' : 'IN_PROGRESS',
        pickerId: wave.pickerId ?? params.actorId,
        startedAt: wave.startedAt ?? pickedAt,
        completedTasks,
        completedAt: allDone ? pickedAt : null,
      };
      this.repo.updateWaveStatus(updatedWave);
      return { wave: updatedWave, tasks };
    });
  }

  public getWaveWithTasks(idOrNumber: string): WaveWithTasks | null {
    const wave = this.repo.getWave(idOrNumber);
    if (!wave) {
      return null;
    }
    return {
      wave,
      tasks: this.repo.listWaveTasks(wave.id),
    };
  }
}
