/*
 * Copyright (C) 2025 Qopy App
 * /devices: device channel in the browser (pair, send, receive by short code, manage devices).
 * The channel key and device token live in this browser's localStorage only.
 */
(function () {
  'use strict';
  const tr = (k, v) => window.QopyI18n.t(k, v);

  const $ = (id) => document.getElementById(id);
  const CC = window.QopyChannelCrypto;
  const STORE = 'qopy.channel.v1';
  // A scanned pairing key must survive the magic-link login, which usually opens in a new
  // tab (sessionStorage would be lost there). Kept briefly in localStorage only.
  const PENDING = 'qopy.pendingPair';
  const PENDING_TTL = 30 * 60 * 1000;
  let user = null;
  let device = null; // { userId, deviceId, deviceToken, key }
  let pollTimer = null;
  let received = null;

  function note(text, kind) {
    $('note').textContent = text || '';
    $('note').classList.toggle('is-ok', kind === 'ok');
    $('note').classList.toggle('is-err', kind === 'err');
  }

  function show(view) {
    for (const v of ['view-login', 'view-pro', 'view-setup', 'view-pair', 'view-channel'])
      $(v).hidden = v !== view;
  }

  // The stored device is read before the status call so that its X-Qopy-Device header is
  // sent with it; otherwise the server cannot recognise this device and it would look unpaired.
  function loadStoredDevice() {
    try {
      const d = JSON.parse(localStorage.getItem(STORE) || 'null');
      return d && d.userId && d.deviceId && d.deviceToken && d.key ? d : null;
    } catch {
      return null;
    }
  }

  function setPendingPair(key) {
    try {
      localStorage.setItem(PENDING, JSON.stringify({ key, at: Date.now() }));
    } catch {}
  }

  function takePendingPair() {
    try {
      const p = JSON.parse(localStorage.getItem(PENDING) || 'null');
      localStorage.removeItem(PENDING);
      sessionStorage.removeItem(PENDING);
      return p && typeof p.key === 'string' && Date.now() - p.at < PENDING_TTL ? p.key : null;
    } catch {
      return null;
    }
  }

  function saveDevice(d) {
    device = d;
    if (d) localStorage.setItem(STORE, JSON.stringify(d));
    else localStorage.removeItem(STORE);
  }

  async function api(method, url, { json, raw, binary } = {}) {
    const headers = {};
    if (device) headers['X-Qopy-Device'] = `${device.deviceId}.${device.deviceToken}`;
    let body;
    if (json !== undefined) {
      headers['Content-Type'] = 'application/json';
      body = JSON.stringify(json);
    }
    if (raw !== undefined) {
      headers['Content-Type'] = 'application/octet-stream';
      body = raw;
    }
    const res = await fetch(url, { method, credentials: 'same-origin', headers, body });
    if (!res.ok) {
      const data = await res.json().catch(() => ({}));
      const err = new Error(window.QopyI18n.server(data.error) || tr('acc.js.error', { status: res.status }));
      err.status = res.status;
      err.code = data.code;
      throw err;
    }
    return binary ? new Uint8Array(await res.arrayBuffer()) : res.json();
  }

  const fmtSize = (n) =>
    n < 1024
      ? `${n} B`
      : n < 1048576
        ? `${(n / 1024).toFixed(1)} KB`
        : `${(n / 1048576).toFixed(1)} MB`;
  function fmtLeft(ms) {
    const m = Math.max(0, Math.round((ms - Date.now()) / 60000));
    return m < 60
      ? tr('ch.js.min', { n: m })
      : m < 2880
        ? tr('ch.js.hrs', { n: Math.round(m / 60) })
        : tr('ch.js.days', { n: Math.round(m / 1440) });
  }

  function defaultName() {
    const ua = navigator.userAgent;
    const browser = /Firefox\//.test(ua)
      ? 'Firefox'
      : /Edg\//.test(ua)
        ? 'Edge'
        : /Chrome\//.test(ua)
          ? 'Chrome'
          : /Safari\//.test(ua)
            ? 'Safari'
            : 'Browser';
    const os = /iPhone|iPad/.test(ua)
      ? 'iOS'
      : /Android/.test(ua)
        ? 'Android'
        : /Mac OS X/.test(ua)
          ? 'Mac'
          : /Windows/.test(ua)
            ? 'Windows'
            : /Linux/.test(ua)
              ? 'Linux'
              : '';
    return os ? tr('ch.js.on', { browser, os }) : browser;
  }

  async function register(key, name) {
    const keyId = await CC.keyId(key);
    const res = await api('POST', '/api/channel/devices', {
      json: { keyId, name, kind: 'browser' }
    });
    saveDevice({
      userId: user.id,
      deviceId: res.deviceId,
      deviceToken: res.deviceToken,
      key: CC.keyToBase64Url(key),
      name: res.name
    });
  }

  // ---- Views -------------------------------------------------------------------------
  async function render() {
    const status = await fetch('/api/billing/status', { credentials: 'same-origin' })
      .then((r) => r.json())
      .catch(() => ({}));
    if (!status.loggedIn) {
      // Keep a pairing link's fragment across the login round trip
      if (location.hash.startsWith('#pair=')) {
        setPendingPair(location.hash.slice(6));
        history.replaceState(null, '', location.pathname);
      }
      return show('view-login');
    }
    device = loadStoredDevice();
    const ch = await api('GET', '/api/channel').catch(() => null);
    if (!ch) return note(tr('ch.js.unavailable'), 'err');
    user = { id: ch.userId, email: status.email };
    if (device && device.userId !== user.id) device = null; // other account on this browser
    if (!ch.pro) return show('view-pro');

    let pendingKey = takePendingPair();
    if (location.hash.startsWith('#pair=')) {
      pendingKey = location.hash.slice(6);
      history.replaceState(null, '', location.pathname);
    }

    if (device && !ch.device) saveDevice(null); // revoked or channel reset
    if (!ch.enabled) return show('view-setup');
    if (!device) {
      show('view-pair');
      $('pair-name').value = defaultName();
      if (pendingKey) {
        $('pair-code').value = '#pair=' + pendingKey;
        note(tr('ch.js.code_taken'), 'ok');
      }
      return;
    }
    show('view-channel');
    refresh();
    clearInterval(pollTimer);
    pollTimer = setInterval(() => {
      if (!document.hidden) refresh();
    }, 5000);
  }

  async function refresh() {
    await Promise.all([refreshInbox(), refreshDevices()]);
  }

  async function refreshInbox() {
    try {
      const { items } = await api('GET', '/api/channel/items');
      const ul = $('inbox');
      ul.textContent = '';
      if (!items.length) {
        const li = document.createElement('li');
        li.className = 'ch-meta';
        li.textContent = tr('ch.js.empty');
        ul.appendChild(li);
      }
      for (const it of items) {
        const li = document.createElement('li');
        const left = document.createElement('div');
        const code = document.createElement('code');
        code.textContent = it.code;
        const meta = document.createElement('div');
        meta.className = 'ch-meta';
        meta.textContent = tr('ch.js.item_meta', {
          size: fmtSize(it.size),
          from: it.fromThisDevice ? tr('ch.js.this_device') : it.fromDevice || tr('ch.js.deleted_device'),
          left: fmtLeft(it.expiresAt)
        }) + (it.once ? tr('ch.js.once') : '');
        left.append(code, meta);
        const actions = document.createElement('div');
        const open = document.createElement('button');
        open.className = 'acc-btn';
        open.textContent = tr('ch.recv.open');
        open.onclick = () => openItem(it.code);
        const del = document.createElement('button');
        del.className = 'acc-btn acc-btn-ghost';
        del.textContent = tr('ch.js.delete');
        del.onclick = async () => {
          await api('DELETE', `/api/channel/items/${it.code}`).catch(() => {});
          refreshInbox();
        };
        actions.append(open, ' ', del);
        li.append(left, actions);
        ul.appendChild(li);
      }
    } catch (e) {
      handleError(e);
    }
  }

  async function refreshDevices() {
    try {
      const { devices } = await api('GET', '/api/channel/devices');
      const ul = $('devices');
      ul.textContent = '';
      for (const d of devices) {
        const li = document.createElement('li');
        const left = document.createElement('div');
        left.textContent = d.name + (d.current ? tr('ch.js.current') : '');
        const meta = document.createElement('div');
        meta.className = 'ch-meta';
        meta.textContent = tr('ch.js.dev_meta', {
          kind: d.kind === 'cli' ? 'Terminal' : 'Browser',
          seen: d.lastSeenAt ? new Date(d.lastSeenAt).toLocaleString(window.QopyI18n.locale()) : '–'
        });
        left.appendChild(meta);
        const btn = document.createElement('button');
        btn.className = 'acc-btn acc-btn-ghost';
        btn.textContent = d.current ? tr('ch.js.unpair') : tr('ch.js.revoke');
        btn.onclick = async () => {
          if (
            !confirm(
              d.current
                ? tr('ch.js.confirm_unpair')
                : tr('ch.js.confirm_revoke', { name: d.name })
            )
          )
            return;
          await api('DELETE', `/api/channel/devices/${d.id}`);
          if (d.current) {
            saveDevice(null);
            render();
          } else refreshDevices();
        };
        li.append(left, btn);
        ul.appendChild(li);
      }
    } catch (e) {
      handleError(e);
    }
  }

  function handleError(e) {
    if (e.code === 'device_not_paired') {
      saveDevice(null);
      clearInterval(pollTimer);
      render();
      return;
    }
    if (e.code === 'pro_required') {
      clearInterval(pollTimer);
      show('view-pro');
      return;
    }
    note(e.message, 'err');
  }

  async function openItem(code) {
    note('');
    try {
      const payload = await api(
        'GET',
        `/api/channel/items/${encodeURIComponent(code.toUpperCase())}`,
        { binary: true }
      );
      const { meta, data } = await CC.decryptItem(CC.keyFromBase64Url(device.key), payload);
      if (meta.kind === 'text') {
        received = new TextDecoder().decode(data);
        $('received-text').textContent = received;
        $('received').hidden = false;
      } else {
        const url = URL.createObjectURL(
          new Blob([data], { type: meta.mimeType || 'application/octet-stream' })
        );
        const a = document.createElement('a');
        a.href = url;
        a.download = String(meta.filename || 'qopy-datei').replace(/[\\/]/g, '_');
        document.body.appendChild(a);
        a.click();
        a.remove();
        setTimeout(() => URL.revokeObjectURL(url), 10000);
        note(tr('ch.js.downloading', { name: meta.filename || tr('ch.js.file') }), 'ok');
      }
      refreshInbox();
    } catch (e) {
      if (e.status === 404) note(tr('ch.js.nothing'), 'err');
      else handleError(e);
    }
  }

  // ---- Actions -----------------------------------------------------------------------
  $('setup-btn').addEventListener('click', async (e) => {
    e.target.disabled = true;
    try {
      await register(CC.generateChannelKey(), defaultName());
      render();
    } catch (err) {
      note(err.message, 'err');
      e.target.disabled = false;
    }
  });

  $('pair-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    note('');
    try {
      const raw = $('pair-code').value.trim();
      const key = raw.includes('#pair=')
        ? CC.keyFromBase64Url(raw.slice(raw.indexOf('#pair=') + 6))
        : await CC.decodePairingCode(raw);
      await register(key, $('pair-name').value.trim() || defaultName());
      $('pair-code').value = '';
      note(tr('ch.js.paired'), 'ok');
      render();
    } catch (err) {
      const msg =
        err.code === 'key_mismatch'
          ? tr('ch.js.key_mismatch')
          : err.code === 'too_many_devices'
            ? tr('ch.js.too_many')
            : /wrong length|Invalid|checksum|channel key/i.test(err.message)
              ? tr('ch.js.bad_code')
              : err.message;
      note(msg, 'err');
      show('view-pair');
    }
  });

  $('reset-btn').addEventListener('click', async () => {
    if (
      !confirm(
        tr('ch.js.confirm_reset')
      )
    )
      return;
    await api('DELETE', '/api/channel').catch((e) => note(e.message, 'err'));
    saveDevice(null);
    render();
  });

  $('send-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const file = $('send-file').files[0];
    const text = $('send-text').value;
    if (!file && !text.trim()) return note(tr('ch.js.need_input'), 'err');
    $('send-btn').disabled = true;
    try {
      const key = CC.keyFromBase64Url(device.key);
      const payload = file
        ? await CC.encryptItem(key, new Uint8Array(await file.arrayBuffer()), {
            kind: 'file',
            filename: file.name,
            mimeType: file.type
          })
        : await CC.encryptItem(key, text, { kind: 'text' });
      const q = new URLSearchParams({
        expiration: $('send-expire').value,
        once: $('send-once').checked ? '1' : '0'
      });
      const res = await api('POST', `/api/channel/items?${q}`, { raw: payload });
      $('send-code').textContent = res.code;
      $('send-hint').textContent = tr('ch.js.send_hint', { code: res.code });
      $('send-result').hidden = false;
      $('send-text').value = '';
      $('send-file').value = '';
      note('');
      refreshInbox();
    } catch (err) {
      handleError(err);
    }
    $('send-btn').disabled = false;
  });

  $('get-form').addEventListener('submit', (e) => {
    e.preventDefault();
    const code = $('get-code').value.trim();
    if (code) openItem(code);
    $('get-code').value = '';
  });

  $('copy-btn').addEventListener('click', async () => {
    try {
      await navigator.clipboard.writeText(received || '');
      note(tr('ch.js.copied'), 'ok');
    } catch {
      note(tr('ch.js.copy_failed'), 'err');
    }
  });
  $('close-received').addEventListener('click', () => {
    $('received').hidden = true;
    received = null;
    $('received-text').textContent = '';
  });

  $('add-device-btn').addEventListener('click', async () => {
    const box = $('pairing');
    if (!box.hidden) {
      box.hidden = true;
      $('pair-qr').textContent = '';
      return;
    }
    const key = CC.keyFromBase64Url(device.key);
    $('pair-code-show').textContent = await CC.encodePairingCode(key);
    $('pair-qr').textContent = '';
    if (window.QRCode) {
      // The key is in the URL fragment, which browsers never send to the server
      new window.QRCode($('pair-qr'), {
        text: `${location.origin}/devices#pair=${CC.keyToBase64Url(key)}`,
        width: 200,
        height: 200,
        correctLevel: window.QRCode.CorrectLevel.M
      });
    }
    box.hidden = false;
  });

  // Lists are built in JS: rebuild them in the new language
  document.addEventListener('qopy:langchange', () => {
    if (!$('view-channel').hidden) refresh();
  });

  render();
})();
