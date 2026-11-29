import { StockPulseApi, escHtml, formatMinorCurrency } from './api.js';

export function initScannerView({ state, onRefresh, notify }) {
  const lookupForm = document.getElementById('scanner-lookup-form');
  const queryInput = document.getElementById('scanner-query-input');
  const chipsContainer = document.getElementById('scanner-quick-chips');
  const resultBox = document.getElementById('scanner-result-box');
  const receiveForm = document.getElementById('quick-receive-form');
  const cycleForm = document.getElementById('cycle-count-form');
  const cycleOutput = document.getElementById('cycle-count-output');

  function renderScanCard(rawQuery) {
    const q = String(rawQuery || '').trim().toUpperCase();
    if (!q) {
      resultBox.innerHTML = '<p class="muted">Enter a SKU code or bin code to inspect stock layers.</p>';
      return;
    }

    const binMatch = state.bins.find((b) => b.binCode.toUpperCase() === q);
    const targetSkuCode = binMatch ? binMatch.sku : q;
    const sku = state.skus.find((s) => s.sku.toUpperCase() === targetSkuCode);
    if (!sku) {
      resultBox.innerHTML = `<p class="badge badge-crimson">NO MATCH FOR "${escHtml(q)}"</p>`;
      return;
    }

    const lots = state.lots.filter(
      (l) => l.sku === sku.sku && (!state.selectedHubId || l.warehouseId === state.selectedHubId),
    );
    const totalAvail = lots.reduce((s, l) => s + l.qtyAvailable, 0);
    const totalResv = lots.reduce((s, l) => s + l.qtyReserved, 0);
    const bins = state.bins.filter(
      (b) => b.sku === sku.sku && (!state.selectedHubId || b.warehouseId === state.selectedHubId),
    );

    resultBox.innerHTML = `
      <div class="stack-card-head">
        <div>
          <strong class="mono">${escHtml(sku.sku)}</strong>
          <div class="muted">${escHtml(sku.name)}</div>
        </div>
        <span class="badge badge-cyan">${escHtml(sku.valuationMethod)}${sku.requiresExpiry ? ' + EXPIRY' : ''}</span>
      </div>
      <div class="chip-row">
        <span class="badge badge-emerald">AVAIL: ${totalAvail}</span>
        <span class="badge badge-amber">RESV: ${totalResv}</span>
        <span class="badge">ROP: ${sku.reorderPoint} / SS: ${sku.safetyStock}</span>
        ${bins.slice(0, 4).map((b) => `<span class="badge">${escHtml(state.whCode(b.warehouseId))}: ${escHtml(b.binCode)}</span>`).join('')}
      </div>
      <div class="table-scroll">
        <table class="ops-table">
          <thead><tr><th>HUB</th><th>LOT</th><th>AVAIL</th><th>COST</th><th>EXPIRES</th></tr></thead>
          <tbody>
            ${
              lots.length > 0
                ? lots
                    .map(
                      (l) => `<tr>
                        <td class="mono">${escHtml(state.whCode(l.warehouseId))}</td>
                        <td class="mono">${escHtml(l.lotNumber)}</td>
                        <td class="mono">${l.qtyAvailable}</td>
                        <td class="mono">${formatMinorCurrency(l.unitCostMinor)}</td>
                        <td class="mono">${l.expiresAt ? escHtml(l.expiresAt.slice(0, 10)) : 'N/A'}</td>
                      </tr>`,
                    )
                    .join('')
                : '<tr><td colspan="5" class="muted">Zero stock on shelf for current hub filter.</td></tr>'
            }
          </tbody>
        </table>
      </div>
    `;
  }

  function renderChips() {
    chipsContainer.innerHTML = state.skus
      .slice(0, 6)
      .map((s) => `<button type="button" class="sku-chip" data-scan-sku="${escHtml(s.sku)}">${escHtml(s.sku)}</button>`)
      .join('');
    chipsContainer.querySelectorAll('[data-scan-sku]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const code = btn.getAttribute('data-scan-sku') || '';
        queryInput.value = code;
        renderScanCard(code);
      });
    });
  }

  lookupForm.addEventListener('submit', (e) => {
    e.preventDefault();
    renderScanCard(queryInput.value);
  });

  receiveForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    const fd = new FormData(receiveForm);
    try {
      const payload = {
        warehouseId: String(fd.get('warehouseId')),
        sku: String(fd.get('sku')),
        lotNumber: String(fd.get('lotNumber')),
        qty: Number(fd.get('qty')),
        unitCostMinor: Number(fd.get('unitCostMinor')),
        expiresAt: String(fd.get('expiresAt') || '').trim() || null,
        binCode: String(fd.get('binCode') || '').trim() || undefined,
        referenceId: String(fd.get('referenceId') || 'PO-OPS'),
      };
      const res = await StockPulseApi.receiveLot(payload);
      const releasedCount = (res.releasedBackorders || []).length;
      notify(
        `Received ${payload.qty} x ${payload.sku} (${payload.lotNumber})` +
          (releasedCount > 0 ? ` — auto-released ${releasedCount} backorder(s)!` : ''),
      );
      queryInput.value = payload.sku;
      await onRefresh();
      renderScanCard(payload.sku);
    } catch (err) {
      notify(err.message, true);
    }
  });

  cycleForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    const fd = new FormData(cycleForm);
    try {
      const res = await StockPulseApi.cycleCount({
        warehouseId: String(fd.get('warehouseId')),
        sku: String(fd.get('sku')),
        countedQty: Number(fd.get('countedQty')),
        referenceId: String(fd.get('referenceId') || 'CC-OPS'),
      });
      const cc = res.cycleCount;
      cycleOutput.innerHTML = `<span class="badge ${cc.varianceQty === 0 ? 'badge-emerald' : 'badge-amber'}">
        System: ${cc.systemQty} | Counted: ${cc.countedQty} | Variance: ${cc.varianceQty} (${formatMinorCurrency(cc.financialImpactMinor)})
      </span>`;
      notify(`Cycle count posted for ${cc.sku}: variance ${cc.varianceQty}`);
      await onRefresh();
    } catch (err) {
      notify(err.message, true);
    }
  });

  return { renderChips, renderScanCard };
}
