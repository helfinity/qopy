/*
 * Copyright (C) 2025 Qopy App
 * qopy CLI - client-side crypto, byte-compatible with the web client
 * (public/js/crypto/EncryptionService.js, public/script.js, public/file-upload.js).
 *
 * V3 payload: [version:1 (0x03)][salt:32][IV:12][AES-256-GCM ciphertext+tag]
 * Key: PBKDF2-SHA-256, 600,000 iterations, per-payload random salt.
 * Nothing in here ever leaves the machine except ciphertext and the
 * PBKDF2-SHA-512 hash of an optional access code.
 */
'use strict';

const { webcrypto } = require('node:crypto');
const subtle = webcrypto.subtle;

const ITERATIONS_V3 = 600000;
const FORMAT_VERSION_V3 = 0x03;
const SALT_LENGTH = 32;
const IV_LENGTH = 12;
const HEADER_LENGTH = 1 + SALT_LENGTH + IV_LENGTH; // 45
const MIN_PADDED_SIZE = 10 * 1024;
const ID_CHARS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789';
const DEFAULT_ACCESS_SALT = 'qopy-access-salt-v1';

const enc = new TextEncoder();

function randomBytes(n) {
  return webcrypto.getRandomValues(new Uint8Array(n));
}

/** 256-bit URL secret, base64 (same as the web client's enhanced secret). */
function generateUrlSecret() {
  return Buffer.from(randomBytes(32)).toString('base64');
}

/** 6-char Quick Share secret (A-Z0-9, rejection sampling like the web client). */
function generateQuickShareSecret(length = 6) {
  const reject = 256 - (256 % ID_CHARS.length);
  let out = '';
  while (out.length < length) {
    const b = randomBytes(1)[0];
    if (b < reject) out += ID_CHARS[b % ID_CHARS.length];
  }
  return out;
}

/** Combined secret: urlSecret[:password]. Mirrors QopyCrypto.generateKeyV3. */
function combineSecret(password, urlSecret) {
  if (password && urlSecret) return urlSecret + ':' + password;
  if (urlSecret) return urlSecret;
  if (password) return password;
  throw new Error('Either password or urlSecret must be provided');
}

async function deriveKeyV3(password, urlSecret, salt) {
  const material = await subtle.importKey(
    'raw',
    enc.encode(combineSecret(password, urlSecret)),
    'PBKDF2',
    false,
    ['deriveKey']
  );
  return subtle.deriveKey(
    { name: 'PBKDF2', salt, iterations: ITERATIONS_V3, hash: 'SHA-256' },
    material,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt']
  );
}

async function encryptV3(data, password, urlSecret) {
  const salt = randomBytes(SALT_LENGTH);
  const iv = randomBytes(IV_LENGTH);
  const key = await deriveKeyV3(password, urlSecret, salt);
  const ct = new Uint8Array(await subtle.encrypt({ name: 'AES-GCM', iv }, key, data));
  const out = new Uint8Array(HEADER_LENGTH + ct.length);
  out[0] = FORMAT_VERSION_V3;
  out.set(salt, 1);
  out.set(iv, 1 + SALT_LENGTH);
  out.set(ct, HEADER_LENGTH);
  return out;
}

async function decryptV3(payload, password, urlSecret) {
  const bytes = payload instanceof Uint8Array ? payload : new Uint8Array(payload);
  if (bytes[0] !== FORMAT_VERSION_V3 || bytes.length < HEADER_LENGTH + 16) {
    throw new Error('Unsupported or corrupt payload (expected qopy V3 format)');
  }
  const salt = bytes.slice(1, 1 + SALT_LENGTH);
  const iv = bytes.slice(1 + SALT_LENGTH, HEADER_LENGTH);
  const key = await deriveKeyV3(password, urlSecret, salt);
  try {
    return new Uint8Array(
      await subtle.decrypt({ name: 'AES-GCM', iv }, key, bytes.slice(HEADER_LENGTH))
    );
  } catch {
    throw new Error('Decryption failed: wrong secret or password');
  }
}

