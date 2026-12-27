/* Wkeeper shared UI helpers — shell, modals, toasts, reveal, count-up, charts */
(function (window, document) {
  'use strict';

  var wkUI = window.wkUI = window.wkUI || {};

  var COLORS = {
    primary: '#1b5b96',
    accent: '#d18a1f',
    success: '#1f7a55',
    danger: '#c23b3b',
    warning: '#a96c12',
    navy: '#0c2238',
    chart: ['#1b5b96', '#d18a1f', '#2f8f83', '#c23b3b', '#5b6f9e', '#b37414', '#3f7f5f', '#7d8fa3']
  };
  wkUI.colors = COLORS;

  function prefersReducedMotion() {
    try {
      return window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    } catch (e) {
      return false;
    }
  }

  /* ---------------------------------------------------------------------- */
  /* Navigation drawer                                                      */
  /* ---------------------------------------------------------------------- */
  function initNav() {
    var toggles = document.querySelectorAll('[data-wk-nav-toggle]');
    if (!toggles.length) return;

    function setOpen(open, returnFocus) {
      document.body.classList.toggle('wk-nav-open', open);
      toggles.forEach(function (btn) {
        btn.setAttribute('aria-expanded', open ? 'true' : 'false');
        btn.setAttribute('aria-label', open ? 'Закрыть меню' : 'Открыть меню');
      });
      if (!open && returnFocus) {
        var first = toggles[0];
        if (first && first.focus) first.focus();
      }
    }

    toggles.forEach(function (btn) {
      btn.addEventListener('click', function () {
        setOpen(!document.body.classList.contains('wk-nav-open'));
      });
    });

    document.querySelectorAll('[data-wk-nav-close]').forEach(function (el) {
      el.addEventListener('click', function () { setOpen(false); });
    });

    var sidebar = document.querySelector('.wk-sidebar');
    if (sidebar) {
      sidebar.addEventListener('click', function (e) {
        if (e.target.closest && e.target.closest('a')) setOpen(false);
      });
    }

    document.addEventListener('keydown', function (e) {
      if (e.key === 'Escape' && document.body.classList.contains('wk-nav-open')) {
        setOpen(false, true);
      }
    });

    try {
      var mq = window.matchMedia('(min-width: 1025px)');
      var onChange = function (ev) { if (ev.matches) setOpen(false); };
      if (mq.addEventListener) mq.addEventListener('change', onChange);
      else if (mq.addListener) mq.addListener(onChange);
    } catch (e) {}
  }

  /* ---------------------------------------------------------------------- */
  /* Reveal on scroll                                                       */
  /* ---------------------------------------------------------------------- */
  function initReveal() {
    var root = document.documentElement;
    var els = document.querySelectorAll('[data-reveal]');
    if (!els.length || prefersReducedMotion() || !('IntersectionObserver' in window)) return;

    root.classList.add('has-reveal');
    var observer = new IntersectionObserver(function (entries, obs) {
      entries.forEach(function (entry) {
        if (entry.isIntersecting) {
          entry.target.classList.add('is-in');
          obs.unobserve(entry.target);
        }
      });
    }, { threshold: 0.06, rootMargin: '0px 0px -24px 0px' });

    els.forEach(function (el) { observer.observe(el); });
  }

  /* ---------------------------------------------------------------------- */
  /* Count-up                                                               */
  /* ---------------------------------------------------------------------- */
  function countUp(el, target, opts) {
    if (!el) return;
    var options = opts || {};
    var end = Number(target) || 0;
    var duration = options.duration != null ? options.duration : 650;

    if (prefersReducedMotion() || typeof window.requestAnimationFrame !== 'function' || duration <= 0) {
      el.textContent = String(target);
      return;
    }
    if (el.__wkCountRaf) {
      window.cancelAnimationFrame(el.__wkCountRaf);
      el.__wkCountRaf = null;
    }

    var from = Number(String(el.textContent).replace(/[^\d.-]/g, ''));
    if (!isFinite(from)) from = 0;
    var start = null;

    function step(now) {
      if (start === null) start = now;
      var p = Math.min(1, (now - start) / duration);
      var eased = 1 - Math.pow(1 - p, 3);
      var value = Math.round(from + (end - from) * eased);
      el.textContent = options.format ? options.format(value) : String(value);
      if (p < 1) {
        el.__wkCountRaf = window.requestAnimationFrame(step);
      } else {
        el.textContent = String(target);
        el.__wkCountRaf = null;
      }
    }
    el.__wkCountRaf = window.requestAnimationFrame(step);
  }
  wkUI.countUp = countUp;

  /* ---------------------------------------------------------------------- */
  /* Toasts                                                                 */
  /* ---------------------------------------------------------------------- */
  var TOAST_ICONS = {
    success: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="20 6 9 17 4 12"/></svg>',
    error: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" aria-hidden="true"><line x1="12" y1="6" x2="12" y2="13"/><line x1="12" y1="17.5" x2="12" y2="18"/></svg>',
    warning: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" aria-hidden="true"><line x1="12" y1="6" x2="12" y2="13"/><line x1="12" y1="17.5" x2="12" y2="18"/></svg>',
    info: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" aria-hidden="true"><line x1="12" y1="11" x2="12" y2="17"/><line x1="12" y1="7" x2="12" y2="7.5"/></svg>'
  };

  function getToastRegion() {
    var region = document.getElementById('notificationContainer');
    if (!region) {
      region = document.createElement('div');
      region.id = 'notificationContainer';
      document.body.appendChild(region);
    }
    region.classList.add('wk-toast-region');
    if (!region.hasAttribute('aria-live')) region.setAttribute('aria-live', 'polite');
    return region;
  }

  function toast(message, type, options) {
    var opts = options || {};
    var kind = type === 'error' || type === 'success' || type === 'warning' ? type : 'info';
    var region = getToastRegion();

    while (region.querySelectorAll('.wk-toast').length >= 4) {
      var oldest = region.querySelector('.wk-toast');
      if (oldest) oldest.remove(); else break;
    }

    var el = document.createElement('div');
    el.className = 'wk-toast wk-toast--' + kind;
    el.setAttribute('role', kind === 'error' ? 'alert' : 'status');

    var icon = document.createElement('span');
    icon.className = 'wk-toast__icon';
    icon.innerHTML = TOAST_ICONS[kind];
    var text = document.createElement('span');
    text.className = 'wk-toast__message';
    text.textContent = message == null ? '' : String(message);
    var close = document.createElement('button');
    close.type = 'button';
    close.className = 'wk-toast__close';
    close.setAttribute('aria-label', 'Закрыть уведомление');
    close.innerHTML = '&times;';

    el.appendChild(icon);
    el.appendChild(text);
    el.appendChild(close);
    region.appendChild(el);

    var timer = null;
    function dismiss() {
      if (el.__wkClosing) return;
      el.__wkClosing = true;
      if (timer) clearTimeout(timer);
      el.classList.remove('is-visible');
      el.classList.add('is-leaving');
      setTimeout(function () { if (el.parentNode) el.remove(); }, prefersReducedMotion() ? 0 : 220);
    }
    close.addEventListener('click', dismiss);

    if (typeof window.requestAnimationFrame === 'function') {
      window.requestAnimationFrame(function () { el.classList.add('is-visible'); });
    } else {
      el.classList.add('is-visible');
    }
    timer = setTimeout(dismiss, opts.duration || (kind === 'error' ? 6000 : 4500));
    return el;
  }
  wkUI.toast = toast;

  /* ---------------------------------------------------------------------- */
  /* Modals — focus trap, Esc, backdrop, focus return, ARIA                */
  /* ---------------------------------------------------------------------- */
  var modalEntries = [];
  var modalRootEl = null;
  var FOCUSABLE = 'a[href], button:not([disabled]), input:not([disabled]):not([type="hidden"]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

  function isVisible(el) {
    return !!(el && (el.offsetWidth || el.offsetHeight || el.getClientRects().length));
  }

  function getFocusable(root) {
    return Array.prototype.slice.call(root.querySelectorAll(FOCUSABLE)).filter(isVisible);
  }

  function focusModal(entry) {
    if (!entry || !entry.el || !entry.el.isConnected) return;
    var el = entry.el;
    var card = el.querySelector('.modal-card, .modal-content');
    var firstField = el.querySelector('input:not([type="hidden"]):not([disabled]), select:not([disabled]), textarea:not([disabled])');
    var focusables = getFocusable(el);
    var target = (firstField && isVisible(firstField)) ? firstField : (focusables[0] || card);
    if (!target) return;
    var run = function () {
      if (!el.isConnected) return;
      try { target.focus({ preventScroll: true }); } catch (e) { target.focus(); }
    };
    if (typeof window.requestAnimationFrame === 'function') window.requestAnimationFrame(run);
    else run();
  }

  function closeTopModal() {
    if (!modalEntries.length) return;
    var top = modalEntries[modalEntries.length - 1];
    var el = top.el;
    var cancel = el.querySelector('button[id^="cancel"], button[data-modal-close], .modal-close');
    if (cancel) {
      cancel.click();
      if (el.isConnected && modalRootEl && modalRootEl.contains(el)) el.remove();
    } else if (el.parentNode) {
      el.remove();
    }
  }
  wkUI.closeTopModal = closeTopModal;

  function syncModals() {
    if (!modalRootEl) return;
    var current = Array.prototype.slice.call(modalRootEl.children).filter(function (el) {
      return el.classList && el.classList.contains('modal');
    });
    document.body.classList.toggle('wk-modal-open', current.length > 0);
    var oldEntries = modalEntries.slice();
    var active = document.activeElement;
    var nextEntries = current.map(function (el) {
      var existing = null;
      for (var i = 0; i < oldEntries.length; i++) {
        if (oldEntries[i].el === el) { existing = oldEntries[i]; break; }
      }
      if (existing) return existing;
      var opener = (active && active !== document.body && !el.contains(active)) ? active : null;
      if (!opener) opener = active && active.closest ? active.closest('.wk-sidebar [data-wk-nav-toggle]') : null;
      var card = el.querySelector('.modal-card, .modal-content');
      if (!card && el.firstElementChild && el.firstElementChild.classList.contains('modal-card')) card = el.firstElementChild;
      el.setAttribute('role', 'dialog');
      el.setAttribute('aria-modal', 'true');
      el.setAttribute('tabindex', '-1');
      if (card) {
        card.setAttribute('role', 'document');
        if (!card.hasAttribute('tabindex')) card.setAttribute('tabindex', '-1');
        var heading = card.querySelector('h1, h2, h3');
        if (heading) {
          if (!heading.id) heading.id = 'wkModalTitle-' + Math.random().toString(36).slice(2, 8);
          el.setAttribute('aria-labelledby', heading.id);
        }
      }
      return { el: el, opener: opener };
    });

    modalEntries = nextEntries;
    var prevTop = oldEntries.length ? oldEntries[oldEntries.length - 1] : null;
    var newTop = nextEntries.length ? nextEntries[nextEntries.length - 1] : null;
    var added = nextEntries.filter(function (entry) { return oldEntries.indexOf(entry) === -1; });
    var removed = oldEntries.filter(function (entry) { return nextEntries.indexOf(entry) === -1; });

    if (added.length && newTop) {
      focusModal(newTop);
    } else if (removed.length) {
      var target = null;
      for (var i = removed.length - 1; i >= 0; i--) {
        var op = removed[i].opener;
        if (op && op.isConnected) { target = op; break; }
      }
      if (target) {
        try { target.focus({ preventScroll: true }); } catch (e2) { target.focus(); }
      } else if (newTop) {
        focusModal(newTop);
      }
    } else if (!newTop && prevTop) {
      var prevOpener = prevTop.opener;
      if (prevOpener && prevOpener.isConnected) {
        try { prevOpener.focus({ preventScroll: true }); } catch (e3) { prevOpener.focus(); }
      }
    }
  }

  function initModals() {
    modalRootEl = document.getElementById('modalRoot');
    if (!modalRootEl) return;

    new MutationObserver(syncModals).observe(modalRootEl, { childList: true });
    syncModals();

    function isBackdropTarget(target) {
      return !!(target && target.classList && target.classList.contains('modal'));
    }

    // Close on backdrop click only when the press started AND ended on the
    // backdrop itself. Dragging from inside a form and releasing outside must
    // never dismiss the dialog.
    var backdropPress = null;
    function onBackdropDown(e) {
      backdropPress = isBackdropTarget(e.target) ? e.target : null;
    }
    function onBackdropUp(e) {
      if (backdropPress && e.target !== backdropPress) backdropPress = null;
    }
    modalRootEl.addEventListener('pointerdown', onBackdropDown, true);
    modalRootEl.addEventListener('mousedown', onBackdropDown, true);
    modalRootEl.addEventListener('pointerup', onBackdropUp, true);
    modalRootEl.addEventListener('mouseup', onBackdropUp, true);
    modalRootEl.addEventListener('pointercancel', function () { backdropPress = null; }, true);

    modalRootEl.addEventListener('click', function (e) {
      var target = e.target;
      var startedOnBackdrop = !!target && backdropPress === target;
      backdropPress = null;
      if (!isBackdropTarget(target) || !startedOnBackdrop) return;
      if (!modalEntries.length) return;
      var top = modalEntries[modalEntries.length - 1];
      if (top.el === target) closeTopModal();
    });

    document.addEventListener('keydown', function (e) {
      if (!modalEntries.length) return;
      var top = modalEntries[modalEntries.length - 1];
      var topEl = top.el;

      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        closeTopModal();
        return;
      }
      if (e.key !== 'Tab') return;

      var focusables = getFocusable(topEl);
      var card = topEl.querySelector('.modal-card, .modal-content') || topEl;
      if (!focusables.length) {
        e.preventDefault();
        try { card.focus(); } catch (err) {}
        return;
      }
      var first = focusables[0];
      var last = focusables[focusables.length - 1];
      var activeEl = document.activeElement;
      if (!topEl.contains(activeEl)) {
        e.preventDefault();
        first.focus();
      } else if (e.shiftKey && (activeEl === first || activeEl === card)) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && activeEl === last) {
        e.preventDefault();
        first.focus();
      }
    }, true);
  }

  /* ---------------------------------------------------------------------- */
  /* Chart.js theme                                                         */
  /* ---------------------------------------------------------------------- */
  function initChartTheme() {
    if (!window.Chart) return;
    var Chart = window.Chart;
    var d = Chart.defaults;
    if (d.font) {
      d.font.family = "'Noto Sans', 'Segoe UI', system-ui, sans-serif";
      d.font.size = 12;
    }
    d.color = '#5f7388';
    d.borderColor = 'rgba(18, 42, 66, 0.08)';
    if (d.animation) {
      d.animation.duration = prefersReducedMotion() ? 0 : 700;
      d.animation.easing = 'easeOutQuart';
    }
    d.maintainAspectRatio = false;

    if (d.plugins) {
      if (d.plugins.legend && d.plugins.legend.labels) {
        d.plugins.legend.labels.usePointStyle = true;
        d.plugins.legend.labels.pointStyle = 'circle';
        d.plugins.legend.labels.boxWidth = 8;
        d.plugins.legend.labels.boxHeight = 8;
        d.plugins.legend.labels.padding = 16;
        d.plugins.legend.labels.color = '#41566c';
      }
      if (d.plugins.tooltip) {
        d.plugins.tooltip.backgroundColor = 'rgba(12, 34, 56, 0.94)';
        d.plugins.tooltip.titleColor = '#ffffff';
        d.plugins.tooltip.bodyColor = '#d8e4ef';
        d.plugins.tooltip.padding = 10;
        d.plugins.tooltip.cornerRadius = 8;
        d.plugins.tooltip.boxPadding = 4;
      }
    }
  }

  function init() {
    initNav();
    initReveal();
    initModals();
    initChartTheme();
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})(window, document);
