import { StockPulseApi, escHtml, formatMinorCurrency } from './api.js';
import { initCrudViews } from './crud_views.js';
import { initScannerView } from './scanner_view.js';

const $ = (id) => document.getElementById(id);

const state = {
  warehouses: [], skus: [], lots: [], bins: [], transfers: [], waves: [],
  backorders: [], abcReport: null, alerts: [], movements: [], sweeperRuns: [], selectedHubId: '',
  whCode(id) { return this.warehouses.find((w) => w.id === id)?.code || id; },
};

function notify(message, isError = false) {
  const el = document.createElement('div');
  el.className = `toast${isError ? ' error' : ''}`;
  el.textContent = message;
  $('toast-tray').appendChild(el);
  setTimeout(() => el.remove(), 4200);
}

function populateSelects() {
  const whOpts = state.warehouses.map((w) => `<option value="${escHtml(w.id)}">${escHtml(w.code)} — ${escHtml(w.name)}</option>`).join('');
  const skuOpts = state.skus.map((s) => `<option value="${escHtml(s.sku)}">${escHtml(s.sku)} (${escHtml(s.valuationMethod)})</option>`).join('');

  const globalHub = $('global-hub-select');
  const prevHub = globalHub.value;
  globalHub.innerHTML = `<option value="">ALL HUBS</option>${whOpts}`;
  globalHub.value = prevHub;

  ['recv-wh', 'cc-wh', 'tx-src-wh', 'tx-dst-wh', 'wave-wh-select'].forEach((id) => {
    const el = $(id);
    if (!el) return;
    const prev = el.value;
    el.innerHTML = whOpts;
    if (prev) el.value = prev;
    else if (id === 'tx-dst-wh' && state.warehouses[1]) el.value = state.warehouses[1].id;
  });

  ['recv-sku', 'cc-sku', 'oms-sku', 'tx-sku'].forEach((id) => {
    const el = $(id);
    if (!el) return;
    const prev = el.value;
    el.innerHTML = skuOpts;
    if (prev) el.value = prev;
  });
}

function renderDashboard(summary) {
  $('kpi-avail').textContent = summary.totalAvailableUnits.toLocaleString();
  $('kpi-reserved').textContent = summary.totalReservedUnits.toLocaleString();
  $('kpi-value').textContent = formatMinorCurrency(summary.totalInventoryValueMinor);
  $('kpi-transfers').textContent = String(summary.activeTransfers);
  $('kpi-waves').textContent = String(summary.openPickWaves);
  $('kpi-alerts').textContent = `${summary.openBackorders} / ${summary.openReorderAlerts}`;
}

function renderLots() {
  const filtered = state.lots.filter((l) => !state.selectedHubId || l.warehouseId === state.selectedHubId);
  $('lots-count-badge').textContent = `${filtered.length} LOTS`;
  $('lots-tbody').innerHTML = filtered.map((l) => `<tr>
    <td class="mono">${escHtml(state.whCode(l.warehouseId))}</td>
    <td class="mono">${escHtml(l.sku)}</td>
    <td class="mono">${escHtml(l.lotNumber)}</td>
    <td class="mono">${l.qtyAvailable} / ${l.qtyReserved}</td>
    <td class="mono">${formatMinorCurrency(l.unitCostMinor)}</td>
    <td class="mono">${l.expiresAt ? escHtml(l.expiresAt.slice(0, 10)) : '—'}</td>
  </tr>`).join('');
}

function renderBackorders() {
  $('backorders-tbody').innerHTML = state.backorders.length === 0
    ? '<tr><td colspan="6" class="muted">No open backorders in queue.</td></tr>'
    : state.backorders.map((bo) => `<tr>
        <td class="mono">${escHtml(bo.orderId)}</td>
        <td class="mono">${escHtml(bo.sku)}</td>
        <td><span class="badge ${bo.customerTier === 'VIP' ? 'badge-amber' : 'badge-cyan'}">${escHtml(bo.customerTier)}</span></td>
        <td class="mono">${bo.qtyRequested} / ${bo.qtyFulfilled}</td>
        <td class="mono">${Math.round(bo.priorityScore)}</td>
        <td><span class="badge">${escHtml(bo.status)}</span></td>
      </tr>`).join('');
}

