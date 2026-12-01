import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import { startStockPulseServer, type RunningStockPulseServer } from '../src/server.ts';

describe('stockpulse CRUD REST API (/api/crud/*)', () => {
  let srv: RunningStockPulseServer;
  let baseUrl = '';

  before(async () => {
    srv = await startStockPulseServer({
      dbPath: ':memory:',
      host: '127.0.0.1',
      port: 0,
      seedDemo: true,
      sweeperIntervalMs: 0,
    });
    baseUrl = srv.url;
  });

  after(async () => {
    await srv.close();
  });

  async function req(method: string, path: string, body?: unknown) {
    const res = await fetch(`${baseUrl}${path}`, {
      method,
      headers: { 'Content-Type': 'application/json' },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
    const data = await res.json();
    return { status: res.status, data };
  }

  it('performs full CRUD on /api/crud/warehouses', async () => {
    const createRes = await req('POST', '/api/crud/warehouses', {
      code: 'WH-CRUD-01',
      name: 'Dallas Test Hub',
      region: 'US-SOUTH',
      latitude: 32.7767,
      longitude: -96.797,
    });
    assert.equal(createRes.status, 201);
    const id = createRes.data.warehouse.id;
    assert.equal(createRes.data.warehouse.code, 'WH-CRUD-01');

    const listRes = await req('GET', '/api/crud/warehouses');
    assert.equal(listRes.status, 200);
    assert.ok(listRes.data.warehouses.some((w: { id: string }) => w.id === id));

    const updateRes = await req('PUT', `/api/crud/warehouses/${id}`, {
      name: 'Dallas Updated Hub',
    });
    assert.equal(updateRes.status, 200);
    assert.equal(updateRes.data.warehouse.name, 'Dallas Updated Hub');

    const delRes = await req('DELETE', `/api/crud/warehouses/${id}`);
    assert.equal(delRes.status, 200);
    assert.equal(delRes.data.deleted, true);
  });

  it('performs full CRUD on /api/crud/skus', async () => {
    const createRes = await req('POST', '/api/crud/skus', {
      code: 'SKU-CRUD-99',
      name: 'Thermal Gel Pack',
      category: 'COLD-CHAIN',
      unitOfMeasure: 'BOX',
      valuationMethod: 'FEFO',
      reorderPoint: 30,
      reorderQuantity: 120,
    });
    assert.equal(createRes.status, 201);
    const id = createRes.data.sku.id;
    assert.equal(createRes.data.sku.code, 'SKU-CRUD-99');

    const getRes = await req('GET', `/api/crud/skus/${id}`);
    assert.equal(getRes.status, 200);
    assert.equal(getRes.data.sku.category, 'COLD-CHAIN');

    const updateRes = await req('PUT', `/api/crud/skus/${id}`, {
      reorderPoint: 45,
      name: 'Thermal Gel Pack v2',
    });
    assert.equal(updateRes.status, 200);
    assert.equal(updateRes.data.sku.reorderPoint, 45);
    assert.equal(updateRes.data.sku.name, 'Thermal Gel Pack v2');

    const delRes = await req('DELETE', `/api/crud/skus/${id}`);
    assert.equal(delRes.status, 200);
    assert.equal(delRes.data.deleted, true);
  });

  it('performs full CRUD on /api/crud/suppliers', async () => {
    const createRes = await req('POST', '/api/crud/suppliers', {
      code: 'SUP-TEST-01',
      name: 'MedLine Cold Supply',
      contactName: 'Jordan Lee',
      contactEmail: 'jordan@medline.example',
      leadTimeDays: 5,
      paymentTerms: 'NET30',
    });
    assert.equal(createRes.status, 201);
    const id = createRes.data.supplier.id;

    const listRes = await req('GET', '/api/crud/suppliers');
    assert.equal(listRes.status, 200);
    assert.ok(listRes.data.suppliers.length >= 1);

    const updateRes = await req('PUT', `/api/crud/suppliers/${id}`, {
      leadTimeDays: 3,
      rating: 4.95,
    });
    assert.equal(updateRes.status, 200);
    assert.equal(updateRes.data.supplier.leadTimeDays, 3);

    const delRes = await req('DELETE', `/api/crud/suppliers/${id}`);
    assert.equal(delRes.status, 200);
    assert.equal(delRes.data.deleted, true);
  });

  it('performs full CRUD on /api/crud/zones', async () => {
    const whRes = await req('POST', '/api/crud/warehouses', {
      code: 'WH-ZONE-HOST',
      name: 'Zone Host Hub',
      region: 'US-EAST',
    });
    const whId = whRes.data.warehouse.id;

    const createRes = await req('POST', '/api/crud/zones', {
      warehouseId: whId,
      code: 'Z-FROZEN-01',
      name: 'Deep Freeze Bay 1',
      zoneType: 'FROZEN',
      temperatureMinC: -25,
      temperatureMaxC: -18,
      maxPallets: 250,
    });
    assert.equal(createRes.status, 201);
    const zoneId = createRes.data.zone.id;

    const listRes = await req('GET', `/api/crud/zones?warehouseId=${whId}`);
    assert.equal(listRes.status, 200);
    assert.equal(listRes.data.zones.length, 1);

    const updateRes = await req('PUT', `/api/crud/zones/${zoneId}`, {
      maxPallets: 300,
    });
    assert.equal(updateRes.status, 200);
    assert.equal(updateRes.data.zone.maxPallets, 300);

    const delRes = await req('DELETE', `/api/crud/zones/${zoneId}`);
    assert.equal(delRes.status, 200);
    assert.equal(delRes.data.deleted, true);
  });
});
