/*
 * Copyright (C) 2025 Qopy App
 * Qopy Pro on the main page: account link and longer expiration options.
 * Self-contained so it works with any page layout: it only touches #expiration-select,
 * #file-expiration and appends a small account link.
 */
(function () {
    'use strict';

    const PRO_OPTIONS = [['3d', 'exp.3d'], ['7d', 'exp.7d'], ['30d', 'exp.30d']];
    const tr = (k) => (window.QopyI18n ? window.QopyI18n.t(k) : k);
    let lastStatus = null;

    function addAccountLink(status) {
        if (document.getElementById('qopy-account-link')) return;
        const a = document.createElement('a');
        a.id = 'qopy-account-link';
        a.href = '/account';
        a.textContent = accountLabel(status);
        // Prefer a slot in the top nav bar; fall back to a floating pill.
        const cta = document.querySelector('.site-links .nav-cta');
        if (cta) {
            cta.parentNode.insertBefore(a, cta);
            return;
        }
        a.setAttribute('style', 'position:fixed;top:12px;right:12px;z-index:1000;padding:6px 12px;border-radius:999px;' +
            'background:#1f45d1;color:#fff;font:600 13px/1.4 system-ui,sans-serif;text-decoration:none;box-shadow:0 2px 8px rgba(0,0,0,.2)');
        document.body.appendChild(a);
    }

    function accountLabel(status) {
        return tr(status.loggedIn ? (status.pro ? 'pro.link.pro' : 'pro.link.account') : 'pro.link.signin');
    }

    function addProOptions() {
        ['expiration-select', 'file-expiration'].forEach((id) => {
            const select = document.getElementById(id);
            if (!select || select.querySelector('option[value="30d"]')) return;
            PRO_OPTIONS.forEach(([value, key]) => {
                const opt = document.createElement('option');
                opt.value = value;
                opt.setAttribute('data-i18n', key);
                opt.textContent = tr(key);
                select.appendChild(opt);
            });
        });
    }

    fetch('/api/billing/status', { credentials: 'same-origin' })
        .then((r) => (r.ok ? r.json() : { loggedIn: false, pro: false }))
        .catch(() => ({ loggedIn: false, pro: false }))
        .then((status) => {
            lastStatus = status;
            addAccountLink(status);
            if (status.pro) addProOptions();
        });

    // Language switch: the options carry data-i18n; only the account link needs a refresh
    document.addEventListener('qopy:langchange', () => {
        const a = document.getElementById('qopy-account-link');
        if (a && lastStatus) a.textContent = accountLabel(lastStatus);
    });
})();