function renderTransfers() {
  $('transfers-count-badge').textContent = `${state.transfers.length} TRANSFERS`;
  const container = $('transfers-list');
  container.innerHTML = state.transfers.length === 0
    ? '<p class="muted">No inter-warehouse transfers created yet.</p>'
    : state.transfers.map((tx) => {
        const cls = tx.status === 'COMPLETED' ? 'badge-emerald' : tx.status === 'DRAFT' ? 'badge-amber' : 'badge-cyan';
        const linesHtml = (tx.lines || []).map((l) =>
          `<div class="mono">${escHtml(l.sku)}: req ${l.qtyRequested} | disp ${l.qtyDispatched} | recv ${l.qtyReceived} @ ${formatMinorCurrency(l.unitCostMinor)}</div>`,
        ).join('');
        return `<div class="stack-card">
          <div class="stack-card-head">
            <div><strong class="mono">${escHtml(tx.transferNumber)}</strong> <span class="muted">(${escHtml(state.whCode(tx.sourceWarehouseId))} → ${escHtml(state.whCode(tx.destWarehouseId))})</span></div>
            <span class="badge ${cls}">${escHtml(tx.status)}</span>
          </div>
          <div style="margin-bottom:8px;font-size:12px;">${linesHtml}</div>
          <div class="inline-controls">
            ${tx.status === 'DRAFT' ? `<button class="ops-btn btn-amber compact" data-tx-dispatch="${escHtml(tx.id)}">DISPATCH</button><button class="ops-btn btn-outline compact" data-tx-cancel="${escHtml(tx.id)}">CANCEL</button>` : ''}
            ${tx.status === 'IN_TRANSIT' || tx.status === 'PARTIAL_RECEIVED' ? `<button class="ops-btn btn-cyan compact" data-tx-receive="${escHtml(tx.id)}">RECEIVE REMAINING</button>` : ''}
          </div>
        </div>`;
      }).join('');

  container.querySelectorAll('[data-tx-dispatch]').forEach((btn) => btn.addEventListener('click', async () => {
    try { await StockPulseApi.dispatchTransfer(btn.getAttribute('data-tx-dispatch')); notify('Transfer dispatched'); await refreshAll(); }
    catch (err) { notify(err.message, true); }
  }));
  container.querySelectorAll('[data-tx-cancel]').forEach((btn) => btn.addEventListener('click', async () => {
    try { await StockPulseApi.cancelTransfer(btn.getAttribute('data-tx-cancel')); notify('Draft transfer cancelled'); await refreshAll(); }
    catch (err) { notify(err.message, true); }
  }));
  container.querySelectorAll('[data-tx-receive]').forEach((btn) => btn.addEventListener('click', async () => {
    const tx = state.transfers.find((t) => t.id === btn.getAttribute('data-tx-receive'));
    if (!tx) return;
    const receipts = (tx.lines || []).filter((l) => l.qtyDispatched > l.qtyReceived)
      .map((l) => ({ lineId: l.id, sku: l.sku, qtyReceived: l.qtyDispatched - l.qtyReceived }));
    try { await StockPulseApi.receiveTransfer(tx.id, receipts); notify(`Received ${tx.transferNumber}`); await refreshAll(); }
    catch (err) { notify(err.message, true); }
  }));
}

