/*
 * qopy CLI crypto: round trips, compatibility with the web client, channel crypto.
 */
const fs = require('fs');
const path = require('path');
const cli = require('../../../cli/lib/crypto');
const cc = require('../../../cli/lib/channel-crypto');
const { parseShareRef } = require('../../../cli/lib/share');

// Load the browser implementation (attaches QopyCrypto to globalThis)
require('../../../public/js/crypto/EncryptionService.js');
const web = globalThis.QopyCrypto;

describe('CLI crypto (V3, web compatible)', () => {
  test('text round trip with and without password', async () => {
    const secret = cli.generateUrlSecret();
    expect(Buffer.from(secret, 'base64')).toHaveLength(32);
    expect(await cli.decryptText(await cli.encryptText('hallo', null, secret), null, secret)).toBe(
      'hallo'
    );
    const withPw = await cli.encryptText('geheim', 'pw', secret);
    expect(await cli.decryptText(withPw, 'pw', secret)).toBe('geheim');
    await expect(cli.decryptText(withPw, 'wrong', secret)).rejects.toThrow('Decryption failed');
  });

  test('small payloads are padded to 10 KB', async () => {
    const payload = await cli.encryptText('x', null, 's');
    expect(payload.length).toBe(1 + 32 + 12 + 10 * 1024 + 4 + 16);
    expect(payload[0]).toBe(0x03);
  });

  test('web client decrypts CLI text payloads', async () => {
    const secret = cli.generateUrlSecret();
    const payload = await cli.encryptText('from the terminal', 'pw', secret);
    const decrypted = await web.decryptContent(payload, 'pw', secret);
    // The web text path strips the padding via the trailing size marker, like removeTextPadding
    expect(
      new TextDecoder().decode(cli.removeTextPadding(new TextEncoder().encode(decrypted)))
    ).toBe('from the terminal');
  });

  test('CLI decrypts web payloads', async () => {
    const secret = await web.generateCompatibleSecret();
    const payload = await web.encryptContent(
      new TextEncoder().encode('from the browser'),
      null,
      secret
    );
    expect(new TextDecoder().decode(await cli.decryptV3(payload, null, secret))).toBe(
      'from the browser'
    );
  });

  test('file payload carries encrypted metadata', async () => {
    const secret = cli.generateQuickShareSecret();
    expect(secret).toMatch(/^[A-Z0-9]{6}$/);
    const bytes = new Uint8Array([1, 2, 3, 4, 5]);
    const payload = await cli.encryptFile(
      bytes,
      { filename: 'a.bin', mimeType: 'application/x-test' },
      secret
    );
    const { data, metadata } = await cli.decryptFile(payload, secret);
    expect(Array.from(data)).toEqual([1, 2, 3, 4, 5]);
    expect(metadata).toMatchObject({
      filename: 'a.bin',
      size: 5,
      mimeType: 'application/x-test',
      version: 'v3'
    });
  });

  test('access code hash is PBKDF2-SHA-512 hex', async () => {
    const h = await cli.hashAccessCode('pw', 'salt');
    expect(h).toMatch(/^[a-f0-9]{128}$/);
    expect(await cli.hashAccessCode('pw', 'salt')).toBe(h);
  });

  test('parseShareRef handles links and ids', () => {
    expect(parseShareRef('https://qopy.app/clip/ABCDEFGH12#c2VjcmV0')).toEqual({
      clipId: 'ABCDEFGH12',
      secret: 'c2VjcmV0'
    });
    expect(parseShareRef('http://localhost:3000/file/abc123#XYZ')).toEqual({
      clipId: 'ABC123',
      secret: 'XYZ'
    });
    expect(parseShareRef('ABC123')).toEqual({ clipId: 'ABC123', secret: null });
    expect(() => parseShareRef('nope')).toThrow();
  });
});

describe('Device channel crypto', () => {
  test('browser and CLI copies are identical', () => {
    const a = fs.readFileSync(path.join(__dirname, '../../../cli/lib/channel-crypto.js'), 'utf8');
    const b = fs.readFileSync(
      path.join(__dirname, '../../../public/js/crypto/ChannelCrypto.js'),
      'utf8'
    );
    expect(a).toBe(b);
  });

  test('item round trip; other keys cannot decrypt', async () => {
    const key = cc.generateChannelKey();
    const payload = await cc.encryptItem(key, 'secret', { kind: 'text' });
    expect(payload[0]).toBe(0x51);
    const { meta, data } = await cc.decryptItem(key, payload);
    expect(meta).toMatchObject({ kind: 'text', size: 6 });
    expect(new TextDecoder().decode(data)).toBe('secret');
    await expect(cc.decryptItem(cc.generateChannelKey(), payload)).rejects.toThrow(
      'different channel key'
    );
  });

  test('tampered payloads are rejected', async () => {
    const key = cc.generateChannelKey();
    const payload = await cc.encryptItem(key, new Uint8Array([9, 9]), {
      kind: 'file',
      filename: 'x'
    });
    payload[payload.length - 1] ^= 1;
    await expect(cc.decryptItem(key, payload)).rejects.toThrow();
  });

  test('pairing code round trip, typo tolerant and checksummed', async () => {
    const key = cc.generateChannelKey();
    const code = await cc.encodePairingCode(key);
    expect(code).toMatch(/^QP-([0-9A-Z]{4}-){13}[0-9A-Z]{2}$/);
    const loose = code.toLowerCase().replace(/-/g, ' ');
    expect(Buffer.from(await cc.decodePairingCode(loose)).equals(Buffer.from(key))).toBe(true);
    // Change one key character -> checksum mismatch (or, rarely, a different key)
    const chars = code.split('');
    chars[5] = chars[5] === 'A' ? 'B' : 'A';
    const broken = chars.join('');
    let decoded = null;
    try {
      decoded = await cc.decodePairingCode(broken);
    } catch (e) {
      expect(e.message).toMatch(/checksum|wrong length/);
    }
    if (decoded) expect(Buffer.from(decoded).equals(Buffer.from(key))).toBe(false);
  });

  test('key id is stable, 128-bit hex and differs per key', async () => {
    const key = cc.generateChannelKey();
    const id = await cc.keyId(key);
    expect(id).toMatch(/^[a-f0-9]{32}$/);
    expect(await cc.keyId(key)).toBe(id);
    expect(await cc.keyId(cc.generateChannelKey())).not.toBe(id);
    expect(Buffer.from(cc.keyFromBase64Url(cc.keyToBase64Url(key))).equals(Buffer.from(key))).toBe(
      true
    );
  });
});
