/* Route guard: admin-only pages redirect workers back to the dashboard.
   Runs in <head> after auth.js, before the page scripts. */
(function () {
  'use strict';

  var page = (window.location.pathname.split('/').pop() || '').toLowerCase();
  var PROTECTED = {
    'transactions.html': true,
    'reports.html': true,
    'workers.html': true,
    'suppliers.html': true,
    'destinations.html': true,
    'tools.html': true,
    'ui-kit.html': true
  };
  if (!PROTECTED[page]) return;

  var root = document.documentElement;
  root.classList.add('wk-auth-pending');

  var settled = false;
  function reveal() {
    root.classList.remove('wk-auth-pending');
  }
  function settle(role) {
    if (settled) return;
    settled = true;
    if (role && role !== 'admin') {
      try { sessionStorage.setItem('wk_access_denied', '1'); } catch (e) {}
      window.location.replace('index.html');
      return;
    }
    reveal();
  }

  // No token: leave the page as-is; its own authFetch calls will redirect to login.
  if (typeof window.getToken !== 'function' || !window.getToken()) {
    settled = true;
    reveal();
    return;
  }

  var timeout = window.setTimeout(function () {
    if (!settled) {
      settled = true;
      reveal();
    }
  }, 4000);

  Promise.resolve(window.getCurrentUser ? window.getCurrentUser(true) : null).then(function (user) {
    window.clearTimeout(timeout);
    settle(user && user.role);
  }).catch(function () {
    window.clearTimeout(timeout);
    // Invalid/expired token: authFetch clears it and redirects to login.
    var tokenStillPresent = false;
    try { tokenStillPresent = !!(window.getToken && window.getToken()); } catch (e) {}
    if (tokenStillPresent || settled) {
      settle(null);
    } else {
      settled = true;
    }
  });
})();
