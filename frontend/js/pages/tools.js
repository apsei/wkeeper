/* Page logic for tools.html — loaded at the end of <body> (extracted from the page's inline script). */
    let tools = [];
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
        input: 'toolSearch',
        count: 'toolsSearchCount',
        emptyAfter: 'toolsCard',
        results: 'toolsCard',
        delay: 300,
        onSearch: () => { load(); }
      });
    }

    function setupEventListeners() {
      document.getElementById('addBtn').addEventListener('click', openAddModal);
      document.getElementById('logoutBtn').addEventListener('click', logout);
    }

    async function fetchTools(query) {
      try {
        const url = '/api/tools' + (query ? '?search=' + encodeURIComponent(query) : '');
        const response = await authFetch(url);
        if (!response.ok) {
          throw new Error(`Ошибка HTTP! Статус: ${response.status}`);
        }
        const data = await response.json();
        return Array.isArray(data) ? data : (data && data.items) || [];
      } catch (error) {
        console.error('Ошибка при загрузке инструментов:', error);
        showNotification('Ошибка при загрузке инструментов', 'error');
        return [];
      }
    }

    function renderTools(toolsList, query) {
      const tbody = document.querySelector('#toolsTable tbody');
      tbody.innerHTML = '';

      if (!Array.isArray(toolsList) || toolsList.length === 0) {
        if (query) return;
        const tr = document.createElement('tr');
        tr.innerHTML = `<td colspan="5" class="wk-table-empty">Нет инструментов</td>`;
        tbody.appendChild(tr);
        return;
      }

      toolsList.forEach(tool => {
        const tr = document.createElement('tr');
        tr.innerHTML = `
          <td>${tool.id}</td>
          <td>${escapeHtml(tool.name)}</td>
          <td class="tool-qty">${tool.totalQuantity}</td>
          <td class="tool-qty ${tool.availableQuantity === 0 ? 'tool-qty--empty' : ''}">${tool.availableQuantity}</td>
          <td>
            <div class="action-buttons">
              <button type="button" class="wk-btn wk-btn-primary wk-btn-sm assign" data-tool="${tool.id}" ${tool.availableQuantity === 0 ? 'disabled' : ''}>Выдать</button>
              <button type="button" class="wk-btn wk-btn-secondary wk-btn-sm edit" data-id="${tool.id}">Изменить</button>
              <button type="button" class="wk-btn wk-btn-danger wk-btn-sm delete" data-id="${tool.id}">Удалить</button>
            </div>
          </td>
        `;

        tr.querySelector('.assign').addEventListener('click', () => openAssignModal(tool));
        tr.querySelector('.edit').addEventListener('click', () => openEditModal(tool));
        tr.querySelector('.delete').addEventListener('click', () => openDeleteModal(tool.id));

        tbody.appendChild(tr);
      });
    }

    async function openAssignModal(tool) {
      const modalRoot = document.getElementById('modalRoot');

      const workerData = await authFetch('/api/workers').then(r => r.json());
      const allWorkers = formUtils.extractItems(workerData);
      const available = (allWorkers || []);

      modalRoot.innerHTML = `
        <div class="modal">
          <div class="modal-card">
            <h3 class="wk-card-title wk-mb-4">Выдать инструмент "${escapeHtml(tool.name)}"</h3>
            <form id="assignToolForm">
              <div class="wk-form-group">
                <label class="wk-form-label" for="assignWorkerSelect">Работник</label>
                <select class="wk-form-select" id="assignWorkerSelect" name="workerId" required>
                  <option value="">-- Выберите работника --</option>
                  ${available.map(w =>
                    `<option value="${w.id}">
                      ${escapeHtml(w.fullName)}${w.position ? ' — ' + escapeHtml(w.position) : ''}
                    </option>`
                  ).join('')}
                </select>
              </div>
              <div class="wk-form-group">
                <label class="wk-form-label" for="assignToolQty">Количество</label>
                <input type="number" class="wk-form-input" id="assignToolQty" name="quantity" min="1" max="${tool.availableQuantity}" value="1" required>
                <small class="wk-form-help">Доступно: ${tool.availableQuantity}</small>
              </div>
              <div class="wk-form-actions">
                <button type="button" id="cancelAssign" class="wk-btn wk-btn-secondary">Отмена</button>
                <button type="submit" class="wk-btn wk-btn-primary">Выдать</button>
              </div>
            </form>
          </div>
        </div>
      `;

      document.getElementById('cancelAssign').onclick = () => modalRoot.innerHTML = '';

      document.getElementById('assignToolForm').onsubmit = async (e) => {
        e.preventDefault();
        const form = e.target;
        const workerId = Number(form.workerId.value);
        const quantity = Number(form.quantity.value);
        if (!workerId) {
          showNotification('Выберите работника', 'error');
          return;
        }
        if (!quantity || quantity < 1) {
          showNotification('Укажите корректное количество', 'error');
          return;
        }

        await formUtils.disableDuring(form, async () => {
          await assignTool(tool.id, workerId, quantity);
        }, { text: 'Выдача...' });
      };
    }

    async function assignTool(toolId, workerId, quantity = 1) {
      try {
        const resp = await authFetch(`/api/workers/${workerId}/assignTool/${toolId}`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ quantity })
        });
        if (!resp.ok) {
          const j = await resp.json().catch(() => ({}));
          throw new Error(j.error || 'Ошибка сервера');
        }
        document.getElementById('modalRoot').innerHTML = '';
        showNotification('Инструмент успешно выдан', 'success');
        await load();
      } catch (err) {
        console.error('Ошибка при выдаче инструмента:', err);
        showNotification('Ошибка при выдаче: ' + (err.message || err), 'error');
      }
    }

    function openAddModal() {
      const modalRoot = document.getElementById('modalRoot');
      modalRoot.innerHTML = `
        <div class="modal">
          <div class="modal-card">
            <h3 class="wk-card-title wk-mb-4">Добавить инструмент</h3>
            <form id="addToolForm">
              <div class="wk-form-group">
                <label class="wk-form-label" for="addToolName">Название</label>
                <input class="wk-form-input" id="addToolName" name="name" required placeholder="Введите название инструмента">
              </div>
              <div class="wk-form-group">
                <label class="wk-form-label" for="addToolQty">Количество</label>
                <input type="number" class="wk-form-input" id="addToolQty" name="totalQuantity" min="1" value="1" required placeholder="Введите количество">
              </div>
              <div class="wk-form-actions">
                <button type="button" id="cancelAddBtn" class="wk-btn wk-btn-secondary">Отмена</button>
                <button type="submit" class="wk-btn wk-btn-primary">Сохранить</button>
              </div>
            </form>
          </div>
        </div>
      `;

      document.getElementById('addToolForm').addEventListener('submit', handleAddTool);
      document.getElementById('cancelAddBtn').addEventListener('click', () => {
        modalRoot.innerHTML = '';
      });

    }

    async function handleAddTool(e) {
      e.preventDefault();

      const form = e.target;
      const payload = {
        name: form.name.value.trim(),
        totalQuantity: Number(form.totalQuantity.value)
      };

      if (!payload.name) {
        showNotification('Поле "Название" обязательно для заполнения', 'error');
        return;
      }

      if (payload.totalQuantity < 1) {
        showNotification('Количество должно быть больше 0', 'error');
        return;
      }

      await formUtils.disableDuring(form, async () => {
        await createTool(payload);
      }, { text: 'Сохранение...' });
    }

    async function createTool(payload) {
      try {
        const response = await authFetch('/api/tools', {
          method: 'POST',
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
        showNotification('Инструмент успешно добавлен', 'success');
        await load();
      } catch (error) {
        console.error('Ошибка при добавлении инструмента:', error);
        showNotification('Ошибка при добавлении: ' + error.message, 'error');
      }
    }

    function openEditModal(tool) {
      const modalRoot = document.getElementById('modalRoot');
      modalRoot.innerHTML = `
        <div class="modal">
          <div class="modal-card">
            <h3 class="wk-card-title wk-mb-4">Изменить инструмент #${tool.id}</h3>
            <form id="editToolForm">
              <div class="wk-form-group">
                <label class="wk-form-label" for="editToolName">Название</label>
                <input class="wk-form-input" id="editToolName" name="name" value="${escapeHtml(tool.name)}" required placeholder="Введите название инструмента">
              </div>
              <div class="wk-form-group">
                <label class="wk-form-label" for="editToolQty">Всего количество</label>
                <input type="number" class="wk-form-input" id="editToolQty" name="totalQuantity" min="1" value="${tool.totalQuantity}" required>
              </div>
              <div class="wk-form-actions">
                <button type="button" id="cancelEditBtn" class="wk-btn wk-btn-secondary">Отмена</button>
                <button type="submit" class="wk-btn wk-btn-primary">Сохранить</button>
              </div>
            </form>
          </div>
        </div>
      `;

      document.getElementById('editToolForm').addEventListener('submit', (e) => handleEditTool(e, tool.id));
      document.getElementById('cancelEditBtn').addEventListener('click', () => {
        modalRoot.innerHTML = '';
      });

    }

    async function handleEditTool(e, id) {
      e.preventDefault();

      const form = e.target;
      const payload = {
        name: form.name.value.trim(),
        totalQuantity: Number(form.totalQuantity.value)
      };

      if (payload.totalQuantity < 1) {
        showNotification('Количество должно быть больше 0', 'error');
        return;
      }

      await formUtils.disableDuring(form, async () => {
        await updateTool(id, payload);
      }, { text: 'Сохранение...' });
    }

    async function updateTool(id, payload) {
      try {
        const response = await authFetch(`/api/tools/${id}`, {
          method: 'PATCH',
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
        showNotification('Инструмент успешно обновлен', 'success');
        await load();
      } catch (error) {
        console.error('Ошибка при изменении инструмента:', error);
        showNotification('Ошибка при изменении: ' + error.message, 'error');
      }
    }

    function openDeleteModal(id) {
      const modalRoot = document.getElementById('modalRoot');
      modalRoot.innerHTML = `
        <div class="modal">
          <div class="modal-card">
            <h3 class="wk-card-title wk-mb-4">Удалить инструмент #${id}?</h3>
            <p class="wk-text-muted wk-mb-4">Инструмент будет помечен как удаленный.</p>
            <div class="wk-form-actions">
              <button type="button" id="cancelDeleteBtn" class="wk-btn wk-btn-secondary">Отмена</button>
              <button type="button" id="confirmDeleteBtn" class="wk-btn wk-btn-danger">Удалить</button>
            </div>
          </div>
        </div>
      `;

      document.getElementById('confirmDeleteBtn').addEventListener('click', () => deleteTool(id));
      document.getElementById('cancelDeleteBtn').addEventListener('click', () => {
        modalRoot.innerHTML = '';
      });

    }

    async function deleteTool(id) {
      try {
        const response = await authFetch(`/api/tools/${id}`, {
          method: 'DELETE'
        });

        if (!response.ok) {
          const errorData = await response.json().catch(() => ({}));
          throw new Error(errorData.error || `Ошибка сервера: ${response.status}`);
        }

        document.getElementById('modalRoot').innerHTML = '';
        showNotification('Инструмент успешно удален', 'success');
        await load();
      } catch (error) {
        console.error('Ошибка при удалении инструмента:', error);
        showNotification('Ошибка при удалении: ' + error.message, 'error');
      }
    }

    async function load() {
      const seq = ++loadSeq;
      const query = searchCtl ? searchCtl.getQuery() : '';
      const list = await fetchTools(query);
      if (seq !== loadSeq) return;
      tools = list;
      renderTools(tools, query);
      if (searchCtl) searchCtl.showResult(tools.length, query);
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

    function showNotification(message, type = 'info') {
      if (window.wkUI && wkUI.toast) {
        wkUI.toast(message, type);
        return;
      }
      let container = document.getElementById('notificationContainer');
      if (!container) {
        container = document.createElement('div');
        container.id = 'notificationContainer';
        container.className = 'wk-toast-region';
        document.body.appendChild(container);
      }

      const notification = document.createElement('div');
      notification.className = 'wk-alert ' + (
        type === 'error' ? 'wk-alert-error' :
        type === 'success' ? 'wk-alert-success' :
        'wk-alert-info'
      );
      notification.textContent = message;

      container.appendChild(notification);
      setTimeout(() => {
        if (notification.parentNode) {
          notification.remove();
        }
      }, 5000);
    }
  