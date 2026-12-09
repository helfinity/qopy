/*
 * Copyright (C) 2025 Qopy App
 * Device channel (Qopy Pro): send text and files between your own logged-in devices
 * using short codes, end-to-end encrypted.
 *
 * Zero knowledge: devices share a 256-bit channel key that never reaches the server.
 * The server stores only
 *   - key_id: HKDF(channelKey, "qopy-channel-key-id"), so only key holders can add devices,
 *   - device token hashes (SHA-256), so a device can be revoked independently of the login,
 *   - opaque ciphertext files (filename, type and size of the content are encrypted inside).
 * A short code is just a per-account handle; it is useless without a paired device.
 *
 * Every request needs the user's session (cookie or Bearer token). Item and device endpoints
 * additionally need "X-Qopy-Device: <deviceId>.<deviceToken>". That custom header (and the
 * JSON/octet-stream bodies) force a CORS preflight, which protects cookie users against CSRF.
 */

const crypto = require('crypto');
const path = require('path');
const fs = require('fs-extra');
const { rateLimit, ipKeyGenerator } = require('express-rate-limit');

const CODE_CHARS = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789'; // no 0/O, 1/I/L
const CODE_LENGTH = 4;
const MAX_ITEM_BYTES = 100 * 1024 * 1024;
const MAX_ACTIVE_ITEMS = 50;
const MAX_DEVICES = 20;
const EXPIRATIONS = {
  '5min': 5 * 60 * 1000,
  '15min': 15 * 60 * 1000,
  '30min': 30 * 60 * 1000,
  '1hr': 60 * 60 * 1000,
  '6hr': 6 * 60 * 60 * 1000,
  '24hr': 24 * 60 * 60 * 1000,
  '3d': 3 * 24 * 60 * 60 * 1000,
  '7d': 7 * 24 * 60 * 60 * 1000
};

const sha256 = (s) => crypto.createHash('sha256').update(s).digest('hex');

function safeEqualHex(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string' || a.length !== b.length) return false;
  return crypto.timingSafeEqual(Buffer.from(a), Buffer.from(b));
}

function generateCode() {
  const reject = 256 - (256 % CODE_CHARS.length);
  let out = '';
  while (out.length < CODE_LENGTH) {
    const b = crypto.randomBytes(1)[0];
    if (b < reject) out += CODE_CHARS[b % CODE_CHARS.length];
  }
  return out;
}

/**
 * @param {import('express').Application} app
 * @param {object} deps
 * @param {import('pg').Pool} deps.pool
 * @param {(req) => Promise<{user: object}|null>} deps.getSession
 * @param {(userId: string) => Promise<boolean>} deps.isPro
 * @param {string} deps.storagePath - base storage dir; ciphertext goes to <storagePath>/channel
 * @param {Function} [deps.getClientIP]
 * @param {boolean} [deps.requirePro=true] - set CHANNEL_REQUIRE_PRO=false to open it to all accounts
 */