/** Pad small payloads to 10 KB: [data][random padding][originalSize:uint32 BE]. */
function addMinimalPadding(data) {
  if (data.length >= MIN_PADDED_SIZE) return data;
  const padLen = MIN_PADDED_SIZE - data.length;
  const out = new Uint8Array(data.length + padLen + 4);
  out.set(data, 0);
  out.set(randomBytes(padLen), data.length);
  new DataView(out.buffer).setUint32(data.length + padLen, data.length, false);
  return out;
}

/** Text-clip unpadding heuristic, identical to script.js handleTextFileDownload. */
function removeTextPadding(bytes) {
  if (bytes.length < 4) return bytes;
  const marker = new DataView(bytes.buffer, bytes.byteOffset + bytes.length - 4, 4).getUint32(
    0,
    false
  );
  if (marker > 0 && marker < bytes.length - 4) return bytes.slice(0, marker);
  return bytes;
}

/** Text clip: padded UTF-8, encrypted with urlSecret[:password]. */
async function encryptText(text, password, urlSecret) {
  return encryptV3(addMinimalPadding(enc.encode(text)), password, urlSecret);
}

async function decryptText(payload, password, urlSecret) {
  return new TextDecoder().decode(removeTextPadding(await decryptV3(payload, password, urlSecret)));
}

/**
 * File clip (file-upload.js format):
 *   inner = [metaLen:uint32 LE][V3(meta JSON, secret only)][padded file bytes]
 *   payload = V3(inner, secret only)
 * The optional access code is a server-side gate only for files (as on the web).
 */
async function encryptFile(fileBytes, { filename, mimeType }, urlSecret) {
  const meta = enc.encode(
    JSON.stringify({
      filename,
      size: fileBytes.length,
      mimeType: mimeType || 'application/octet-stream',
      timestamp: Date.now(),
      version: 'v3'
    })
  );
  const encMeta = await encryptV3(meta, null, urlSecret);
  const padded = addMinimalPadding(fileBytes);
  const inner = new Uint8Array(4 + encMeta.length + padded.length);
  new DataView(inner.buffer).setUint32(0, encMeta.length, true);
  inner.set(encMeta, 4);
  inner.set(padded, 4 + encMeta.length);
  return encryptV3(inner, null, urlSecret);
}

async function decryptFile(payload, urlSecret) {
  const inner = await decryptV3(payload, null, urlSecret);
  if (inner.length < 4) throw new Error('File payload too small');
  const metaLen = new DataView(inner.buffer, inner.byteOffset, 4).getUint32(0, true);
  if (metaLen <= 0 || metaLen > inner.length - 4) throw new Error('Invalid file metadata');
  const meta = JSON.parse(
    new TextDecoder().decode(await decryptV3(inner.slice(4, 4 + metaLen), null, urlSecret))
  );
  let data = inner.slice(4 + metaLen);
  if (meta.size && meta.size <= data.length) data = data.slice(0, meta.size);
  return { data, metadata: meta };
}

/** PBKDF2-SHA-512 hash of the access code, as sent to the server (128 hex chars). */
async function hashAccessCode(accessCode, salt = DEFAULT_ACCESS_SALT) {
  const material = await subtle.importKey('raw', enc.encode(accessCode), 'PBKDF2', false, [
    'deriveBits'
  ]);
  const bits = await subtle.deriveBits(
    { name: 'PBKDF2', salt: enc.encode(salt), iterations: ITERATIONS_V3, hash: 'SHA-512' },
    material,
    512
  );
  return Buffer.from(bits).toString('hex');
}

module.exports = {
  ITERATIONS_V3,
  FORMAT_VERSION_V3,
  HEADER_LENGTH,
  ID_CHARS,
  DEFAULT_ACCESS_SALT,
  randomBytes,
  generateUrlSecret,
  generateQuickShareSecret,
  deriveKeyV3,
  encryptV3,
  decryptV3,
  addMinimalPadding,
  removeTextPadding,
  encryptText,
  decryptText,
  encryptFile,
  decryptFile,
  hashAccessCode
};
