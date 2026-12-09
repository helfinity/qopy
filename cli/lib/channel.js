/*
 * Copyright (C) 2025 Qopy App
 * qopy CLI - device channel client (login via device code, pairing, short-code transfer).
 */
'use strict';

const cc = require('./channel-crypto');
const { QopyError } = require('./share');

const CLIENT_ID = 'qopy-cli';

function createChannelClient({
  server,
  state,
  saveState,
  fetchImpl = globalThis.fetch,
  sleep = (ms) => new Promise((r) => setTimeout(r, ms))
}) {
  const base = server.replace(/\/+$/, '');

  function authHeaders({ device = true } = {}) {
    const h = { 'User-Agent': 'qopy-cli' };
    if (state.sessionToken) h.Authorization = `Bearer ${state.sessionToken}`;
    if (device && state.deviceId && state.deviceToken)
      h['X-Qopy-Device'] = `${state.deviceId}.${state.deviceToken}`;
    return h;
  }

  async function call(path, { method = 'GET', body, raw, device = true, headers = {} } = {}) {
    const init = { method, headers: { ...authHeaders({ device }), ...headers } };
    if (raw !== undefined) {
      init.headers['Content-Type'] = 'application/octet-stream';
      init.body = raw;
    } else if (body !== undefined) {
      init.headers['Content-Type'] = 'application/json';
      init.body = JSON.stringify(body);
    }
    const res = await fetchImpl(base + path, init);
    if (!res.ok) {
      let msg = `${res.status}`;
      let data = {};
      try {
        data = await res.json();
        msg = data.message || data.error_description || data.error || msg;
      } catch {
        /* ignore */
      }
      const err = new QopyError(msg, res.status);
      err.code = data.code || data.error;
      throw err;
    }
    return res;
  }

  const jsonCall = async (path, opts) => (await call(path, opts)).json();

  function requireLogin() {
    if (!state.sessionToken) throw new QopyError('Not logged in. Run: qopy login');
  }

  function requirePaired() {
    requireLogin();
    if (!state.channelKey || !state.deviceId)
      throw new QopyError('This device is not paired yet. Run: qopy pair');
  }

  /** Device-code login (RFC 8628 style, Better Auth deviceAuthorization plugin). */
  async function login({ onCode }) {
    const res = await fetchImpl(base + '/api/auth/device/code', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'User-Agent': 'qopy-cli' },
      body: JSON.stringify({ client_id: CLIENT_ID })
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok)
      throw new QopyError(
        data.error_description || data.message || 'Login is not available on this server',
        res.status
      );
    await onCode(data);

    let interval = (data.interval || 5) * 1000;
    const deadline = Date.now() + (data.expires_in || 1800) * 1000;
    while (Date.now() < deadline) {
      await sleep(interval);
      const t = await fetchImpl(base + '/api/auth/device/token', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'User-Agent': 'qopy-cli' },
        body: JSON.stringify({
          grant_type: 'urn:ietf:params:oauth:grant-type:device_code',
          device_code: data.device_code,
          client_id: CLIENT_ID
        })
      });
      const body = await t.json().catch(() => ({}));
      if (t.ok && body.access_token) {
        state.sessionToken = body.access_token;
        await saveState(state);
        return whoami();
      }
      if (body.error === 'authorization_pending') continue;
      if (body.error === 'slow_down') {
        interval += 5000;
        continue;
      }
      if (body.error === 'access_denied') throw new QopyError('Login was denied in the browser');
      if (body.error === 'expired_token') break;
      throw new QopyError(body.error_description || body.error || `Login failed (${t.status})`);
    }
    throw new QopyError('Login code expired, run qopy login again');
  }

  async function whoami() {
    requireLogin();
    const res = await call('/api/auth/get-session', { device: false });
    const data = await res.json().catch(() => null);
    if (!data || !data.user) throw new QopyError('Session expired. Run: qopy login', 401);
    return data.user;
  }

  async function status() {
    requireLogin();
    return jsonCall('/api/channel', { device: !!state.deviceId });
  }

  async function registerDevice(channelKey, name) {
    const keyId = await cc.keyId(channelKey);
    const res = await jsonCall('/api/channel/devices', {
      method: 'POST',
      body: { keyId, name, kind: 'cli' },
      device: false
    });
    state.channelKey = cc.keyToBase64Url(channelKey);
    state.deviceId = res.deviceId;
    state.deviceToken = res.deviceToken;
    state.deviceName = name;
    await saveState(state);
    return res;
  }

  /** Pair with an existing channel (pairing code), or create the channel if there is none. */
  async function pair({ code, name }) {
    requireLogin();
    const st = await status();
    if (!code) {
      if (st.enabled)
        throw new QopyError(
          'Your channel already exists. Get a pairing code on a paired device ("Gerät hinzufügen" or: qopy pair --show) and run: qopy pair <code>'
        );
      const key = cc.generateChannelKey();
      const res = await registerDevice(key, name);
      return { ...res, created: true };
    }
    // Accept the typed pairing code ("QP-XXXX-...") or a pairing link (".../devices#pair=...")
    const key = code.includes('#pair=')
      ? cc.keyFromBase64Url(code.slice(code.indexOf('#pair=') + 6))
      : await cc.decodePairingCode(code);
    return { ...(await registerDevice(key, name)), created: false };
  }

  async function pairingCode() {
    requirePaired();
    return cc.encodePairingCode(cc.keyFromBase64Url(state.channelKey));
  }

  async function send(data, meta, { expiration = '24hr', once = false } = {}) {
    requirePaired();
    const payload = await cc.encryptItem(cc.keyFromBase64Url(state.channelKey), data, meta);
    const q = new URLSearchParams({ expiration, once: once ? '1' : '0' });
    return jsonCall(`/api/channel/items?${q}`, { method: 'POST', raw: payload });
  }

  async function list() {
    requirePaired();
    return (await jsonCall('/api/channel/items')).items;
  }

  async function get(code) {
    requirePaired();
    let target = code;
    if (!target) {
      const items = await list();
      if (!items.length) throw new QopyError('Your channel is empty');
      target = items[0].code;
    }
    const res = await call(`/api/channel/items/${encodeURIComponent(target.toUpperCase())}`);
    const payload = new Uint8Array(await res.arrayBuffer());
    const { meta, data } = await cc.decryptItem(cc.keyFromBase64Url(state.channelKey), payload);
    return { code: target.toUpperCase(), meta, data };
  }

  async function remove(code) {
    requirePaired();
    await call(`/api/channel/items/${encodeURIComponent(code.toUpperCase())}`, {
      method: 'DELETE'
    });
  }

  async function devices() {
    requirePaired();
    return (await jsonCall('/api/channel/devices')).devices;
  }

  async function revoke(deviceId) {
    requirePaired();
    await call(`/api/channel/devices/${encodeURIComponent(deviceId)}`, { method: 'DELETE' });
  }

  async function logout() {
    if (state.sessionToken) {
      try {
        if (state.deviceId)
          await call(`/api/channel/devices/${encodeURIComponent(state.deviceId)}`, {
            method: 'DELETE'
          });
      } catch {
        /* best effort */
      }
      try {
        await call('/api/auth/sign-out', { method: 'POST', body: {}, device: false });
      } catch {
        /* best effort */
      }
    }
    for (const k of ['sessionToken', 'deviceId', 'deviceToken', 'channelKey', 'deviceName'])
      delete state[k];
    await saveState(state);
  }

  return {
    login,
    whoami,
    status,
    pair,
    pairingCode,
    send,
    list,
    get,
    remove,
    devices,
    revoke,
    logout
  };
}

module.exports = { createChannelClient, CLIENT_ID };
