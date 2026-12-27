/* Page logic for ui-kit.html — loaded at the end of <body> (extracted from the page's inline script). */
    document.addEventListener('DOMContentLoaded', function () {
      // Toast demo
      document.querySelectorAll('[data-demo-toast]').forEach(function (btn) {
        btn.addEventListener('click', function () {
          if (window.wkUI && typeof wkUI.toast === 'function') {
            wkUI.toast(btn.getAttribute('data-demo-message') || '', btn.getAttribute('data-demo-toast') || 'info');
          }
        });
      });

      // Modal demo
      var modalTrigger = document.querySelector('[data-demo-modal]');
      var modalRoot = document.getElementById('modalRoot');
      if (modalTrigger && modalRoot) {
        modalTrigger.addEventListener('click', function () {
          modalRoot.innerHTML = `
            <div class="modal">
              <div class="modal-card">
                <span class="wk-overline">Пример диалога</span>
                <h3 class="wk-card-title wk-mt-2 wk-mb-2">Подтвердите операцию</h3>
                <p class="wk-text-muted">Модальные окна управляются из <strong>js/ui.js</strong>: фокус, Esc, подложка и возврат фокуса работают одинаково на всех страницах.</p>
                <div class="wk-form-group">
                  <label class="wk-form-label" for="kitModalName">Название объекта</label>
                  <input class="wk-form-input" id="kitModalName" type="text" placeholder="Например, Склад № 2">
                </div>
                <div class="wk-form-actions">
                  <button type="button" id="demoModalCancel" class="wk-btn wk-btn-secondary">Отмена</button>
                  <button type="button" id="demoModalSave" class="wk-btn wk-btn-primary">Сохранить</button>
                </div>
              </div>
            </div>
          `;
          var cancelBtn = document.getElementById('demoModalCancel');
          var saveBtn = document.getElementById('demoModalSave');
          if (cancelBtn) cancelBtn.addEventListener('click', function () { modalRoot.innerHTML = ''; });
          if (saveBtn) saveBtn.addEventListener('click', function () {
            modalRoot.innerHTML = '';
            if (window.wkUI && typeof wkUI.toast === 'function') wkUI.toast('Пример сохранён', 'success');
          });
        });
      }

      // Charts demo
      if (!window.Chart) return;
      var palette = (window.wkUI && wkUI.colors) || {
        success: '#1f7a55', danger: '#c23b3b',
        chart: ['#1b5b96', '#d18a1f', '#2f8f83', '#c23b3b', '#5b6f9e', '#b37414', '#3f7f5f', '#7d8fa3']
      };

      var lineCanvas = document.getElementById('kitLineChart');
      if (lineCanvas) {
        new Chart(lineCanvas, {
          type: 'line',
          data: {
            labels: ['Пн', 'Вт', 'Ср', 'Чт', 'Пт', 'Сб', 'Вс'],
            datasets: [
              {
                label: 'Приход',
                data: [42, 58, 36, 74, 61, 28, 15],
                borderColor: palette.success,
                backgroundColor: 'rgba(31, 122, 85, 0.12)',
                tension: 0.35,
                fill: true,
                borderWidth: 2,
                pointRadius: 3,
                pointHoverRadius: 5
              },
              {
                label: 'Расход',
                data: [30, 47, 52, 39, 68, 21, 9],
                borderColor: palette.danger,
                backgroundColor: 'rgba(194, 59, 59, 0.10)',
                tension: 0.35,
                fill: true,
                borderWidth: 2,
                pointRadius: 3,
                pointHoverRadius: 5
              }
            ]
          },
          options: {
            responsive: true,
            maintainAspectRatio: false,
            scales: {
              y: { beginAtZero: true },
              x: { grid: { display: false } }
            }
          }
        });
      }

      var donutCanvas = document.getElementById('kitDoughnutChart');
      if (donutCanvas) {
        new Chart(donutCanvas, {
          type: 'doughnut',
          data: {
            labels: ['Объект «Север»', 'Объект «Юг»', 'Объект «Восток»', 'Прочие'],
            datasets: [{
              data: [38, 27, 21, 14],
              backgroundColor: palette.chart.slice(0, 4),
              borderColor: '#ffffff',
              borderWidth: 2,
              hoverOffset: 6
            }]
          },
          options: {
            responsive: true,
            maintainAspectRatio: false,
            cutout: '62%',
            plugins: {
              legend: { position: 'bottom' }
            }
          }
        });
      }
    });
  