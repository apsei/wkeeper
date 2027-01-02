/* Page logic for workers.html — loaded at the end of <body> (extracted from the page's inline script). */
    let workers = [];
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
        input: 'workerSearch',
        count: 'workerSearchCount',
        emptyAfter: 'workersGrid',
        results: 'workersGrid',
        delay: 300,
        onSearch: () => { load(); }
      });
    }

    function setupEventListeners() {
      document.getElementById('addBtn').addEventListener('click', openAddModal);
      document.getElementById('addFirstBtn').addEventListener('click', openAddModal);
      document.getElementById('logoutBtn').addEventListener('click', logout);
    }

    async function fetchWorkers(query) {
      try {
        const params = new URLSearchParams();
        if (query) {
          params.set('showDeleted', 'true');
          params.set('search', query);
        }
        const url = '/api/workers' + (params.toString() ? '?' + params.toString() : '');
        const response = await authFetch(url);
        if (!response.ok) throw new Error(`HTTP ${response.status}`);
        const data = await response.json();
        return Array.isArray(data) ? data : (data && data.items) || [];
      } catch (error) {
        console.error('Ошибка загрузки:', error);
        showError('Не удалось загрузить список сотрудников');
        return [];
      }
    }

    function showError(message) {
      if (window.wkUI && wkUI.toast) {
        wkUI.toast(message, 'error');
        return;
      }
      let errorEl = document.getElementById('errorNotification');
      if (!errorEl) {
        errorEl = document.createElement('div');
        errorEl.id = 'errorNotification';
        errorEl.className = 'wk-alert wk-alert-error';
        document.body.appendChild(errorEl);
      }
      errorEl.innerHTML = `
        <div class="wk-flex wk-justify-between wk-items-start">
          <div class="wk-flex-1">
            <strong class="wk-font-bold">Ошибка! </strong>
            <span>${escapeHtml(message)}</span>
          </div>
          <button type="button" class="wk-icon-btn wk-icon-btn--danger" onclick="this.closest('.wk-alert').remove()" aria-label="Закрыть">&times;</button>
        </div>
      `;
      setTimeout(() => { if (errorEl && errorEl.parentNode) errorEl.remove(); }, 5000);
    }

    function showSuccess(message) {
      if (window.wkUI && wkUI.toast) {
        wkUI.toast(message, 'success');
        return;
      }
      const container = document.getElementById('notificationContainer');
      if (!container) return;
      const notification = document.createElement('div');
      notification.className = 'wk-alert wk-alert-success';
      notification.textContent = message;
      container.appendChild(notification);
      setTimeout(() => { if (notification && notification.parentNode) notification.remove(); }, 5000);
    }

    function renderWorkers(workersList, query) {
      const grid = document.getElementById('workersGrid');
      const emptyState = document.getElementById('emptyState');

      // Without a query only active workers are listed; while searching, soft-deleted
      // matches are shown too (flagged «Удалён») because their history is still relevant.
      const activeWorkers = query ? (workersList || []) : (workersList || []).filter(w => !w.deleted);

      if (activeWorkers.length === 0) {
        grid.innerHTML = '';
        if (searchCtl) searchCtl.showResult(0, query);
        else grid.classList.add('hidden');
        emptyState.classList.toggle('hidden', !!query);
        return;
      }

      grid.classList.remove('hidden');
      emptyState.classList.add('hidden');
      if (searchCtl) searchCtl.showResult(activeWorkers.length, query);
      grid.innerHTML = '';

      activeWorkers.forEach(worker => {
        const isDeleted = !!worker.deleted;
        const activeAssignments = (worker.assignments || []).filter(a => !a.returnedAt && a.tool);

        const card = document.createElement('article');
        card.className = 'wk-card worker-card card-fade-in' + (isDeleted ? ' worker-card--deleted' : '');
        card.innerHTML = `
          <div class="worker-card__head">
            <div class="worker-card__identity">
              <span class="worker-card__avatar" aria-hidden="true">
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2"/><circle cx="12" cy="7" r="4"/></svg>
              </span>
              <div>
                <h3 class="worker-card__name">${escapeHtml(worker.fullName)}</h3>
                <span class="wk-badge wk-badge-primary">#${worker.id}</span>
                ${isDeleted ? '<span class="wk-badge wk-badge-danger">Удалён</span>' : ''}
              </div>
            </div>
            ${isDeleted ? '' : `
            <div class="worker-card__actions">
              <button type="button" class="wk-icon-btn edit-worker"
                      data-id="${worker.id}" aria-label="Редактировать сотрудника" title="Редактировать">
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                  <path d="M15.232 5.232l3.536 3.536m-2.036-5.036a2.5 2.5 0 113.536 3.536L6.5 21.036H3v-3.572L16.732 3.732z" />
                </svg>
              </button>
              <button type="button" class="wk-icon-btn wk-icon-btn--danger delete-worker"
                      data-id="${worker.id}" aria-label="Удалить сотрудника" title="Удалить">
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                  <path d="M19 7l-.867 12.142A2 2 0 0116.138 21H7.862a2 2 0 01-1.995-1.858L5 7m5 4v6m4-6v6m1-10V4a1 1 0 00-1-1h-4a1 1 0 00-1 1v3M4 7h16" />
                </svg>
              </button>
            </div>`}
          </div>

          <dl class="worker-card__meta">
            <div class="worker-card__meta-row">
              <dt>Телефон</dt>
              <dd>${worker.phone ? escapeHtml(worker.phone) : '—'}</dd>
            </div>
            <div class="worker-card__meta-row">
              <dt>Должность</dt>
              <dd>${worker.position ? escapeHtml(worker.position) : '—'}</dd>
            </div>
          </dl>

          <div class="worker-card__tools">
            <div class="worker-card__tools-title">Инструменты <span class="wk-count">${activeAssignments.length}</span></div>
            ${activeAssignments.length > 0 ? `
              <ul class="worker-card__tool-list">
                ${activeAssignments.map(assignment => {
                  const toolDeleted = !!assignment.tool.deleted;
                  const canReturn = !isDeleted && !toolDeleted;
                  return `
                  <li class="worker-card__tool">
                    <span class="worker-card__tool-name">
                      ${escapeHtml(assignment.tool.name)}${toolDeleted ? ' <span class="wk-badge wk-badge-neutral">удалён</span>' : ''}${assignment.quantity > 1 ? ` <span class="wk-text-muted">× ${assignment.quantity}</span>` : ''}
                    </span>
                    ${canReturn ? `
                    <button type="button" class="wk-btn wk-btn-danger wk-btn-xs unassign-tool-btn"
                            data-worker="${worker.id}"
                            data-tool="${assignment.tool.id}"
                            data-tool-name="${escapeHtml(assignment.tool.name)}"
                            aria-label="Вернуть инструмент ${escapeHtml(assignment.tool.name)}" title="Вернуть инструмент">
                      ✕
                    </button>` : ''}
                  </li>`;
                }).join('')}
              </ul>
            ` : '<div class="worker-card__no-tools">Не назначено</div>'}
          </div>

          <div class="worker-card__footer">
            <a class="wk-btn wk-btn-secondary wk-btn-sm" href="reports.html?entityType=worker&amp;entityId=${worker.id}">Отчёт по сотруднику</a>
            ${isDeleted ? '<span class="wk-badge wk-badge-neutral worker-card__archive">В архиве</span>' : `<button type="button" class="wk-btn wk-btn-primary wk-btn-sm assign-btn" data-worker="${worker.id}">+ Выдать инструмент</button>`}
          </div>
        `;

        if (!isDeleted) {
          const editBtn = card.querySelector('.edit-worker');
          const delBtn = card.querySelector('.delete-worker');
          if (editBtn) editBtn.addEventListener('click', () => openEditWorkerModal(worker));
          if (delBtn) delBtn.addEventListener('click', () => openDeleteModal(worker));

          const assignBtn = card.querySelector('.assign-btn');
          if (assignBtn) assignBtn.addEventListener('click', () => openAssignModal(worker));
        }

        card.querySelectorAll('.unassign-tool-btn').forEach(btn => {
          btn.addEventListener('click', () => {
            const wid = Number(btn.getAttribute('data-worker'));
            const tid = Number(btn.getAttribute('data-tool'));
            const toolName = btn.getAttribute('data-tool-name');
            openUnassignModal(wid, tid, worker.fullName, toolName);
          });
        });

        grid.appendChild(card);
      });
    }

    async function openAssignModal(worker) {
      const modalRoot = document.getElementById('modalRoot');

      const allTools = await authFetch('/api/tools').then(r => r.json());
      // Filter: not deleted and has available quantity
      const available = (allTools || []).filter(t => !t.deleted && t.availableQuantity > 0);

      modalRoot.innerHTML = `
        <div class="modal">
          <div class="modal-card">
            <h3 class="wk-card-title wk-mb-4">Выдать инструмент</h3>
            <p class="wk-text-muted wk-mb-4">Выберите инструмент для сотрудника: <strong>${escapeHtml(worker.fullName)}</strong></p>

            <form id="assignForm" onsubmit="return false">
              <div class="wk-form-group">
                <label class="wk-form-label" for="assignToolSelect">Инструмент</label>
                <select class="wk-form-select" id="assignToolSelect" name="toolId" required>
                  <option value="">-- Выберите инструмент --</option>
                  ${available.map(t => `<option value="${t.id}">${escapeHtml(t.name)} (${t.availableQuantity} доступно)</option>`).join('')}
                </select>
              </div>

              <div class="wk-form-group">
                <label class="wk-form-label" for="assignQuantity">Количество</label>
                <input type="number" class="wk-form-input" id="assignQuantity" name="quantity" min="1" value="1" required>
              </div>

              <div class="wk-form-actions">
                <button type="button" id="cancelAssign" class="wk-btn wk-btn-secondary">Отмена</button>
                <button type="submit" class="wk-btn wk-btn-primary">Выдать</button>
              </div>
            </form>
          </div>
        </div>
      `;

      document.getElementById('cancelAssign').addEventListener('click', () => modalRoot.innerHTML = '');

      document.getElementById('assignForm').addEventListener('submit', async (e) => {
        e.preventDefault();
        const form = e.target;
        const toolId = Number(form.toolId.value);
        const quantity = Number(form.quantity.value);

        if (!toolId) {
          showError('Выберите инструмент');
          return;
        }

        if (!quantity || quantity < 1) {
          showError('Укажите корректное количество');
          return;
        }

        try {
          const resp = await authFetch(`/api/workers/${worker.id}/assignTool/${toolId}`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ quantity })
          });

          if (!resp.ok) {
            const j = await resp.json().catch(() => ({}));
            throw new Error(j.error || 'Ошибка сервера');
          }

          modalRoot.innerHTML = '';
          await load();
        } catch (err) {
          showError('Ошибка при выдаче инструмента: ' + (err.message || err));
        }
      });
    }

    function openUnassignModal(workerId, toolId, workerName, toolName) {
      const modalRoot = document.getElementById('modalRoot');

      // Find the assignment to get current quantity
      const worker = workers.find(w => w.id === workerId);
      const assignment = worker?.assignments?.find(a => a.tool.id === toolId && !a.returnedAt);
      const currentQuantity = assignment?.quantity || 1;

      modalRoot.innerHTML = `
        <div class="modal">
          <div class="modal-card">
            <h3 class="wk-card-title wk-mb-4">Вернуть инструмент</h3>
            <p class="wk-text-muted wk-mb-4">
              Сотрудник <strong>${escapeHtml(workerName)}</strong> возвращает инструмент <strong>${escapeHtml(toolName)}</strong>
            </p>

            <form id="unassignForm" onsubmit="return false">
              <div class="wk-form-group">
                <label class="wk-form-label" for="unassignQuantity">Количество</label>
                <input type="number" class="wk-form-input" id="unassignQuantity" name="quantity" min="1" max="${currentQuantity}" value="${currentQuantity}" required>
                <small class="wk-form-help">Выдано: ${currentQuantity}</small>
              </div>

              <div class="wk-form-actions">
                <button type="button" id="cancelUnassign" class="wk-btn wk-btn-secondary">Отмена</button>
                <button type="submit" class="wk-btn wk-btn-danger">Забрать</button>
              </div>
            </form>
          </div>
        </div>
      `;

      document.getElementById('cancelUnassign').addEventListener('click', () => modalRoot.innerHTML = '');
      document.getElementById('unassignForm').addEventListener('submit', (e) => {
        e.preventDefault();
        const form = e.target;
        const quantity = Number(form.quantity.value);
        unassignTool(workerId, toolId, quantity);
        modalRoot.innerHTML = '';
      });
    }

    async function unassignTool(workerId, toolId, quantity = null) {
      try {
        const payload = quantity ? { quantity } : {};
        const resp = await authFetch(`/api/workers/${workerId}/unassignTool/${toolId}`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload)
        });

        if (!resp.ok) {
          const j = await resp.json().catch(() => ({}));
          throw new Error(j.error || 'Ошибка сервера');
        }

        await load();
      } catch (err) {
        showError('Ошибка при возврате инструмента: ' + (err.message || err));
      }
    }

    function openDeleteModal(worker) {
      const modalRoot = document.getElementById('modalRoot');
      // Tools still issued to the worker are returned to the warehouse automatically.
      const activeTools = (worker.assignments || []).filter(a => !a.returnedAt && a.tool);
      const toolsNote = activeTools.length > 0
        ? `<br><br>Закреплённый инструмент (${activeTools.map(a => `${escapeHtml(a.tool.name)}${a.quantity > 1 ? ` × ${a.quantity}` : ''}`).join(', ')}) автоматически вернётся на склад.`
        : '';

      modalRoot.innerHTML = `
        <div class="modal">
          <div class="modal-card">
            <h3 class="wk-card-title wk-mb-4">Удалить сотрудника?</h3>
            <p class="wk-text-muted wk-mb-4">
              Вы уверены, что хотите удалить сотрудника <strong>${escapeHtml(worker.fullName)}</strong>?
              Сотрудник будет помечен как удаленный. История проводок сохранится.${toolsNote}
            </p>

            <div class="wk-form-actions">
              <button type="button" id="cancelDeleteBtn" class="wk-btn wk-btn-secondary">Отмена</button>
              <button type="button" id="confirmDeleteBtn" class="wk-btn wk-btn-danger">Удалить</button>
            </div>
          </div>
        </div>
      `;

      document.getElementById('confirmDeleteBtn').addEventListener('click', () => deleteWorker(worker.id));
      document.getElementById('cancelDeleteBtn').addEventListener('click', () => { modalRoot.innerHTML = ''; });
    }

    async function deleteWorker(id) {
      try {
        const response = await authFetch(`/api/workers/${id}`, { method: 'DELETE' });

        if (!response.ok) {
          const errorData = await response.json().catch(() => ({}));
          throw new Error(errorData.error || `Ошибка: ${response.status}`);
        }
        const result = await response.json().catch(() => ({}));

        document.getElementById('modalRoot').innerHTML = '';
        await load();
        const returned = Number(result.returnedQuantity) || 0;
        showSuccess(returned > 0
          ? `Сотрудник удалён. Инструмент возвращён на склад: ${returned} шт.`
          : 'Сотрудник удалён');
      } catch (error) {
        console.error('Ошибка:', error);
        showError('Ошибка при удалении: ' + error.message);
      }
    }

    function openAddModal() {
      const modalRoot = document.getElementById('modalRoot');

      modalRoot.innerHTML = `
        <div class="modal">
          <div class="modal-card">
            <h3 class="wk-card-title wk-mb-4">Добавить сотрудника</h3>

            <form id="addWorkerForm" onsubmit="return false">
              <div class="wk-form-group">
                <label class="wk-form-label" for="addWorkerFullName">ФИО *</label>
                <input class="wk-form-input" id="addWorkerFullName" name="fullName" required placeholder="Иванов Иван Иванович">
              </div>

              <div class="wk-form-group">
                <label class="wk-form-label" for="addWorkerPhone">Телефон</label>
                <input class="wk-form-input" id="addWorkerPhone" name="phone" placeholder="+7-900-000-00-00">
              </div>

              <div class="wk-form-group">
                <label class="wk-form-label" for="addWorkerPosition">Должность</label>
                <input class="wk-form-input" id="addWorkerPosition" name="position" placeholder="Электрик">
              </div>

              <div id="addError" class="wk-alert wk-alert-error hidden" role="alert"></div>

              <div class="wk-form-actions">
                <button type="button" id="cancelAddBtn" class="wk-btn wk-btn-secondary">Отмена</button>
                <button type="submit" class="wk-btn wk-btn-primary">Сохранить</button>
              </div>
            </form>
          </div>
        </div>
      `;

      document.getElementById('addWorkerForm').addEventListener('submit', handleAddWorker);
      document.getElementById('cancelAddBtn').addEventListener('click', () => { modalRoot.innerHTML = ''; });
    }

    function openEditWorkerModal(worker) {
      const modalRoot = document.getElementById('modalRoot');
      modalRoot.innerHTML = `
        <div class="modal">
          <div class="modal-card">
            <h3 class="wk-card-title wk-mb-4">Редактировать сотрудника</h3>
            <form id="editWorkerForm" onsubmit="return false">
              <div class="wk-form-group">
                <label class="wk-form-label" for="editWorkerFullName">ФИО *</label>
                <input class="wk-form-input" id="editWorkerFullName" name="fullName" required value="${escapeHtml(worker.fullName)}">
              </div>
              <div class="wk-form-group">
                <label class="wk-form-label" for="editWorkerPhone">Телефон</label>
                <input class="wk-form-input" id="editWorkerPhone" name="phone" value="${worker.phone ? escapeHtml(worker.phone) : ''}">
              </div>
              <div class="wk-form-group">
                <label class="wk-form-label" for="editWorkerPosition">Должность</label>
                <input class="wk-form-input" id="editWorkerPosition" name="position" value="${worker.position ? escapeHtml(worker.position) : ''}">
              </div>
              <div class="wk-form-actions">
                <button type="button" id="cancelEditWorker" class="wk-btn wk-btn-secondary">Отмена</button>
                <button type="submit" class="wk-btn wk-btn-primary">Сохранить</button>
              </div>
            </form>
          </div>
        </div>
      `;
      document.getElementById('cancelEditWorker').addEventListener('click', () => modalRoot.innerHTML = '');
      document.getElementById('editWorkerForm').addEventListener('submit', async (e) => {
        e.preventDefault();
        const f = e.target;
        const payload = {
          fullName: f.fullName.value.trim(),
          phone: f.phone.value.trim() || null,
          position: f.position.value.trim() || null
        };
        try {
          const resp = await authFetch(`/api/workers/${worker.id}`, {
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
      });
    }

    async function handleAddWorker(e) {
      e.preventDefault();

      const form = e.target;
      const formData = new FormData(form);
      const errorEl = document.getElementById('addError');

      const payload = {
        fullName: formData.get('fullName').trim(),
        phone: formData.get('phone').trim() || null,
        position: formData.get('position').trim() || null
      };

      if (!payload.fullName) {
        errorEl.textContent = 'Поле "ФИО" обязательно';
        errorEl.classList.remove('hidden');
        return;
      }

      errorEl.classList.add('hidden');

      try {
        const response = await authFetch('/api/workers', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload)
        });

        if (!response.ok) {
          const errorData = await response.json().catch(() => ({}));
          throw new Error(errorData.error || `Ошибка: ${response.status}`);
        }

        document.getElementById('modalRoot').innerHTML = '';
        await load();
      } catch (error) {
        console.error('Ошибка добавления:', error);
        errorEl.textContent = 'Ошибка при добавлении: ' + error.message;
        errorEl.classList.remove('hidden');
      }
    }

    async function load() {
      const seq = ++loadSeq;
      const query = searchCtl ? searchCtl.getQuery() : '';
      const list = await fetchWorkers(query);
      if (seq !== loadSeq) return;
      workers = Array.isArray(list) ? list : [];
      renderWorkers(workers, query);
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
  