function renderWaves() {
  const container = $('waves-container');
  container.innerHTML = state.waves.length === 0
    ? '<p class="muted">No pick waves generated yet. Allocate an order or click Generate Wave.</p>'
    : state.waves.map((w) => `<div class="stack-card">
        <div class="stack-card-head">
          <div><strong class="mono">${escHtml(w.waveNumber)}</strong> <span class="muted">(${escHtml(state.whCode(w.warehouseId))} • ${escHtml(w.strategy)} • ${w.completedTasks}/${w.totalTasks})</span></div>
          <div class="inline-controls">
            <span class="badge ${w.status === 'COMPLETED' ? 'badge-emerald' : 'badge-cyan'}">${escHtml(w.status)}</span>
            ${w.status === 'PLANNED' ? `<button class="ops-btn btn-amber compact" data-wave-start="${escHtml(w.id)}">START</button>` : ''}
          </div>
        </div>
        <div class="table-scroll"><table class="ops-table">
          <thead><tr><th>SEQ</th><th>BIN</th><th>SKU</th><th>LOT</th><th>ORDER</th><th>QTY</th><th>STATUS</th></tr></thead>
          <tbody>${(w.tasks || []).map((t) => `<tr>
            <td class="mono">#${t.sequenceNo}</td><td class="mono">${escHtml(t.binCode)}</td><td class="mono">${escHtml(t.sku)}</td>
            <td class="mono">${escHtml(t.lotNumber)}</td><td class="mono">${escHtml(t.orderId)}</td><td class="mono">${t.qtyPicked}/${t.qtyToPick}</td>
            <td>${t.status === 'PENDING'
              ? `<button class="ops-btn btn-cyan compact" data-pick-wave="${escHtml(w.id)}" data-pick-task="${escHtml(t.id)}" data-pick-qty="${t.qtyToPick}">PICK ${t.qtyToPick}</button>`
              : `<span class="badge badge-emerald">${escHtml(t.status)}</span>`}</td>
          </tr>`).join('')}</tbody>
        </table></div>
      </div>`).join('');

  container.querySelectorAll('[data-wave-start]').forEach((btn) => btn.addEventListener('click', async () => {
    try { await StockPulseApi.startWave(btn.getAttribute('data-wave-start'), 'PK-MOBILE-01'); notify('Wave started'); await refreshAll(); }
    catch (err) { notify(err.message, true); }
  }));
  container.querySelectorAll('[data-pick-task]').forEach((btn) => btn.addEventListener('click', async () => {
    try {
      await StockPulseApi.pickTask(btn.getAttribute('data-pick-wave'), btn.getAttribute('data-pick-task'), Number(btn.getAttribute('data-pick-qty')));
      notify('Pick task confirmed');
      await refreshAll();
    } catch (err) { notify(err.message, true); }
  }));
}

function renderAnalyticsAndReplenishment() {
  if (state.abcReport) {
    $('abc-revenue-badge').textContent = `COGS: ${formatMinorCurrency(state.abcReport.totalRevenueCogsMinor)}`;
    $('abc-matrix-grid').innerHTML = ['AX', 'AY', 'AZ', 'BX', 'BY', 'BZ', 'CX', 'CY', 'CZ'].map((c) =>
      `<div class="matrix-cell"><span class="muted mono">${c}</span><strong>${state.abcReport.matrixCounts[c] ?? 0}</strong></div>`,
    ).join('');
    $('abc-tbody').innerHTML = state.abcReport.items.map((item) => `<tr>
      <td class="mono">${escHtml(item.sku)}</td><td><span class="badge badge-cyan">${escHtml(item.matrixCell)}</span></td>
      <td class="mono">${item.revenueSharePct}%</td><td class="mono">${item.coefficientOfVariation}</td>
      <td class="mono">${item.recommendedSafetyStock}</td><td class="mono">${item.recommendedEoq}</td>
    </tr>`).join('');
  }

  const tbody = $('replenishment-tbody');
  tbody.innerHTML = state.alerts.length === 0
    ? '<tr><td colspan="9" class="muted">All hubs above reorder + safety thresholds.</td></tr>'
    : state.alerts.map((a) => `<tr>
        <td class="mono">${escHtml(a.requisitionNumber)}</td><td class="mono">${escHtml(state.whCode(a.warehouseId))}</td>
        <td class="mono">${escHtml(a.sku)}</td><td class="mono">${a.currentAvailable} / ${a.inTransitQty} / ${a.openBackorderQty}</td>
        <td class="mono">${a.reorderPoint} + ${a.safetyStock}</td><td class="mono">${a.recommendedQty} (${a.eoqQty})</td>
        <td class="mono">${formatMinorCurrency(a.estimatedCostMinor)}</td>
        <td><span class="badge ${a.severity === 'CRITICAL' ? 'badge-crimson' : 'badge-amber'}">${escHtml(a.severity)}</span></td>
        <td><span class="badge">${escHtml(a.status)}</span> ${a.status === 'OPEN' ? `<button class="ops-btn btn-cyan compact" data-pr-approve="${escHtml(a.id)}">APPROVE</button>` : ''}</td>
      </tr>`).join('');
  tbody.querySelectorAll('[data-pr-approve]').forEach((btn) => btn.addEventListener('click', async () => {
    try { await StockPulseApi.updateReorderStatus(btn.getAttribute('data-pr-approve'), 'APPROVED'); notify('PR approved'); await refreshAll(); }
    catch (err) { notify(err.message, true); }
  }));
}

