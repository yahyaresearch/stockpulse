import type { IncomingMessage, ServerResponse } from 'node:http';
import { CrudEntityError, type CrudEntityService, type ZoneType } from '../modules/crud_entities.ts';
import type { ValuationMethod } from '../types.ts';

export type JsonSender = (res: ServerResponse, statusCode: number, payload: unknown) => void;
export type BodyReader = (req: IncomingMessage) => Promise<Record<string, unknown>>;

/**
 * Handles REST CRUD routes for:
 * - /api/crud/warehouses (and /api/crud/warehouses/:id)
 * - /api/crud/skus       (and /api/crud/skus/:id)
 * - /api/crud/suppliers  (and /api/crud/suppliers/:id)
 * - /api/crud/zones      (and /api/crud/zones/:id)
 *
 * Returns `true` if the request was handled, `false` otherwise.
 */
export async function handleCrudRoutes(params: {
  method: string;
  path: string;
  url: URL;
  req: IncomingMessage;
  res: ServerResponse;
  crud: CrudEntityService;
  sendJson: JsonSender;
  readJsonBody: BodyReader;
}): Promise<boolean> {
  const { method, path, url, req, res, crud, sendJson, readJsonBody } = params;
  if (!path.startsWith('/api/crud/')) {
    return false;
  }

  try {
    const segments = path.replace(/^\/api\/crud\//, '').split('/').filter(Boolean);
    const resource = segments[0];
    const id = segments[1] ? decodeURIComponent(segments[1]) : undefined;

    if (resource === 'warehouses') {
      if (method === 'GET' && !id) {
        sendJson(res, 200, { warehouses: crud.listWarehouses() });
        return true;
      }
      if (method === 'GET' && id) {
        sendJson(res, 200, { warehouse: crud.getWarehouse(id) });
        return true;
      }
      if (method === 'POST' && !id) {
        const body = await readJsonBody(req);
        const created = crud.createWarehouse({
          id: typeof body.id === 'string' ? body.id : undefined,
          code: String(body.code ?? ''),
          name: String(body.name ?? ''),
          region: String(body.region ?? ''),
          latitude: body.latitude !== undefined ? Number(body.latitude) : undefined,
          longitude: body.longitude !== undefined ? Number(body.longitude) : undefined,
          isActive: body.isActive !== undefined ? Boolean(body.isActive) : undefined,
        });
        sendJson(res, 201, { warehouse: created });
        return true;
      }
      if (method === 'PUT' && id) {
        const body = await readJsonBody(req);
        const updated = crud.updateWarehouse(id, {
          code: typeof body.code === 'string' ? body.code : undefined,
          name: typeof body.name === 'string' ? body.name : undefined,
          region: typeof body.region === 'string' ? body.region : undefined,
          latitude: body.latitude !== undefined ? Number(body.latitude) : undefined,
          longitude: body.longitude !== undefined ? Number(body.longitude) : undefined,
          isActive: body.isActive !== undefined ? Boolean(body.isActive) : undefined,
        });
        sendJson(res, 200, { warehouse: updated });
        return true;
      }
      if (method === 'DELETE' && id) {
        sendJson(res, 200, crud.deleteWarehouse(id));
        return true;
      }
    }

    if (resource === 'skus') {
      if (method === 'GET' && !id) {
        sendJson(res, 200, { skus: crud.listSkus() });
        return true;
      }
      if (method === 'GET' && id) {
        sendJson(res, 200, { sku: crud.getSku(id) });
        return true;
      }
      if (method === 'POST' && !id) {
        const body = await readJsonBody(req);
        const created = crud.createSku({
          id: typeof body.id === 'string' ? body.id : undefined,
          code: String(body.code ?? ''),
          name: String(body.name ?? ''),
          category: typeof body.category === 'string' ? body.category : undefined,
          unitOfMeasure: typeof body.unitOfMeasure === 'string' ? body.unitOfMeasure : undefined,
          valuationMethod: body.valuationMethod as ValuationMethod | undefined,
          isPerishable: body.isPerishable !== undefined ? Boolean(body.isPerishable) : undefined,
          reorderPoint: body.reorderPoint !== undefined ? Number(body.reorderPoint) : undefined,
          reorderQuantity: body.reorderQuantity !== undefined ? Number(body.reorderQuantity) : undefined,
          unitCostCents: body.unitCostCents !== undefined ? Number(body.unitCostCents) : undefined,
        });
        sendJson(res, 201, { sku: created });
        return true;
      }
      if (method === 'PUT' && id) {
        const body = await readJsonBody(req);
        const updated = crud.updateSku(id, {
          code: typeof body.code === 'string' ? body.code : undefined,
          name: typeof body.name === 'string' ? body.name : undefined,
          category: typeof body.category === 'string' ? body.category : undefined,
          unitOfMeasure: typeof body.unitOfMeasure === 'string' ? body.unitOfMeasure : undefined,
          valuationMethod: body.valuationMethod as ValuationMethod | undefined,
          isPerishable: body.isPerishable !== undefined ? Boolean(body.isPerishable) : undefined,
          reorderPoint: body.reorderPoint !== undefined ? Number(body.reorderPoint) : undefined,
          reorderQuantity: body.reorderQuantity !== undefined ? Number(body.reorderQuantity) : undefined,
          unitCostCents: body.unitCostCents !== undefined ? Number(body.unitCostCents) : undefined,
        });
        sendJson(res, 200, { sku: updated });
        return true;
      }
      if (method === 'DELETE' && id) {
        sendJson(res, 200, crud.deleteSku(id));
        return true;
      }
    }

    if (resource === 'suppliers') {
      if (method === 'GET' && !id) {
        sendJson(res, 200, { suppliers: crud.listSuppliers() });
        return true;
      }
      if (method === 'GET' && id) {
        sendJson(res, 200, { supplier: crud.getSupplier(id) });
        return true;
      }
      if (method === 'POST' && !id) {
        const body = await readJsonBody(req);
        const created = crud.createSupplier({
          id: typeof body.id === 'string' ? body.id : undefined,
          code: String(body.code ?? ''),
          name: String(body.name ?? ''),
          contactName: typeof body.contactName === 'string' ? body.contactName : undefined,
          contactEmail: typeof body.contactEmail === 'string' ? body.contactEmail : undefined,
          contactPhone: typeof body.contactPhone === 'string' ? body.contactPhone : undefined,
          leadTimeDays: body.leadTimeDays !== undefined ? Number(body.leadTimeDays) : undefined,
          paymentTerms: typeof body.paymentTerms === 'string' ? body.paymentTerms : undefined,
          currency: typeof body.currency === 'string' ? body.currency : undefined,
          rating: body.rating !== undefined ? Number(body.rating) : undefined,
          isActive: body.isActive !== undefined ? Boolean(body.isActive) : undefined,
          notes: typeof body.notes === 'string' ? body.notes : undefined,
        });
        sendJson(res, 201, { supplier: created });
        return true;
      }
      if (method === 'PUT' && id) {
        const body = await readJsonBody(req);
        const updated = crud.updateSupplier(id, {
          code: typeof body.code === 'string' ? body.code : undefined,
          name: typeof body.name === 'string' ? body.name : undefined,
          contactName: typeof body.contactName === 'string' ? body.contactName : undefined,
          contactEmail: typeof body.contactEmail === 'string' ? body.contactEmail : undefined,
          contactPhone: typeof body.contactPhone === 'string' ? body.contactPhone : undefined,
          leadTimeDays: body.leadTimeDays !== undefined ? Number(body.leadTimeDays) : undefined,
          paymentTerms: typeof body.paymentTerms === 'string' ? body.paymentTerms : undefined,
          currency: typeof body.currency === 'string' ? body.currency : undefined,
          rating: body.rating !== undefined ? Number(body.rating) : undefined,
          isActive: body.isActive !== undefined ? Boolean(body.isActive) : undefined,
          notes: typeof body.notes === 'string' ? body.notes : undefined,
        });
        sendJson(res, 200, { supplier: updated });
        return true;
      }
      if (method === 'DELETE' && id) {
        sendJson(res, 200, crud.deleteSupplier(id));
        return true;
      }
    }

    if (resource === 'zones') {
      if (method === 'GET' && !id) {
        const warehouseId = url.searchParams.get('warehouseId') ?? undefined;
        sendJson(res, 200, { zones: crud.listZones(warehouseId) });
        return true;
      }
      if (method === 'GET' && id) {
        sendJson(res, 200, { zone: crud.getZone(id) });
        return true;
      }
      if (method === 'POST' && !id) {
        const body = await readJsonBody(req);
        const created = crud.createZone({
          id: typeof body.id === 'string' ? body.id : undefined,
          warehouseId: String(body.warehouseId ?? ''),
          code: String(body.code ?? ''),
          name: String(body.name ?? ''),
          zoneType: body.zoneType as ZoneType | undefined,
          temperatureMinC: body.temperatureMinC !== undefined && body.temperatureMinC !== null ? Number(body.temperatureMinC) : null,
          temperatureMaxC: body.temperatureMaxC !== undefined && body.temperatureMaxC !== null ? Number(body.temperatureMaxC) : null,
          maxPallets: body.maxPallets !== undefined ? Number(body.maxPallets) : undefined,
          isActive: body.isActive !== undefined ? Boolean(body.isActive) : undefined,
        });
        sendJson(res, 201, { zone: created });
        return true;
      }
      if (method === 'PUT' && id) {
        const body = await readJsonBody(req);
        const updated = crud.updateZone(id, {
          warehouseId: typeof body.warehouseId === 'string' ? body.warehouseId : undefined,
          code: typeof body.code === 'string' ? body.code : undefined,
          name: typeof body.name === 'string' ? body.name : undefined,
          zoneType: body.zoneType as ZoneType | undefined,
          temperatureMinC: body.temperatureMinC !== undefined ? (body.temperatureMinC === null ? null : Number(body.temperatureMinC)) : undefined,
          temperatureMaxC: body.temperatureMaxC !== undefined ? (body.temperatureMaxC === null ? null : Number(body.temperatureMaxC)) : undefined,
          maxPallets: body.maxPallets !== undefined ? Number(body.maxPallets) : undefined,
          isActive: body.isActive !== undefined ? Boolean(body.isActive) : undefined,
        });
        sendJson(res, 200, { zone: updated });
        return true;
      }
      if (method === 'DELETE' && id) {
        sendJson(res, 200, crud.deleteZone(id));
        return true;
      }
    }

    sendJson(res, 404, { error: `Unknown CRUD endpoint: ${method} ${path}` });
    return true;
  } catch (error) {
    if (error instanceof CrudEntityError) {
      sendJson(res, error.statusCode, { error: error.message });
      return true;
    }
    throw error;
  }
}
