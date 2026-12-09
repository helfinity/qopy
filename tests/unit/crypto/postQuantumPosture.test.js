/*
 * Copyright (C) 2025 Qopy App
 * Dual-licensed: AGPL-3.0 / Commercial. See LICENSE-AGPL and LICENSE-COMMERCIAL.
 */

/**
 * Post-quantum posture guard for the client-side crypto (public/js/crypto/EncryptionService.js).
 *
 * Qopy's content encryption is purely symmetric. Against a quantum attacker the relevant
 * threat is Grover's algorithm, which halves the effective strength of symmetric keys and
 * secrets. These tests pin the parameters that keep Enhanced-mode clips at >= 128-bit
 * post-quantum strength, so a future change cannot silently weaken the public PQ claim
 * (see docs/POST-QUANTUM.md):
 *   - AES-GCM key length 256 bits      -> ~128-bit vs. Grover
 *   - URL secret 32 random bytes       -> ~128-bit vs. Grover
 *   - per-clip salt 32 bytes, IV 12 bytes, PBKDF2 600k iterations
 *   - no asymmetric primitive (RSA / ECDH / ECDSA) in the content path
 */

const fs = require('fs');
const path = require('path');
const vm = require('vm');
const { webcrypto } = require('crypto');

const SOURCE_PATH = path.join(__dirname, '../../../public/js/crypto/EncryptionService.js');
const SOURCE = fs.readFileSync(SOURCE_PATH, 'utf8');

function loadQopyCrypto() {
    const sandbox = {
        crypto: webcrypto,
        TextEncoder,
        TextDecoder,
        atob: (s) => Buffer.from(s, 'base64').toString('binary'),
        btoa: (s) => Buffer.from(s, 'binary').toString('base64'),
        Uint8Array,
        Array,
        Error
    };
    sandbox.globalThis = sandbox;
    vm.createContext(sandbox);
    vm.runInContext(SOURCE, sandbox, { filename: SOURCE_PATH });
    return sandbox.QopyCrypto;
}

function toBytes(encrypted) {
    if (encrypted instanceof Uint8Array || Array.isArray(encrypted)) return Uint8Array.from(encrypted);
    return Uint8Array.from(Buffer.from(encrypted, 'base64'));
}

describe('Post-quantum posture of client-side encryption', () => {
    let QopyCrypto;

    beforeAll(() => {
        QopyCrypto = loadQopyCrypto();
    });

    test('uses only symmetric primitives in the content path (no RSA/ECDH/ECDSA)', () => {
        expect(SOURCE).not.toMatch(/RSA-OAEP|RSA-PSS|RSASSA|ECDH|ECDSA|X25519|Ed25519|generateKeyPair/);
        expect(SOURCE).toMatch(/name: 'AES-GCM', length: 256/);
    });

    test('pins V3 parameters (salt 32 bytes, IV 12 bytes, 600k PBKDF2 iterations)', () => {
        expect(QopyCrypto.FORMAT_VERSION_V3).toBe(0x03);
        expect(QopyCrypto.SALT_LENGTH_V3).toBe(32);
        expect(QopyCrypto.IV_LENGTH).toBe(12);
        expect(QopyCrypto.ITERATIONS_V3).toBeGreaterThanOrEqual(600000);
        expect(QopyCrypto.V3_HEADER_LENGTH).toBe(45);
    });

    test('URL secret carries 256 bits of randomness (>= 128 bits against Grover)', async () => {
        const secret = await QopyCrypto.generateCompatibleSecret();
        expect(Buffer.from(secret, 'base64')).toHaveLength(32);
        const other = await QopyCrypto.generateCompatibleSecret();
        expect(other).not.toBe(secret);
    });

    test('derives a 256-bit AES-GCM key', async () => {
        const salt = webcrypto.getRandomValues(new Uint8Array(32));
        const secret = await QopyCrypto.generateCompatibleSecret();
        // Derived key is non-extractable by design; check its algorithm metadata instead.
        const key = await QopyCrypto.generateKeyV3(null, secret, salt);
        expect(key.algorithm.name).toBe('AES-GCM');
        expect(key.algorithm.length).toBe(256);
        expect(key.extractable).toBe(false);
    });

    test('V3 payload round-trips and has the expected layout', async () => {
        const secret = await QopyCrypto.generateCompatibleSecret();
        const encrypted = await QopyCrypto.encryptContent('quantum-safe hello', 'code123', secret);
        const bytes = toBytes(encrypted);
        expect(bytes[0]).toBe(0x03);
        // header + plaintext + 16-byte GCM tag
        expect(bytes.length).toBe(45 + 'quantum-safe hello'.length + 16);

        const decrypted = await QopyCrypto.decryptContent(encrypted, 'code123', secret);
        const text = typeof decrypted === 'string' ? decrypted : new TextDecoder().decode(decrypted);
        expect(text).toBe('quantum-safe hello');
    });
});
