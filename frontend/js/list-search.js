/* Wkeeper unified list search — debounce, Enter submit, clear button, result count, empty state */
(function (window, document) {
  'use strict';

  var wkUI = window.wkUI = window.wkUI || {};

  var EMPTY_ICON = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/><path d="M8.5 11h5"/></svg>';
  var CLEAR_ICON = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><path d="M6 6l12 12M18 6 6 18"/></svg>';

  function resolveEl(ref) {
    if (!ref) return null;
    return typeof ref === 'string' ? document.getElementById(ref) : ref;
  }

  function normalize(value) {
    return String(value == null ? '' : value).replace(/\s+/g, ' ').trim();
  }

  /**
   * Wires one search input with the shared behaviour used on every list page.
   * @param {Object} opts
   * @param {string|HTMLElement} opts.input       search input (id or element)
   * @param {string|HTMLElement} [opts.count]     element for "Найдено: N" / "Всего: N"
   * @param {string|HTMLElement} [opts.emptyAfter] element after which "Ничего не найдено" is inserted
   * @param {string|HTMLElement|Array} [opts.results] containers hidden while "Ничего не найдено" is shown
   * @param {number} [opts.delay=300]             debounce delay in ms
   * @param {Function} [opts.onSearch]            (query, meta) => void; meta = { immediate, source }
   * @param {Function} [opts.onInput]             (query) => void on every keystroke
   * @param {Function} [opts.onKeydown]           (event, query) => void; call preventDefault() to take over
   * @param {Function} [opts.onClear]             () => void before a clear triggers a new search
   */
  wkUI.createListSearch = function (opts) {
    opts = opts || {};
    var input = resolveEl(opts.input);
    if (!input) return null;

    var control = input.closest('.wk-search-control') || input.parentElement;
    var countEl = resolveEl(opts.count);
    var delay = typeof opts.delay === 'number' ? opts.delay : 300;
    var results = (opts.results ? [].concat(opts.results) : []).map(resolveEl).filter(Boolean);
    var emptyEl = null;
    var emptyQueryEl = null;
    var hiddenByHelper = [];
    var timer = null;

    // Inline clear button (inserted into the shared .wk-search-control wrapper).
    var clearBtn = control ? control.querySelector('.wk-search-clear') : null;
    if (!clearBtn && control) {
      clearBtn = document.createElement('button');
      clearBtn.type = 'button';
      clearBtn.className = 'wk-search-clear';
      clearBtn.setAttribute('aria-label', 'Очистить поиск');
      clearBtn.title = 'Очистить поиск';
      clearBtn.innerHTML = CLEAR_ICON;
      clearBtn.hidden = true;
      control.appendChild(clearBtn);
    }

    // Shared "Ничего не найдено" state, inserted right after the results container.
    var emptyAfter = resolveEl(opts.emptyAfter);
    if (emptyAfter) {
      emptyEl = document.createElement('div');
      emptyEl.className = 'wk-card empty-state wk-search-empty wk-hidden';
      emptyEl.setAttribute('role', 'status');
      emptyEl.innerHTML =
        '<div class="empty-state__icon" aria-hidden="true">' + EMPTY_ICON + '</div>' +
        '<h3 class="empty-state__title">Ничего не найдено</h3>' +
        '<p class="empty-state__text"></p>' +
        '<button type="button" class="wk-btn wk-btn-secondary wk-search-empty__reset">Сбросить поиск</button>';
      emptyQueryEl = emptyEl.querySelector('.wk-search-empty__text');
      emptyAfter.insertAdjacentElement('afterend', emptyEl);
      emptyEl.querySelector('.wk-search-empty__reset').addEventListener('click', function () {
        api.clear({ source: 'empty-reset' });
        api.focus();
      });
    }

    function syncClear() {
      if (clearBtn) clearBtn.hidden = input.value.length === 0;
    }

    function setCountText(text) {
      if (countEl) countEl.textContent = text || '';
    }

    function setEmptyVisible(visible, query) {
      var active = !!visible;
      if (emptyEl) {
        emptyEl.classList.toggle('wk-hidden', !active);
        if (active && emptyQueryEl) {
          emptyQueryEl.textContent = 'По запросу «' + normalize(query || input.value) + '» ничего не найдено. Измените запрос или сбросьте поиск.';
        }
      }
      results.forEach(function (el) {
        var idx = hiddenByHelper.indexOf(el);
        if (active) {
          if (idx === -1 && !el.classList.contains('wk-hidden')) {
            el.classList.add('wk-hidden');
            hiddenByHelper.push(el);
          }
        } else if (idx !== -1) {
          el.classList.remove('wk-hidden');
          hiddenByHelper.splice(idx, 1);
        }
      });
    }

    function run(immediate, source) {
      if (timer) { clearTimeout(timer); timer = null; }
      var query = normalize(input.value);
      if (typeof opts.onSearch === 'function') {
        opts.onSearch(query, { immediate: !!immediate, source: source || (immediate ? 'enter' : 'input') });
      }
    }

    input.addEventListener('input', function () {
      syncClear();
      var query = normalize(input.value);
      if (typeof opts.onInput === 'function') opts.onInput(query);
      if (timer) clearTimeout(timer);
      timer = setTimeout(function () { timer = null; run(false, 'input'); }, delay);
    });

    input.addEventListener('keydown', function (e) {
      if (e.isComposing) return;
      if (typeof opts.onKeydown === 'function') {
        opts.onKeydown(e, normalize(input.value));
        if (e.defaultPrevented) return;
      }
      if (e.key === 'Enter') {
        e.preventDefault();
        run(true, 'enter');
      } else if (e.key === 'Escape' && input.value) {
        e.preventDefault();
        api.clear({ source: 'escape' });
        api.focus();
      }
    });

    if (clearBtn) {
      clearBtn.addEventListener('click', function () {
        api.clear({ source: 'clear' });
        api.focus();
      });
    }

    var api = {
      input: input,
      clearButton: clearBtn,
      emptyElement: emptyEl,
      getQuery: function () { return normalize(input.value); },
      setQuery: function (value) {
        input.value = value == null ? '' : String(value);
        syncClear();
      },
      clear: function (options) {
        var o = options || {};
        if (timer) { clearTimeout(timer); timer = null; }
        input.value = '';
        syncClear();
        if (typeof opts.onInput === 'function') opts.onInput('');
        if (typeof opts.onClear === 'function') opts.onClear();
        if (o.trigger !== false) run(true, o.source || 'clear');
      },
      showResult: function (total, query) {
        var q = query === undefined ? normalize(input.value) : normalize(query);
        var n = Number(total) || 0;
        var isEmpty = !!q && n === 0;
        if (q) setCountText(isEmpty ? 'Ничего не найдено' : 'Найдено: ' + n);
        else setCountText(total === undefined || total === null ? '' : 'Всего: ' + n);
        setEmptyVisible(isEmpty, q);
      },
      setCount: setCountText,
      hideEmpty: function () { setEmptyVisible(false); },
      focus: function () { try { input.focus(); } catch (e) {} }
    };

    syncClear();
    return api;
  };
})(window, document);
