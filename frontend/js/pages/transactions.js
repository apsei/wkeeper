/* Page logic for transactions.html — loaded at the end of <body> (extracted from the page's inline script). */
    function escapeHtml(text) {
      if (text === null || text === undefined) return '';
      return String(text)
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#39;');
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

    let currentSort = 'date_desc'
    let currentEntity = null
    let currentSearch = ''
    let currentPage = 1
    let pageSize = 50
    let totalPages = 1
    let searchCtl = null
    let loadSeq = 0

    async function fetchTransactions() {
      const params = new URLSearchParams()
      params.set('sort', currentSort)
      params.set('page', String(currentPage))
      params.set('limit', String(pageSize))
      if (currentEntity) {
        params.set('entityType', currentEntity.type);
        params.set('entityId', String(currentEntity.id))
      }
      if (currentSearch) params.set('search', currentSearch)

      const res = await authFetch('/api/transactions?' + params.toString())
      const data = await res.json()

      if (data.items && data.page && data.limit) {
        totalPages = Math.ceil(data.total / data.limit)
        return data
      } else {
        const items = formUtils.extractItems(data)
        totalPages = Math.ceil(items.length / pageSize)
        return { items, page: currentPage, limit: pageSize, total: items.length }
      }
    }

    function render(rows) {
      const tbody = document.querySelector('#transactionsTable tbody')
      tbody.innerHTML = ''
      const raw = rows.items || []

      // The API returns one row per transaction with nested `items`. Flat item rows
      // (older response shape / fixtures) are still grouped client-side.
      const grouped = raw.length > 0 && raw.every(it => Array.isArray(it.items))

      let items
      if (grouped) {
        items = raw.map(tx => {
          const productMap = new Map()
          let totalDelta = 0
          ;(tx.items || []).forEach(item => {
            const qty = Math.abs(item.delta || 0)
            totalDelta += qty
            const pname = item.product && item.product.name ? item.product.name : (item.productName || '')
            if (pname) productMap.set(pname, (productMap.get(pname) || 0) + qty)
          })
          return {
            id: tx.id,
            date: tx.date,
            productName: Array.from(productMap.entries()).map(([n, q]) => `${n}(${q})`).join(', '),
            delta: totalDelta,
            type: tx.type,
            supplier: tx.supplier || null,
            supplierName: tx.supplierName || null,
            destination: tx.destination || null,
            destinationName: tx.destinationName || null,
            worker: tx.worker || null,
            workerName: tx.workerName || null,
            authorUsername: tx.authorUsername || null,
            note: tx.note || '',
            editCount: tx.editCount || 0
          }
        })
      } else {
        function txGroupKey(it) {
          const dateIso = it.date ? new Date(it.date).toISOString().slice(0,19) : ''
          return `${dateIso}|${it.type||''}|s:${it.supplierId||''}|d:${it.destinationId||''}|w:${it.workerId||''}|n:${it.note||''}`
        }

        const map = new Map()
        raw.forEach(it => {
          const key = txGroupKey(it)
          if (!map.has(key)) {
            map.set(key, {
              ids: [],
              date: it.date,
              type: it.type,
              supplier: it.supplier || null,
              supplierName: it.supplierName || null,
              destination: it.destination || null,
              destinationName: it.destinationName || null,
              worker: it.worker || null,
              authorUsername: it.authorUsername || null,
              productMap: new Map(),
              totalDelta: 0,
              note: it.note || '',
              editCount: it.editCount || 0
            })
          }
          const g = map.get(key)
          g.ids.push(it.id)
          const qty = Math.abs(it.delta || 0)
          g.totalDelta += qty
          const pname = it.product && it.product.name ? it.product.name : (it.productName || '')
          if (pname) {
            g.productMap.set(pname, (g.productMap.get(pname) || 0) + qty)
          }
        })

        items = Array.from(map.values()).map(g => ({
          id: g.ids[0],
          date: g.date,
          productName: Array.from(g.productMap.entries()).map(([n, q]) => `${n}(${q})`).join(', '),
          delta: g.totalDelta,
          type: g.type,
          supplier: g.supplier || undefined,
          supplierName: g.supplierName,
          destination: g.destination || undefined,
          destinationName: g.destinationName,
          worker: g.worker || undefined,
          workerName: null,
          authorUsername: g.authorUsername,
          note: g.note,
          editCount: g.editCount
        }))
      }

      if (items.length === 0) {
        const tr = document.createElement('tr')
        const emptyText = searchCtl && searchCtl.getQuery() ? 'Ничего не найдено' : 'Проводок пока нет'
        tr.innerHTML = `<td colspan="10" class="wk-table-empty">${emptyText}</td>`
        tbody.appendChild(tr)
        return
      }

      items.forEach(r => {
        const tr = document.createElement('tr')
        const supplierName = r.supplier ? r.supplier.name : (r.supplierName || '')
        const destinationName = r.destination ? r.destination.name : (r.destinationName || '')
        const workerName = r.worker ? r.worker.fullName : (r.workerName || '')
        tr.innerHTML = `
          <td>${escapeHtml(r.id)}</td>
          <td>${escapeHtml(formatDate(r.date))}</td>
          <td>${escapeHtml(r.productName || '')}</td>
          <td>${escapeHtml(Math.abs(r.delta))}</td>
          <td class="type ${escapeHtml(r.type)}">${escapeHtml(r.type)}</td>
          <td>${escapeHtml(supplierName)}</td>
          <td>${escapeHtml(destinationName)}</td>
          <td>${escapeHtml(workerName)}</td>
          <td>${r.authorUsername ? `@${escapeHtml(r.authorUsername)}` : '—'}</td>
          <td contenteditable data-id="${escapeHtml(r.id)}" class="note-cell"${r.editCount ? ` data-edited="${escapeHtml(r.editCount)}" title="Изменено ${escapeHtml(r.editCount)} раз(а)"` : ''}>${escapeHtml(r.note || '')}</td>`
        tbody.appendChild(tr)
      })
    }

    async function load() {
      const seq = ++loadSeq;
      const spinner = document.querySelector('#refreshBtn .wk-loading-spinner');
      spinner.classList.remove('hidden');

      try {
        const data = await fetchTransactions()
        if (seq !== loadSeq) return
        render(data)
        if (searchCtl) searchCtl.showResult(data.total, searchCtl.getQuery())
        renderPaginationControls()
      } catch (error) {
        console.error('Ошибка при загрузке проводок:', error)
        if (window.wkUI && wkUI.toast) wkUI.toast('Не удалось загрузить проводки', 'error')
      } finally {
        spinner.classList.add('hidden');
      }
    }

    function renderPaginationControls() {
      let bottomPagination = document.getElementById('pagination-bottom');
      if (!bottomPagination) {
        bottomPagination = document.createElement('div');
        bottomPagination.id = 'pagination-bottom';
        const tableCard = document.querySelector('.wk-card:has(#transactionsTable)');
        if (tableCard) tableCard.appendChild(bottomPagination);
      } else {
        bottomPagination.innerHTML = '';
      }

      if (bottomPagination.parentElement) {
        bottomPagination.appendChild(formUtils.createPaginationControls({
          currentPage,
          totalPages,
          onPageChange: (page) => { currentPage = page; load(); },
          position: 'bottom-center',
          id: 'pagination-bottom-controls'
        }));
      }
    }

    function updateSortLabels(){
      const dateBtn = document.getElementById('sortDate')
      const prodBtn = document.getElementById('sortProduct')
      const qtyBtn = document.getElementById('sortQuantity')

      dateBtn.textContent = 'дата ' + (currentSort === 'date_asc' ? '↑' : currentSort === 'date_desc' ? '↓' : '↕')
      prodBtn.textContent = 'товар ' + (currentSort === 'product_asc' ? '↑' : currentSort === 'product_desc' ? '↓' : '↕')
      qtyBtn.textContent = 'кол-во ' + (currentSort === 'quantity_asc' ? '↑' : currentSort === 'quantity_desc' ? '↓' : '↕')
    }

    function initSearch() {
      const dd = document.getElementById('searchDropdown');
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
          const items = data.items || [];
          dd.innerHTML = '';
          if (!items.length) { hideDropdown(); return; }

          const typeLabels = { product: 'товар', supplier: 'поставщик', destination: 'объект', worker: 'работник' };
          items.forEach(it => {
            const el = document.createElement('div');
            el.className = 'dropdown-item';
            el.innerHTML = `<span class="dropdown-item__name">${escapeHtml(it.name)}</span>` +
              `<span class="dropdown-item__meta">[${typeLabels[it.type] || escapeHtml(it.type)}]</span>` +
              (it.deleted ? '<span class="wk-badge wk-badge-danger dropdown-item__badge">Удалён</span>' : '');
            el.addEventListener('click', () => {
              currentEntity = { type: it.type, id: it.id };
              currentSearch = '';
              currentPage = 1;
              hideDropdown();
              if (searchCtl) searchCtl.setQuery(it.name);
              else document.getElementById('unifiedSearch').value = it.name;
              load();
            });
            dd.appendChild(el);
          });
          dd.style.display = 'block';
        } catch (error) {
          console.error('Ошибка поиска подсказок:', error);
          if (seq === ddSeq) hideDropdown();
        }
      }

      if (!(window.wkUI && window.wkUI.createListSearch)) return;
      searchCtl = wkUI.createListSearch({
        input: 'unifiedSearch',
        count: 'transactionsSearchCount',
        emptyAfter: 'transactionsCard',
        results: 'transactionsCard',
        delay: 300,
        onInput: (query) => {
          currentEntity = null;
          currentPage = 1;
          if (ddTimer) clearTimeout(ddTimer);
          if (!query) { ddSeq++; dd.innerHTML = ''; hideDropdown(); return; }
          ddTimer = setTimeout(() => fetchSuggestions(query), 250);
        },
        onSearch: (query, meta) => {
          currentSearch = currentEntity ? '' : query;
          currentPage = 1;
          if (meta && meta.immediate) hideDropdown();
          load();
        },
        onClear: () => {
          currentEntity = null;
          currentSearch = '';
          currentPage = 1;
          if (ddTimer) clearTimeout(ddTimer);
          ddSeq++;
          dd.innerHTML = '';
          hideDropdown();
        },
        onKeydown: (e) => {
          if (e.key === 'Escape' && dd.style.display === 'block') {
            e.preventDefault();
            hideDropdown();
          }
        }
      });
    }

    async function resolveEntityName(type, id) {
      try {
        if (type === 'product') {
          const res = await authFetch('/api/products?limit=500');
          const data = await res.json();
          const items = Array.isArray(data) ? data : (data.items || []);
          const found = items.find(p => Number(p.id) === id);
          return found ? found.name : null;
        }
        const url = type === 'supplier' ? '/api/suppliers?showDeleted=true'
          : type === 'destination' ? '/api/locations?showDeleted=true'
          : type === 'worker' ? '/api/workers?showDeleted=true' : null;
        if (!url) return null;
        const res = await authFetch(url);
        if (!res.ok) return null;
        const items = await res.json();
        const found = Array.isArray(items) ? items.find(x => Number(x.id) === id) : null;
        if (!found) return null;
        return type === 'worker' ? found.fullName : found.name;
      } catch (e) {
        return null;
      }
    }

    async function applyUrlParams() {
      const params = new URLSearchParams(window.location.search);
      const entityType = params.get('entityType');
      const entityId = Number(params.get('entityId'));
      const search = (params.get('search') || '').trim();
      if (entityType && Number.isInteger(entityId) && entityId > 0 && ['product', 'supplier', 'destination', 'worker'].includes(entityType)) {
        currentEntity = { type: entityType, id: entityId };
        currentPage = 1;
        const name = await resolveEntityName(entityType, entityId);
        const label = name || params.get('entityName') || ('#' + entityId);
        if (searchCtl) searchCtl.setQuery(label);
        else document.getElementById('unifiedSearch').value = label;
      } else if (search) {
        if (searchCtl) searchCtl.setQuery(search);
        else document.getElementById('unifiedSearch').value = search;
        currentSearch = search;
        currentPage = 1;
      }
    }

    document.addEventListener('DOMContentLoaded', () => {
      initSearch();
      document.getElementById('refreshBtn').addEventListener('click', () => load())

      document.getElementById('sortDate').addEventListener('click', () => {
        currentSort = currentSort === 'date_desc' ? 'date_asc' : 'date_desc'
        updateSortLabels()
        load()
      })

      document.getElementById('sortProduct').addEventListener('click', () => {
        currentSort = currentSort === 'product_desc' ? 'product_asc' : 'product_desc'
        updateSortLabels()
        load()
      })

      document.getElementById('sortQuantity').addEventListener('click', () => {
        currentSort = currentSort === 'quantity_desc' ? 'quantity_asc' : 'quantity_desc'
        updateSortLabels()
        load()
      })

      document.getElementById('clearFilter').addEventListener('click', () => {
        if (searchCtl) {
          searchCtl.clear({ trigger: false })
        } else {
          document.getElementById('unifiedSearch').value = ''
          currentEntity = null
          currentSearch = ''
          currentPage = 1
          document.getElementById('searchDropdown').style.display = 'none'
        }
        load()
      })

      document.getElementById('transactionsTable').addEventListener('focusout', async (e) => {
        const td = e.target.closest('td.note-cell')
        if (!td) return

        const id = Number(td.getAttribute('data-id'))
        const note = td.textContent.trim()

        try {
          const resp = await authFetch('/api/transactions/' + id, {
            method: 'PATCH',
            headers: {'content-type': 'application/json'},
            body: JSON.stringify({ note })
          })
          if (resp.ok) {
            // Each note change is recorded as a TransactionEdit entity; reflect its count.
            const edits = await authFetch('/api/transactions/' + id + '/edits')
              .then(r => (r.ok ? r.json() : null))
              .catch(() => null)
            if (Array.isArray(edits) && edits.length > 0) {
              td.setAttribute('data-edited', String(edits.length))
              td.title = `Изменено ${edits.length} раз(а)`
            } else {
              td.removeAttribute('data-edited')
              td.removeAttribute('title')
            }
          }
        } catch (error) {
          console.error('Ошибка сохранения примечания:', error)
        }
      })

      document.getElementById('transactionsTable').addEventListener('keydown', async (e) => {
        const td = e.target.closest('td.note-cell')
        if (!td) return

        if (e.key === 'Enter') {
          e.preventDefault()
          td.blur()
        }
      })

      document.getElementById('logoutBtn').addEventListener('click', logout)

      updateSortLabels()
      applyUrlParams().finally(() => load())
    })
  