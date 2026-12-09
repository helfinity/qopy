/*
 * Copyright (C) 2025 Qopy App
 * Account page: magic-link login (Better Auth) and Qopy Pro subscription (Mollie).
 */
(function () {
    'use strict';

    const $ = (id) => document.getElementById(id);
    const tr = (k, v) => window.QopyI18n.t(k, v);

    function note(el, text, kind) {
        el.textContent = text || '';
        el.classList.toggle('is-ok', kind === 'ok');
        el.classList.toggle('is-err', kind === 'err');
    }

    async function api(method, url, body) {
        const res = await fetch(url, {
            method,
            credentials: 'same-origin',
            headers: Object.assign({ 'X-Qopy-Lang': window.QopyI18n.lang() }, body ? { 'Content-Type': 'application/json' } : {}),
            body: body ? JSON.stringify(body) : undefined
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) {
            const err = new Error(window.QopyI18n.server(data.error || data.message) || tr('acc.js.error', { status: res.status }));
            err.status = res.status;
            throw err;
        }
        return data;
    }

    function nextPath() {
        const next = new URLSearchParams(location.search).get('next');
        return next && next.startsWith('/') && !next.startsWith('//') && !next.includes('\\') ? next : null;
    }

    function formatDate(ms) {
        return new Date(ms).toLocaleDateString(window.QopyI18n.locale(), { day: '2-digit', month: 'long', year: 'numeric' });
    }

    async function render() {
        const params = new URLSearchParams(location.search);
        let status;
        try {
            status = await api('GET', '/api/billing/status');
        } catch (e) {
            $('login-view').hidden = false;
            note($('login-note'), tr('acc.js.unavailable'), 'err');
            return;
        }

        if (!status.loggedIn) {
            $('login-view').hidden = false;
            if (params.get('error')) {
                note($('login-note'), tr('acc.js.link_invalid'), 'err');
            }
            return;
        }

        $('account-view').hidden = false;
        $('account-email').textContent = status.email;
        $('plan-badge').textContent = status.pro ? 'Pro' : 'Free';
        $('plan-badge').classList.toggle('is-pro', status.pro);
        $('pro-active').hidden = !status.pro;
        $('devices-pro-tag').hidden = status.pro;
        $('pro-offer').hidden = status.pro && status.renews;

        if (status.pro) {
            $('pro-until').textContent = status.renews
                ? tr('acc.js.renews', { date: formatDate(status.activeUntil) })
                : tr('acc.js.cancelled', { date: formatDate(status.activeUntil) });
            $('cancel-btn').hidden = !status.renews;
            if (!status.renews) $('checkout-btn').textContent = tr('acc.js.resume');
        }

        if (params.get('checkout') === 'done') {
            if (status.pro) note($('account-note'), tr('acc.js.thanks'), 'ok');
            else if (status.status === 'pending') note($('account-note'), tr('acc.js.pending'));
            else note($('account-note'), tr('acc.js.not_paid'), 'err');
            history.replaceState(null, '', '/account');
        }
    }

    $('login-form').addEventListener('submit', async (e) => {
        e.preventDefault();
        const email = $('login-email').value.trim();
        const btn = e.target.querySelector('button');
        if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
            note($('login-note'), tr('acc.js.bad_email'), 'err');
            return;
        }
        btn.disabled = true;
        try {
            await api('POST', '/api/auth/sign-in/magic-link', {
                email,
                // Return to the page that sent the user here (e.g. /device for CLI login), same-origin paths only
                callbackURL: nextPath() || '/account',
                errorCallbackURL: '/account?error=link'
            });
            note($('login-note'), tr('acc.js.sent', { email }), 'ok');
        } catch (err) {
            note($('login-note'), err.status === 429 ? tr('acc.js.too_many') : tr('acc.js.send_failed'), 'err');
        } finally {
            btn.disabled = false;
        }
    });

    $('checkout-btn').addEventListener('click', async (e) => {
        e.target.disabled = true;
        try {
            const { checkoutUrl } = await api('POST', '/api/billing/checkout', {});
            if (!checkoutUrl) throw new Error(tr('acc.js.no_checkout'));
            location.href = checkoutUrl;
        } catch (err) {
            note($('account-note'), err.status === 503 ? tr('acc.js.payments_off') : tr('acc.js.checkout_failed'), 'err');
            e.target.disabled = false;
        }
    });

    $('cancel-btn').addEventListener('click', async (e) => {
        if (!confirm(tr('acc.js.confirm_cancel'))) return;
        e.target.disabled = true;
        try {
            await api('POST', '/api/billing/cancel', {});
            location.reload();
        } catch (err) {
            note($('account-note'), tr('acc.js.cancel_failed'), 'err');
            e.target.disabled = false;
        }
    });

    $('cli-copy').addEventListener('click', async (e) => {
        const btn = e.currentTarget;
        try {
            await navigator.clipboard.writeText(btn.dataset.copy);
            btn.textContent = tr('acc.js.copied');
            btn.classList.add('is-done');
            setTimeout(() => {
                btn.textContent = tr('common.copy_short');
                btn.classList.remove('is-done');
            }, 1800);
        } catch (err) {
            window.getSelection().selectAllChildren($('cli-cmd'));
        }
    });

    $('logout-btn').addEventListener('click', async () => {
        try { await api('POST', '/api/auth/sign-out', {}); } catch (e) { /* ignore */ }
        location.href = '/';
    });

    // Status texts are built in JS: rebuild them when the language changes.
    // Notes are cleared because they were written in the old language.
    document.addEventListener('qopy:langchange', () => {
        note($('login-note'), '');
        note($('account-note'), '');
        if (!$('account-view').hidden) {
            render();
        }
    });

    render();
})();
