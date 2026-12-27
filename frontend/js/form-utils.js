(function (window) {
  // Setup scroll lock observer for modals
  const modalRoot = document.getElementById('modalRoot');
  if (modalRoot) {
    const observer = new MutationObserver((mutations) => {
      // If modal has content, lock scroll. If empty, unlock.
      if (modalRoot.innerHTML.trim()) {
        document.body.style.overflow = 'hidden';
      } else {
        document.body.style.overflow = '';
      }
    });
    observer.observe(modalRoot, { childList: true, subtree: true, characterData: true });
  }

  function findSubmitButton(form) {
    return form.querySelector('button[type="submit"]') || form.querySelector('button');
  }

  function disable(form, opts) {
    const btn = findSubmitButton(form);
    if (!btn) return () => {};
    if (btn.__wk_disabled) return () => {};
    btn.__wk_disabled = true;
    btn.disabled = true;
    if (opts && opts.spinnerClass) {
      btn.classList.add(opts.spinnerClass);
    }
    if (opts && opts.text) {
      btn.__wk_orig_text = btn.textContent;
      btn.textContent = opts.text;
    }
    return function enable() {
      btn.__wk_disabled = false;
      btn.disabled = false;
      if (opts && opts.spinnerClass) {
        btn.classList.remove(opts.spinnerClass);
      }
      if (opts && opts.text && btn.__wk_orig_text !== undefined) {
        btn.textContent = btn.__wk_orig_text;
        delete btn.__wk_orig_text;
      }
    };
  }

  window.formUtils = {
    enableScrollLock: function () {
      document.body.style.overflow = 'hidden';
    },
    disableScrollLock: function () {
      document.body.style.overflow = '';
    },
    disableDuring: async function (form, promiseFactory, opts) {
      const enable = disable(form, opts || {});
      try {
        return await promiseFactory();
      } finally {
        enable();
      }
    },
    disable: disable,
    // Helper to normalize API responses with optional pagination
    // Returns array from: direct array, { items: [...] }, or { page, limit, items: [...] }
    extractItems: function (data) {
      if (Array.isArray(data)) return data;
      if (data && data.items && Array.isArray(data.items)) return data.items;
      return [];
    },
    // Accessible pagination component (semantic classes, responsive)
    // Usage: createPaginationControls({ currentPage, totalPages, onPageChange, position: 'top-right' })
    createPaginationControls: function (opts) {
      const { currentPage, totalPages, onPageChange, position = 'bottom-center', id = 'pagination' } = opts;
      const safeTotal = Math.max(1, Number(totalPages) || 1);
      const safeCurrent = Math.min(safeTotal, Math.max(1, Number(currentPage) || 1));
      const positionClass = position === 'top-right'
        ? 'wk-pagination--top-right'
        : position === 'bottom-center'
          ? 'wk-pagination--bottom-center'
          : 'wk-pagination--between';

      const container = document.createElement('div');
      container.id = id;
      container.className = 'wk-pagination ' + positionClass;
      container.setAttribute('role', 'navigation');
      container.setAttribute('aria-label', 'Постраничная навигация');

      const makePageButton = (label, ariaLabel, disabled, targetPage) => {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'wk-page-btn';
        btn.textContent = label;
        btn.setAttribute('aria-label', ariaLabel);
        btn.disabled = disabled;
        btn.addEventListener('click', () => onPageChange(targetPage));
        return btn;
      };

      // Previous group (first, previous)
      const leftGroup = document.createElement('div');
      leftGroup.className = 'wk-pagination__group';
      leftGroup.appendChild(makePageButton('«', 'Первая страница', safeCurrent <= 1, 1));
      leftGroup.appendChild(makePageButton('‹', 'Предыдущая страница', safeCurrent <= 1, safeCurrent - 1));

      // Page slider + number input
      const center = document.createElement('div');
      center.className = 'wk-pagination__center';

      const slider = document.createElement('input');
      slider.type = 'range';
      slider.min = '1';
      slider.max = String(safeTotal);
      slider.value = String(safeCurrent);
      slider.className = 'wk-page-slider';
      slider.setAttribute('aria-label', 'Страница');
      slider.addEventListener('change', (e) => onPageChange(Number(e.target.value)));
      center.appendChild(slider);

      const pageInput = document.createElement('input');
      pageInput.type = 'number';
      pageInput.min = '1';
      pageInput.max = String(safeTotal);
      pageInput.value = String(safeCurrent);
      pageInput.className = 'wk-page-input';
      pageInput.setAttribute('aria-label', 'Номер страницы');
      pageInput.addEventListener('keypress', (e) => {
        if (e.key === 'Enter') {
          const page = Math.max(1, Math.min(safeTotal, Number(e.target.value)));
          onPageChange(page);
        }
      });
      pageInput.addEventListener('blur', () => {
        pageInput.value = String(safeCurrent);
      });
      center.appendChild(pageInput);

      const ofLabel = document.createElement('span');
      ofLabel.className = 'wk-page-of';
      ofLabel.textContent = `из ${safeTotal}`;
      center.appendChild(ofLabel);

      // Next group (next, last)
      const rightGroup = document.createElement('div');
      rightGroup.className = 'wk-pagination__group';
      rightGroup.appendChild(makePageButton('›', 'Следующая страница', safeCurrent >= safeTotal, safeCurrent + 1));
      rightGroup.appendChild(makePageButton('»', 'Последняя страница', safeCurrent >= safeTotal, safeTotal));

      container.appendChild(leftGroup);
      container.appendChild(center);
      container.appendChild(rightGroup);

      return container;
    }
  };
})(window);
