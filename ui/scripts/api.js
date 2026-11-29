export async function apiRequest(path, options = {}) {
  const res = await fetch(path, {
    headers: { 'Content-Type': 'application/json', ...(options.headers ?? {}) },
    ...options,
  });
  const text = await res.text();
  const data = text ? JSON.parse(text) : {};
  if (!res.ok) {
    throw new Error(data.error || `HTTP ${res.status}`);
  }
  return data;
}

export const StockPulseApi = {
  health: () => apiRequest('/api/health'),
  dashboard: () => apiRequest('/api/dashboard'),
  warehouses: () => apiRequest('/api/warehouses'),
  skus: () => apiRequest('/api/skus'),
  lots: (warehouseId = '', sku = '') => {
    const q = new URLSearchParams();
    if (warehouseId) q.set('warehouseId', warehouseId);
    if (sku) q.set('sku', sku);
    return apiRequest(`/api/lots?${q.toString()}`);
  },
  bins: (warehouseId = '') => apiRequest(`/api/bins${warehouseId ? `?warehouseId=${encodeURIComponent(warehouseId)}` : ''}`),
  receiveLot: (payload) => apiRequest('/api/lots/receive', { method: 'POST', body: JSON.stringify(payload) }),
  cycleCount: (payload) => apiRequest('/api/cycle-count', { method: 'POST', body: JSON.stringify(payload) }),
  allocateOrder: (payload) => apiRequest('/api/orders/allocate', { method: 'POST', body: JSON.stringify(payload) }),
  shipOrder: (payload) => apiRequest('/api/orders/ship', { method: 'POST', body: JSON.stringify(payload) }),
  runSweeper: () => apiRequest('/api/sweeper/run', { method: 'POST', body: JSON.stringify({}) }),
  sweeperRuns: () => apiRequest('/api/sweeper/runs'),
  transfers: () => apiRequest('/api/transfers'),
  createTransfer: (payload) => apiRequest('/api/transfers', { method: 'POST', body: JSON.stringify(payload) }),
  dispatchTransfer: (id) => apiRequest(`/api/transfers/${encodeURIComponent(id)}/dispatch`, { method: 'POST', body: '{}' }),
  receiveTransfer: (id, receipts) =>
    apiRequest(`/api/transfers/${encodeURIComponent(id)}/receive`, { method: 'POST', body: JSON.stringify({ receipts }) }),
  cancelTransfer: (id) => apiRequest(`/api/transfers/${encodeURIComponent(id)}/cancel`, { method: 'POST', body: '{}' }),
  waves: (warehouseId = '') => apiRequest(`/api/waves${warehouseId ? `?warehouseId=${encodeURIComponent(warehouseId)}` : ''}`),
  generateWave: (payload) => apiRequest('/api/waves/generate', { method: 'POST', body: JSON.stringify(payload) }),
  startWave: (id, pickerId) =>
    apiRequest(`/api/waves/${encodeURIComponent(id)}/start`, { method: 'POST', body: JSON.stringify({ pickerId }) }),
  pickTask: (waveId, taskId, qtyPicked) =>
    apiRequest(`/api/waves/${encodeURIComponent(waveId)}/pick`, {
      method: 'POST',
      body: JSON.stringify({ taskId, qtyPicked }),
    }),
  backorders: (mode = 'VIP_WEIGHTED') => apiRequest(`/api/backorders?mode=${encodeURIComponent(mode)}`),
  releaseBackorders: (mode = 'VIP_WEIGHTED') =>
    apiRequest('/api/backorders/release', { method: 'POST', body: JSON.stringify({ priorityMode: mode }) }),
  abcXyz: () => apiRequest('/api/analytics/abc-xyz'),
  replenishment: () => apiRequest('/api/replenishment'),
  scanReplenishment: () => apiRequest('/api/replenishment/scan', { method: 'POST', body: '{}' }),
  updateReorderStatus: (id, status) =>
    apiRequest(`/api/replenishment/${encodeURIComponent(id)}/status`, {
      method: 'POST',
      body: JSON.stringify({ status }),
    }),
  movements: (movementType = '', warehouseId = '') => {
    const q = new URLSearchParams({ limit: '100' });
    if (movementType) q.set('movementType', movementType);
    if (warehouseId) q.set('warehouseId', warehouseId);
    return apiRequest(`/api/movements?${q.toString()}`);
  },
};

export function formatMinorCurrency(minor) {
  const major = Number(minor || 0) / 100;
  return `₹${major.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

export function escHtml(str) {
  return String(str ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');
}
