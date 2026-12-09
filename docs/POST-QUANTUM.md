# Post-Quantum Security in Qopy

_Last reviewed: 2026-12-09_

This document states what Qopy's "post-quantum" claim means, what it is based on, and where its limits are. Marketing copy should stay inside what is written here.

## TL;DR

Qopy encrypts content **in the browser with AES-256-GCM**, using a key derived from a **256-bit random secret that never leaves the URL fragment**. There is **no public-key cryptography** (RSA, ECDH, ECDSA) in the encryption path, so the attacks that a large quantum computer enables (Shor's algorithm) have nothing to break. The only known quantum speed-up against this design is Grover's algorithm, which reduces AES-256 and a 256-bit secret to about **128-bit strength**. NIST and BSI consider that sufficient for the long term.

The one asymmetric step in the whole flow is **TLS** between the browser and our edge, which protects metadata and the encrypted blob in transit. For that hop Qopy relies on the hybrid key exchange **X25519MLKEM768** (classical X25519 + NIST ML-KEM-768, FIPS 203), which current Chrome, Edge, Firefox and Safari negotiate by default and which Railway's edge network supports.

## Threat model: why symmetric-only matters

| Attack | Affects | Qopy |
|---|---|---|
| **Shor** (breaks RSA, ECDH, ECDSA, DH) | key exchange and signatures | No asymmetric crypto in the content path. Nothing to break. |
| **Grover** (quadratic speed-up for brute force) | symmetric keys, hashes, secrets | AES-256 key and 256-bit URL secret keep ~128-bit strength. |
| **"Harvest now, decrypt later"** | recorded TLS traffic and stored ciphertext | Ciphertext is protected by AES-256 regardless of TLS. TLS uses hybrid ML-KEM where the client supports it. Clips are also deleted after expiry. |

## Primitive inventory

| Purpose | Primitive | Where | PQ status |
|---|---|---|---|
| Content encryption | AES-256-GCM, 96-bit random IV | browser (`public/js/crypto/EncryptionService.js`) | ~128-bit vs. Grover: quantum-resistant |
| Key derivation | PBKDF2-HMAC-SHA-256, 600k iterations, 256-bit random salt per clip | browser | hash-based: quantum-resistant |
| URL secret (Enhanced mode) | 32 bytes from `crypto.getRandomValues` | browser, URL fragment only | 256-bit entropy, ~128-bit vs. Grover |
| Access-code check | PBKDF2-HMAC-SHA-512, 600k iterations | browser → server compares hash | hash-based: quantum-resistant |
| Transport (browser ↔ edge) | TLS 1.3, hybrid X25519MLKEM768 key exchange | Railway edge | hybrid PQ key exchange |
| Transport (server → Postgres/Redis/Stripe) | TLS via Node.js 24 / OpenSSL 3.5 | server | OpenSSL 3.5 offers X25519MLKEM768 by default when the peer supports it |
| TLS certificate | classical (RSA/ECDSA) | edge | **not PQ**. Only relevant for live man-in-the-middle by an attacker who already owns a quantum computer; it does not expose recorded traffic. No browser-trusted PQ certificates exist yet. |

The parameters in the first four rows are pinned by `tests/unit/crypto/postQuantumPosture.test.js`, so a change that would weaken the claim fails CI.

## Limits (do not overclaim)

- **Quick Share** uses a 6-character secret (~31 bits) for convenience. It is protected mainly by its 5-minute lifetime, not by key strength. The post-quantum claim covers **Enhanced mode** (the default), not Quick Share.
- **Weak access codes** do not add much strength, but Enhanced-mode security never depends on them because the 256-bit URL secret is always part of the key.
- **TLS hybrid key exchange** only happens when both browser and edge support it. Old browsers fall back to classical X25519. Content stays AES-256 encrypted either way.
- **Certificates and signatures** are classical. Qopy does not use signatures for content.
- Nothing here is "quantum-proof" or "unbreakable". It is resistant against all known quantum attacks, according to current NIST/BSI guidance.

## How to verify

Content crypto:

```bash
npm test tests/unit/crypto/postQuantumPosture.test.js
```

TLS key exchange of the live domain (needs OpenSSL ≥ 3.5):

```bash
openssl s_client -connect qopy.app:443 -servername qopy.app -groups X25519MLKEM768 </dev/null 2>&1 | grep -i "group"
# expected: Negotiated TLS1.3 group: X25519MLKEM768
```

In Chrome: DevTools → Security → Connection shows `X25519MLKEM768` as key exchange.

If the domain is proxied through Cloudflare or another CDN, the result reflects that CDN, not Railway.

## Approved wording

English:

> **Post-quantum ready.** Qopy encrypts everything in your browser with AES-256 and a 256-bit key that never reaches our servers. There is no public-key cryptography for a quantum computer to break, and connections use hybrid post-quantum key exchange (ML-KEM) in modern browsers.

German:

> **Post-Quanten-sicher.** Qopy verschlüsselt alles direkt in deinem Browser mit AES-256 und einem 256-Bit-Schlüssel, der unsere Server nie erreicht. Es gibt keine Public-Key-Kryptografie, die ein Quantencomputer brechen könnte, und die Verbindung nutzt in modernen Browsern hybriden Post-Quanten-Schlüsselaustausch (ML-KEM).

Avoid: "quantum-proof", "unbreakable", "100% quantum-safe", "PQ certificates", claims about Quick Share.

## References

- NIST FIPS 203 (ML-KEM), NIST IR 8547 (transition to PQC)
- BSI TR-02102-1: AES-256 recommended for long-term protection against quantum attacks
- Railway: post-quantum (X25519MLKEM768) support on the edge network
