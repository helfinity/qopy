# Device channel and CLI

Send text and files between your own logged-in devices (browsers and the `qopy` CLI) with
4-character codes, end-to-end encrypted. Part of Qopy Pro (`CHANNEL_REQUIRE_PRO=false` opens it to
every account, e.g. for self-hosting).

## Keys

| What | Where | Server sees |
|---|---|---|
| Channel key (32 random bytes) | each paired device (localStorage / `~/.config/qopy/state.json`) | never |
| Key id = HKDF-SHA-256(key, info `qopy-channel-key-id`), 16 bytes | sent once per device registration | yes, stored in `channels.key_id` |
| Device token (32 random bytes) | the device | SHA-256 hash only |
| Item | `[0x51][0x01][salt:32][iv:12][AES-256-GCM(meta-len, meta JSON, data)]`, key = HKDF(channelKey, salt, `qopy-channel-item-v1`) | ciphertext + size |

Symmetric only, so the post-quantum statement in `docs/POST-QUANTUM.md` holds for the channel too.

## Flows

- **CLI login:** Better Auth `deviceAuthorization` + `bearer` plugins. `qopy login` gets a user code,
  the user approves it at `/device` (redirects to `/account?next=...` to sign in first), the CLI
  receives a session token and sends it as `Authorization: Bearer`.
- **First device:** generates the channel key, registers with its key id (creates the channel).
- **Pairing:** a paired device shows a QR code (`/devices#pair=<base64url key>`, fragment never sent)
  or a typed code `QP-XXXX-...` (Crockford base32 + 2-char checksum). The new device registers with
  the key id; the server rejects a mismatching key id, so a stolen login alone can neither add a device
  nor read the channel.
- **Revocation:** `DELETE /api/channel/devices/:id` revokes the device token immediately. The key is not
  rotated; after a suspected key leak use "Kanal zurücksetzen" (`DELETE /api/channel`) and pair again.

## API (`routes/channel.js`)

All endpoints need a session (cookie or Bearer). Item and device endpoints also need
`X-Qopy-Device: <deviceId>.<deviceToken>`; that custom header forces a CORS preflight (CSRF protection).

- `GET /api/channel` status (`enabled`, `pro`, `device`, `userId`)
- `POST /api/channel/devices` `{ keyId, name, kind }` -> `{ deviceId, deviceToken }`
- `GET /api/channel/devices`, `DELETE /api/channel/devices/:id`, `DELETE /api/channel`
- `POST /api/channel/items?expiration=24hr&once=1` (raw `application/octet-stream`, max 100 MB) -> `{ code, expiresAt }`
- `GET /api/channel/items`, `GET|DELETE /api/channel/items/:code`

Limits: 50 active items and 20 devices per account, expirations 5min .. 7d, expired items purged every 5 minutes.
Storage: `<RAILWAY_VOLUME_MOUNT_PATH>/channel/<sha256(userId)>/<random>`.

## Publishing the CLI

```bash
cd cli && npm publish        # package name: qopy-cli (bin: qopy)
```
