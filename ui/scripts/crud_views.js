// Interactive CRUD Views for Warehouses, SKUs, Suppliers, and Warehouse Zones
// Uses inline SVG icons (zero emojis) and REST endpoints under /api/crud/*

const SVG_ICONS = {
  warehouse: '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M3 21V9l9-6 9 6v12"/><path d="M9 21V12h6v9"/></svg>',
  sku: '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M21 16V8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16z"/></svg>',
  supplier: '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M16 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2"/><circle cx="8.5" cy="7" r="4"/><path d="M20 8v6"/><path d="M23 11h-6"/></svg>',
  zone: '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="3" y="3" width="18" height="18" rx="2"/><path d="M3 9h18"/><path d="M9 21V9"/></svg>',
  plus: '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M12 5v14"/><path d="M5 12h14"/></svg>',
  edit: '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M11 4H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7"/><path d="M18.5 2.5a2.121 2.121 0 0 1 3 3L12 15l-4 1 1-4 9.5-9.5z"/></svg>',
  trash: '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><polyline points="3 6 5 6 21 6"/><path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"/></svg>',
};

const ENTITY_CONFIG = {
  warehouses: {
    label: 'Warehouses',
    icon: SVG_ICONS.warehouse,
    endpoint: '/api/crud/warehouses',
    listKey: 'warehouses',
    fields: [
      { key: 'code', label: 'Code', type: 'text', required: true, placeholder: 'WH-DAL-01' },
      { key: 'name', label: 'Name', type: 'text', required: true, placeholder: 'Dallas Central Hub' },
      { key: 'region', label: 'Region', type: 'text', required: true, placeholder: 'US-SOUTH' },
      { key: 'latitude', label: 'Latitude', type: 'number', placeholder: '32.7767' },
      { key: 'longitude', label: 'Longitude', type: 'number', placeholder: '-96.7970' },
    ],
    columns: ['code', 'name', 'region', 'isActive'],
  },
  skus: {
    label: 'SKUs',
    icon: SVG_ICONS.sku,
    endpoint: '/api/crud/skus',
    listKey: 'skus',
    fields: [
      { key: 'code', label: 'SKU Code', type: 'text', required: true, placeholder: 'SKU-NEW-01' },
      { key: 'name', label: 'Name', type: 'text', required: true, placeholder: 'Cold-Pack Gel' },
      { key: 'category', label: 'Category', type: 'text', placeholder: 'PACKAGING' },
      { key: 'unitOfMeasure', label: 'UOM', type: 'text', placeholder: 'EA' },
      { key: 'valuationMethod', label: 'Valuation', type: 'select', options: ['FIFO', 'FEFO', 'WAC'] },
      { key: 'reorderPoint', label: 'Reorder Pt', type: 'number', placeholder: '25' },
      { key: 'reorderQuantity', label: 'Reorder Qty', type: 'number', placeholder: '100' },
    ],
    columns: ['code', 'name', 'category', 'valuationMethod', 'reorderPoint'],
  },
  suppliers: {
    label: 'Suppliers',
    icon: SVG_ICONS.supplier,
    endpoint: '/api/crud/suppliers',
    listKey: 'suppliers',
    fields: [
      { key: 'code', label: 'Code', type: 'text', required: true, placeholder: 'SUP-MED-03' },
      { key: 'name', label: 'Supplier Name', type: 'text', required: true, placeholder: 'MedLine Supply' },
      { key: 'contactName', label: 'Contact', type: 'text', placeholder: 'Alex Rivera' },
      { key: 'contactEmail', label: 'Email', type: 'text', placeholder: 'orders@medline.example' },
      { key: 'leadTimeDays', label: 'Lead Days', type: 'number', placeholder: '5' },
      { key: 'paymentTerms', label: 'Terms', type: 'text', placeholder: 'NET30' },
    ],
    columns: ['code', 'name', 'contactName', 'leadTimeDays', 'paymentTerms'],
  },
  zones: {
    label: 'Warehouse Zones',
    icon: SVG_ICONS.zone,
    endpoint: '/api/crud/zones',
    listKey: 'zones',
    fields: [
      { key: 'warehouseId', label: 'Warehouse ID', type: 'text', required: true, placeholder: 'wh-east' },
      { key: 'code', label: 'Zone Code', type: 'text', required: true, placeholder: 'Z-CHILL-01' },
      { key: 'name', label: 'Zone Name', type: 'text', required: true, placeholder: 'Chilled Bay 1' },
      { key: 'zoneType', label: 'Type', type: 'select', options: ['AMBIENT', 'CHILLED', 'FROZEN', 'HAZMAT', 'BULK', 'PICK'] },
      { key: 'maxPallets', label: 'Max Pallets', type: 'number', placeholder: '400' },
    ],
    columns: ['warehouseId', 'code', 'name', 'zoneType', 'maxPallets'],
  },
};

