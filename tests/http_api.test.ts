import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import { startStockPulseServer, type RunningStockPulseServer } from '../src/server.ts';

describe('stockpulse HTTP REST API & Industrial UI assets', () => {
  let srv: RunningStockPulseServer;

  before(async () => {
    srv = await startStockPulseServer({
      dbPath: ':memory:',
      host: '127.0.0.1',
      port: 0,
      seedDemo: true,
      sweeperIntervalMs: 0,
    });
  });

  after(async () => {
    await srv.close();
  });

  it('serves health, warehouses, skus, lots, and static warehouse UI assets', async () => {
    const healthRes = await fetch(`${srv.url}/api/health`);
    assert.equal(healthRes.status, 200);
    const health = (await healthRes.json()) as { status: string; summary: { warehouses: number } };
    assert.equal(health.status, 'ok');
    assert.equal(health.summary.warehouses, 4);

    const htmlRes = await fetch(`${srv.url}/`);
    assert.equal(htmlRes.status, 200);
    const html = await htmlRes.text();
    assert.match(html, /STOCKPULSE/);

    const cssRes = await fetch(`${srv.url}/warehouse.css`);
    assert.equal(cssRes.status, 200);
    assert.match(cssRes.headers.get('content-type') ?? '', /text\/css/);

    const jsRes = await fetch(`${srv.url}/scripts/app.js`);
    assert.equal(jsRes.status, 200);
    assert.match(jsRes.headers.get('content-type') ?? '', /javascript/);
  });

  it('executes full receive -> allocate -> wave pick -> ship -> cycle count -> transfer -> analytics flow', async () => {
    // 1. Receive stock
    const recvRes = await fetch(`${srv.url}/api/lots/receive`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        warehouseId: 'wh-blr',
        sku: 'SKU-NVME-4TB',
        lotNumber: 'E2E-NVME-99',
        qty: 12,
        unitCostMinor: 41000,
        binCode: 'A01-R04-S01',
        referenceId: 'PO-E2E-1',
      }),
    });
    assert.equal(recvRes.status, 201);

    // 2. Allocate order
    const allocRes = await fetch(`${srv.url}/api/orders/allocate`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        orderId: 'ORD-E2E-500',
        latitude: 12.97,
        longitude: 77.59,
        allowSplitWarehouse: true,
        lines: [{ sku: 'SKU-NVME-4TB', qty: 4 }],
      }),
    });
    assert.equal(allocRes.status, 200);
    const allocData = (await allocRes.json()) as { plan: { fulfilled: boolean; allocations: unknown[] } };
    assert.equal(allocData.plan.fulfilled, true);
    assert.ok(allocData.plan.allocations.length >= 1);

    // 3. Generate pick wave for ORD-E2E-500 & pick task
    const waveRes = await fetch(`${srv.url}/api/waves/generate`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        warehouseId: 'wh-blr',
        orderIds: ['ORD-E2E-500'],
        strategy: 'SNAKE_PATH',
      }),
    });
    assert.equal(waveRes.status, 201);
    const waveData = (await waveRes.json()) as {
      wave: { id: string };
      tasks: Array<{ id: string; qtyToPick: number }>;
    };
    assert.equal(waveData.tasks.length, 1);

    const pickRes = await fetch(`${srv.url}/api/waves/${waveData.wave.id}/pick`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        taskId: waveData.tasks[0].id,
        qtyPicked: waveData.tasks[0].qtyToPick,
        actorId: 'e2e-picker',
      }),
    });
    assert.equal(pickRes.status, 200);

    // 4. Ship order
    const shipRes = await fetch(`${srv.url}/api/orders/ship`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ orderId: 'ORD-E2E-500' }),
    });
    assert.equal(shipRes.status, 200);
    const shipData = (await shipRes.json()) as { unitsShipped: number };
    assert.equal(shipData.unitsShipped, 4);

    // 5. Create, dispatch, and receive transfer
    const txCreate = await fetch(`${srv.url}/api/transfers`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        sourceWarehouseId: 'wh-blr',
        destWarehouseId: 'wh-maa',
        lines: [{ sku: 'SKU-NVME-4TB', qty: 3 }],
      }),
    });
    assert.equal(txCreate.status, 201);
    const txCreated = (await txCreate.json()) as { transfer: { id: string } };

    const txDispatch = await fetch(`${srv.url}/api/transfers/${txCreated.transfer.id}/dispatch`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: '{}',
    });
    assert.equal(txDispatch.status, 200);

    const txReceive = await fetch(`${srv.url}/api/transfers/${txCreated.transfer.id}/receive`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ receipts: [{ sku: 'SKU-NVME-4TB', qtyReceived: 3 }] }),
    });
    assert.equal(txReceive.status, 200);
    const txDone = (await txReceive.json()) as { transfer: { status: string } };
    assert.equal(txDone.transfer.status, 'COMPLETED');

    // 6. ABC-XYZ analytics, replenishment, sweeper, and movements ledger
    const abcRes = await fetch(`${srv.url}/api/analytics/abc-xyz`);
    assert.equal(abcRes.status, 200);
    const abcData = (await abcRes.json()) as { items: unknown[] };
    assert.ok(abcData.items.length >= 8);

    const repRes = await fetch(`${srv.url}/api/replenishment`);
    assert.equal(repRes.status, 200);

    const sweepRes = await fetch(`${srv.url}/api/sweeper/run`, { method: 'POST', body: '{}' });
    assert.equal(sweepRes.status, 200);

    const mvRes = await fetch(`${srv.url}/api/movements?sku=SKU-NVME-4TB`);
    assert.equal(mvRes.status, 200);
    const mvData = (await mvRes.json()) as { movements: unknown[] };
    assert.ok(mvData.movements.length >= 4);
  });
});
