/* Page logic for destinations.html — loaded at the end of <body> (extracted from the page's inline script). */
    let locations = [];
    let currentSortField = null;
    let currentSortDir = 'asc';
    let searchCtl = null;
    let loadSeq = 0;

    document.addEventListener('DOMContentLoaded', () => {
      initSearch();
      setupEventListeners();
      load();
    });

    function initSearch() {
      if (!(window.wkUI && window.wkUI.createListSearch)) return;
      searchCtl = wkUI.createListSearch({
        input: 'locationSearch',
        count: 'locationsSearchCount',
        emptyAfter: 'locationsCard',
        results: 'locationsCard',
        delay: 300,
        onSearch: () => { load(); }
      });
    }

    function setupEventListeners() {
      document.getElementById('addBtn').addEventListener('click', openAddModal);
      document.getElementById('addFirstBtn').addEventListener('click', openAddModal);
      document.getElementById('logoutBtn').addEventListener('click', logout);
      document.getElementById('refreshBtn').addEventListener('click', () => {
        const spinner = document.querySelector('#refreshBtn .wk-loading-spinner');
        spinner.classList.remove('hidden');
        load().finally(() => {
          spinner.classList.add('hidden');
        });
      });

      document.querySelectorAll('#locationsTable th.sortable').forEach(th => {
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

      document.getElementById('locationsTable').addEventListener('click', (e) => {
        const btn = e.target.closest('button');
        if (!btn) return;
        const id = btn.getAttribute('data-id');
        const action = btn.getAttribute('data-action');
        if (id && action) {
          if (action === 'delete') openDeleteModal(id);
          else if (action === 'edit') openEditLocationModal(id);
        }
      });
    }

    function updateSortArrows() {
      document.querySelectorAll('#locationsTable th.sortable .sort-arrow').forEach(arrow => {
        arrow.textContent = '↕';
      });
      if (currentSortField) {
        const arrowId = `sortArrow${currentSortField.charAt(0).toUpperCase() + currentSortField.slice(1)}`;
        const arrowEl = document.getElementById(arrowId);
        if (arrowEl) {
          arrowEl.textContent = currentSortDir === 'asc' ? '▲' : '▼';
        }
      }
    }

    async function fetchLocations(query) {
      try {
        let url = '/api/locations';
        const params = new URLSearchParams();
        if (query) {
          params.append('search', query);
          params.append('showDeleted', 'true');
        }
        if (currentSortField) {
          params.append('sort', currentSortField);
          params.append('sortDir', currentSortDir);
        }
        if (params.toString()) url += '?' + params.toString();

        const response = await authFetch(url);
        if (!response.ok) {
          throw new Error(`Ошибка HTTP! Статус: ${response.status}`);
        }
        return await response.json();
      } catch (error) {
        console.error('Ошибка при загрузке объектов:', error);
        showError('Не удалось загрузить список объектов');
        return [];
      }
    }

    function renderLocations(locationsList, query) {
      const tbody = document.querySelector('#locationsTable tbody');
      const emptyStateEl = document.getElementById('emptyState');
      const tableCard = document.getElementById('locationsCard');

      // Without a query only active objects are listed; while searching, soft-deleted
      // matches are shown too (flagged «Удалён») because their history is still relevant.
      const visible = query ? (locationsList || []) : (locationsList || []).filter(location => !location.deleted);

      if (visible.length === 0) {
        tbody.innerHTML = '';
        if (searchCtl) searchCtl.showResult(0, query);
        else tableCard.classList.add('hidden');
        emptyStateEl.classList.toggle('hidden', !!query);
        return;
      }

      tableCard.classList.remove('hidden');
      emptyStateEl.classList.add('hidden');
      if (searchCtl) searchCtl.showResult(visible.length, query);

      const fragment = document.createDocumentFragment();
      visible.forEach(location => {
        const isDeleted = !!location.deleted;
        const row = document.createElement('tr');
        row.innerHTML = `
          <td>${escapeHtml(String(location.id))}</td>
          <td>${escapeHtml(location.name)}${isDeleted ? ' <span class="wk-badge wk-badge-danger">Удалён</span>' : ''}</td>
          <td>${location.city ? escapeHtml(location.city) : '—'}</td>
          <td>${location.district ? escapeHtml(location.district) : '—'}</td>
          <td>${location.address ? escapeHtml(location.address) : '—'}</td>
          <td>
            <div class="wk-row-actions destination-row-actions">
              <a class="wk-btn wk-btn-secondary wk-btn-sm" href="reports.html?entityType=destination&amp;entityId=${location.id}">Отчёт</a>
              ${isDeleted ? '<span class="wk-badge wk-badge-neutral">В архиве</span>' : `
              <button type="button" class="wk-icon-btn wk-icon-btn--sm" data-id="${location.id}" data-action="edit" aria-label="Редактировать объект ${escapeHtml(location.name)}" title="Редактировать">
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                  <path d="M15.232 5.232l3.536 3.536m-2.036-5.036a2.5 2.5 0 113.536 3.536L6.5 21.036H3v-3.572L16.732 3.732z" />
                </svg>
              </button>
              <button type="button" class="wk-icon-btn wk-icon-btn--sm wk-icon-btn--danger" data-id="${location.id}" data-action="delete" aria-label="Удалить объект ${escapeHtml(location.name)}" title="Удалить">
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                  <path d="M19 7l-.867 12.142A2 2 0 0116.138 21H7.862a2 2 0 01-1.995-1.858L5 7m5 4v6m4-6v6m1-10V4a1 1 0 00-1-1h-4a1 1 0 00-1 1v3M4 7h16" />
                </svg>
              </button>`}
            </div>
          </td>
        `;
        fragment.appendChild(row);
      });
      tbody.innerHTML = '';
      tbody.appendChild(fragment);
    }

    function showError(message) {
      if (window.wkUI && wkUI.toast) {
        wkUI.toast(message, 'error');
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
      el.className = 'wk-alert wk-alert-error';
      el.textContent = message;
      container.appendChild(el);
      setTimeout(() => { try { el.remove() } catch(e){} }, 4500);
    }

    function openDeleteModal(locationId) {
      const location = locations.find(l => l.id === Number(locationId));
      if (!location) return;

      const modalRoot = document.getElementById('modalRoot');
      modalRoot.innerHTML = `
        <div class="modal">
          <div class="modal-card">
            <h3 class="wk-card-title wk-mb-4">Подтверждение удаления</h3>
            <p class="wk-text-muted wk-mb-4">
              Вы уверены, что хотите удалить объект <strong>${escapeHtml(location.name)}</strong>?
              Объект будет помечен как удалённый, а история проводок сохранится.
            </p>
            <div class="wk-form-actions">
              <button type="button" id="cancelDeleteBtn" class="wk-btn wk-btn-secondary">Отмена</button>
              <button type="button" id="confirmDeleteBtn" class="wk-btn wk-btn-danger">Удалить</button>
            </div>
          </div>
        </div>
      `;

      document.getElementById('confirmDeleteBtn').addEventListener('click', () => deleteLocation(location.id));
      document.getElementById('cancelDeleteBtn').addEventListener('click', () => {
        modalRoot.innerHTML = '';
      });

    }

    async function deleteLocation(id) {
      try {
        const response = await authFetch(`/api/locations/${id}`, { method: 'DELETE' });
        if (!response.ok) {
          const errorData = await response.json().catch(() => ({}));
          throw new Error(errorData.error || `Ошибка сервера: ${response.status}`);
        }
        document.getElementById('modalRoot').innerHTML = '';
        await load();
      } catch (error) {
        console.error('Ошибка удаления:', error);
        showError('Ошибка при удалении: ' + error.message);
      }
    }

    function openAddModal() {
      const modalRoot = document.getElementById('modalRoot');
      modalRoot.innerHTML = `
        <div class="modal">
          <div class="modal-card">
            <h3 class="wk-card-title wk-mb-4">Добавить объект</h3>
            <form id="addLocationForm">
              <div class="wk-form-group">
                <label class="wk-form-label" for="addLocationName">Название *</label>
                <input class="wk-form-input" id="addLocationName" name="name" required placeholder="Введите название объекта">
              </div>
              <div class="wk-form-group">
                <label class="wk-form-label" for="addLocationCity">Город</label>
                <input class="wk-form-input" id="addLocationCity" name="city" placeholder="Введите город">
              </div>
              <div class="wk-form-group">
                <label class="wk-form-label" for="addLocationDistrict">Район</label>
                <input class="wk-form-input" id="addLocationDistrict" name="district" placeholder="Введите район">
              </div>
              <div class="wk-form-group">
                <label class="wk-form-label" for="addLocationAddress">Адрес</label>
                <input class="wk-form-input" id="addLocationAddress" name="address" placeholder="Введите полный адрес">
              </div>
              <div id="addLocationError" class="wk-alert wk-alert-error hidden" role="alert"></div>
              <div class="wk-form-actions">
                <button type="button" id="cancelAddBtn" class="wk-btn wk-btn-secondary">Отмена</button>
                <button type="submit" class="wk-btn wk-btn-primary">Сохранить</button>
              </div>
            </form>
          </div>
        </div>
      `;

      document.getElementById('addLocationForm').addEventListener('submit', handleAddLocation);
      document.getElementById('cancelAddBtn').addEventListener('click', () => {
        modalRoot.innerHTML = '';
      });

    }

    function openEditLocationModal(locationId) {
      const location = locations.find(l => l.id === Number(locationId));
      if (!location) return;

      const modalRoot = document.getElementById('modalRoot');
      modalRoot.innerHTML = `
        <div class="modal">
          <div class="modal-card">
            <h3 class="wk-card-title wk-mb-4">Редактировать объект</h3>
            <form id="editLocationForm">
              <div class="wk-form-group">
                <label class="wk-form-label" for="editLocationName">Название *</label>
                <input class="wk-form-input" id="editLocationName" name="name" required value="${escapeHtml(location.name)}">
              </div>
              <div class="wk-form-group">
                <label class="wk-form-label" for="editLocationCity">Город</label>
                <input class="wk-form-input" id="editLocationCity" name="city" value="${location.city ? escapeHtml(location.city) : ''}">
              </div>
              <div class="wk-form-group">
                <label class="wk-form-label" for="editLocationDistrict">Район</label>
                <input class="wk-form-input" id="editLocationDistrict" name="district" value="${location.district ? escapeHtml(location.district) : ''}">
              </div>
              <div class="wk-form-group">
                <label class="wk-form-label" for="editLocationAddress">Адрес</label>
                <input class="wk-form-input" id="editLocationAddress" name="address" value="${location.address ? escapeHtml(location.address) : ''}">
              </div>
              <div class="wk-form-actions">
                <button type="button" id="cancelEditBtn" class="wk-btn wk-btn-secondary">Отмена</button>
                <button type="submit" class="wk-btn wk-btn-primary">Сохранить</button>
              </div>
            </form>
          </div>
        </div>
      `;

      document.getElementById('cancelEditBtn').addEventListener('click', () => {
        modalRoot.innerHTML = '';
      });

      document.getElementById('editLocationForm').addEventListener('submit', async (e) => {
        e.preventDefault();
        const form = e.target;
        await formUtils.disableDuring(form, async () => {
          const payload = {
            name: form.name.value.trim(),
            city: form.city.value.trim() || null,
            district: form.district.value.trim() || null,
            address: form.address.value.trim() || null
          };
          try {
            const resp = await authFetch(`/api/locations/${location.id}`, {
              method: 'PATCH',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify(payload)
            });
            if (!resp.ok) {
              const j = await resp.json().catch(() => ({}));
              throw new Error(j.error || 'Ошибка');
            }
            modalRoot.innerHTML = '';
            await load();
          } catch (err) {
            showError('Ошибка при сохранении: ' + (err.message || err));
          }
        }, { text: 'Сохранение...' });
      });
    }

    async function handleAddLocation(e) {
      e.preventDefault();
      const form = e.target;
      const formData = new FormData(form);
      const errorEl = document.getElementById('addLocationError');

      errorEl.textContent = '';
      errorEl.classList.add('hidden');

      await formUtils.disableDuring(form, async () => {
        const payload = {
          name: formData.get('name').trim(),
          city: formData.get('city').trim() || null,
          district: formData.get('district').trim() || null,
          address: formData.get('address').trim() || null
        };

        if (!payload.name) {
          errorEl.textContent = 'Поле "Название" обязательно для заполнения';
          errorEl.classList.remove('hidden');
          return;
        }

        try {
          const response = await authFetch('/api/locations', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(payload)
          });

          if (!response.ok) {
            const errorData = await response.json().catch(() => ({}));
            throw new Error(errorData.error || `Ошибка сервера: ${response.status}`);
          }

          document.getElementById('modalRoot').innerHTML = '';
          await load();
        } catch (error) {
          console.error('Ошибка при добавлении объекта:', error);
          errorEl.textContent = 'Ошибка при добавлении: ' + error.message;
          errorEl.classList.remove('hidden');
        }
      }, { text: 'Сохранение...' });
    }

    async function load() {
      const seq = ++loadSeq;
      const query = searchCtl ? searchCtl.getQuery() : '';
      const list = await fetchLocations(query);
      if (seq !== loadSeq) return;
      locations = Array.isArray(list) ? list : [];
      renderLocations(locations, query);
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
  