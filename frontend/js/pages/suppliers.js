/* Page logic for suppliers.html — loaded at the end of <body> (extracted from the page's inline script). */
    let suppliers = [];
    let expandedSuppliers = new Set();
    let searchCtl = null;
    let loadSeq = 0;

    const numberFormat = new Intl.NumberFormat('ru-RU');
    const dateFormat = new Intl.DateTimeFormat('ru-RU', {
      timeZone: 'Europe/Moscow', day: '2-digit', month: '2-digit', year: 'numeric'
    });

    document.addEventListener('DOMContentLoaded', () => {
      initSearch();
      setupEventListeners();
      load();
    });

    function initSearch() {
      if (!(window.wkUI && window.wkUI.createListSearch)) return;
      searchCtl = wkUI.createListSearch({
        input: 'supplierSearch',
        count: 'supplierSearchCount',
        emptyAfter: 'list',
        results: 'list',
        delay: 300,
        onSearch: () => { load(); }
      });
    }

    function setupEventListeners() {
      document.getElementById('addBtn').addEventListener('click', () => openSupplierModal());
      document.getElementById('addFirstBtn').addEventListener('click', () => openSupplierModal());
      document.getElementById('logoutBtn').addEventListener('click', logout);
      document.getElementById('suppliersTable').addEventListener('click', onTableClick);
    }

    function onTableClick(e) {
      const actionBtn = e.target.closest('button[data-action]');
      if (actionBtn) {
        const supplier = suppliers.find(s => s.id === Number(actionBtn.getAttribute('data-id')));
        if (!supplier) return;
        const action = actionBtn.getAttribute('data-action');
        if (action === 'edit') openSupplierModal(supplier);
        else if (action === 'delete') openDeleteModal(supplier);
        return;
      }
      if (e.target.closest('a')) return;
      const row = e.target.closest('tr.supplier-row');
      if (row) toggleSupplier(Number(row.getAttribute('data-id')));
    }

    function toggleSupplier(id, force) {
      const row = document.querySelector(`#suppliersTable tr.supplier-row[data-id="${id}"]`);
      const detail = document.getElementById('supplier-details-' + id);
      if (!row || !detail) return;
      const willOpen = typeof force === 'boolean' ? force : detail.classList.contains('wk-hidden');
      detail.classList.toggle('wk-hidden', !willOpen);
      row.classList.toggle('is-open', willOpen);
      const btn = row.querySelector('.supplier-toggle');
      if (btn) btn.setAttribute('aria-expanded', willOpen ? 'true' : 'false');
      if (btn) {
        const name = btn.getAttribute('data-name') || '';
        btn.setAttribute('aria-label', (willOpen ? 'Скрыть' : 'Показать') + ' подробности о поставщике ' + name);
        btn.title = willOpen ? 'Свернуть' : 'Подробнее';
      }
      if (willOpen) expandedSuppliers.add(id);
      else expandedSuppliers.delete(id);
    }

    function formatNumber(value) {
      return numberFormat.format(Number(value) || 0);
    }

    function formatDate(value) {
      if (!value) return '—';
      const d = new Date(value);
      if (isNaN(d.getTime())) return '—';
      return dateFormat.format(d);
    }

    async function fetchSuppliers(query) {
      try {
        showLoading(true);
        const params = new URLSearchParams();
        params.set('showDeleted', 'true');
        if (query) params.set('search', query);
        const response = await authFetch('/api/suppliers?' + params.toString());
        if (!response.ok) {
          throw new Error(`Ошибка HTTP! Статус: ${response.status}`);
        }
        return await response.json();
      } catch (error) {
        console.error('Ошибка при загрузке поставщиков:', error);
        showError('Не удалось загрузить список поставщиков');
        return [];
      } finally {
        showLoading(false);
      }
    }

    function showLoading(show) {
      const loadingEl = document.getElementById('loading');
      const listEl = document.getElementById('list');
      const emptyStateEl = document.getElementById('emptyState');

      if (show) {
        loadingEl.classList.remove('wk-hidden');
        listEl.classList.add('wk-hidden');
        emptyStateEl.classList.add('wk-hidden');
      } else {
        loadingEl.classList.add('wk-hidden');
      }
    }

    function showError(message) {
      if (window.wkUI && wkUI.toast) {
        wkUI.toast(message, 'error');
        return;
      }
      const container = document.getElementById('notificationContainer');
      const notification = document.createElement('div');
      notification.className = 'wk-alert wk-alert-error';
      notification.innerHTML = `
        <div class="wk-flex wk-justify-between wk-items-start">
          <div class="wk-flex-1">
            <strong class="wk-font-bold">Ошибка! </strong>
            <span>${escapeHtml(message)}</span>
          </div>
          <button type="button" class="wk-icon-btn wk-icon-btn--danger" onclick="this.closest('.wk-alert').remove()" aria-label="Закрыть">
            &times;
          </button>
        </div>
      `;

      container.appendChild(notification);
      setTimeout(() => { if (notification && notification.parentNode) notification.remove(); }, 5000);
    }

    function showSuccess(message) {
      if (window.wkUI && wkUI.toast) {
        wkUI.toast(message, 'success');
        return;
      }
      const container = document.getElementById('notificationContainer');
      const notification = document.createElement('div');
      notification.className = 'wk-alert wk-alert-success';
      notification.textContent = message;
      container.appendChild(notification);
      setTimeout(() => { if (notification && notification.parentNode) notification.remove(); }, 5000);
    }

    function renderSuppliers(suppliersList, query) {
      const root = document.getElementById('list');
      const emptyState = document.getElementById('emptyState');
      const tbody = document.querySelector('#suppliersTable tbody');
      const all = Array.isArray(suppliersList) ? suppliersList : [];
      // Without a query only active suppliers are listed; while searching, soft-deleted
      // matches are shown too (flagged «Удалён») because their history is still relevant.
      const visible = query ? all : all.filter(supplier => !supplier.deleted);

      if (visible.length === 0) {
        tbody.innerHTML = '';
        root.classList.add('wk-hidden');
        if (searchCtl) searchCtl.showResult(0, query);
        emptyState.classList.toggle('wk-hidden', !!query);
        return;
      }

      emptyState.classList.add('wk-hidden');
      root.classList.remove('wk-hidden');
      if (searchCtl) searchCtl.showResult(visible.length, query);

      const fragment = document.createDocumentFragment();
      visible.forEach(supplier => {
        fragment.appendChild(buildSupplierRow(supplier));
        fragment.appendChild(buildSupplierDetailsRow(supplier));
      });
      tbody.innerHTML = '';
      tbody.appendChild(fragment);
    }

    function buildSupplierRow(supplier) {
      const tr = document.createElement('tr');
      const isDeleted = !!supplier.deleted;
      const isOpen = expandedSuppliers.has(supplier.id);
      const detailId = 'supplier-details-' + supplier.id;
      const safeName = escapeHtml(supplier.name);
      tr.className = 'supplier-row' + (isOpen ? ' is-open' : '');
      tr.setAttribute('data-id', String(supplier.id));
      tr.innerHTML = `
        <td class="supplier-toggle-cell">
          <button type="button" class="supplier-toggle" aria-expanded="${isOpen ? 'true' : 'false'}" aria-controls="${detailId}" data-name="${safeName}" aria-label="${isOpen ? 'Скрыть' : 'Показать'} подробности о поставщике ${safeName}" title="${isOpen ? 'Свернуть' : 'Подробнее'}">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="9 6 15 12 9 18"/></svg>
          </button>
        </td>
        <td class="supplier-num">#${supplier.id}</td>
        <td class="supplier-name-cell">
          <span class="supplier-name">${safeName}</span>
          ${isDeleted ? '<span class="wk-badge wk-badge-danger">Удалён</span>' : ''}
        </td>
        <td class="supplier-contact-cell">${supplier.phone ? escapeHtml(supplier.phone) : '—'}</td>
        <td class="supplier-contact-cell">${supplier.email ? escapeHtml(supplier.email) : '—'}</td>
        <td class="supplier-num">${formatNumber(supplier.productsCount)}</td>
        <td class="supplier-num">${formatNumber(supplier.totalQuantity)}</td>
        <td class="supplier-num">${supplier.lastDelivery ? formatDate(supplier.lastDelivery) : '—'}</td>
        <td>
          <div class="supplier-row__actions">
            ${isDeleted
              ? '<span class="wk-badge wk-badge-neutral">В архиве</span>'
              : `<button type="button" class="wk-icon-btn wk-icon-btn--sm edit-supplier" data-id="${supplier.id}" data-action="edit" aria-label="Редактировать поставщика ${safeName}" title="Редактировать">
                   <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M15.232 5.232l3.536 3.536m-2.036-5.036a2.5 2.5 0 113.536 3.536L6.5 21.036H3v-3.572L16.732 3.732z"/></svg>
                 </button>
                 <button type="button" class="wk-icon-btn wk-icon-btn--sm wk-icon-btn--danger delete-supplier" data-id="${supplier.id}" data-action="delete" aria-label="Удалить поставщика ${safeName}" title="Удалить">
                   <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M19 7l-.867 12.142A2 2 0 0116.138 21H7.862a2 2 0 01-1.995-1.858L5 7m5 4v6m4-6v6m1-10V4a1 1 0 00-1-1h-4a1 1 0 00-1 1v3M4 7h16"/></svg>
                 </button>`}
          </div>
        </td>
      `;
      return tr;
    }

    function buildSupplierDetailsRow(supplier) {
      const tr = document.createElement('tr');
      const isDeleted = !!supplier.deleted;
      const isOpen = expandedSuppliers.has(supplier.id);
      const items = Array.isArray(supplier.supplied) ? supplier.supplied : [];
      tr.className = 'supplier-details-row' + (isOpen ? '' : ' wk-hidden');
      tr.id = 'supplier-details-' + supplier.id;

      const itemsRows = items.map(item => `
        <tr>
          <td class="supplier-item-name">${escapeHtml(item.name)}${item.productId === null ? ' <span class="wk-badge wk-badge-neutral">Товар удалён</span>' : ''}</td>
          <td>${item.unit ? escapeHtml(item.unit) : '—'}</td>
          <td class="supplier-num">${formatNumber(item.total)}</td>
          <td class="supplier-num">${formatNumber(item.deliveries)}</td>
          <td class="supplier-num">${item.lastDate ? formatDate(item.lastDate) : '—'}</td>
        </tr>`).join('');

      const detailCards = [
        ['Телефон', supplier.phone || 'Не указан'],
        ['Email', supplier.email || 'Не указан'],
        ['Статус', isDeleted ? 'Удалён, история сохранена' : 'Активен'],
        ['Создан', formatDate(supplier.createdAt)],
        ['Всего поставок', formatNumber(supplier.deliveries)],
        ['Поставлено единиц', formatNumber(supplier.totalQuantity)]
      ];

      tr.innerHTML = `
        <td colspan="9">
          <div class="supplier-details">
            <div class="supplier-details__grid">
              ${detailCards.map(([label, value]) => `
                <div class="supplier-detail">
                  <p class="supplier-detail__label">${escapeHtml(label)}</p>
                  <p class="supplier-detail__value">${escapeHtml(value)}</p>
                </div>`).join('')}
            </div>
            <div>
              <h3 class="supplier-details__section-title">Поставляемые товары <span class="wk-count">${items.length}</span></h3>
              ${items.length > 0 ? `
                <div class="table-container supplier-items-wrap">
                  <table class="wk-table wk-table-compact supplier-items-table">
                    <thead>
                      <tr>
                        <th>Товар</th>
                        <th>Ед. изм.</th>
                        <th>Поставлено</th>
                        <th>Поставок</th>
                        <th>Последняя поставка</th>
                      </tr>
                    </thead>
                    <tbody>${itemsRows}</tbody>
                  </table>
                </div>` : '<p class="supplier-details__empty">Поставок ещё не было — товары появятся после первого прихода от этого поставщика.</p>'}
            </div>
            <div class="supplier-details__actions">
              <a class="wk-btn wk-btn-primary wk-btn-sm" href="reports.html?entityType=supplier&amp;entityId=${supplier.id}">Открыть отчёт по поставщику</a>
              <a class="wk-btn wk-btn-secondary wk-btn-sm" href="transactions.html?entityType=supplier&amp;entityId=${supplier.id}">Проводки поставщика</a>
            </div>
          </div>
        </td>
      `;
      return tr;
    }

    function openSupplierModal(supplier = null) {
      const isEdit = supplier !== null;
      const modalRoot = document.getElementById('modalRoot');

      modalRoot.innerHTML = `
        <div class="modal">
          <div class="modal-card">
            <h2 class="wk-card-title wk-mb-4">${isEdit ? 'Редактирование' : 'Добавление'} поставщика</h2>

            <form id="supplierForm" onsubmit="return false">
              <input type="hidden" id="supplierId" value="${isEdit ? supplier.id : ''}">

              <div class="wk-form-group">
                <label for="name" class="wk-form-label">Название *</label>
                <input
                  type="text"
                  id="name"
                  name="name"
                  value="${isEdit ? escapeHtml(supplier.name) : ''}"
                  class="wk-form-input"
                  required
                  placeholder="Введите название компании"
                >
              </div>

              <div class="wk-form-group">
                <label for="phone" class="wk-form-label">Телефон</label>
                <input
                  type="tel"
                  id="phone"
                  name="phone"
                  value="${isEdit && supplier.phone ? escapeHtml(supplier.phone) : ''}"
                  class="wk-form-input"
                  placeholder="+7 (XXX) XXX-XX-XX"
                >
              </div>

              <div class="wk-form-group">
                <label for="email" class="wk-form-label">Email</label>
                <input
                  type="email"
                  id="email"
                  name="email"
                  value="${isEdit && supplier.email ? escapeHtml(supplier.email) : ''}"
                  class="wk-form-input"
                  placeholder="example@mail.com"
                >
              </div>

              <div class="wk-form-actions">
                <button type="button" id="cancelBtn" class="wk-btn wk-btn-secondary">Отмена</button>
                <button type="submit" class="wk-btn wk-btn-primary">${isEdit ? 'Сохранить' : 'Добавить'}</button>
              </div>
            </form>
          </div>
        </div>
      `;

      const form = document.getElementById('supplierForm');
      form.addEventListener('submit', (e) => handleSaveSupplier(e, isEdit));

      document.getElementById('cancelBtn').addEventListener('click', () => {
        modalRoot.innerHTML = '';
      });
    }

    async function handleSaveSupplier(e, isEdit) {
      e.preventDefault();

      const form = e.target;
      const formData = new FormData(form);
      const id = document.getElementById('supplierId').value;

      const payload = {
        name: formData.get('name').trim(),
        phone: (formData.get('phone') || '').trim() || null,
        email: (formData.get('email') || '').trim() || null
      };

      if (!payload.name) {
        showError('Поле "Название" обязательно для заполнения');
        return;
      }

      try {
        const url = isEdit ? `/api/suppliers/${id}` : '/api/suppliers';
        const method = isEdit ? 'PATCH' : 'POST';

        const response = await authFetch(url, {
          method: method,
          headers: {
            'Content-Type': 'application/json'
          },
          body: JSON.stringify(payload)
        });

        if (!response.ok) {
          const errorData = await response.json().catch(() => ({}));
          throw new Error(errorData.error || `Ошибка сервера: ${response.status}`);
        }

        document.getElementById('modalRoot').innerHTML = '';
        await load();

        showSuccess(`Поставщик ${isEdit ? 'обновлён' : 'добавлен'}`);
      } catch (error) {
        console.error('Ошибка сохранения поставщика:', error);
        showError(`Ошибка при ${isEdit ? 'сохранении' : 'добавлении'}: ${error.message}`);
      }
    }

    function openDeleteModal(supplier) {
      const modalRoot = document.getElementById('modalRoot');
      modalRoot.innerHTML = `
        <div class="modal">
          <div class="modal-card">
            <h2 class="wk-card-title wk-mb-4">Подтверждение удаления</h2>
            <p class="wk-text-muted wk-mb-4">Вы уверены, что хотите удалить поставщика <strong>${escapeHtml(supplier.name)}</strong>? Поставщик будет помечен как удалённый, а история проводок сохранится.</p>

            <div class="wk-form-actions">
              <button type="button" id="cancelDeleteBtn" class="wk-btn wk-btn-secondary">Отмена</button>
              <button type="button" id="confirmDeleteBtn" class="wk-btn wk-btn-danger">Удалить</button>
            </div>
          </div>
        </div>
      `;

      document.getElementById('confirmDeleteBtn').addEventListener('click', () => deleteSupplier(supplier.id));
      document.getElementById('cancelDeleteBtn').addEventListener('click', () => {
        modalRoot.innerHTML = '';
      });
    }

    async function deleteSupplier(id) {
      try {
        const response = await authFetch(`/api/suppliers/${id}`, {
          method: 'DELETE'
        });

        if (!response.ok) {
          const errorData = await response.json().catch(() => ({}));
          throw new Error(errorData.error || `Ошибка сервера: ${response.status}`);
        }

        document.getElementById('modalRoot').innerHTML = '';
        expandedSuppliers.delete(Number(id));
        await load();
        showSuccess('Поставщик успешно удалён');
      } catch (error) {
        console.error('Ошибка удаления:', error);
        showError('Ошибка при удалении: ' + error.message);
      }
    }

    async function load() {
      const seq = ++loadSeq;
      const query = searchCtl ? searchCtl.getQuery() : '';
      const list = await fetchSuppliers(query);
      if (seq !== loadSeq) return;
      suppliers = Array.isArray(list) ? list : [];
      renderSuppliers(suppliers, query);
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
  