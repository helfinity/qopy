/*
 * Copyright (C) 2025 Qopy App
 * qopy CLI - anonymous share/retrieve against the public qopy API.
 * Uses the same 3-step upload flow and payload formats as the web client,
 * so links created here open in the browser and vice versa.
 */
'use strict';

const crypto = require('./crypto');

const CHUNK_SIZE = 5 * 1024 * 1024;
const MAX_FILE_SIZE = 100 * 1024 * 1024;
const EXPIRATIONS = ['5min', '15min', '30min', '1hr', '6hr', '24hr', '3d', '7d', '30d']; // 3d/7d/30d: Qopy Pro

class QopyError extends Error {
  constructor(message, status) {
    super(message);
    this.status = status;
  }
}

function createClient({
  server = 'https://qopy.app',
  fetchImpl = globalThis.fetch,
  headers = {}
} = {}) {
  const base = server.replace(/\/+$/, '');

  async function request(path, init = {}) {
    const res = await fetchImpl(base + path, {
      ...init,
      headers: { 'User-Agent': 'qopy-cli', ...headers, ...(init.headers || {}) }
    });
    if (!res.ok) {
      let msg = `${res.status} ${res.statusText || ''}`.trim();
      try {
        const body = await res.json();
        msg = body.message || body.error || msg;
      } catch {
        /* not JSON */
      }
      throw new QopyError(msg, res.status);
    }
    return res;
  }

  async function json(path, body, method = 'POST') {
    const res = await request(path, {
      method,
      headers: body !== undefined ? { 'Content-Type': 'application/json' } : {},
      body: body !== undefined ? JSON.stringify(body) : undefined
    });
    return res.json();
  }

  let accessSalt;
  async function getAccessSalt() {
    if (accessSalt) return accessSalt;
    try {
      const cfg = await json('/api/config', undefined, 'GET');
      accessSalt = cfg.pbkdf2Salt || crypto.DEFAULT_ACCESS_SALT;
    } catch {
      accessSalt = crypto.DEFAULT_ACCESS_SALT;
    }
    return accessSalt;
  }

  async function uploadPayload(
    payload,
    { isText, expiration, oneTime, quickShare, password, onProgress }
  ) {
    const totalChunks = Math.max(1, Math.ceil(payload.length / CHUNK_SIZE));
    const filename = Buffer.from(crypto.randomBytes(16)).toString('hex'); // anonymous name
    const session = await json('/api/upload/initiate', {
      filename,
      totalChunks,
      expiration,
      oneTime: !!oneTime,
      hasPassword: !!password,
      quickShare: !!quickShare,
      contentType: isText ? 'text' : 'file',
      isTextContent: !!isText
    });

    for (let i = 0; i < totalChunks; i++) {
      const chunk = payload.subarray(
        i * CHUNK_SIZE,
        Math.min((i + 1) * CHUNK_SIZE, payload.length)
      );
      const form = new FormData();
      form.append('chunk', new Blob([chunk]), 'chunk');
      form.append('chunkNumber', String(i));
      await request(`/api/upload/chunk/${session.uploadId}/${i}`, { method: 'POST', body: form });
      if (onProgress) onProgress(i + 1, totalChunks);
    }

    const complete = { contentType: isText ? 'text' : 'file' };
    if (isText) complete.isTextUpload = true;
    if (!quickShare) {
      complete.requiresAccessCode = !!password;
      if (password)
        complete.accessCodeHash = await crypto.hashAccessCode(password, await getAccessSalt());
    }
    return json(`/api/upload/complete/${session.uploadId}`, complete);
  }

  function validateOptions({ expiration = '24hr', quickShare, password }) {
    if (!EXPIRATIONS.includes(expiration)) {
      throw new QopyError(
        `Invalid expiration "${expiration}". Use one of: ${EXPIRATIONS.join(', ')}`
      );
    }
    if (quickShare && password)
      throw new QopyError('Quick Share cannot be combined with a password');
    if (password && password.length > 128)
      throw new QopyError('Password too long (max 128 characters)');
  }

  /** Share text. Returns { url, clipId, secret, expiresAt, quickShare }. */
  async function sendText(text, opts = {}) {
    validateOptions(opts);
    if (!text || !text.trim()) throw new QopyError('Nothing to send (empty text)');
    const quickShare = !!opts.quickShare;
    const expiration = quickShare ? '5min' : opts.expiration || '24hr';
    const secret = quickShare ? crypto.generateQuickShareSecret() : crypto.generateUrlSecret();
    const payload = await crypto.encryptText(text, quickShare ? null : opts.password, secret);
    if (payload.length > CHUNK_SIZE)
      throw new QopyError('Text too large, send it as a file instead');
    const res = await uploadPayload(payload, { ...opts, quickShare, expiration, isText: true });
    return { ...res, secret, url: `${res.url}#${secret}` };
  }

  /** Share a file (bytes + name). Returns { url, clipId, secret, expiresAt, quickShare }. */
  async function sendFile(bytes, { filename, mimeType, ...opts } = {}) {
    validateOptions(opts);
    if (!bytes || bytes.length === 0) throw new QopyError('File is empty');
    if (bytes.length > MAX_FILE_SIZE - 64 * 1024)
      throw new QopyError('File too large (max ~100 MB)');
    const quickShare = !!opts.quickShare;
    const expiration = quickShare ? '5min' : opts.expiration || '24hr';
    const secret = quickShare ? crypto.generateQuickShareSecret() : crypto.generateUrlSecret();
    const payload = await crypto.encryptFile(bytes, { filename, mimeType }, secret);
    const res = await uploadPayload(payload, { ...opts, quickShare, expiration, isText: false });
    return { ...res, secret, url: `${res.url}#${secret}` };
  }

  /**
   * Retrieve a share. ref = full link, "CLIPID#secret", or { clipId, secret }.
   * Returns { type: 'text', text } or { type: 'file', data, metadata }.
   */
  async function get(ref, { password, secret: explicitSecret } = {}) {
    const { clipId, secret: parsedSecret } = typeof ref === 'string' ? parseShareRef(ref) : ref;
    const secret = explicitSecret || parsedSecret;
    if (!secret)
      throw new QopyError('Missing secret: use the full link including the part after "#"');

    const info = await json(`/api/clip/${clipId}/info`, undefined, 'GET');
    const body = {};
    if (clipId.length === 10 && password)
      body.accessCode = await crypto.hashAccessCode(password, await getAccessSalt());
    if (info.hasPassword && !password) {
      throw new QopyError('This share is protected with a password (use --password)', 401);
    }
    const res = await request(`/api/file/${clipId}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body)
    });
    const payload = new Uint8Array(await res.arrayBuffer());

    if (info.contentType === 'file') {
      const { data, metadata } = await crypto.decryptFile(payload, secret);
      return { type: 'file', data, metadata, info };
    }
    const text = await crypto.decryptText(payload, clipId.length === 10 ? password : null, secret);
    return { type: 'text', text, info };
  }

  return { sendText, sendFile, get, request, json, getAccessSalt, server: base };
}

/** Parse "https://host/clip/ID#secret", "/file/ID#secret", "ID#secret" or "ID". */
function parseShareRef(ref) {
  const trimmed = String(ref).trim();
  const hashIdx = trimmed.indexOf('#');
  const before = hashIdx >= 0 ? trimmed.slice(0, hashIdx) : trimmed;
  const secret = hashIdx >= 0 ? decodeURIComponent(trimmed.slice(hashIdx + 1)) : null;
  const m = before.match(/([A-Za-z0-9]{10}|[A-Za-z0-9]{6})\/?$/);
  if (!m) throw new QopyError(`Not a qopy link or clip id: ${ref}`);
  const clipId = m[1].toUpperCase();
  return { clipId, secret: secret || null };
}

module.exports = { createClient, parseShareRef, QopyError, EXPIRATIONS, CHUNK_SIZE, MAX_FILE_SIZE };