function renderLedgerAndSweeper() {
  $('sweeper-runs-list').innerHTML = state.sweeperRuns.length === 0
    ? '<p class="muted">No sweeper runs logged yet.</p>'
    : state.sweeperRuns.slice(0, 8).map((r) => `<div class="stack-card">
        <div class="stack-card-head"><strong class="mono">${escHtml(r.runAt.slice(0, 19).replace('T', ' '))}</strong><span class="badge badge-amber">${escHtml(r.actorId)}</span></div>
        <div class="mono" style="font-size:12px;">Expired: ${r.expiredReservations} (${r.releasedUnits}u) | Stuck TX: ${r.stuckTransfersFlagged} | BO: ${r.backordersReleased} | Alerts: ${r.alertsGenerated}</div>
      </div>`).join('');

  $('ledger-tbody').innerHTML = state.movements.map((m) => `<tr>
    <td class="mono">#${m.seq}</td><td><span class="badge">${escHtml(m.movementType)}</span></td>
    <td class="mono">${escHtml(state.whCode(m.warehouseId))}</td><td class="mono">${escHtml(m.sku)}</td>
    <td class="mono">${m.qtyDelta > 0 ? `+${m.qtyDelta}` : m.qtyDelta}</td><td class="mono">${formatMinorCurrency(m.unitCostMinor)}</td>
    <td class="mono">${escHtml(m.referenceId)}</td><td class="mono">${escHtml(m.actorId)}</td>
  </tr>`).join('');
}

let scannerController = null;

async function refreshAll() {
  try {
    const [dash, whRes, skuRes, lotRes, binRes, txRes, waveRes, boRes, abcRes, repRes, mvRes, swRes] = await Promise.all([
      StockPulseApi.dashboard(), StockPulseApi.warehouses(), StockPulseApi.skus(), StockPulseApi.lots(),
      StockPulseApi.bins(), StockPulseApi.transfers(), StockPulseApi.waves(state.selectedHubId),
      StockPulseApi.backorders($('backorder-mode-select').value), StockPulseApi.abcXyz(), StockPulseApi.replenishment(),
      StockPulseApi.movements($('ledger-type-filter').value, state.selectedHubId), StockPulseApi.sweeperRuns(),
    ]);
    Object.assign(state, {
      warehouses: whRes.warehouses, skus: skuRes.skus, lots: lotRes.lots, bins: binRes.bins,
      transfers: txRes.transfers, waves: waveRes.waves, backorders: boRes.backorders,
      abcReport: abcRes, alerts: repRes.alerts, movements: mvRes.movements, sweeperRuns: swRes.runs,
    });
    $('health-text').textContent = 'ONLINE';
    populateSelects();
    renderDashboard(dash.summary);
    renderLots();
    renderBackorders();
    renderTransfers();
    renderWaves();
    renderAnalyticsAndReplenishment();
    renderLedgerAndSweeper();
    if (scannerController) scannerController.renderChips();
  } catch (err) {
    $('health-text').textContent = 'DISCONNECTED';
    notify(err.message, true);
  }
}

