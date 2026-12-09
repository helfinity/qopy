/*
 * Copyright (C) 2025 Qopy App
 * Device channel crypto (symmetric only: HKDF-SHA-256 + AES-256-GCM).
 *
 * Shared verbatim by the browser (public/js/crypto/ChannelCrypto.js) and the CLI
 * (cli/lib/channel-crypto.js); a test keeps both copies identical.
 *
 * - Channel key: 32 random bytes, created on the first device, never sent to the server.
 *   New devices get it by pairing (QR code / pairing code), out of band.
 * - Key id: HKDF(key, info "qopy-channel-key-id") -> 16 bytes hex. The server stores it
 *   so that only devices that actually hold the key can register (a stolen login alone
 *   cannot add a device or read the channel).
 * - Item: per-item random salt -> HKDF(key, salt, "qopy-channel-item-v1") -> AES-GCM key.
 *   Payload: [0x51 'Q'][0x01][salt:32][iv:12][ciphertext]
 *   Plaintext: [metaLen:uint32 LE][meta JSON][data]. Filename, type and size are encrypted.
 */
(function (global) {
  'use strict';

  const subtle = global.crypto.subtle;
  const MAGIC = 0x51;
  const VERSION = 0x01;
  const SALT_LEN = 32;
  const IV_LEN = 12;
  const HEADER_LEN = 2 + SALT_LEN + IV_LEN;
  const KEY_LEN = 32;
  // Crockford base32 (no I, L, O, U): easy to read aloud and type
  const B32 = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
  const enc = new TextEncoder();
  const dec = new TextDecoder();

  function randomBytes(n) {
    return global.crypto.getRandomValues(new Uint8Array(n));
  }

  function generateChannelKey() {
    return randomBytes(KEY_LEN);
  }

  function toHex(bytes) {
    return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
  }

  async function hkdf(keyBytes, salt, info, length) {
    const base = await subtle.importKey('raw', keyBytes, 'HKDF', false, ['deriveBits']);
    const bits = await subtle.deriveBits(
      { name: 'HKDF', hash: 'SHA-256', salt, info: enc.encode(info) },
      base,
      length * 8
    );
    return new Uint8Array(bits);
  }

  async function keyId(channelKey) {
    return toHex(await hkdf(channelKey, new Uint8Array(0), 'qopy-channel-key-id', 16));
  }

  async function itemKey(channelKey, salt) {
    const raw = await hkdf(channelKey, salt, 'qopy-channel-item-v1', 32);
    return subtle.importKey('raw', raw, { name: 'AES-GCM' }, false, ['encrypt', 'decrypt']);
  }

  /** Encrypt an item. meta: { kind: 'text'|'file', filename?, mimeType? }. */
  async function encryptItem(channelKey, data, meta) {
    const bytes = typeof data === 'string' ? enc.encode(data) : data;
    const metaBytes = enc.encode(JSON.stringify({ ...meta, size: bytes.length, ts: Date.now() }));
    const plain = new Uint8Array(4 + metaBytes.length + bytes.length);
    new DataView(plain.buffer).setUint32(0, metaBytes.length, true);
    plain.set(metaBytes, 4);
    plain.set(bytes, 4 + metaBytes.length);

    const salt = randomBytes(SALT_LEN);
    const iv = randomBytes(IV_LEN);
    const key = await itemKey(channelKey, salt);
    const ct = new Uint8Array(
      await subtle.encrypt(
        { name: 'AES-GCM', iv, additionalData: new Uint8Array([MAGIC, VERSION]) },
        key,
        plain
      )
    );
    const out = new Uint8Array(HEADER_LEN + ct.length);
    out[0] = MAGIC;
    out[1] = VERSION;
    out.set(salt, 2);
    out.set(iv, 2 + SALT_LEN);
    out.set(ct, HEADER_LEN);
    return out;
  }

  /** Decrypt an item. Returns { meta, data } (data: Uint8Array; meta.kind 'text' -> decode). */
  async function decryptItem(channelKey, payload) {
    const bytes = payload instanceof Uint8Array ? payload : new Uint8Array(payload);
    if (bytes.length < HEADER_LEN + 16 || bytes[0] !== MAGIC || bytes[1] !== VERSION) {
      throw new Error('Unsupported channel payload');
    }
    const salt = bytes.slice(2, 2 + SALT_LEN);
    const iv = bytes.slice(2 + SALT_LEN, HEADER_LEN);
    const key = await itemKey(channelKey, salt);
    let plain;
    try {
      plain = new Uint8Array(
        await subtle.decrypt(
          { name: 'AES-GCM', iv, additionalData: new Uint8Array([MAGIC, VERSION]) },
          key,
          bytes.slice(HEADER_LEN)
        )
      );
    } catch (e) {
      throw new Error('Decryption failed: this device has a different channel key (pair it again)');
    }
    const metaLen = new DataView(plain.buffer, plain.byteOffset, 4).getUint32(0, true);
    if (metaLen > plain.length - 4) throw new Error('Corrupt channel payload');
    const meta = JSON.parse(dec.decode(plain.slice(4, 4 + metaLen)));
    return { meta, data: plain.slice(4 + metaLen) };
  }

  // --- Pairing code: base32 of key + 2-char checksum, grouped in fours -------------------
  function base32Encode(bytes) {
    let bits = 0,
      value = 0,
      out = '';
    for (const b of bytes) {
      value = (value << 8) | b;
      bits += 8;
      while (bits >= 5) {
        out += B32[(value >>> (bits - 5)) & 31];
        bits -= 5;
      }
    }
    if (bits > 0) out += B32[(value << (5 - bits)) & 31];
    return out;
  }

  function base32Decode(str) {
    const clean = str
      .toUpperCase()
      .replace(/[^0-9A-Z]/g, '')
      .replace(/O/g, '0')
      .replace(/[IL]/g, '1');
    let bits = 0,
      value = 0;
    const out = [];
    for (const ch of clean) {
      const idx = B32.indexOf(ch);
      if (idx < 0) throw new Error('Invalid character in pairing code');
      value = (value << 5) | idx;
      bits += 5;
      if (bits >= 8) {
        out.push((value >>> (bits - 8)) & 255);
        bits -= 8;
      }
    }
    return new Uint8Array(out);
  }

  async function checksum(keyBytes) {
    const h = new Uint8Array(await subtle.digest('SHA-256', keyBytes));
    return B32[h[0] & 31] + B32[h[1] & 31];
  }

  /** 32-byte key -> "QP-XXXX-XXXX-...-CC" (52 key chars + 2 checksum chars). */
  async function encodePairingCode(channelKey) {
    const body = base32Encode(channelKey) + (await checksum(channelKey));
    return 'QP-' + body.match(/.{1,4}/g).join('-');
  }

  async function decodePairingCode(code) {
    const clean = String(code)
      .trim()
      .toUpperCase()
      .replace(/^QP-?/, '')
      .replace(/[^0-9A-Z]/g, '');
    if (clean.length !== 54) throw new Error('Pairing code has the wrong length');
    const key = base32Decode(clean.slice(0, 52)).slice(0, KEY_LEN);
    if (key.length !== KEY_LEN) throw new Error('Invalid pairing code');
    const expected = await checksum(key);
    const given = clean.slice(52).replace(/O/g, '0').replace(/[IL]/g, '1');
    if (given !== expected) throw new Error('Pairing code is mistyped (checksum mismatch)');
    return key;
  }

  function keyToBase64Url(key) {
    let s = '';
    for (const b of key) s += String.fromCharCode(b);
    return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  }

  function keyFromBase64Url(str) {
    const b64 = str.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((str.length + 3) % 4);
    const bin = atob(b64);
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    if (out.length !== KEY_LEN) throw new Error('Invalid channel key');
    return out;
  }

  const api = {
    generateChannelKey,
    keyId,
    encryptItem,
    decryptItem,
    encodePairingCode,
    decodePairingCode,
    keyToBase64Url,
    keyFromBase64Url,
    KEY_LEN
  };

  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else global.QopyChannelCrypto = api;
})(typeof window !== 'undefined' ? window : globalThis);