function esc(val) {
  return String(val ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

async function apiJson(url, options = {}) {
  const res = await fetch(url, {
    headers: { 'Content-Type': 'application/json' },
    ...options,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data.error || `HTTP ${res.status}`);
  }
  return data;
}

export function initCrudViews(rootEl, notify = () => {}) {
  if (!rootEl) return;

  let activeEntity = 'warehouses';
  let editingId = null;
  let items = [];

  async function loadItems() {
    const cfg = ENTITY_CONFIG[activeEntity];
    const data = await apiJson(cfg.endpoint);
    items = data[cfg.listKey] || [];
    render();
  }

  function renderForm(cfg) {
    const editingItem = editingId ? items.find((i) => i.id === editingId) : null;
    const fieldsHtml = cfg.fields.map((f) => {
      const val = editingItem ? (editingItem[f.key] ?? '') : '';
      if (f.type === 'select') {
        const opts = f.options.map((o) => `<option value="${esc(o)}" ${val === o ? 'selected' : ''}>${esc(o)}</option>`).join('');
        return `<div class="form-field"><label>${esc(f.label)}</label><select class="ops-input" name="${esc(f.key)}">${opts}</select></div>`;
      }
      return `<div class="form-field"><label>${esc(f.label)}</label><input class="ops-input" type="${esc(f.type)}" name="${esc(f.key)}" value="${esc(val)}" placeholder="${esc(f.placeholder || '')}" ${f.required ? 'required' : ''} /></div>`;
    }).join('');

    return `
      <form id="crud-entity-form" class="crud-form-grid">
        ${fieldsHtml}
        <div class="form-field" style="flex-direction:row;align-items:flex-end;gap:8px;">
          <button class="ops-btn btn-green" type="submit">${SVG_ICONS.plus} ${editingId ? 'Update' : 'Create'}</button>
          ${editingId ? '<button id="crud-cancel-edit" class="ops-btn btn-outline" type="button">Cancel</button>' : ''}
        </div>
      </form>
    `;
  }

  function renderTable(cfg) {
    const headers = cfg.columns.map((c) => `<th>${esc(c)}</th>`).join('') + '<th>Actions</th>';
    const rows = items.map((item) => {
      const cells = cfg.columns.map((c) => `<td>${esc(item[c])}</td>`).join('');
      return `
        <tr>
          ${cells}
          <td style="white-space:nowrap;">
            <button class="ops-btn btn-outline btn-sm" data-edit-id="${esc(item.id)}" type="button">${SVG_ICONS.edit} Edit</button>
            <button class="ops-btn btn-red btn-sm" data-delete-id="${esc(item.id)}" type="button">${SVG_ICONS.trash} Delete</button>
          </td>
        </tr>
      `;
    }).join('');

    return `
      <div class="table-wrap">
        <table class="ops-table">
          <thead><tr>${headers}</tr></thead>
          <tbody>${rows || '<tr><td colspan="99" class="muted">No records found.</td></tr>'}</tbody>
        </table>
      </div>
    `;
  }

  function render() {
    const cfg = ENTITY_CONFIG[activeEntity];
    const tabsHtml = Object.entries(ENTITY_CONFIG).map(([key, c]) => (
      `<button class="crud-subtab ${key === activeEntity ? 'active' : ''}" data-crud-entity="${esc(key)}" type="button">${c.icon} ${esc(c.label)}</button>`
    )).join('');

    rootEl.innerHTML = `
      <div class="crud-subtabs">${tabsHtml}</div>
      ${renderForm(cfg)}
      ${renderTable(cfg)}
    `;

    rootEl.querySelectorAll('[data-crud-entity]').forEach((btn) => {
      btn.addEventListener('click', () => {
        activeEntity = btn.getAttribute('data-crud-entity');
        editingId = null;
        loadItems().catch((err) => notify(err.message, 'error'));
      });
    });

    const cancelBtn = rootEl.querySelector('#crud-cancel-edit');
    if (cancelBtn) {
      cancelBtn.addEventListener('click', () => {
        editingId = null;
        render();
      });
    }

    const form = rootEl.querySelector('#crud-entity-form');
    if (form) {
      form.addEventListener('submit', async (e) => {
        e.preventDefault();
        const fd = new FormData(form);
        const payload = {};
        for (const f of cfg.fields) {
          const raw = fd.get(f.key);
          if (raw !== null && String(raw).trim() !== '') {
            payload[f.key] = f.type === 'number' ? Number(raw) : String(raw).trim();
          }
        }
        try {
          if (editingId) {
            await apiJson(`${cfg.endpoint}/${encodeURIComponent(editingId)}`, {
              method: 'PUT',
              body: JSON.stringify(payload),
            });
            notify(`Updated ${cfg.label} record`);
          } else {
            await apiJson(cfg.endpoint, {
              method: 'POST',
              body: JSON.stringify(payload),
            });
            notify(`Created ${cfg.label} record`);
          }
          editingId = null;
          await loadItems();
        } catch (err) {
          notify(err.message, 'error');
        }
      });
    }

    rootEl.querySelectorAll('[data-edit-id]').forEach((btn) => {
      btn.addEventListener('click', () => {
        editingId = btn.getAttribute('data-edit-id');
        render();
      });
    });

    rootEl.querySelectorAll('[data-delete-id]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const id = btn.getAttribute('data-delete-id');
        try {
          await apiJson(`${cfg.endpoint}/${encodeURIComponent(id)}`, { method: 'DELETE' });
          notify(`Deleted ${cfg.label} record`);
          await loadItems();
        } catch (err) {
          notify(err.message, 'error');
        }
      });
    });
  }

  loadItems().catch((err) => notify(err.message, 'error'));
}
