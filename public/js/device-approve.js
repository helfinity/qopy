/*
 * Copyright (C) 2025 Qopy App
 * /device: approve a CLI login (Better Auth device authorization).
 */
(function () {
  'use strict';
  const tr = (k) => window.QopyI18n.t(k);
  const $ = (id) => document.getElementById(id);
  const params = new URLSearchParams(location.search);
  const clean = (v) =>
    String(v || '')
      .trim()
      .replace(/[\s-]/g, '')
      .toUpperCase();

  function note(text, kind) {
    $('note').textContent = text;
    $('note').classList.toggle('is-ok', kind === 'ok');
    $('note').classList.toggle('is-err', kind === 'err');
  }

  async function post(url, body) {
    const res = await fetch(url, {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body)
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      const e = new Error(data.error_description || data.message || data.error || res.status);
      e.status = res.status;
      e.code = data.error;
      throw e;
    }
    return data;
  }

  async function init() {
    $('user-code').value = clean(params.get('user_code'));
    const status = await fetch('/api/billing/status', { credentials: 'same-origin' })
      .then((r) => r.json())
      .catch(() => ({}));
    if (!status.loggedIn) {
      const back =
        '/device' +
        ($('user-code').value ? '?user_code=' + encodeURIComponent($('user-code').value) : '');
      location.href = '/account?next=' + encodeURIComponent(back);
    }
  }

  async function decide(approve) {
    const userCode = clean($('user-code').value);
    if (!userCode) return note(tr('dev.js.need_code'), 'err');
    $('approve-btn').disabled = $('deny-btn').disabled = true;
    try {
      const check = await fetch('/api/auth/device?user_code=' + encodeURIComponent(userCode), {
        credentials: 'same-origin'
      });
      if (!check.ok) throw Object.assign(new Error('invalid'), { code: 'invalid_request' });
      await post(approve ? '/api/auth/device/approve' : '/api/auth/device/deny', { userCode });
      note(
        approve ? tr('dev.js.done') : tr('dev.js.denied'),
        'ok'
      );
    } catch (e) {
      note(
        e.code === 'expired_token'
          ? tr('dev.js.expired')
          : tr('dev.js.invalid'),
        'err'
      );
      $('approve-btn').disabled = $('deny-btn').disabled = false;
    }
  }

  $('code-form').addEventListener('submit', (e) => {
    e.preventDefault();
    decide(true);
  });
  $('deny-btn').addEventListener('click', () => decide(false));
  init();
})();
