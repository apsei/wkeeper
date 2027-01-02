/* Page logic for index.html — loaded at the end of <body> (extracted from the page's inline script). */
    // Global supplier state
    window.allSuppliers = [];

    // Fetch suppliers and update global state
    async function fetchSuppliers() {
      try {
        const res = await authFetch('/api/suppliers');
        const data = await res.json();
        window.allSuppliers = formUtils.extractItems(data);
        return window.allSuppliers;
      } catch (error) {
        console.error('Error fetching suppliers:', error);
        return [];
      }
    }

    let isWorker = true;

    async function applyWorkerRestrictions() {
      try {
        const user = await (window.getCurrentUser ? window.getCurrentUser() : Promise.resolve(null))
        isWorker = !!(user && user.role === 'worker')

        if (!isWorker) return

        document.querySelectorAll('nav.wk-nav a').forEach(a => {
          if (!a.classList.contains('active')) a.style.display = 'none'
        })

        const createBtn = document.getElementById('createProductBtn')
        if (createBtn) createBtn.style.display = 'none'
        // keep bulk button visible for workers per UX decision
        const bulkBtn = document.getElementById('bulkAdjustBtn')

        // Keep the checkbox column so the header and body stay aligned; workers just
        // don't get "select all", but still pick rows for bulk приход/расход.
        const selectAll = document.getElementById('selectAllProducts')
        if (selectAll) selectAll.style.display = 'none'

        document.querySelectorAll('#productsTable th.sortable').forEach(th => {
          th.style.pointerEvents = 'none'
          th.style.opacity = '0.6'
        })

        const productsHint = document.querySelector('#productsTable')?.closest('.wk-card')?.querySelector('.wk-card-subtitle')
        if (productsHint) {
          productsHint.textContent = 'Просмотр остатков. Для изменения используйте приход и расход'
        }
      } catch (e) {
        console.error('applyWorkerRestrictions error', e)
      }
    }

    function notify(message, type = 'info') {
      try {
        if (window.wkUI && typeof wkUI.toast === 'function') {
          wkUI.toast(message, type);
          return;
        }
        const container = document.getElementById('notificationContainer') || (function(){
          const c = document.createElement('div');
          c.id = 'notificationContainer';
          c.className = 'wk-toast-region';
          document.body.appendChild(c);
          return c;
        })();
        const el = document.createElement('div');
        el.className = 'wk-alert ' + (type === 'error' ? 'wk-alert-error' : (type === 'success' ? 'wk-alert-success' : 'wk-alert-info'));
        el.textContent = message;
        container.appendChild(el);
        setTimeout(() => { try { el.remove() } catch(e){} }, 4500);
      } catch (e) { console.error('notify error', e) }
    }

    const formatDate = date => {
      try {
        const d = new Date(date)
        const parts = new Intl.DateTimeFormat('en-GB', {
          timeZone: 'Europe/Moscow',
          year: 'numeric', month: '2-digit', day: '2-digit',
          hour: '2-digit', minute: '2-digit', hour12: false
        }).formatToParts(d)
        const map = {}
        parts.forEach(p => { if (p.type !== 'literal') map[p.type] = p.value })
        return `${map.day}/${map.month}/${map.year} ${map.hour}:${map.minute}`
      } catch (e) { return String(date) }
    }

    let currentProductId = undefined;
    let currentProductLabel = '';
    let currentSearch = '';
    let searchCtl = null;
    let loadSeq = 0;

    let currentSortField = null;
    let currentSortDir = 'asc';
    let currentPage = 1;
    let pageSize = 75;
    let totalPages = 1;

    document.addEventListener('DOMContentLoaded', () => {
      try {
        if (sessionStorage.getItem('wk_access_denied') === '1') {
          sessionStorage.removeItem('wk_access_denied');
          notify('Раздел доступен только администратору', 'error');
        }
      } catch (e) {}
      applyWorkerRestrictions().then(() => {
        // Fetch initial suppliers list
        fetchSuppliers().then(() => {
          initSearch();
          setupEventListeners();
          load();
        });
      })
    });

    function setupEventListeners() {
      document.getElementById('productsTable').addEventListener('click', (e) => {
        const btn = e.target.closest('button');
        if (!btn) return;
        const id = btn.getAttribute('data-id');
        const action = btn.getAttribute('data-action');
        if (id && action) {
          if (action === 'delete') openDeleteModal(id);
          else openAdjustModal(id, action);
        }
      });

      document.addEventListener('blur', (e) => {
        const cell = e.target;
        if (cell.classList.contains('editable-cell')) {
          const id = cell.getAttribute('data-id');
          const field = cell.getAttribute('data-field');
          const oldVal = cell.getAttribute('data-old-value');
          const newVal = cell.textContent.trim();

          if (oldVal !== newVal) {
            openConfirmEditModal(id, field, oldVal, newVal, cell);
          }
        }
      }, true);

      document.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' && e.target.classList.contains('editable-cell')) {
          e.preventDefault();
          e.target.blur();
        }
      });

      document.getElementById('createProductBtn').addEventListener('click', openCreateProductModal);

      document.getElementById('refreshBtn').addEventListener('click', () => {
        const spinner = document.querySelector('#refreshBtn .wk-loading-spinner');
        spinner.classList.remove('hidden');
        load().finally(() => {
          spinner.classList.add('hidden');
        });
      });

      document.getElementById('logoutBtn').addEventListener('click', logout);

      document.querySelectorAll('#productsTable th.sortable').forEach(th => {
        th.addEventListener('click', () => {
          const field = th.getAttribute('data-sort');
          if (currentSortField === field) {
            currentSortDir = currentSortDir === 'asc' ? 'desc' : 'asc';
          } else {
            currentSortField = field;
            currentSortDir = 'asc';
          }
          updateSortArrows();
          load();
        });
      });
    }

    function initSearch() {
      const dd = document.getElementById('prodDropdown');
      if (!dd) return;
      let ddTimer = null;
      let ddSeq = 0;

      function hideDropdown() { dd.style.display = 'none'; }

      async function fetchSuggestions(query) {
        const seq = ++ddSeq;
        if (!query) { dd.innerHTML = ''; hideDropdown(); return; }
        try {
          const res = await authFetch('/api/search?q=' + encodeURIComponent(query));
          if (seq !== ddSeq) return;
          if (!res.ok) { hideDropdown(); return; }
          const data = await res.json();
          if (seq !== ddSeq) return;
          const items = (data.items || []).filter(it => it.type === 'product' || it.type === 'supplier');
          dd.innerHTML = '';
          if (!items.length) { hideDropdown(); return; }

          items.forEach(it => {
            const el = document.createElement('div');
            el.className = 'dropdown-item';
            const typeLabel = it.type === 'product' ? 'товар' : 'поставщик';
            el.innerHTML = `<span class="dropdown-item__name">${escapeHtml(it.name)}</span>` +
              `<span class="dropdown-item__meta">[${typeLabel}]</span>` +
              (it.deleted ? '<span class="wk-badge wk-badge-danger dropdown-item__badge">Удалён</span>' : '');
            el.addEventListener('click', () => {
              hideDropdown();
              if (it.type === 'product') {
                currentProductId = it.id;
                currentProductLabel = it.name;
                currentSearch = '';
              } else {
                currentProductId = undefined;
                currentProductLabel = '';
                currentSearch = it.name;
              }
              currentPage = 1;
              if (searchCtl) searchCtl.setQuery(it.name);
              else document.getElementById('productSearch').value = it.name;
              load();
            });
            dd.appendChild(el);
          });
          dd.style.display = 'block';
        } catch (error) {
          console.error('Search error:', error);
          if (seq === ddSeq) hideDropdown();
        }
      }

      if (!(window.wkUI && window.wkUI.createListSearch)) return;
      searchCtl = wkUI.createListSearch({
        input: 'productSearch',
        count: 'productsSearchCount',
        emptyAfter: 'productsCard',
        results: 'productsCard',
        delay: 300,
        onInput: (query) => {
          currentProductId = undefined;
          currentProductLabel = '';
          currentSearch = query;
          currentPage = 1;
          if (ddTimer) clearTimeout(ddTimer);
          if (!query) { ddSeq++; dd.innerHTML = ''; hideDropdown(); return; }
          ddTimer = setTimeout(() => fetchSuggestions(query), 250);
        },
        onSearch: (query, meta) => {
          currentProductId = undefined;
          currentProductLabel = '';
          currentSearch = query;
          currentPage = 1;
          if (meta && meta.immediate) hideDropdown();
          load();
        },
        onClear: () => {
          currentProductId = undefined;
          currentProductLabel = '';
          currentSearch = '';
          currentPage = 1;
          if (ddTimer) clearTimeout(ddTimer);
          ddSeq++;
          dd.innerHTML = '';
          hideDropdown();
        }
      });
    }

    async function fetchProducts() {
      try {
        if (currentProductId) {
          const params = new URLSearchParams();
          params.set('limit', '500');
          if (currentProductLabel) params.set('search', currentProductLabel);
          const res = await authFetch('/api/products?' + params.toString());
          const data = await res.json();
          const all = formUtils.extractItems(data);
          const found = all.filter(p => p.id === currentProductId);
          totalPages = 1;
          return { items: found, page: 1, limit: pageSize, total: found.length, filtered: true };
        }

        let url = '/api/products?page=' + currentPage + '&limit=' + pageSize;
        if (currentSearch) url += '&search=' + encodeURIComponent(currentSearch);

        const res = await authFetch(url);
        const data = await res.json();

        // Normalize response
        if (data.items && data.page && data.limit) {
          totalPages = Math.ceil(data.total / data.limit);
          return data;
        } else {
          const items = formUtils.extractItems(data);
          totalPages = Math.ceil(items.length / pageSize);
          return { items, page: currentPage, limit: pageSize, total: items.length };
        }
      } catch (error) {
        console.error('Error fetching products:', error);
        notify('Ошибка при загрузке товаров', 'error');
        return { items: [], page: 1, limit: pageSize, total: 0 };
      }
    }

    function updateSortArrows() {
      const arrows = {
        asc: '↑',
        desc: '↓',
        none: '↕'
      };
      const fields = ['id', 'name', 'supplier', 'quantity', 'unit'];
      fields.forEach(f => {
        const el = document.getElementById('sortArrow' + capitalize(f));
        if (!el) return;
        if (currentSortField === f) {
          el.textContent = arrows[currentSortDir];
        } else {
          el.textContent = arrows.none;
        }
      });
    }

    function capitalize(s) { return s.charAt(0).toUpperCase() + s.slice(1); }

    function getSupplierString(p) {
      if (!p) return '—'
      if (Array.isArray(p.supplied) && p.supplied.length > 0) {
        const names = p.supplied.map(s => s.name).filter(Boolean)
        if (names.length === 0) return '—'
        return names.join(', ')
      }

      if (p.supplierName) return p.supplierName
      if (p.supplier && p.supplier.name) return p.supplier.name
      const txs = Array.isArray(p.transactions) ? p.transactions : []
      for (let i = txs.length - 1; i >= 0; i--) {
        const t = txs[i]
        if (!t) continue
        if (t.type === 'in') {
          if (t.supplier && t.supplier.name) return t.supplier.name
          if (t.supplierName) return t.supplierName
        }
      }
      return '—'
    }

    function render(paginatedData){
      const products = formUtils.extractItems(paginatedData) || [];

      let sorted = products.slice();
      if (currentSortField) {
        sorted.sort((a, b) => {
          let va, vb;
          switch (currentSortField) {
            case 'id': va = a.id; vb = b.id; break;
            case 'name': va = (a.name || '').toLowerCase(); vb = (b.name || '').toLowerCase(); break;
            case 'supplier':
              va = getSupplierString(a).toLowerCase();
              vb = getSupplierString(b).toLowerCase();
              break;
            case 'quantity': va = a.quantity; vb = b.quantity; break;
            case 'unit': va = (a.unit || '').toLowerCase(); vb = (b.unit || '').toLowerCase(); break;
            default: va = 0; vb = 0;
          }
          if (va < vb) return currentSortDir === 'asc' ? -1 : 1;
          if (va > vb) return currentSortDir === 'asc' ? 1 : -1;
          return 0;
        });
      }

      const tbody = document.querySelector('#productsTable tbody')
      tbody.innerHTML = ''

      if (sorted.length === 0) {
        const tr = document.createElement('tr')
        tr.innerHTML = `<td colspan="7" class="wk-table-empty">Нет товаров</td>`
        tbody.appendChild(tr)
        return
      }

      sorted.forEach(p => {
        const supplierDisplay = getSupplierString(p);
        const tr = document.createElement('tr')
        tr.innerHTML = `
          <td><input class="prod-select" type="checkbox" data-id="${p.id}" aria-label="Выбрать ${escapeHtml(p.name || '')}"></td>
          <td>${p.id}</td>
          <td ${isWorker ? '' : `contenteditable="true" class="editable-cell" data-id="${p.id}" data-field="name" data-old-value="${escapeHtml(p.name || '')}"`}>${escapeHtml(p.name || '')}</td>
          <td>${escapeHtml(supplierDisplay)}</td>
          <td>${p.quantity}</td>
          <td ${isWorker ? '' : `contenteditable="true" class="editable-cell" data-id="${p.id}" data-field="unit" data-old-value="${escapeHtml(p.unit || '')}"`}>${escapeHtml(p.unit || '')}</td>
          <td>
            <div class="wk-row-actions">
              <button type="button" class="wk-btn wk-btn-primary wk-btn-sm" data-id="${p.id}" data-action="in">+ Приход</button>
              <button type="button" class="wk-btn wk-btn-secondary wk-btn-sm" data-id="${p.id}" data-action="out">- Расход</button>
              ${isWorker ? '' : `<a class="wk-btn wk-btn-secondary wk-btn-sm" href="reports.html?entityType=product&amp;entityId=${p.id}">Отчёт</a>`}
              ${isWorker ? '' : `<button type="button" class="wk-btn wk-btn-danger wk-btn-sm" data-id="${p.id}" data-action="delete">Удалить</button>`}
            </div>
          </td>`;
        tbody.appendChild(tr);
      });
    }

    document.addEventListener('DOMContentLoaded', () => {
      const selectAll = document.getElementById('selectAllProducts');
      if (selectAll) {
        selectAll.addEventListener('change', (e) => {
          const checked = (selectAll instanceof HTMLInputElement) ? selectAll.checked : false;
          document.querySelectorAll('#productsTable .prod-select').forEach((cb) => {
            if (cb instanceof HTMLInputElement) cb.checked = checked;
          });
        });
      }

      const bulkBtn = document.getElementById('bulkAdjustBtn');
      if (bulkBtn) {
        bulkBtn.addEventListener('click', async () => {
          try {
            const selected = Array.from(document.querySelectorAll('#productsTable .prod-select'))
              .filter(n => n.checked)
              .map(n => Number(n.getAttribute('data-id')));
            if (!selected.length) {
              notify('Выберите хотя бы один товар', 'error');
              return;
            }

            const [workers, destinations, suppliers, allProducts] = await Promise.all([
              authFetch('/api/workers').then(r => r.json()).then(d => formUtils.extractItems(d)).catch(()=>[]),
              authFetch('/api/locations').then(r => r.json()).then(d => formUtils.extractItems(d)).catch(()=>[]),
              authFetch('/api/suppliers').then(r => r.json()).then(d => formUtils.extractItems(d)).catch(()=>[]),
              authFetch('/api/products').then(r => r.json()).then(d => formUtils.extractItems(d)).catch(()=>[])
            ]);

            const modalRoot = document.getElementById('modalRoot');
            const map = {};
            (allProducts || []).forEach(p => { map[p.id] = p });
            const rowsHtml = selected.map(id => {
              const p = map[id];
              const name = p ? escapeHtml(p.name) : `#${id}`;
              const qty  = p ? p.quantity : '—';
              return `<div class="wk-form-group"><label class="wk-form-label">${name} (ост: ${qty})</label><input class="wk-form-input bulk-delta" data-id="${id}" type="number" step="1" min="1" value="1"></div>`;
            }).join('');

            modalRoot.innerHTML = `
              <div class="modal">
                <div class="modal-card">
                  <h3 class="wk-card-title wk-mb-4">Массовый приход/расход (${selected.length} шт.)</h3>
                  <form id="bulkForm" onsubmit="return false">
                    <div class="wk-form-group">
                      <label class="wk-form-label" for="bulkType">Тип операции</label>
                      <select class="wk-form-select" name="type" id="bulkType">
                        <option value="in">Приход</option>
                        <option value="out">Расход</option>
                      </select>
                    </div>
                    ${rowsHtml}
                    <div id="bulkExtra" class="wk-form-group">
                      <!-- supplier / destination / worker will be injected here -->
                    </div>
                    <div class="wk-form-actions">
                      <button type="button" id="cancelBulk" class="wk-btn wk-btn-secondary">Отмена</button>
                      <button type="submit" class="wk-btn wk-btn-primary">Выполнить</button>
                    </div>
                  </form>
                </div>
              </div>
            `;

            function renderBulkExtra(type) {
              const el = document.getElementById('bulkExtra');
              if (!el) return;

              if (type === 'in') {
                el.innerHTML = `
                  <label class="wk-form-label" for="bulkSupplier">Поставщик (необязательно)</label>
                  <div class="wk-input-row">
                    <select class="wk-form-select" name="supplierId" id="bulkSupplier">
                      <option value="">—</option>
                      ${suppliers.map(s => `<option value="${s.id}">${escapeHtml(s.name)}</option>`).join('')}
                    </select>
                    <button type="button" class="wk-btn wk-btn-secondary wk-btn-icon add-entity-btn" data-type="supplier" aria-label="Добавить поставщика" title="Добавить поставщика">+</button>
                  </div>
                `;

                // Setup callback for supplier addition in bulk modal
                const bulkAddSupplierBtn = el.querySelector('.add-entity-btn[data-type="supplier"]');
                if (bulkAddSupplierBtn) {
                  bulkAddSupplierBtn.onclick = (e) => {
                    e.preventDefault();
                    openAddEntityForm('supplier', (newSupplierId, updatedSuppliers) => {
                      // Use updated suppliers if provided, otherwise refresh
                      if (updatedSuppliers) {
                        suppliers = updatedSuppliers;
                      } else {
                        fetchSuppliers().then(updated => suppliers = updated);
                      }
                      renderBulkExtra('in');
                      // Auto-select the new supplier
                      setTimeout(() => {
                        const select = document.querySelector('select[name="supplierId"]');
                        if (select) {
                          select.value = String(newSupplierId);
                        }
                      }, 50);
                    });
                  };
                }
              } else {
                el.innerHTML = `
                  <label class="wk-form-label" for="bulkDestination">Объект</label>
                  <select class="wk-form-select" name="destinationId" id="bulkDestination">
                    <option value="">—</option>
                    ${destinations.map(d => `<option value="${d.id}">${escapeHtml(d.name)}</option>`).join('')}
                  </select>
                  <label class="wk-form-label wk-mt-4" for="bulkWorker">Работник</label>
                  <select class="wk-form-select" name="workerId" id="bulkWorker">
                    <option value="">—</option>
                    ${workers.map(w => `<option value="${w.id}">${escapeHtml(w.fullName)}</option>`).join('')}
                  </select>
                `;
              }
            }

            renderBulkExtra('in');
            document.getElementById('bulkType').addEventListener('change', (e) => {
              renderBulkExtra(e.target.value);
            });

            document.getElementById('cancelBulk').addEventListener('click', () => modalRoot.innerHTML = '');

            document.getElementById('bulkForm').addEventListener('submit', async (e) => {
              e.preventDefault();
              const form = e.target;

              await formUtils.disableDuring(form, async () => {
                const type = form.type.value;
                const payloadItems = Array.from(document.querySelectorAll('.bulk-delta')).map(el => ({
                  productId: Number(el.getAttribute('data-id')),
                  delta: Number(el.value)
                }));

                for (const it of payloadItems) {
                  if (!Number.isInteger(it.delta) || it.delta <= 0) {
                    notify('Каждое количество должно быть положительным целым числом', 'error');
                    return;
                  }
                }

                const extra = { type, items: payloadItems };
                if (type === 'in') {
                  extra.supplierId = form.supplierId.value ? Number(form.supplierId.value) : undefined;
                } else {
                  extra.destinationId = form.destinationId.value ? Number(form.destinationId.value) : undefined;
                  extra.workerId = form.workerId.value ? Number(form.workerId.value) : undefined;
                }

                try {
                  const resp = await authFetch('/api/transactions/bulk-adjust', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify(extra)
                  });
                  if (!resp.ok) {
                    const j = await resp.json().catch(()=>({}));
                    throw new Error(j.error || 'Ошибка сервера');
                  }
                  modalRoot.innerHTML = '';
                  await load();
                  notify('Операция успешно выполнена', 'success');
                } catch (err) {
                  notify('Ошибка: ' + (err.message || err), 'error');
                }
              }, { text: 'Выполняется...' });
            });
          } catch (error) {
            console.error('Bulk adjustment error:', error);
            notify('Ошибка при массовой операции', 'error');
          }
        });
      }
    });

    async function openConfirmEditModal(id, field, oldVal, newVal, cellEl) {
      const modalRoot = document.getElementById('modalRoot')
      modalRoot.innerHTML = `
        <div class="modal">
          <div class="modal-card">
            <h3 class="wk-card-title wk-mb-4">Подтвердите изменение</h3>
            <p class="wk-text-sm wk-mb-2">Поле: <strong>${field === 'name' ? 'Название' : 'Ед. изм.'}</strong></p>
            <p class="wk-text-sm wk-mb-2">Старое: <em>${escapeHtml(oldVal)}</em></p>
            <p class="wk-text-sm wk-mb-4">Новое: <em>${escapeHtml(newVal)}</em></p>
            <div class="wk-form-actions">
              <button type="button" id="cancelEdit" class="wk-btn wk-btn-secondary">Отменить</button>
              <button type="button" id="confirmEdit" class="wk-btn wk-btn-primary">Сохранить</button>
            </div>
          </div>
        </div>
      `
      document.getElementById('cancelEdit').addEventListener('click', () => {
        modalRoot.innerHTML = ''
        cellEl.textContent = oldVal
      });
      document.getElementById('confirmEdit').addEventListener('click', async () => {
        try {
          const payload = { [field]: newVal }
          const resp = await authFetch('/api/products/' + id, {
            method: 'PATCH',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(payload)
          })
          if (!resp.ok) {
            const j = await resp.json().catch(()=>({}))
            throw new Error(j.error || 'Ошибка сервера')
          }
          modalRoot.innerHTML = ''
          await load()
        } catch (err) {
          notify('Ошибка: ' + (err.message || err), 'error')
          modalRoot.innerHTML = ''
          cellEl.textContent = oldVal
        }
      });
    }

    async function openAdjustModal(productId, type) {
      try {
        const [workers, destinations] = await Promise.all([
          authFetch('/api/workers').then(r => r.json()).then(d => formUtils.extractItems(d)),
          authFetch('/api/locations').then(r => r.json()).then(d => formUtils.extractItems(d))
        ]);
        const modalRoot = document.getElementById('modalRoot');

        if (type === 'in') {
          const supplierData = await authFetch('/api/suppliers').then(r => r.json());
          let suppliers = formUtils.extractItems(supplierData);

          const inModal = document.createElement('div');
          inModal.className = 'modal';
          inModal.setAttribute('data-modal', 'adjust-in');

          function renderContent() {
            inModal.innerHTML = `
              <div class="modal-card">
                <h3 class="wk-card-title wk-mb-4">Приход товара #${productId}</h3>
                <form id="adjFormIn" onsubmit="return false">
                  <div class="wk-form-group">
                    <label class="wk-form-label" for="adjInDelta">Количество</label>
                    <input class="wk-form-input" id="adjInDelta" name="delta" type="number" step="1" min="1" required>
                  </div>
                  <div class="wk-form-group">
                    <label class="wk-form-label" for="adjInSupplier">Поставщик</label>
                    <div class="wk-input-row">
                      <select class="wk-form-select" name="supplierId" id="adjInSupplier">
                        <option value="">—</option>
                        ${suppliers.map(s => `<option value="${s.id}">${escapeHtml(s.name)}</option>`).join('')}
                      </select>
                      <button type="button" class="wk-btn wk-btn-secondary wk-btn-icon add-entity-btn" data-type="supplier" aria-label="Добавить поставщика" title="Добавить поставщика">+</button>
                    </div>
                  </div>
                  <div class="wk-form-actions">
                    <button type="button" id="cancelBtnIn" class="wk-btn wk-btn-secondary">Отмена</button>
                    <button type="submit" class="wk-btn wk-btn-primary">Подтвердить</button>
                  </div>
                </form>
              </div>
            `;
          }

          renderContent();
          modalRoot.appendChild(inModal);

          // Single delegation handler for all clicks in this modal
          inModal.addEventListener('click', (e) => {
            if (e.target.id === 'cancelBtnIn') {
              inModal.remove();
            } else if (e.target.classList.contains('add-entity-btn') && e.target.getAttribute('data-type') === 'supplier') {
              e.preventDefault();
              openAddEntityForm('supplier', async (newSupplierId) => {
                const updated = formUtils.extractItems(await authFetch('/api/suppliers').then(r => r.json()));
                const select = inModal.querySelector('select[name="supplierId"]');
                if (select) {
                  select.innerHTML = `
                    <option value="">—</option>
                    ${updated.map(s => `<option value="${s.id}">${escapeHtml(s.name)}</option>`).join('')}
                  `;
                }
              });
            }
          });

          // Form submit handler
          inModal.addEventListener('submit', async (e) => {
            if (e.target.id !== 'adjFormIn') return;
            e.preventDefault();
            const form = e.target;

            await formUtils.disableDuring(form, async () => {
              const raw = Number(form.delta.value);
              if (!Number.isInteger(raw) || raw <= 0) {
                notify('Нужно целое положительное число', 'error');
                return;
              }

              const data = {
                delta: raw,
                type: 'in',
                supplierId: form.supplierId.value ? Number(form.supplierId.value) : undefined
              };

              const resp = await authFetch(`/api/products/${productId}/adjust`, {
                method: 'POST',
                headers: { 'content-type': 'application/json' },
                body: JSON.stringify(data)
              });

              const json = await resp.json().catch(() => ({}));
              if (!resp.ok) {
                notify('Ошибка: ' + (json.error || JSON.stringify(json)), 'error');
              } else {
                inModal.remove();
                load();
              }
            }, { text: 'Подтверждение...' });
          });

          return;
        }

        const outModal = document.createElement('div');
        outModal.className = 'modal';

        outModal.innerHTML = `
          <div class="modal-card">
            <h3 class="wk-card-title wk-mb-4">Расход товара #${productId}</h3>
            <form id="adjFormOut" onsubmit="return false">
              <div class="wk-form-group">
                <label class="wk-form-label" for="adjOutDelta">Количество</label>
                <input class="wk-form-input" id="adjOutDelta" name="delta" type="number" step="1" min="1" required>
              </div>
              <div class="wk-form-group">
                <label class="wk-form-label" for="adjOutDestination">Куда (объект)</label>
                <div class="wk-input-row">
                  <select class="wk-form-select" name="destinationId" id="adjOutDestination" required>
                    <option value="">Выберите объект</option>
                    ${destinations.map(d => `<option value="${d.id}">${escapeHtml(d.name)}</option>`).join('')}
                  </select>
                  <button type="button" class="wk-btn wk-btn-secondary wk-btn-icon add-entity-btn" data-type="destination" aria-label="Добавить объект" title="Добавить объект">+</button>
                </div>
              </div>
              <div class="wk-form-group">
                <label class="wk-form-label" for="adjOutWorker">Кому (работник)</label>
                <select class="wk-form-select" name="workerId" id="adjOutWorker" required>
                  <option value="">Выберите работника</option>
                  ${workers.map(w => `<option value="${w.id}">${escapeHtml(w.fullName)}</option>`).join('')}
                </select>
              </div>
              <div class="wk-form-actions">
                <button type="button" id="cancelBtnOut" class="wk-btn wk-btn-secondary">Отмена</button>
                <button type="submit" class="wk-btn wk-btn-primary">Подтвердить</button>
              </div>
            </form>
          </div>
        `;

        modalRoot.appendChild(outModal);

        // Single delegation handler for all clicks in this modal
        outModal.addEventListener('click', (e) => {
          if (e.target.id === 'cancelBtnOut') {
            outModal.remove();
          } else if (e.target.classList.contains('add-entity-btn') && e.target.getAttribute('data-type') === 'destination') {
            e.preventDefault();
            openAddEntityForm('destination', async (newDestId) => {
              const updated = formUtils.extractItems(await authFetch('/api/locations').then(r => r.json()));
              const select = outModal.querySelector('select[name="destinationId"]');
              if (select) {
                select.innerHTML = `
                  <option value="">Выберите объект</option>
                  ${updated.map(d => `<option value="${d.id}">${escapeHtml(d.name)}</option>`).join('')}
                `;
              }
            });
          }
        });

        // Form submit handler
        outModal.addEventListener('submit', async (e) => {
          if (e.target.id !== 'adjFormOut') return;
          e.preventDefault();
          const form = e.target;

          await formUtils.disableDuring(form, async () => {
            const raw = Number(form.delta.value);
            if (!Number.isInteger(raw) || raw <= 0) {
              notify('Нужно целое положительное число', 'error');
              return;
            }

            if (!form.workerId.value) {
              notify('Выберите работника', 'error');
              return;
            }

            const data = {
              delta: raw,
              type: 'out',
              destinationId: Number(form.destinationId.value),
              workerId: Number(form.workerId.value)
            };

            const resp = await authFetch(`/api/products/${productId}/adjust`, {
              method: 'POST',
              headers: { 'content-type': 'application/json' },
              body: JSON.stringify(data)
            });

            const json = await resp.json().catch(() => ({}));
            if (!resp.ok) {
              notify('Ошибка: ' + (json.error || JSON.stringify(json)), 'error');
            } else {
              outModal.remove();
              load();
            }
          }, { text: 'Подтверждение...' });
        })
      } catch (error) {
        console.error('Error opening adjust modal:', error);
        notify('Ошибка при открытии формы операции', 'error');
      }
    }

    async function openAddEntityForm(type, onSuccess) {
      const modalRoot = document.getElementById('modalRoot');

      if (type === 'supplier') {
        const childModal = document.createElement('div');
        childModal.className = 'modal';
        childModal.innerHTML = `
          <div class="modal-card">
            <h3 class="wk-card-title wk-mb-4">Добавить поставщика</h3>
            <div class="wk-form-group">
              <label class="wk-form-label" for="supplier-name">Название</label>
              <input id="supplier-name" type="text" class="wk-form-input" required>
            </div>
            <div class="wk-form-group">
              <label class="wk-form-label" for="supplier-phone">Телефон</label>
              <input id="supplier-phone" type="text" class="wk-form-input">
            </div>
            <div class="wk-form-group">
              <label class="wk-form-label" for="supplier-email">Email</label>
              <input id="supplier-email" type="email" class="wk-form-input">
            </div>
            <div class="wk-form-actions">
              <button type="button" id="supplier-cancel" class="wk-btn wk-btn-secondary">Отмена</button>
              <button type="button" id="supplier-save" class="wk-btn wk-btn-primary">Сохранить</button>
            </div>
          </div>
        `;

        modalRoot.appendChild(childModal);

        // Query within the child modal, not the document
        const cancelBtn = childModal.querySelector('#supplier-cancel');
        const saveBtn = childModal.querySelector('#supplier-save');
        const nameInput = childModal.querySelector('#supplier-name');
        const phoneInput = childModal.querySelector('#supplier-phone');
        const emailInput = childModal.querySelector('#supplier-email');

        cancelBtn.onclick = () => {
          childModal.remove();
        };

        saveBtn.onclick = async () => {
          const name = nameInput.value.trim();
          const phone = phoneInput.value.trim();
          const email = emailInput.value.trim();

          if (!name) {
            notify('Введите название', 'error');
            return;
          }

          saveBtn.disabled = true;

          try {
            const res = await authFetch('/api/suppliers', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ name, phone, email })
            });

            if (!res.ok) {
              const err = await res.json().catch(() => ({}));
              notify(err.error || 'Ошибка', 'error');
              saveBtn.disabled = false;
              return;
            }

            const newSupplier = await res.json();

            childModal.remove();
            notify('Поставщик добавлен', 'success');

            if (onSuccess) onSuccess(newSupplier.id);
          } catch (e) {
            notify(e.message || 'Ошибка', 'error');
            saveBtn.disabled = false;
          }
        };

      } else if (type === 'destination') {
        const childModal = document.createElement('div');
        childModal.className = 'modal';
        childModal.innerHTML = `
          <div class="modal-card">
            <h3 class="wk-card-title wk-mb-4">Добавить объект</h3>
            <div class="wk-form-group">
              <label class="wk-form-label" for="dest-name">Название</label>
              <input id="dest-name" type="text" class="wk-form-input" required>
            </div>
            <div class="wk-form-group">
              <label class="wk-form-label" for="dest-city">Город</label>
              <input id="dest-city" type="text" class="wk-form-input">
            </div>
            <div class="wk-form-group">
              <label class="wk-form-label" for="dest-district">Район</label>
              <input id="dest-district" type="text" class="wk-form-input">
            </div>
            <div class="wk-form-group">
              <label class="wk-form-label" for="dest-address">Адрес</label>
              <input id="dest-address" type="text" class="wk-form-input">
            </div>
            <div class="wk-form-actions">
              <button type="button" id="dest-cancel" class="wk-btn wk-btn-secondary">Отмена</button>
              <button type="button" id="dest-save" class="wk-btn wk-btn-primary">Сохранить</button>
            </div>
          </div>
        `;

        modalRoot.appendChild(childModal);

        // Query within the child modal, not the document
        const cancelBtn = childModal.querySelector('#dest-cancel');
        const saveBtn = childModal.querySelector('#dest-save');
        const nameInput = childModal.querySelector('#dest-name');
        const cityInput = childModal.querySelector('#dest-city');
        const districtInput = childModal.querySelector('#dest-district');
        const addressInput = childModal.querySelector('#dest-address');

        cancelBtn.onclick = () => {
          childModal.remove();
        };

        saveBtn.onclick = async () => {
          const name = nameInput.value.trim();
          const city = cityInput.value.trim();
          const district = districtInput.value.trim();
          const address = addressInput.value.trim();

          if (!name) {
            notify('Введите название', 'error');
            return;
          }

          saveBtn.disabled = true;

          try {
            const res = await authFetch('/api/locations', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ name, city, district, address })
            });

            if (!res.ok) {
              const err = await res.json().catch(() => ({}));
              notify(err.error || 'Ошибка', 'error');
              saveBtn.disabled = false;
              return;
            }

            const newDest = await res.json();
            childModal.remove();
            notify('Объект добавлен', 'success');

            if (onSuccess) onSuccess(newDest.id);
          } catch (e) {
            notify(e.message || 'Ошибка', 'error');
            saveBtn.disabled = false;
          }
        };
      }
    }

    async function openDeleteModal(productId) {
      const modalRoot = document.getElementById('modalRoot');
      modalRoot.innerHTML = `
        <div class="modal">
          <div class="modal-card">
            <h3 class="wk-card-title wk-mb-4">Удалить товар #${productId}?</h3>
            <p class="wk-text-muted wk-mb-4">По умолчанию проводки останутся в истории.</p>
            <div class="wk-form-group">
              <label class="wk-check">
                <input type="checkbox" class="wk-checkbox" id="purgeTx">
                <span>Удалить проводки</span>
              </label>
            </div>
            <div class="wk-form-actions">
              <button type="button" id="cancelDel" class="wk-btn wk-btn-secondary">Отмена</button>
              <button type="button" id="confirmDelete" class="wk-btn wk-btn-danger">Удалить</button>
            </div>
          </div>
        </div>
      `;

      document.getElementById('cancelDel').addEventListener('click', () => modalRoot.innerHTML = '');
      document.getElementById('confirmDelete').addEventListener('click', async () => {
        try {
          const purge = document.getElementById('purgeTx').checked;
          const resp = await authFetch(`/api/products/${productId}?purge=${purge ? 'true' : 'false'}`, {
            method: 'DELETE'
          });

          const json = await resp.json();
          if (!resp.ok) {
            notify('Ошибка при удалении: ' + (json.error || JSON.stringify(json)), 'error');
          } else {
            modalRoot.innerHTML = '';
            load();
          }
        } catch (error) {
          console.error('Error deleting product:', error);
          notify('Ошибка при удалении товара', 'error');
        }
      });
    }

    async function openCreateProductModal() {
      try {
        const modalRoot = document.getElementById('modalRoot');
        const productData = await authFetch('/api/products').then(r => r.json());
        const allProducts = formUtils.extractItems(productData);
        let suppliers = formUtils.extractItems(await authFetch('/api/suppliers').then(r => r.json()));

        let itemCount = 1;

        // Create persistent modal container
        const createModal = document.createElement('div');
        createModal.className = 'modal';
        modalRoot.appendChild(createModal);

        function renderForm() {
          const itemsHtml = Array.from({ length: itemCount }, (_, i) => `
            <div class="product-item" data-idx="${i}">
              <div class="product-item__head">
                <div class="product-item__title">Товар ${i + 1}</div>
                <button type="button" class="delete-product-btn" data-idx="${i}" aria-label="Удалить товар ${i + 1}" title="Удалить товар">✕</button>
              </div>
              <div class="wk-form-group">
                <label class="wk-form-label">Название</label>
                <input class="wk-form-input product-name" data-idx="${i}" required>
              </div>
              <div class="product-item__row">
                <div class="wk-form-group">
                  <label class="wk-form-label">Ед.изм</label>
                  <input class="wk-form-input product-unit" data-idx="${i}" value="шт">
                </div>
                <div class="wk-form-group">
                  <label class="wk-form-label">Остаток</label>
                  <input class="wk-form-input product-qty" data-idx="${i}" type="number" step="1" min="0" max="65535" value="0" required>
                </div>
              </div>
              <div class="wk-form-group">
                <label class="wk-form-label">Поставщик (необязательно)</label>
                <div class="wk-input-row">
                  <select class="wk-form-select product-supplier" data-idx="${i}">
                    <option value="">—</option>
                    ${suppliers.map(s => `<option value="${s.id}">${escapeHtml(s.name)}</option>`).join('')}
                  </select>
                  <button type="button" class="wk-btn wk-btn-secondary wk-btn-icon add-entity-btn" data-type="supplier" data-idx="${i}" aria-label="Добавить поставщика" title="Добавить поставщика">+</button>
                </div>
              </div>
            </div>
          `).join('');

          createModal.innerHTML = `
            <div class="modal-card">
              <h3 class="wk-card-title wk-mb-4">Создать товары (<span id="createItemCount">${itemCount}</span>)</h3>
              <form id="createForm" onsubmit="return false">
                ${itemsHtml}

                <div id="createError" class="wk-alert wk-alert-error hidden" role="alert"></div>
                <div id="createSpinner" class="wk-loading hidden">
                  <span class="wk-loading-spinner" aria-hidden="true"></span>
                  Сохранение...
                </div>

                <div class="wk-form-actions wk-flex-wrap">
                  <button type="button" id="cancel2" class="wk-btn wk-btn-secondary">Отмена</button>
                  <div class="wk-toolbar-group">
                    <button type="button" id="addMoreBtn" class="wk-btn wk-btn-secondary">+ Добавить ещё</button>
                    <button type="submit" class="wk-btn wk-btn-primary">Создать</button>
                  </div>
                </div>
              </form>
            </div>
          `;
        }

        renderForm();

        function refreshCreateItemLabels() {
          const items = createModal.querySelectorAll('.product-item');
          items.forEach((el, n) => {
            const title = el.querySelector('.product-item__title');
            if (title) title.textContent = `Товар ${n + 1}`;
            const del = el.querySelector('.delete-product-btn');
            if (del) {
              del.setAttribute('aria-label', `Удалить товар ${n + 1}`);
              del.setAttribute('title', `Удалить товар ${n + 1}`);
            }
          });
          const countEl = createModal.querySelector('#createItemCount');
          if (countEl) countEl.textContent = String(items.length);
        }

        // Use event delegation on the persistent modal container
        createModal.addEventListener('click', (e) => {
          if (e.target.id === 'cancel2') {
            createModal.remove();
          } else if (e.target.id === 'addMoreBtn') {
            e.preventDefault();
            const form = createModal.querySelector('#createForm');
            const i = itemCount;
            itemCount++;
            const div = document.createElement('div');
            div.className = 'product-item';
            div.setAttribute('data-idx', i);
            div.innerHTML = `
              <div class="product-item__head">
                <div class="product-item__title">Товар ${i + 1}</div>
                <button type="button" class="delete-product-btn" data-idx="${i}" aria-label="Удалить товар ${i + 1}" title="Удалить товар">✕</button>
              </div>
              <div class="wk-form-group">
                <label class="wk-form-label">Название</label>
                <input class="wk-form-input product-name" data-idx="${i}" required>
              </div>
              <div class="product-item__row">
                <div class="wk-form-group">
                  <label class="wk-form-label">Ед.изм</label>
                  <input class="wk-form-input product-unit" data-idx="${i}" value="шт">
                </div>
                <div class="wk-form-group">
                  <label class="wk-form-label">Остаток</label>
                  <input class="wk-form-input product-qty" data-idx="${i}" type="number" step="1" min="0" max="65535" value="0" required>
                </div>
              </div>
              <div class="wk-form-group">
                <label class="wk-form-label">Поставщик (необязательно)</label>
                <div class="wk-input-row">
                  <select class="wk-form-select product-supplier" data-idx="${i}">
                    <option value="">—</option>
                    ${suppliers.map(s => `<option value="${s.id}">${escapeHtml(s.name)}</option>`).join('')}
                  </select>
                  <button type="button" class="wk-btn wk-btn-secondary wk-btn-icon add-entity-btn" data-type="supplier" data-idx="${i}" aria-label="Добавить поставщика" title="Добавить поставщика">+</button>
                </div>
              </div>
            `;
            const errorEl = form.querySelector('#createError');
            form.insertBefore(div, errorEl);
            refreshCreateItemLabels();
          } else if (e.target.classList.contains('delete-product-btn')) {
            e.preventDefault();
            if (createModal.querySelectorAll('.product-item').length <= 1) {
              notify('Должен остаться хотя бы один товар', 'warning');
              return;
            }
            const idx = e.target.getAttribute('data-idx');
            const itemDiv = createModal.querySelector(`.product-item[data-idx="${idx}"]`);
            if (itemDiv) itemDiv.remove();
            refreshCreateItemLabels();
          } else if (e.target.classList.contains('add-entity-btn') && e.target.getAttribute('data-type') === 'supplier') {
            e.preventDefault();
            const itemIdx = e.target.getAttribute('data-idx');
            openAddEntityForm('supplier', async (newSupplierId) => {
              const updated = formUtils.extractItems(await authFetch('/api/suppliers').then(r => r.json()));
              const targetSelect = createModal.querySelector(`.product-supplier[data-idx="${itemIdx}"]`);
              if (targetSelect) {
                targetSelect.innerHTML = `
                  <option value="">—</option>
                  ${updated.map(s => `<option value="${s.id}">${escapeHtml(s.name)}</option>`).join('')}
                `;
              }
            });
          }
        });

        // Form submit handler
        createModal.addEventListener('submit', async (e) => {
          if (e.target.id !== 'createForm') return;
          e.preventDefault();

          const form = e.target;
          const errorDiv = createModal.querySelector('#createError');
          const spinnerDiv = createModal.querySelector('#createSpinner');

          errorDiv.textContent = '';
          errorDiv.classList.add('hidden');

          await formUtils.disableDuring(form, async () => {
            spinnerDiv.classList.remove('hidden');
            try {
              const items = [];
              document.querySelectorAll('.product-item').forEach((item, idx) => {
                const nameInput = item.querySelector('.product-name');
                const unitInput = item.querySelector('.product-unit');
                const qtyInput = item.querySelector('.product-qty');
                const suppInput = item.querySelector('.product-supplier');

                const name = nameInput.value.trim();
                const unit = unitInput.value.trim();
                const quantity = Number(qtyInput.value);
                const supplierId = suppInput.value;

                if (!name) {
                  throw new Error(`Товар ${idx + 1}: название обязательно`);
                }

                if (!Number.isInteger(quantity) || quantity < 0) {
                  throw new Error(`Товар ${idx + 1}: остаток должен быть целым числом >= 0`);
                }

                if (quantity > 65535) {
                  throw new Error(`Товар ${idx + 1}: максимум 65535`);
                }

                items.push({ name, unit, quantity, supplierId: supplierId ? Number(supplierId) : undefined });
              });

              for (const item of items) {
                const response = await authFetch('/api/products', {
                  method: 'POST',
                  headers: { 'Content-Type': 'application/json' },
                  body: JSON.stringify(item)
                });

                if (!response.ok) {
                  const errorData = await response.json().catch(() => ({ error: 'Ошибка' }));
                  throw new Error(errorData.error || `Ошибка: ${response.status}`);
                }
              }

              createModal.remove();
              await load();
              notify(`${items.length} товаров созданы успешно`, 'success');
            } catch (error) {
              errorDiv.textContent = error.message || 'Произошла ошибка';
              errorDiv.classList.remove('hidden');
            } finally {
              spinnerDiv.classList.add('hidden');
            }
          }, { text: 'Сохранение...' });
        });
      } catch (error) {
        console.error('Error opening create modal:', error);
        notify('Ошибка при открытии формы создания', 'error');
      }
    }

    async function loadStats() {
      try {
        // Load stats and recent transactions with defensive JSON parsing.
        const statsResp = await authFetch('/api/stats').catch(err => { throw err });
        if (!statsResp.ok) {
          throw new Error('failed to load stats: ' + statsResp.status)
        }
        const statsCt = (statsResp.headers.get('content-type') || '')
        let stats
        if (statsCt.includes('application/json')) {
          stats = await statsResp.json()
        } else {
          const txt = await statsResp.text().catch(()=>null)
          console.error('stats endpoint returned non-json:', txt)
          throw new Error('stats endpoint returned non-JSON response')
        }

        const recentResp = await authFetch('/api/transactions/recent').catch(err => { throw err });
        let recent = []
        if (recentResp && recentResp.ok) {
          const recentCt = (recentResp.headers.get('content-type') || '')
          if (recentCt.includes('application/json')) {
            recent = await recentResp.json()
          } else {
            console.warn('recent transactions endpoint returned non-json; using empty list')
            recent = []
          }
        }

        document.getElementById('totalProducts').textContent = String(stats.totalProducts || 0);
        document.getElementById('todayTransactions').textContent = String(stats.todayTransactions || 0);
        const lastActivityEl = document.getElementById('lastActivity');
        lastActivityEl.textContent = stats.lastActivity ?
          formatDate(stats.lastActivity) : '—';
        if (stats.lastActivity) lastActivityEl.classList.add('stat-value--date');

        const tbody = document.getElementById('recentTransactionsTable').querySelector('tbody');
        tbody.innerHTML = '';

        function txGroupKey(it) {
          const dateIso = it.date ? new Date(it.date).toISOString().slice(0, 19) : '';
          return `${dateIso}|${it.type||''}|s:${it.supplierId||''}|d:${it.destinationId||''}|w:${it.workerId||''}|n:${it.note||''}`;
        }

        const grouped = {};
        (recent || []).forEach((it) => {
          const key = txGroupKey(it);
          if (!grouped[key]) {
            grouped[key] = {
              ids: [],
              date: it.date,
              type: it.type,
              who: it.type === 'in'
                ? (it.supplier?.name || it.supplierName || '—')
                : (it.destination?.name || it.destinationName || '—'),
              authorUsername: it.authorUsername,
              totalDelta: 0,
              productMap: {}
            };
          }
          grouped[key].ids.push(it.id);
          const qty = Math.abs(it.delta || 0);
          grouped[key].totalDelta += qty;
          const prodName = (it.product && it.product.name) || it.productName || '—';
          grouped[key].productMap[prodName] = (grouped[key].productMap[prodName] || 0) + qty;
        });

        Object.values(grouped).forEach((g) => {
          const tr = document.createElement('tr');
          const productsArr = Object.keys(g.productMap || {}).map(name => `${name}(${g.productMap[name]})`);
          const productDisplay = productsArr.join(', ');
          tr.innerHTML = `
            <td>${escapeHtml(formatDate(g.date))}</td>
            <td>${escapeHtml(productDisplay)}</td>
            <td>${escapeHtml(g.totalDelta)}</td>
            <td class="type ${escapeHtml(g.type)}">${escapeHtml(g.type)}</td>
            <td>${escapeHtml(g.who)}</td>
            <td>${g.authorUsername ? `@${escapeHtml(g.authorUsername)}` : '—'}</td>
          `;
          tbody.appendChild(tr);
        });
      } catch (error) {
        console.error('Error loading stats:', error);
        notify('Ошибка при загрузке статистики', 'error');
      }
    }

    async function load() {
      const seq = ++loadSeq;
      try {
        // refresh role in case it changed
        await applyWorkerRestrictions();
        const query = searchCtl ? searchCtl.getQuery() : currentSearch;
        const [products] = await Promise.all([
          fetchProducts(),
          loadStats()
        ]);
        if (seq !== loadSeq) return;
        render(products);
        if (searchCtl) {
          const total = Number.isFinite(Number(products.total)) ? Number(products.total) : (products.items || []).length;
          searchCtl.showResult(total, query);
        }
        updateSortArrows();

        // Render pagination controls
        renderPaginationControls();
      } catch (error) {
        console.error('Error loading data:', error);
        notify('Ошибка при загрузке данных', 'error');
      }
    }

    function renderPaginationControls() {
      // Top-right pagination
      let topPagination = document.getElementById('pagination-top');
      if (!topPagination) {
        topPagination = document.createElement('div');
        topPagination.id = 'pagination-top';
        const tableCard = document.querySelector('.wk-card:has(#productsTable)');
        tableCard.insertBefore(topPagination, tableCard.querySelector('.table-container'));
      } else {
        topPagination.innerHTML = '';
      }
      topPagination.appendChild(formUtils.createPaginationControls({
        currentPage,
        totalPages,
        onPageChange: (page) => { currentPage = page; load(); },
        position: 'top-right',
        id: 'pagination-top-controls'
      }));

      // Bottom-center pagination
      let bottomPagination = document.getElementById('pagination-bottom');
      if (!bottomPagination) {
        bottomPagination = document.createElement('div');
        bottomPagination.id = 'pagination-bottom';
        const tableCard = document.querySelector('.wk-card:has(#productsTable)');
        tableCard.appendChild(bottomPagination);
      } else {
        bottomPagination.innerHTML = '';
      }
      bottomPagination.appendChild(formUtils.createPaginationControls({
        currentPage,
        totalPages,
        onPageChange: (page) => { currentPage = page; load(); },
        position: 'bottom-center',
        id: 'pagination-bottom-controls'
      }));
    }

    function escapeHtml(text) {
      if (text === null || text === undefined) return '';
      return String(text)
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#39;');
    }
  