function wireEvents() {
  document.querySelectorAll('.nav-tab').forEach((tab) => tab.addEventListener('click', () => {
    const target = tab.getAttribute('data-tab');
    document.querySelectorAll('.nav-tab').forEach((t) => t.classList.toggle('active', t === tab));
    document.querySelectorAll('.tab-panel').forEach((p) => p.classList.toggle('active', p.id === `tab-${target}`));
  }));
  $('global-hub-select').addEventListener('change', (e) => { state.selectedHubId = e.target.value; refreshAll(); });
  $('backorder-mode-select').addEventListener('change', refreshAll);
  $('ledger-type-filter').addEventListener('change', refreshAll);

  $('btn-run-sweeper').addEventListener('click', async () => {
    try {
      const res = await StockPulseApi.runSweeper();
      notify(`Sweeper: expired=${res.run.expiredReservations}, stuckTX=${res.run.stuckTransfersFlagged}, alerts=${res.run.alertsGenerated}`);
      await refreshAll();
    } catch (err) { notify(err.message, true); }
  });

  $('oms-allocate-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const fd = new FormData(e.target);
    const [lat, lon] = $('oms-dest-preset').value.split(',').map(Number);
    try {
      const res = await StockPulseApi.allocateOrder({
        orderId: String(fd.get('orderId')), latitude: lat, longitude: lon,
        allowSplitWarehouse: fd.get('allowSplitWarehouse') === 'on',
        enqueueBackorderOnShortfall: fd.get('enqueueBackorderOnShortfall') === 'on',
        customerTier: String(fd.get('customerTier')),
        lines: [{ sku: String(fd.get('sku')), qty: Number(fd.get('qty')) }],
      });
      const plan = res.plan;
      $('oms-plan-output').innerHTML = `
        <div class="stack-card-head"><strong class="mono">${escHtml(plan.orderId)}</strong>
          <span class="badge ${plan.fulfilled ? 'badge-emerald' : 'badge-amber'}">${plan.fulfilled ? 'FULFILLED' : 'PARTIAL'} • ${plan.splitAcrossWarehouses ? 'SPLIT-HUB' : 'SINGLE-HUB'}</span>
        </div>
        <div class="mono" style="margin-bottom:6px;">Estimated COGS: ${formatMinorCurrency(plan.estimatedCogsMinor)}</div>
        ${plan.allocations.map((a) => `<div class="mono" style="font-size:12px;">→ ${escHtml(a.warehouseCode)} | ${escHtml(a.lotNumber)} | qty=${a.qty} @ ${formatMinorCurrency(a.unitCostMinor)}</div>`).join('')}
        ${(res.createdBackorders || []).map((b) => `<div class="badge badge-amber">Queued backorder: ${b.qtyRequested} units (${b.customerTier})</div>`).join('')}
      `;
      await refreshAll();
    } catch (err) { notify(err.message, true); }
  });

  $('btn-ship-order').addEventListener('click', async () => {
    const orderId = $('oms-order-id').value.trim();
    try { const res = await StockPulseApi.shipOrder({ orderId }); notify(`Shipped ${res.unitsShipped} units for ${orderId}`); await refreshAll(); }
    catch (err) { notify(err.message, true); }
  });

  $('btn-release-backorders').addEventListener('click', async () => {
    try { const res = await StockPulseApi.releaseBackorders($('backorder-mode-select').value); notify(`Released ${res.released.length} backorder(s)`); await refreshAll(); }
    catch (err) { notify(err.message, true); }
  });

  $('create-transfer-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const fd = new FormData(e.target);
    try {
      await StockPulseApi.createTransfer({
        sourceWarehouseId: String(fd.get('sourceWarehouseId')), destWarehouseId: String(fd.get('destWarehouseId')),
        priority: String(fd.get('priority')), carrierCode: String(fd.get('carrierCode')),
        lines: [{ sku: String(fd.get('sku')), qty: Number(fd.get('qty')) }],
      });
      notify('Draft transfer created');
      await refreshAll();
    } catch (err) { notify(err.message, true); }
  });

  $('generate-wave-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    try {
      const res = await StockPulseApi.generateWave({
        warehouseId: $('wave-wh-select').value, strategy: $('wave-strategy-select').value,
        pickerId: $('wave-picker-input').value.trim() || undefined,
      });
      notify(`Generated wave ${res.wave.waveNumber} (${res.tasks.length} sorted tasks)`);
      await refreshAll();
    } catch (err) { notify(err.message, true); }
  });

  $('btn-scan-replenishment').addEventListener('click', async () => {
    try { const res = await StockPulseApi.scanReplenishment(); notify(`Scanned ${res.scannedPairs} pairs; ${res.alertsTriggered.length} alerts`); await refreshAll(); }
    catch (err) { notify(err.message, true); }
  });
}

scannerController = initScannerView({ state, onRefresh: refreshAll, notify });
initCrudViews($('crud-root'), (msg, type) => notify(msg, type === 'error'));
wireEvents();
refreshAll();
