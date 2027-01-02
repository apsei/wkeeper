/* Page logic for reports.html — loaded at the end of <body> (extracted from the page's inline script). */
    const ReportsApp = (function() {
      const palette = (window.wkUI && wkUI.colors) || {
        success: '#1f7a55', danger: '#c23b3b',
        chart: ['#1b5b96', '#d18a1f', '#2f8f83', '#c23b3b', '#5b6f9e', '#b37414', '#3f7f5f', '#7d8fa3']
      };
      function hexToRgba(hex, alpha) {
        const h = String(hex || '').replace('#', '');
        const full = h.length === 3 ? h.split('').map(c => c + c).join('') : h;
        const n = parseInt(full, 16);
        if (isNaN(n)) return hex;
        const r = (n >> 16) & 255, g = (n >> 8) & 255, b = n & 255;
        return `rgba(${r}, ${g}, ${b}, ${alpha})`;
      }
      let charts = new Map();
      let currentDateRange = { from: null, to: null };
      
      const ChartManager = {
        create(chartId, config) {
          this.destroy(chartId);
          const canvas = document.getElementById(chartId);
          if (!canvas) return null;
          
          const chart = new Chart(canvas, config);
          charts.set(chartId, chart);
          return chart;
        },
        
        destroy(chartId) {
          if (charts.has(chartId)) {
            charts.get(chartId).destroy();
            charts.delete(chartId);
          }
        },
        
        destroyAll() {
          charts.forEach((chart, chartId) => {
            chart.destroy();
            charts.delete(chartId);
          });
        }
      };

      const Utils = {
        formatDate(date) {
          try {
            const d = new Date(date);
            const parts = new Intl.DateTimeFormat('en-GB', {
              timeZone: 'Europe/Moscow',
              year: 'numeric', month: '2-digit', day: '2-digit',
              hour: '2-digit', minute: '2-digit', hour12: false
            }).formatToParts(d);
            
            const map = {};
            parts.forEach(p => { if (p.type !== 'literal') map[p.type] = p.value });
            return `${map.day}/${map.month}/${map.year} ${map.hour}:${map.minute}`;
          } catch (e) {
            return String(date);
          }
        },

        escapeHtml(text) {
          if (text === null || text === undefined) return '';
          return String(text)
            .replace(/&/g, '&amp;')
            .replace(/</g, '&lt;')
            .replace(/>/g, '&gt;')
            .replace(/"/g, '&quot;')
            .replace(/'/g, '&#39;');
        },

        escapeAttr(text) {
          return this.escapeHtml(text).replace(/"/g, '&quot;').replace(/'/g, '&#39;');
        },

        showNotification(message, type = 'info') {
          if (window.wkUI && typeof wkUI.toast === 'function') {
            wkUI.toast(message, type);
            return;
          }
          const container = document.getElementById('notificationContainer');
          if (!container) return;
          const notification = document.createElement('div');
          notification.className = `wk-alert ${
            type === 'error' ? 'wk-alert-error' :
            type === 'success' ? 'wk-alert-success' :
            'wk-alert-info'
          }`;
          notification.textContent = message;
          
          container.appendChild(notification);
          setTimeout(() => notification.remove(), 5000);
        },

        setLoading(button, isLoading) {
          if (!button) return;
          
          const spinner = button.querySelector('.wk-loading-spinner');
          if (spinner) {
            spinner.classList.toggle('hidden', !isLoading);
          }
          button.disabled = isLoading;
        },

        showSectionLoading(sectionId, isLoading) {
          const loadingEl = document.getElementById(sectionId);
          if (loadingEl) {
            loadingEl.classList.toggle('hidden', !isLoading);
          }
        },

        showSectionError(sectionId, message) {
          const errorEl = document.getElementById(sectionId);
          if (errorEl) {
            errorEl.textContent = message || 'Произошла ошибка';
            errorEl.classList.remove('hidden');
          }
        },

        hideSectionError(sectionId) {
          const errorEl = document.getElementById(sectionId);
          if (errorEl) {
            errorEl.classList.add('hidden');
          }
        }
      };

      const ApiService = {
        async safeFetch(url, options = {}) {
          try {
            const response = await authFetch(url, options);
            if (!response.ok) {
              const errorText = await response.text();
              throw new Error(`HTTP ${response.status}: ${errorText}`);
            }
            return await response.json();
          } catch (error) {
            console.error('API Request failed:', error);
            throw error;
          }
        },

        async fetchWithRetry(url, options = {}, retries = 3) {
          try {
            return await this.safeFetch(url, options);
          } catch (error) {
            if (retries > 0) {
              await new Promise(resolve => setTimeout(resolve, 1000));
              return this.fetchWithRetry(url, options, retries - 1);
            }
            throw error;
          }
        },

        buildQueryParams(extra = {}) {
          const params = new URLSearchParams();
          const from = document.getElementById('dateFrom').value;
          const to = document.getElementById('dateTo').value;
          
          if (from) params.set('from', from);
          if (to) params.set('to', to);
          
          Object.keys(extra).forEach(key => {
            if (extra[key] !== undefined && extra[key] !== null) {
              params.set(key, String(extra[key]));
            }
          });
          
          return params.toString();
        }
      };

      const ReportSections = {
        async loadInventory() {
          Utils.hideSectionError('inventoryError');
          Utils.showSectionLoading('inventoryLoading', true);
          
          try {
            const data = await ApiService.fetchWithRetry('/api/reports/inventory');
            this.renderInventory(data);
          } catch (error) {
            Utils.showSectionError('inventoryError', 'Не удалось загрузить состояние склада');
          } finally {
            Utils.showSectionLoading('inventoryLoading', false);
          }
        },

        renderInventory(data) {
          const tbody = document.querySelector('#inventoryTable tbody');
          if (!tbody) return;
          
          // Store full data for pagination
          window.inventoryFullData = data || [];
          window.inventoryExpanded = false;
          window.inventoryCurrentPage = 1;
          const INVENTORY_INITIAL = 30;
          const INVENTORY_PER_PAGE = 60;
          
          this.renderInventoryTable(data.slice(0, INVENTORY_INITIAL));
          this.renderInventoryControls(data.length, INVENTORY_INITIAL);
        },

        renderInventoryTable(items) {
          const tbody = document.querySelector('#inventoryTable tbody');
          if (!tbody) return;
          
          const fragment = document.createDocumentFragment();
          items.forEach(item => {
            const tr = document.createElement('tr');
            tr.innerHTML = `
              <td>${Utils.escapeHtml(item.name)}</td>
              <td>${item.currentStock} ${Utils.escapeHtml(item.unit || '')}</td>
              <td>${item.monthlyInflow}</td>
              <td>${item.monthlyOutflow}</td>
              <td>${((item.turnoverRate || 0) * 100).toFixed(1)}%</td>
            `;
            fragment.appendChild(tr);
          });
          
          tbody.innerHTML = '';
          tbody.appendChild(fragment);
        },

        renderInventoryControls(totalItems, currentlyShown) {
          const container = document.getElementById('inventoryControlsContainer');
          if (!container) return;
          
          container.innerHTML = '';
          
          if (totalItems <= 30) {
            // No controls needed if 30 or fewer items
            return;
          }
          
          if (!window.inventoryExpanded) {
            // Show "Show More" button
            const btn = document.createElement('button');
            btn.type = 'button';
            btn.className = 'wk-btn wk-btn-primary wk-btn-sm wk-show-more';
            btn.textContent = `Показать ещё (${totalItems - 30} товаров)`;
            btn.addEventListener('click', () => {
              window.inventoryExpanded = true;
              window.inventoryCurrentPage = 1;
              // Show first page of paginated view (60 items)
              const startIdx = 0;
              const endIdx = Math.min(60, totalItems);
              this.renderInventoryTable(window.inventoryFullData.slice(startIdx, endIdx));
              this.renderInventoryControls(totalItems, 60);
            });
            container.appendChild(btn);
          } else {
            // Show pagination controls using unified component
            const totalPages = Math.ceil(totalItems / 60);
            const paginationUI = formUtils.createPaginationControls({
              currentPage: window.inventoryCurrentPage,
              totalPages: totalPages,
              onPageChange: (newPage) => {
                window.inventoryCurrentPage = newPage;
                const startIdx = (newPage - 1) * 60;
                const endIdx = Math.min(newPage * 60, totalItems);
                this.renderInventoryTable(window.inventoryFullData.slice(startIdx, endIdx));
                // Re-render controls with updated page
                this.renderInventoryControls(totalItems, 60);
              },
              position: 'bottom-center',
              id: 'inventory-pagination'
            });
            container.appendChild(paginationUI);
          }
        },

        async loadTransactions() {
          Utils.hideSectionError('txChartError');
          Utils.showSectionLoading('txChartLoading', true);
          
          try {
            const query = ApiService.buildQueryParams();
            const data = await ApiService.fetchWithRetry(`/api/reports/transactions?${query}`);
            this.renderTransactions(data);
          } catch (error) {
            Utils.showSectionError('txChartError', 'Не удалось загрузить сводку по проводкам');
          } finally {
            Utils.showSectionLoading('txChartLoading', false);
          }
        },

        renderTransactions(data) {
          const summaryEl = document.getElementById('txSummary');
          if (summaryEl) {
            summaryEl.innerHTML = `
              <div class="wk-grid wk-grid-cols-3 report-kpi-grid">
                <div class="report-kpi">
                  <div class="stat-value">${data.total || 0}</div>
                  <div class="stat-label">всего</div>
                </div>
                <div class="report-kpi report-kpi--success">
                  <div class="stat-value">${data.incoming || 0}</div>
                  <div class="stat-label">приход</div>
                </div>
                <div class="report-kpi report-kpi--danger">
                  <div class="stat-value">${data.outgoing || 0}</div>
                  <div class="stat-label">расход</div>
                </div>
              </div>
            `;
          }

          const dailyData = data.daily || [];
          ChartManager.create('txChart', {
            type: 'line',
            data: {
              labels: dailyData.map(d => Utils.formatDate(new Date(d.date))),
              datasets: [
                {
                  label: 'приход',
                  data: dailyData.map(d => d.in || 0),
                  borderColor: palette.success,
                  backgroundColor: hexToRgba(palette.success, 0.12),
                  tension: 0.1,
                  fill: true
                },
                {
                  label: 'расход',
                  data: dailyData.map(d => d.out || 0),
                  borderColor: palette.danger,
                  backgroundColor: hexToRgba(palette.danger, 0.12),
                  tension: 0.1,
                  fill: true
                }
              ]
            },
            options: {
              responsive: true,
              maintainAspectRatio: false,
              scales: {
                y: { beginAtZero: true },
                x: { ticks: { maxRotation: 45 } }
              }
            }
          });
        },

        async loadTopProducts() {
          const button = document.getElementById('refreshTop');
          Utils.setLoading(button, true);
          Utils.hideSectionError('topProductsError');
          
          try {
            const query = ApiService.buildQueryParams({ limit: 50 });
            const data = await ApiService.fetchWithRetry(`/api/reports/top-products?${query}`);
            this.renderTopProducts(data);
          } catch (error) {
            Utils.showSectionError('topProductsError', 'Не удалось загрузить топ товаров');
          } finally {
            Utils.setLoading(button, false);
          }
        },

        renderTopProducts(data) {
          const tbody = document.querySelector('#topProductsTable tbody');
          if (!tbody) return;
          
          const fragment = document.createDocumentFragment();
          (data || []).forEach(item => {
            const tr = document.createElement('tr');
            tr.innerHTML = `
              <td>${Utils.escapeHtml(item.name)}</td>
              <td>${item.total}</td>
            `;
            fragment.appendChild(tr);
          });
          
          tbody.innerHTML = '';
          tbody.appendChild(fragment);
        },

        async loadLowStock() {
          const button = document.getElementById('refreshLow');
          Utils.setLoading(button, true);
          Utils.hideSectionError('lowStockError');
          
          try {
            const threshold = parseInt(document.getElementById('lowThreshold').value) || 10;
            const data = await ApiService.fetchWithRetry(`/api/reports/low-stock?threshold=${threshold}`);
            this.renderLowStock(data);
          } catch (error) {
            Utils.showSectionError('lowStockError', 'Не удалось загрузить товары с низким остатком');
          } finally {
            Utils.setLoading(button, false);
          }
        },

        renderLowStock(data) {
          const tbody = document.querySelector('#lowStockTable tbody');
          if (!tbody) return;
          
          const fragment = document.createDocumentFragment();
          (data || []).forEach(item => {
            const tr = document.createElement('tr');
            tr.innerHTML = `
              <td>${item.id}</td>
              <td>${Utils.escapeHtml(item.name)}</td>
              <td>${item.quantity}</td>
            `;
            fragment.appendChild(tr);
          });
          
          tbody.innerHTML = '';
          tbody.appendChild(fragment);
        },

        async loadWorkerPerformance() {
          const button = document.getElementById('refreshWorkers');
          Utils.setLoading(button, true);
          Utils.hideSectionError('workersError');
          
          try {
            const query = ApiService.buildQueryParams();
            const data = await ApiService.fetchWithRetry(`/api/reports/worker-performance?${query}`);
            this.renderWorkerPerformance(data);
          } catch (error) {
            Utils.showSectionError('workersError', 'Не удалось загрузить рейтинг сотрудников');
          } finally {
            Utils.setLoading(button, false);
          }
        },

        renderWorkerPerformance(data) {
          const tbody = document.querySelector('#workerPerformanceTable tbody');
          if (!tbody) return;
          
          const fragment = document.createDocumentFragment();
          (data || []).forEach(item => {
            const tr = document.createElement('tr');
            tr.innerHTML = `
              <td>${Utils.escapeHtml(item.workerName)}</td>
              <td>${item.transactionCount}</td>
              <td>${item.totalQuantity}</td>
            `;
            fragment.appendChild(tr);
          });
          
          tbody.innerHTML = '';
          tbody.appendChild(fragment);
        },

        async loadConsumptionForecast() {
          const button = document.getElementById('refreshForecast');
          Utils.setLoading(button, true);
          Utils.hideSectionError('forecastError');
          
          try {
            const days = parseInt(document.getElementById('forecastDays').value) || 30;
            const data = await ApiService.fetchWithRetry(`/api/reports/consumption-forecast?days=${days}`);
            this.renderConsumptionForecast(data);
          } catch (error) {
            Utils.showSectionError('forecastError', 'Не удалось загрузить прогноз расхода');
          } finally {
            Utils.setLoading(button, false);
          }
        },

        renderConsumptionForecast(data) {
          const tbody = document.querySelector('#forecastTable tbody');
          if (!tbody) return;
          
          const fragment = document.createDocumentFragment();
          (data || []).forEach(item => {
            const daysLeft = item.daysToStockout !== null ? Math.floor(item.daysToStockout) : '—';
            const tr = document.createElement('tr');
            tr.innerHTML = `
              <td>${Utils.escapeHtml(item.productName)}</td>
              <td>${item.currentStock}</td>
              <td>${(item.avgDailyConsumption || 0).toFixed(2)}</td>
              <td>${daysLeft}</td>
            `;
            fragment.appendChild(tr);
          });
          
          tbody.innerHTML = '';
          tbody.appendChild(fragment);
        },

        async loadDestinationStats() {
          const button = document.getElementById('refreshDestinations');
          Utils.setLoading(button, true);
          Utils.hideSectionError('destinationsError');
          
          try {
            const query = ApiService.buildQueryParams();
            const data = await ApiService.fetchWithRetry(`/api/reports/destination-stats?${query}`);
            this.renderDestinationStats(data);
          } catch (error) {
            Utils.showSectionError('destinationsError', 'Не удалось загрузить анализ по объектам');
          } finally {
            Utils.setLoading(button, false);
          }
        },

        renderDestinationStats(data) {
          const tbody = document.querySelector('#destinationsTable tbody');
          if (tbody) {
            const fragment = document.createDocumentFragment();
            (data || []).forEach(item => {
              const tr = document.createElement('tr');
              tr.innerHTML = `
                <td>${Utils.escapeHtml(item.destinationName)}</td>
                <td>${item.totalQuantity}</td>
              `;
              fragment.appendChild(tr);
            });
            tbody.innerHTML = '';
            tbody.appendChild(fragment);
          }

          if (data && data.length > 0) {
            ChartManager.create('destinationsChart', {
              type: 'pie',
              data: {
                labels: data.map(item => item.destinationName),
                datasets: [{
                  data: data.map(item => item.totalQuantity),
                  backgroundColor: palette.chart
                }]
              },
              options: {
                responsive: true,
                maintainAspectRatio: false,
                plugins: {
                  legend: { position: 'bottom' }
                }
              }
            });
          }
        },

        async loadSupplierStats() {
          const button = document.getElementById('refreshSuppliers');
          Utils.setLoading(button, true);
          Utils.hideSectionError('suppliersError');
          
          try {
            const query = ApiService.buildQueryParams();
            const data = await ApiService.fetchWithRetry(`/api/reports/supplier-stats?${query}`);
            this.renderSupplierStats(data);
          } catch (error) {
            Utils.showSectionError('suppliersError', 'Не удалось загрузить анализ по поставщикам');
          } finally {
            Utils.setLoading(button, false);
          }
        },

        renderSupplierStats(data) {
          const tbody = document.querySelector('#suppliersTable tbody');
          if (tbody) {
            const fragment = document.createDocumentFragment();
            (data || []).forEach(item => {
              const tr = document.createElement('tr');
              tr.innerHTML = `
                <td>${Utils.escapeHtml(item.supplierName)}</td>
                <td>${item.totalQuantity}</td>
              `;
              fragment.appendChild(tr);
            });
            tbody.innerHTML = '';
            tbody.appendChild(fragment);
          }

          if (data && data.length > 0) {
            ChartManager.create('suppliersChart', {
              type: 'pie',
              data: {
                labels: data.map(item => item.supplierName),
                datasets: [{
                  data: data.map(item => item.totalQuantity),
                  backgroundColor: palette.chart
                }]
              },
              options: {
                responsive: true,
                maintainAspectRatio: false,
                plugins: {
                  legend: { position: 'bottom' }
                }
              }
            });
          }
        }
      };

      const ExportService = {
        async downloadReport(type, extra = {}) {
          try {
            const params = ApiService.buildQueryParams({ ...extra, type });
            const response = await authFetch(`/api/reports/export?${params}`);
            
            if (!response.ok) {
              throw new Error(`Export failed: ${response.status}`);
            }

            const blob = await response.blob();
            
            if (blob.size > 10 * 1024 * 1024) {
              throw new Error('File too large');
            }

            const url = URL.createObjectURL(blob);
            const a = document.createElement('a');
            a.href = url;
            
            const contentDisposition = response.headers.get('content-disposition') || '';
            let filename = '';
            const fnStar = contentDisposition.match(/filename\\*=UTF-8''([^;\\n\\r]+)/i);
            if (fnStar && fnStar[1]) {
              try {
                filename = decodeURIComponent(fnStar[1]);
              } catch (err) {
                filename = fnStar[1];
              }
            } else {
              const fn = contentDisposition.match(/filename="([^"]+)"/);
              if (fn && fn[1]) filename = fn[1];
            }
            if (!filename) {
              const fmt = extra && extra.format ? String(extra.format).toLowerCase() : 'csv';
              const ext = fmt === 'excel' ? 'xlsx' : fmt === 'pdf' ? 'pdf' : 'csv';
              filename = `${type}_${new Date().toISOString().split('T')[0]}.${ext}`;
            }
            a.download = filename;

            document.body.appendChild(a);
            a.click();
            document.body.removeChild(a);
            URL.revokeObjectURL(url);
            
            Utils.showNotification('Экспорт завершен успешно', 'success');
          } catch (error) {
            console.error('Export error:', error);
            Utils.showNotification('Ошибка при экспорте: ' + error.message, 'error');
          }
        }
      };

      const ENTITY_TYPE_LABELS = {
        product: 'Товар',
        worker: 'Сотрудник',
        supplier: 'Поставщик',
        destination: 'Объект'
      };

      const BREAKDOWN_ENTITY_TYPE = {
        products: 'product',
        workers: 'worker',
        suppliers: 'supplier',
        destinations: 'destination'
      };

      const entityDateShort = (value) => {
        try {
          return new Intl.DateTimeFormat('ru-RU', {
            timeZone: 'Europe/Moscow', day: '2-digit', month: '2-digit'
          }).format(new Date(value));
        } catch (e) { return String(value || ''); }
      };

      const entityDateFull = (value) => {
        try {
          return new Intl.DateTimeFormat('ru-RU', {
            timeZone: 'Europe/Moscow', day: '2-digit', month: '2-digit', year: 'numeric'
          }).format(new Date(value));
        } catch (e) { return String(value || ''); }
      };

      const entityDateTime = (value) => {
        try {
          return new Intl.DateTimeFormat('ru-RU', {
            timeZone: 'Europe/Moscow', day: '2-digit', month: '2-digit', year: 'numeric',
            hour: '2-digit', minute: '2-digit'
          }).format(new Date(value));
        } catch (e) { return String(value || ''); }
      };

      const EntityReportSection = {
        selected: null,
        deepLink: false,
        pickerTimer: null,
        pickerSeq: 0,
        reportSeq: 0,

        init() {
          const typeSelect = document.getElementById('entityTypeSelect');
          const searchInput = document.getElementById('entitySearch');
          const dropdown = document.getElementById('entityDropdown');
          const loadBtn = document.getElementById('entityLoadBtn');
          if (!typeSelect || !searchInput || !dropdown || !loadBtn) return;

          typeSelect.addEventListener('change', () => {
            this.clearSelection();
            this.updatePlaceholder();
            searchInput.value = '';
            this.hideDropdown();
            try { searchInput.focus(); } catch (e) {}
          });

          searchInput.addEventListener('input', () => {
            this.clearSelection();
            const q = searchInput.value.trim();
            if (this.pickerTimer) clearTimeout(this.pickerTimer);
            if (!q) { this.pickerSeq++; this.hideDropdown(); return; }
            this.pickerTimer = setTimeout(() => this.fetchSuggestions(q), 250);
          });

          searchInput.addEventListener('keydown', (e) => {
            if (e.key === 'Enter') {
              e.preventDefault();
              const q = searchInput.value.trim();
              if (q) {
                if (this.pickerTimer) clearTimeout(this.pickerTimer);
                this.fetchSuggestions(q);
              }
            } else if (e.key === 'Escape') {
              this.hideDropdown();
            }
          });

          searchInput.addEventListener('focus', () => {
            if (dropdown.children.length > 0) dropdown.style.display = 'block';
          });

          loadBtn.addEventListener('click', () => {
            if (this.selected) this.loadReport();
          });

          document.getElementById('entityExportCsv').addEventListener('click', () => this.exportReport('csv'));
          document.getElementById('entityExportXlsx').addEventListener('click', () => this.exportReport('excel'));

          document.addEventListener('click', (e) => {
            if (!e.target.closest('.entity-picker__search')) this.hideDropdown();
          });

          const breakdowns = document.getElementById('entityBreakdowns');
          if (breakdowns) {
            breakdowns.addEventListener('click', (e) => {
              const btn = e.target.closest('button[data-entity-type]');
              if (!btn) return;
              const type = btn.getAttribute('data-entity-type');
              const id = Number(btn.getAttribute('data-entity-id'));
              const name = btn.getAttribute('data-entity-name') || '';
              if (!ENTITY_TYPE_LABELS[type] || !Number.isInteger(id) || id < 1) return;
              this.selectEntity({ type, id, name, deleted: false }, { autoLoad: true });
              this.scrollIntoView();
            });
          }

          this.updatePlaceholder();
          this.applyUrlParams();
        },

        updatePlaceholder() {
          const typeSelect = document.getElementById('entityTypeSelect');
          const searchInput = document.getElementById('entitySearch');
          if (!typeSelect || !searchInput) return;
          const placeholders = {
            product: 'Например, название товара или артикул',
            worker: 'Например, ФИО, телефон или должность',
            supplier: 'Например, название, телефон или товар',
            destination: 'Например, название, город или адрес'
          };
          searchInput.placeholder = placeholders[typeSelect.value] || 'Начните вводить название...';
        },

        hideDropdown() {
          const dd = document.getElementById('entityDropdown');
          if (dd) dd.style.display = 'none';
        },

        async fetchSuggestions(query) {
          const dd = document.getElementById('entityDropdown');
          const typeSelect = document.getElementById('entityTypeSelect');
          if (!dd || !typeSelect) return;
          const type = typeSelect.value;
          const seq = ++this.pickerSeq;
          try {
            const res = await authFetch('/api/search?q=' + encodeURIComponent(query));
            if (seq !== this.pickerSeq) return;
            if (!res.ok) { this.hideDropdown(); return; }
            const data = await res.json().catch(() => ({}));
            if (seq !== this.pickerSeq) return;
            const items = (data.items || []).filter(it => it.type === type);
            dd.innerHTML = '';
            if (!items.length) {
              const empty = document.createElement('div');
              empty.className = 'dropdown-item entity-dropdown-empty';
              empty.textContent = 'Ничего не найдено';
              dd.appendChild(empty);
              dd.style.display = 'block';
              return;
            }
            items.forEach(it => {
              const el = document.createElement('div');
              el.className = 'dropdown-item';
              el.setAttribute('role', 'option');
              el.innerHTML = `<span class="dropdown-item__name">${Utils.escapeHtml(it.name)}</span>` +
                (it.deleted ? '<span class="wk-badge wk-badge-danger dropdown-item__badge">Удалён</span>' : '');
              el.addEventListener('mousedown', (e) => e.preventDefault());
              el.addEventListener('click', () => {
                this.hideDropdown();
                this.selectEntity(
                  { type: it.type, id: it.id, name: it.name, deleted: !!it.deleted },
                  { autoLoad: true }
                );
              });
              dd.appendChild(el);
            });
            dd.style.display = 'block';
          } catch (err) {
            console.error('Entity search failed:', err);
            if (seq === this.pickerSeq) this.hideDropdown();
          }
        },

        applyUrlParams() {
          const params = new URLSearchParams(window.location.search);
          const from = params.get('from');
          const to = params.get('to');
          const dateFrom = document.getElementById('dateFrom');
          const dateTo = document.getElementById('dateTo');
          if (dateFrom && from && /^\d{4}-\d{2}-\d{2}$/.test(from)) dateFrom.value = from;
          if (dateTo && to && /^\d{4}-\d{2}-\d{2}$/.test(to)) dateTo.value = to;

          const entityType = params.get('entityType');
          const entityId = Number(params.get('entityId'));
          if (entityType && ENTITY_TYPE_LABELS[entityType] && Number.isInteger(entityId) && entityId > 0) {
            const name = params.get('name') || ('#' + entityId);
            this.selected = { type: entityType, id: entityId, name };
            this.deepLink = true;
            const typeSelect = document.getElementById('entityTypeSelect');
            const searchInput = document.getElementById('entitySearch');
            if (typeSelect) typeSelect.value = entityType;
            if (searchInput) searchInput.value = name;
            this.updatePlaceholder();
            this.setButtonsEnabled(true);
          }
        },

        resetView() {
          Utils.hideSectionError('entityReportError');
          const loadingEl = document.getElementById('entityReportLoading');
          const bodyEl = document.getElementById('entityReportBody');
          const placeholderEl = document.getElementById('entityReportEmpty');
          if (loadingEl) loadingEl.classList.add('hidden');
          if (bodyEl) bodyEl.classList.add('hidden');
          if (placeholderEl) placeholderEl.classList.remove('hidden');
          ChartManager.destroy('entityChart');
          const loadBtn = document.getElementById('entityLoadBtn');
          if (loadBtn) Utils.setLoading(loadBtn, false);
        },

        clearSelection() {
          this.selected = null;
          this.reportSeq++;
          this.setButtonsEnabled(false);
          this.updateUrl();
          this.resetView();
        },

        setButtonsEnabled(enabled) {
          ['entityLoadBtn', 'entityExportCsv', 'entityExportXlsx'].forEach(id => {
            const btn = document.getElementById(id);
            if (btn) btn.disabled = !enabled;
          });
        },

        selectEntity(entity, opts = {}) {
          this.selected = entity;
          const typeSelect = document.getElementById('entityTypeSelect');
          const searchInput = document.getElementById('entitySearch');
          if (typeSelect) typeSelect.value = entity.type;
          if (searchInput) searchInput.value = entity.name || ('#' + entity.id);
          this.updatePlaceholder();
          this.setButtonsEnabled(true);
          this.updateUrl();
          if (opts.autoLoad !== false) this.loadReport();
        },

        updateUrl() {
          try {
            const url = new URL(window.location.href);
            const s = this.selected;
            if (s) {
              url.searchParams.set('entityType', s.type);
              url.searchParams.set('entityId', String(s.id));
            } else {
              url.searchParams.delete('entityType');
              url.searchParams.delete('entityId');
            }
            const dateFrom = document.getElementById('dateFrom');
            const dateTo = document.getElementById('dateTo');
            const from = dateFrom ? dateFrom.value : '';
            const to = dateTo ? dateTo.value : '';
            if (from) url.searchParams.set('from', from); else url.searchParams.delete('from');
            if (to) url.searchParams.set('to', to); else url.searchParams.delete('to');
            window.history.replaceState(null, '', url.toString());
          } catch (e) {}
        },

        scrollIntoView() {
          const section = document.getElementById('entityReportSection');
          if (section && typeof section.scrollIntoView === 'function') {
            try { section.scrollIntoView({ behavior: 'smooth', block: 'start' }); } catch (e) {}
          }
        },

        async loadReport(opts = {}) {
          const selected = this.selected;
          if (!selected) return;
          const seq = ++this.reportSeq;
          const loadingEl = document.getElementById('entityReportLoading');
          const bodyEl = document.getElementById('entityReportBody');
          const placeholderEl = document.getElementById('entityReportEmpty');
          const loadBtn = document.getElementById('entityLoadBtn');
          if (!loadingEl || !bodyEl || !placeholderEl) return;

          Utils.hideSectionError('entityReportError');
          loadingEl.classList.remove('hidden');
          bodyEl.classList.add('hidden');
          placeholderEl.classList.add('hidden');
          Utils.setLoading(loadBtn, true);
          this.updateUrl();

          try {
            const params = new URLSearchParams();
            params.set('entityType', selected.type);
            params.set('entityId', String(selected.id));
            const dateFrom = document.getElementById('dateFrom');
            const dateTo = document.getElementById('dateTo');
            const from = dateFrom ? dateFrom.value : '';
            const to = dateTo ? dateTo.value : '';
            if (from) params.set('from', from);
            if (to) params.set('to', to);

            const res = await authFetch('/api/reports/entity?' + params.toString());
            const data = await res.json().catch(() => ({}));
            if (seq !== this.reportSeq) return;
            if (!res.ok) {
              const message = res.status === 404
                ? 'Объект не найден. Если товар был удалён полностью, его история недоступна.'
                : 'Не удалось загрузить отчёт' + (data && data.error ? ': ' + data.error : ' по объекту');
              throw new Error(message);
            }

            const entity = data.entity || {};
            this.selected = {
              type: selected.type,
              id: selected.id,
              name: entity.name || selected.name,
              deleted: !!entity.deleted
            };
            const searchInput = document.getElementById('entitySearch');
            if (searchInput) searchInput.value = this.selected.name;
            this.renderReport(data);
            bodyEl.classList.remove('hidden');
            placeholderEl.classList.add('hidden');
            if (opts.scroll) this.scrollIntoView();
          } catch (error) {
            if (seq !== this.reportSeq) return;
            console.error('Entity report failed:', error);
            const errorEl = document.getElementById('entityReportError');
            if (errorEl) {
              errorEl.textContent = error && error.message ? error.message : 'Не удалось загрузить отчёт по объекту';
              errorEl.classList.remove('hidden');
            }
            placeholderEl.classList.remove('hidden');
          } finally {
            if (seq === this.reportSeq) {
              loadingEl.classList.add('hidden');
              Utils.setLoading(loadBtn, false);
            }
          }
        },

        renderReport(data) {
          const fmt = (v) => new Intl.NumberFormat('ru-RU').format(Number(v) || 0);
          const entity = data.entity || {};
          const summary = data.summary || {};
          const typeLabel = ENTITY_TYPE_LABELS[data.entityType] || 'Объект';
          const unit = summary.unit ? ' ' + summary.unit : '';

          document.getElementById('entityReportName').textContent = entity.name || ('#' + data.entityId);
          const period = data.period || {};
          const periodText = (period.from || period.to)
            ? `Период: ${period.from ? entityDateFull(period.from) : '…'} — ${period.to ? entityDateFull(period.to) : '…'}`
            : 'За всё время';
          const badges = [
            `<span class="wk-badge wk-badge-primary">${Utils.escapeHtml(typeLabel)} #${Number(data.entityId)}</span>`
          ];
          if (entity.deleted) badges.push('<span class="wk-badge wk-badge-danger">Удалён</span>');
          badges.push(`<span class="wk-badge wk-badge-neutral">${Utils.escapeHtml(periodText)}</span>`);
          document.getElementById('entityReportBadges').innerHTML = badges.join('');

          const details = Array.isArray(entity.details) ? entity.details : [];
          document.getElementById('entityReportDetails').innerHTML = details.map(d =>
            `<div class="entity-detail">
               <p class="entity-detail__label">${Utils.escapeHtml(d.label)}</p>
               <p class="entity-detail__value">${Utils.escapeHtml(d.value)}</p>
             </div>`
          ).join('');

          const kpis = [
            {
              value: fmt(summary.transactions),
              label: 'проводок за период',
              hint: `приход: ${fmt(summary.incomingTransactions)} · расход: ${fmt(summary.outgoingTransactions)}`
            },
            {
              value: fmt(summary.incomingQuantity) + unit,
              label: 'приход',
              hint: `${fmt(summary.incomingTransactions)} операций`,
              tone: 'success'
            },
            {
              value: fmt(summary.outgoingQuantity) + unit,
              label: 'расход',
              hint: `${fmt(summary.outgoingTransactions)} операций`,
              tone: 'danger'
            }
          ];
          if (summary.currentStock !== null && summary.currentStock !== undefined) {
            kpis.push({
              value: fmt(summary.currentStock) + unit,
              label: 'остаток на складе',
              hint: 'текущий остаток'
            });
          }
          kpis.push({
            value: summary.lastTransaction ? entityDateTime(summary.lastTransaction) : '—',
            label: 'последняя операция',
            hint: 'за выбранный период',
            small: true
          });
          document.getElementById('entityReportKpis').innerHTML = kpis.map(k => {
            const tone = k.tone === 'success' ? ' report-kpi--success' : k.tone === 'danger' ? ' report-kpi--danger' : '';
            return `<div class="report-kpi${tone}">
              <div class="stat-value${k.small ? ' entity-kpi__value--sm' : ''}">${Utils.escapeHtml(k.value)}</div>
              <div class="stat-label">${Utils.escapeHtml(k.label)}</div>
              <div class="entity-kpi__hint">${Utils.escapeHtml(k.hint)}</div>
            </div>`;
          }).join('');

          const daily = Array.isArray(data.daily) ? data.daily : [];
          const chartWrap = document.getElementById('entityChartWrap');
          const chartEmpty = document.getElementById('entityChartEmpty');
          if (daily.length > 0) {
            if (chartWrap) chartWrap.classList.remove('hidden');
            if (chartEmpty) chartEmpty.classList.add('hidden');
            ChartManager.create('entityChart', {
              type: 'bar',
              data: {
                labels: daily.map(d => entityDateShort(d.date)),
                datasets: [
                  {
                    label: 'Приход',
                    data: daily.map(d => d.incoming),
                    backgroundColor: hexToRgba(palette.success, 0.7),
                    borderColor: palette.success,
                    borderWidth: 1,
                    borderRadius: 4,
                    maxBarThickness: 28
                  },
                  {
                    label: 'Расход',
                    data: daily.map(d => d.outgoing),
                    backgroundColor: hexToRgba(palette.danger, 0.7),
                    borderColor: palette.danger,
                    borderWidth: 1,
                    borderRadius: 4,
                    maxBarThickness: 28
                  }
                ]
              },
              options: {
                responsive: true,
                maintainAspectRatio: false,
                plugins: { legend: { position: 'bottom' } },
                scales: {
                  y: { beginAtZero: true, ticks: { precision: 0 } },
                  x: { ticks: { maxRotation: 45, autoSkip: true } }
                }
              }
            });
          } else {
            ChartManager.destroy('entityChart');
            if (chartWrap) chartWrap.classList.add('hidden');
            if (chartEmpty) chartEmpty.classList.remove('hidden');
          }

          const breakdownsEl = document.getElementById('entityBreakdowns');
          const breakdowns = Array.isArray(data.breakdowns) ? data.breakdowns : [];
          breakdownsEl.innerHTML = breakdowns.map(b => {
            const targetType = BREAKDOWN_ENTITY_TYPE[b.key];
            const rows = Array.isArray(b.rows) ? b.rows : [];
            const rowsHtml = rows.map(r => {
              const nameHtml = r.id && targetType
                ? `<button type="button" class="entity-link" data-entity-type="${targetType}" data-entity-id="${Number(r.id)}" data-entity-name="${Utils.escapeAttr(r.name)}" title="Открыть отчёт по этому объекту">${Utils.escapeHtml(r.name)}</button>`
                : Utils.escapeHtml(r.name);
              return `<tr>
                <td>${nameHtml}</td>
                <td class="entity-num">${fmt(r.transactions)}</td>
                <td class="entity-num">${fmt(r.quantity)}${r.unit ? ' ' + Utils.escapeHtml(r.unit) : ''}</td>
                <td class="entity-num">${r.lastDate ? entityDateFull(r.lastDate) : '—'}</td>
              </tr>`;
            }).join('');
            return `<div class="entity-breakdown">
              <h3 class="entity-report__subtitle">${Utils.escapeHtml(b.title)} <span class="wk-count">${rows.length}</span></h3>
              ${rows.length > 0
                ? `<div class="table-container">
                     <table class="wk-table wk-table-compact entity-breakdown__table">
                       <thead>
                         <tr>
                           <th scope="col">Название</th>
                           <th scope="col">Операций</th>
                           <th scope="col">Количество</th>
                           <th scope="col">Последняя операция</th>
                         </tr>
                       </thead>
                       <tbody>${rowsHtml}</tbody>
                     </table>
                   </div>`
                : '<p class="wk-text-sm wk-text-muted entity-report__none">Нет данных за выбранный период</p>'}
            </div>`;
          }).join('');

          const tbody = document.querySelector('#entityTransactionsTable tbody');
          const txs = Array.isArray(data.recentTransactions) ? data.recentTransactions : [];
          if (txs.length === 0) {
            tbody.innerHTML = '<tr><td colspan="8" class="wk-table-empty">За выбранный период проводок нет</td></tr>';
          } else {
            tbody.innerHTML = txs.map(tx => {
              const isIn = tx.type === 'in';
              const badge = isIn ? 'wk-badge-success' : 'wk-badge-danger';
              const items = (tx.items || []).map(it =>
                `${Utils.escapeHtml(it.productName)} × ${Math.abs(Number(it.delta) || 0)}`
              ).join(', ') || '—';
              const parties = [];
              if (tx.supplierName) parties.push('Поставщик: ' + tx.supplierName);
              if (tx.destinationName) parties.push('Объект: ' + tx.destinationName);
              if (tx.workerName) parties.push('Сотрудник: ' + tx.workerName);
              return `<tr>
                <td>#${tx.id}</td>
                <td class="entity-num">${Utils.formatDate(tx.date)}</td>
                <td><span class="wk-badge ${badge}">${isIn ? 'Приход' : 'Расход'}</span></td>
                <td class="entity-num">${fmt(Math.abs(Number(tx.quantity) || 0))}</td>
                <td>${items}</td>
                <td>${parties.length ? parties.map(p => Utils.escapeHtml(p)).join('<br>') : '—'}</td>
                <td>${tx.authorUsername ? '@' + Utils.escapeHtml(tx.authorUsername) : '—'}</td>
                <td class="entity-tx-note">${tx.note ? Utils.escapeHtml(tx.note) : '—'}</td>
              </tr>`;
            }).join('');
          }

          const link = document.getElementById('entityReportTransactionsLink');
          if (link) {
            link.href = 'transactions.html?entityType=' + encodeURIComponent(data.entityType) +
              '&entityId=' + encodeURIComponent(data.entityId) +
              '&entityName=' + encodeURIComponent(entity.name || '');
          }
        },

        exportReport(format) {
          if (!this.selected) return;
          const btn = document.getElementById(format === 'csv' ? 'entityExportCsv' : 'entityExportXlsx');
          Utils.setLoading(btn, true);
          ExportService.downloadReport('entity', {
            format,
            entityType: this.selected.type,
            entityId: this.selected.id
          }).finally(() => Utils.setLoading(btn, false));
        }
      };

      function initEventListeners() {
        EntityReportSection.init();
        document.getElementById('applyDates').addEventListener('click', loadAllReports);
        document.getElementById('resetDates').addEventListener('click', () => {
          document.getElementById('dateFrom').value = '';
          document.getElementById('dateTo').value = '';
          loadAllReports();
        });
 
        document.getElementById('refreshTop').addEventListener('click', () => ReportSections.loadTopProducts());
        document.getElementById('refreshLow').addEventListener('click', () => ReportSections.loadLowStock());
        document.getElementById('refreshWorkers').addEventListener('click', () => ReportSections.loadWorkerPerformance());
        document.getElementById('refreshForecast').addEventListener('click', () => ReportSections.loadConsumptionForecast());
        document.getElementById('refreshDestinations').addEventListener('click', () => ReportSections.loadDestinationStats());
        document.getElementById('refreshSuppliers').addEventListener('click', () => ReportSections.loadSupplierStats());

        function attachExport(buttonId, type, extra = {}) {
          const btn = document.getElementById(buttonId);
          if (!btn) return;
          try { btn.type = 'button' } catch (e) {}
          btn.addEventListener('click', async (e) => {
            e.preventDefault(); e.stopPropagation();
            Utils.setLoading(btn, true);
            try {
              await ExportService.downloadReport(type, extra);
            } catch (err) {
              console.error('export failed', err);
              Utils.showNotification('Ошибка при экспорте: ' + (err?.message || 'unknown'), 'error');
            } finally {
              Utils.setLoading(btn, false);
            }
          });
        }
 
         attachExport('exportAllTx', 'transactions', { format: 'excel' });
         attachExport('exportTop', 'top-products', { limit: 100, format: 'excel' });
         attachExport('exportLow', 'low-stock', { threshold: Number(document.getElementById('lowThreshold').value) || 10, format: 'excel' });
         attachExport('exportWorkers', 'worker-performance', { format: 'excel' });
         attachExport('exportForecast', 'consumption-forecast', { days: Number(document.getElementById('forecastDays').value) || 30, format: 'excel' });
         attachExport('exportDestinations', 'destination-stats', { format: 'excel' });
         attachExport('exportSuppliers', 'supplier-stats', { format: 'excel' });
 
         document.getElementById('logoutBtn').addEventListener('click', logout);
       }
       
       async function loadAllReports() {
         try {
           const entityTask = EntityReportSection.selected
             ? EntityReportSection.loadReport({ scroll: EntityReportSection.deepLink })
             : Promise.resolve();
           EntityReportSection.deepLink = false;
           await Promise.all([
             ReportSections.loadInventory(),
             ReportSections.loadTransactions(),
             ReportSections.loadTopProducts(),
             ReportSections.loadLowStock(),
             ReportSections.loadWorkerPerformance(),
             ReportSections.loadConsumptionForecast(),
             ReportSections.loadDestinationStats(),
             ReportSections.loadSupplierStats(),
             entityTask
           ]);
         } catch (error) {
           Utils.showNotification('Не удалось загрузить некоторые отчеты', 'error');
         }
       }

      function init() {
        initEventListeners();
        loadAllReports();
        
        window.addEventListener('beforeunload', () => {
          ChartManager.destroyAll();
        });
      }

      return {
        init,
        loadAllReports,
        ChartManager,
        ReportSections,
        ExportService
      };
    })();

    document.addEventListener('DOMContentLoaded', () => {
      ReportsApp.init();
    });
  