function registerChannelRoutes(
  app,
  { pool, getSession, isPro, storagePath, getClientIP, requirePro = true }
) {
  const channelDir = path.resolve(storagePath, 'channel');
  fs.ensureDirSync(channelDir);

  const ipOf = (req) => ipKeyGenerator(getClientIP ? getClientIP(req) : req.ip);
  const limiter = (max) =>
    rateLimit({
      windowMs: 15 * 60 * 1000,
      max,
      standardHeaders: true,
      legacyHeaders: false,
      keyGenerator: ipOf,
      message: { error: 'Too many requests' }
    });
  const writeLimiter = limiter(120);
  const registerLimiter = limiter(20);

  function fail(res, status, error, code) {
    return res.status(status).json({ error, ...(code ? { code } : {}) });
  }

  async function requireUser(req, res, next) {
    res.set('Cache-Control', 'no-store');
    const session = await getSession(req);
    if (!session || !session.user) return fail(res, 401, 'Not signed in', 'not_signed_in');
    req.user = session.user;
    next();
  }

  async function requireProPlan(req, res, next) {
    if (!requirePro) return next();
    try {
      if (await isPro(req.user.id)) return next();
    } catch (err) {
      console.error('❌ Channel plan check failed:', err.message);
      return fail(res, 503, 'Plan check unavailable');
    }
    return fail(res, 402, 'The device channel is part of Qopy Pro', 'pro_required');
  }

  async function loadDevice(req) {
    const header = req.get('X-Qopy-Device') || '';
    const dot = header.indexOf('.');
    if (dot < 1) return null;
    const id = header.slice(0, dot);
    const token = header.slice(dot + 1);
    if (!/^[a-f0-9]{16}$/.test(id) || !/^[A-Za-z0-9_-]{20,100}$/.test(token)) return null;
    const { rows } = await pool.query(
      'SELECT id, name, kind, token_hash, last_seen_at FROM channel_devices WHERE id = $1 AND user_id = $2 AND revoked_at IS NULL',
      [id, req.user.id]
    );
    if (!rows.length || !safeEqualHex(rows[0].token_hash, sha256(token))) return null;
    const device = rows[0];
    if (!device.last_seen_at || Date.now() - Number(device.last_seen_at) > 60 * 1000) {
      pool
        .query('UPDATE channel_devices SET last_seen_at = $1 WHERE id = $2', [Date.now(), id])
        .catch(() => {});
    }
    return device;
  }

  async function requireDevice(req, res, next) {
    try {
      const device = await loadDevice(req);
      if (!device)
        return fail(res, 403, 'This device is not paired or was revoked', 'device_not_paired');
      req.device = device;
      next();
    } catch (err) {
      console.error('❌ Channel device check failed:', err.message);
      fail(res, 500, 'Device check failed');
    }
  }

  function requireJson(req, res, next) {
    if (!req.is('application/json')) return fail(res, 415, 'Content-Type must be application/json');
    next();
  }

  const userDir = (userId) => path.join(channelDir, sha256(String(userId)).slice(0, 32));

  async function deleteItemRows(rows) {
    for (const r of rows) {
      await fs.remove(r.file_path).catch(() => {});
    }
  }

  async function purgeExpired(userId) {
    const { rows } = userId
      ? await pool.query(
          'DELETE FROM channel_items WHERE user_id = $1 AND expires_at < $2 RETURNING file_path',
          [userId, Date.now()]
        )
      : await pool.query('DELETE FROM channel_items WHERE expires_at < $1 RETURNING file_path', [
          Date.now()
        ]);
    await deleteItemRows(rows);
  }

  // Periodic cleanup of expired ciphertext (unref'd so it never keeps the process alive)
  const timer = setInterval(
    () => purgeExpired().catch((e) => console.error('❌ Channel cleanup failed:', e.message)),
    5 * 60 * 1000
  );
  if (timer.unref) timer.unref();

  // ---- Status ---------------------------------------------------------------------------
  app.get('/api/channel', requireUser, async (req, res) => {
    try {
      const { rows } = await pool.query('SELECT created_at FROM channels WHERE user_id = $1', [
        req.user.id
      ]);
      const device = rows.length ? await loadDevice(req) : null;
      const pro = requirePro ? await isPro(req.user.id) : true;
      res.json({
        userId: req.user.id,
        enabled: rows.length > 0,
        pro,
        device: device ? { id: device.id, name: device.name } : null
      });
    } catch (err) {
      console.error('❌ Channel status failed:', err.message);
      fail(res, 500, 'Failed to load channel');
    }
  });

  // ---- Devices --------------------------------------------------------------------------
  // Register this device. The first device creates the channel; later devices must prove
  // they hold the same channel key (key id match), which they got by pairing.
  app.post(
    '/api/channel/devices',
    registerLimiter,
    requireUser,
    requireProPlan,
    requireJson,
    async (req, res) => {
      const { keyId, name, kind } = req.body || {};
      if (typeof keyId !== 'string' || !/^[a-f0-9]{32}$/.test(keyId))
        return fail(res, 400, 'Invalid keyId');
      const deviceName =
        String(name || 'Gerät')
          .replace(/[\x00-\x1f\x7f]/g, '')
          .trim()
          .slice(0, 80) || 'Gerät';
      const deviceKind = kind === 'cli' ? 'cli' : 'browser';
      const client = await pool.connect();
      try {
        await client.query('BEGIN');
        await client.query(
          'INSERT INTO channels (user_id, key_id, created_at) VALUES ($1, $2, $3) ON CONFLICT (user_id) DO NOTHING',
          [req.user.id, keyId, Date.now()]
        );
        const { rows } = await client.query(
          'SELECT key_id FROM channels WHERE user_id = $1 FOR UPDATE',
          [req.user.id]
        );
        if (!safeEqualHex(rows[0].key_id, keyId)) {
          await client.query('ROLLBACK');
          return fail(
            res,
            403,
            'Wrong channel key. Use the pairing code from one of your paired devices.',
            'key_mismatch'
          );
        }
        const count = await client.query(
          'SELECT COUNT(*)::int AS n FROM channel_devices WHERE user_id = $1 AND revoked_at IS NULL',
          [req.user.id]
        );
        if (count.rows[0].n >= MAX_DEVICES) {
          await client.query('ROLLBACK');
          return fail(
            res,
            409,
            `At most ${MAX_DEVICES} devices. Revoke one first.`,
            'too_many_devices'
          );
        }
        const deviceId = crypto.randomBytes(8).toString('hex');
        const deviceToken = crypto.randomBytes(32).toString('base64url');
        await client.query(
          'INSERT INTO channel_devices (id, user_id, name, kind, token_hash, created_at, last_seen_at) VALUES ($1, $2, $3, $4, $5, $6, $6)',
          [deviceId, req.user.id, deviceName, deviceKind, sha256(deviceToken), Date.now()]
        );
        await client.query('COMMIT');
        res.status(201).json({ deviceId, deviceToken, name: deviceName });
      } catch (err) {
        await client.query('ROLLBACK').catch(() => {});
        console.error('❌ Channel device registration failed:', err.message);
        fail(res, 500, 'Failed to register device');
      } finally {
        client.release();
      }
    }
  );

  app.get('/api/channel/devices', requireUser, requireDevice, async (req, res) => {
    const { rows } = await pool.query(
      'SELECT id, name, kind, created_at, last_seen_at FROM channel_devices WHERE user_id = $1 AND revoked_at IS NULL ORDER BY created_at',
      [req.user.id]
    );
    res.json({
      devices: rows.map((d) => ({
        id: d.id,
        name: d.name,
        kind: d.kind,
        createdAt: Number(d.created_at),
        lastSeenAt: d.last_seen_at ? Number(d.last_seen_at) : null,
        current: d.id === req.device.id
      }))
    });
  });

  app.delete('/api/channel/devices/:id', requireUser, requireDevice, async (req, res) => {
    const result = await pool.query(
      'UPDATE channel_devices SET revoked_at = $1 WHERE id = $2 AND user_id = $3 AND revoked_at IS NULL',
      [Date.now(), String(req.params.id), req.user.id]
    );
    if (!result.rowCount) return fail(res, 404, 'Device not found');
    res.json({ success: true });
  });

  // Reset the whole channel (e.g. every device lost the key, or after a suspected leak).
  // Session-only on purpose: it is the recovery path when no paired device is left.
  app.delete('/api/channel', requireUser, async (req, res) => {
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      const items = await client.query(
        'DELETE FROM channel_items WHERE user_id = $1 RETURNING file_path',
        [req.user.id]
      );
      await client.query('DELETE FROM channel_devices WHERE user_id = $1', [req.user.id]);
      await client.query('DELETE FROM channels WHERE user_id = $1', [req.user.id]);
      await client.query('COMMIT');
      await deleteItemRows(items.rows);
      res.json({ success: true });
    } catch (err) {
      await client.query('ROLLBACK').catch(() => {});
      console.error('❌ Channel reset failed:', err.message);
      fail(res, 500, 'Failed to reset channel');
    } finally {
      client.release();
    }
  });

  // ---- Items ----------------------------------------------------------------------------
  app.post(
    '/api/channel/items',
    writeLimiter,
    requireUser,
    requireProPlan,
    requireDevice,
    async (req, res) => {
      if (!req.is('application/octet-stream'))
        return fail(res, 415, 'Content-Type must be application/octet-stream');
      const ttl = EXPIRATIONS[req.query.expiration || '24hr'];
      if (!ttl)
        return fail(
          res,
          400,
          `Invalid expiration. Use one of: ${Object.keys(EXPIRATIONS).join(', ')}`
        );
      const once = req.query.once === '1' || req.query.once === 'true';
      const declared = Number(req.get('Content-Length') || 0);
      if (declared > MAX_ITEM_BYTES) return fail(res, 413, 'Item too large (max 100 MB)');

      try {
        await purgeExpired(req.user.id);
        const active = await pool.query(
          'SELECT COUNT(*)::int AS n FROM channel_items WHERE user_id = $1',
          [req.user.id]
        );
        if (active.rows[0].n >= MAX_ACTIVE_ITEMS)
          return fail(
            res,
            409,
            `Your channel is full (${MAX_ACTIVE_ITEMS} items). Delete some first.`,
            'channel_full'
          );
      } catch (err) {
        console.error('❌ Channel item precheck failed:', err.message);
        return fail(res, 500, 'Failed to store item');
      }

      const dir = userDir(req.user.id);
      await fs.ensureDir(dir);
      const filePath = path.join(dir, crypto.randomBytes(16).toString('hex'));
      let size = 0;
      let tooLarge = false;
      try {
        await new Promise((resolve, reject) => {
          const out = fs.createWriteStream(filePath, { flags: 'wx', mode: 0o600 });
          req.on('data', (chunk) => {
            size += chunk.length;
            if (size > MAX_ITEM_BYTES && !tooLarge) {
              tooLarge = true;
              req.unpipe(out);
              out.destroy();
              reject(new Error('too_large'));
            }
          });
          req.on('error', reject);
          out.on('error', reject);
          out.on('finish', resolve);
          req.pipe(out);
        });
      } catch (err) {
        await fs.remove(filePath).catch(() => {});
        if (tooLarge) return fail(res, 413, 'Item too large (max 100 MB)');
        return fail(res, 400, 'Upload interrupted');
      }
      // Smallest valid payload: 2-byte magic + 32 salt + 12 IV + 16 tag + 4 meta length
      if (size < 66) {
        await fs.remove(filePath).catch(() => {});
        return fail(res, 400, 'Not a channel payload');
      }

      const now = Date.now();
      for (let attempt = 0; attempt < 8; attempt++) {
        const code = generateCode();
        try {
          await pool.query(
            'INSERT INTO channel_items (user_id, code, sender_device_id, file_path, size, once, created_at, expires_at) VALUES ($1, $2, $3, $4, $5, $6, $7, $8)',
            [req.user.id, code, req.device.id, filePath, size, once, now, now + ttl]
          );
          return res.status(201).json({ code, size, once, expiresAt: now + ttl });
        } catch (err) {
          if (err.code !== '23505') {
            await fs.remove(filePath).catch(() => {});
            console.error('❌ Channel item insert failed:', err.message);
            return fail(res, 500, 'Failed to store item');
          }
        }
      }
      await fs.remove(filePath).catch(() => {});
      fail(res, 503, 'Could not allocate a code, try again');
    }
  );

  app.get('/api/channel/items', requireUser, requireProPlan, requireDevice, async (req, res) => {
    await purgeExpired(req.user.id);
    const { rows } = await pool.query(
      `SELECT i.code, i.size, i.once, i.created_at, i.expires_at, d.name AS from_device, i.sender_device_id
             FROM channel_items i LEFT JOIN channel_devices d ON d.id = i.sender_device_id
             WHERE i.user_id = $1 ORDER BY i.created_at DESC`,
      [req.user.id]
    );
    res.json({
      items: rows.map((r) => ({
        code: r.code,
        size: Number(r.size),
        once: r.once,
        createdAt: Number(r.created_at),
        expiresAt: Number(r.expires_at),
        fromDevice: r.from_device || null,
        fromThisDevice: r.sender_device_id === req.device.id
      }))
    });
  });

  function normCode(raw) {
    const code = String(raw || '').toUpperCase();
    return new RegExp(`^[${CODE_CHARS}]{${CODE_LENGTH}}$`).test(code) ? code : null;
  }

  app.get(
    '/api/channel/items/:code',
    requireUser,
    requireProPlan,
    requireDevice,
    async (req, res) => {
      const code = normCode(req.params.code);
      if (!code) return fail(res, 404, 'No item with this code');
      let row;
      try {
        const sel = await pool.query(
          'SELECT id, file_path, size, once FROM channel_items WHERE user_id = $1 AND code = $2 AND expires_at >= $3',
          [req.user.id, code, Date.now()]
        );
        if (!sel.rows.length)
          return fail(res, 404, 'No item with this code (expired or already fetched)');
        row = sel.rows[0];
        if (row.once) {
          // Claim atomically so a once-item is delivered to exactly one device
          const del = await pool.query('DELETE FROM channel_items WHERE id = $1 RETURNING id', [
            row.id
          ]);
          if (!del.rowCount) return fail(res, 404, 'Already fetched');
        }
      } catch (err) {
        console.error('❌ Channel item lookup failed:', err.message);
        return fail(res, 500, 'Failed to load item');
      }
      res.set('Content-Type', 'application/octet-stream');
      res.set('Content-Length', String(row.size));
      const stream = fs.createReadStream(row.file_path);
      stream.on('error', () => {
        if (!res.headersSent) fail(res, 404, 'Item data missing');
        else res.destroy();
      });
      stream.on('close', () => {
        if (row.once) fs.remove(row.file_path).catch(() => {});
      });
      stream.pipe(res);
    }
  );

  app.delete('/api/channel/items/:code', requireUser, requireDevice, async (req, res) => {
    const code = normCode(req.params.code);
    if (!code) return fail(res, 404, 'No item with this code');
    const { rows } = await pool.query(
      'DELETE FROM channel_items WHERE user_id = $1 AND code = $2 RETURNING file_path',
      [req.user.id, code]
    );
    if (!rows.length) return fail(res, 404, 'No item with this code');
    await deleteItemRows(rows);
    res.json({ success: true });
  });

  return { purgeExpired, stop: () => clearInterval(timer) };
}

module.exports = { registerChannelRoutes, generateCode, CODE_CHARS, EXPIRATIONS };
