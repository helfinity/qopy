/*
 * Device channel routes: auth/plan/device gating, key-id check, item lifecycle.
 * Uses a small in-memory fake of the pg pool that understands the queries in routes/channel.js.
 */
const os = require('os');
const path = require('path');
const fs = require('fs-extra');
const crypto = require('crypto');
const express = require('express');
const request = require('supertest');
const { registerChannelRoutes, generateCode, CODE_CHARS } = require('../../../routes/channel');

function fakePool() {
  const db = { channels: [], devices: [], items: [], nextId: 1 };
  async function query(sql, p = []) {
    const s = sql.replace(/\s+/g, ' ').trim();
    if (/^(BEGIN|COMMIT|ROLLBACK)/.test(s)) return { rows: [] };
    if (s.startsWith('SELECT created_at FROM channels'))
      return { rows: db.channels.filter((c) => c.user_id === p[0]) };
    if (s.startsWith('INSERT INTO channels')) {
      if (!db.channels.find((c) => c.user_id === p[0]))
        db.channels.push({ user_id: p[0], key_id: p[1], created_at: p[2] });
      return { rows: [] };
    }
    if (s.startsWith('SELECT key_id FROM channels'))
      return { rows: db.channels.filter((c) => c.user_id === p[0]) };
    if (s.startsWith('SELECT COUNT(*)::int AS n FROM channel_devices'))
      return {
        rows: [{ n: db.devices.filter((d) => d.user_id === p[0] && !d.revoked_at).length }]
      };
    if (s.startsWith('INSERT INTO channel_devices')) {
      db.devices.push({
        id: p[0],
        user_id: p[1],
        name: p[2],
        kind: p[3],
        token_hash: p[4],
        created_at: p[5],
        last_seen_at: p[5],
        revoked_at: null
      });
      return { rows: [] };
    }
    if (s.startsWith('SELECT id, name, kind, token_hash'))
      return {
        rows: db.devices.filter((d) => d.id === p[0] && d.user_id === p[1] && !d.revoked_at)
      };
    if (s.startsWith('UPDATE channel_devices SET last_seen_at')) return { rows: [] };
    if (s.startsWith('SELECT id, name, kind, created_at, last_seen_at'))
      return { rows: db.devices.filter((d) => d.user_id === p[0] && !d.revoked_at) };
    if (s.startsWith('UPDATE channel_devices SET revoked_at')) {
      const d = db.devices.find((x) => x.id === p[1] && x.user_id === p[2] && !x.revoked_at);
      if (d) d.revoked_at = p[0];
      return { rowCount: d ? 1 : 0, rows: [] };
    }
    if (s.startsWith('DELETE FROM channel_items WHERE user_id = $1 AND expires_at')) {
      const gone = db.items.filter((i) => i.user_id === p[0] && i.expires_at < p[1]);
      db.items = db.items.filter((i) => !gone.includes(i));
      return { rows: gone };
    }
    if (s.startsWith('SELECT COUNT(*)::int AS n FROM channel_items'))
      return { rows: [{ n: db.items.filter((i) => i.user_id === p[0]).length }] };
    if (s.startsWith('INSERT INTO channel_items')) {
      if (db.items.find((i) => i.user_id === p[0] && i.code === p[1]))
        throw Object.assign(new Error('dup'), { code: '23505' });
      db.items.push({
        id: db.nextId++,
        user_id: p[0],
        code: p[1],
        sender_device_id: p[2],
        file_path: p[3],
        size: p[4],
        once: p[5],
        created_at: p[6],
        expires_at: p[7]
      });
      return { rows: [] };
    }
    if (s.startsWith('SELECT i.code')) {
      return {
        rows: db.items
          .filter((i) => i.user_id === p[0])
          .map((i) => ({
            ...i,
            from_device: (db.devices.find((d) => d.id === i.sender_device_id) || {}).name
          }))
      };
    }
    if (s.startsWith('SELECT id, file_path, size, once FROM channel_items'))
      return {
        rows: db.items.filter((i) => i.user_id === p[0] && i.code === p[1] && i.expires_at >= p[2])
      };
    if (s.startsWith('DELETE FROM channel_items WHERE id')) {
      const before = db.items.length;
      db.items = db.items.filter((i) => i.id !== p[0]);
      return { rowCount: before - db.items.length, rows: [] };
    }
    if (s.startsWith('DELETE FROM channel_items WHERE user_id = $1 AND code')) {
      const gone = db.items.filter((i) => i.user_id === p[0] && i.code === p[1]);
      db.items = db.items.filter((i) => !gone.includes(i));
      return { rows: gone };
    }
    if (s.startsWith('DELETE FROM channel_items WHERE user_id = $1 RETURNING')) {
      const gone = db.items.filter((i) => i.user_id === p[0]);
      db.items = db.items.filter((i) => !gone.includes(i));
      return { rows: gone };
    }
    if (s.startsWith('DELETE FROM channel_devices')) {
      db.devices = db.devices.filter((d) => d.user_id !== p[0]);
      return { rows: [] };
    }
    if (s.startsWith('DELETE FROM channels')) {
      db.channels = db.channels.filter((c) => c.user_id !== p[0]);
      return { rows: [] };
    }
    throw new Error('Unexpected query: ' + s);
  }
  return { db, query, connect: async () => ({ query, release() {} }) };
}

const KEY_A = 'a'.repeat(32);
const KEY_B = 'b'.repeat(32);
const payload = Buffer.concat([Buffer.from([0x51, 0x01]), crypto.randomBytes(100)]);

function setup({ user = { id: 'u1' }, pro = true } = {}) {
  const app = express();
  app.use(express.json());
  const pool = fakePool();
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'qopy-channel-'));
  const ctl = registerChannelRoutes(app, {
    pool,
    getSession: async () => (user ? { user } : null),
    isPro: async () => pro,
    storagePath: dir
  });
  return { app, pool, dir, ctl };
}

async function pairedDevice(app, keyId = KEY_A) {
  const res = await request(app).post('/api/channel/devices').send({ keyId, name: 'Laptop' });
  expect(res.status).toBe(201);
  return `${res.body.deviceId}.${res.body.deviceToken}`;
}

describe('Device channel routes', () => {
  let ctx;
  afterEach(async () => {
    if (ctx) {
      ctx.ctl.stop();
      await fs.remove(ctx.dir);
      ctx = null;
    }
  });
  beforeAll(() => jest.spyOn(console, 'error').mockImplementation(() => {}));
  afterAll(() => jest.restoreAllMocks());

  test('requires login', async () => {
    ctx = setup({ user: null });
    const res = await request(ctx.app).get('/api/channel');
    expect(res.status).toBe(401);
  });

  test('requires Qopy Pro to register devices', async () => {
    ctx = setup({ pro: false });
    const res = await request(ctx.app).post('/api/channel/devices').send({ keyId: KEY_A });
    expect(res.status).toBe(402);
    expect(res.body.code).toBe('pro_required');
  });

  test('status shows channel and current device', async () => {
    ctx = setup();
    let res = await request(ctx.app).get('/api/channel');
    expect(res.body).toMatchObject({ enabled: false, pro: true, device: null, userId: 'u1' });
    const dev = await pairedDevice(ctx.app);
    res = await request(ctx.app).get('/api/channel').set('X-Qopy-Device', dev);
    expect(res.body.enabled).toBe(true);
    expect(res.body.device.name).toBe('Laptop');
  });

  test('second device must hold the same key; tokens are stored hashed', async () => {
    ctx = setup();
    const dev = await pairedDevice(ctx.app);
    const bad = await request(ctx.app).post('/api/channel/devices').send({ keyId: KEY_B });
    expect(bad.status).toBe(403);
    expect(bad.body.code).toBe('key_mismatch');
    await pairedDevice(ctx.app, KEY_A);
    const token = dev.split('.')[1];
    expect(ctx.pool.db.devices[0].token_hash).toBe(
      crypto.createHash('sha256').update(token).digest('hex')
    );
    expect(JSON.stringify(ctx.pool.db)).not.toContain(token);
  });

  test('rejects malformed key ids and non-JSON registration', async () => {
    ctx = setup();
    expect(
      (await request(ctx.app).post('/api/channel/devices').send({ keyId: 'xyz' })).status
    ).toBe(400);
    expect(
      (
        await request(ctx.app)
          .post('/api/channel/devices')
          .type('form')
          .send('keyId=' + KEY_A)
      ).status
    ).toBe(415);
  });

  test('item endpoints need a valid device header', async () => {
    ctx = setup();
    await pairedDevice(ctx.app);
    expect((await request(ctx.app).get('/api/channel/items')).status).toBe(403);
    expect(
      (
        await request(ctx.app)
          .get('/api/channel/items')
          .set('X-Qopy-Device', '0123456789abcdef.' + 'x'.repeat(43))
      ).status
    ).toBe(403);
  });

  test('send, list, fetch and delete an item by short code', async () => {
    ctx = setup();
    const dev = await pairedDevice(ctx.app);
    const sent = await request(ctx.app)
      .post('/api/channel/items?expiration=1hr')
      .set('X-Qopy-Device', dev)
      .set('Content-Type', 'application/octet-stream')
      .send(payload);
    expect(sent.status).toBe(201);
    expect(sent.body.code).toMatch(new RegExp(`^[${CODE_CHARS}]{4}$`));

    const list = await request(ctx.app).get('/api/channel/items').set('X-Qopy-Device', dev);
    expect(list.body.items).toHaveLength(1);
    expect(list.body.items[0]).toMatchObject({
      code: sent.body.code,
      size: payload.length,
      fromDevice: 'Laptop',
      fromThisDevice: true
    });

    const got = await request(ctx.app)
      .get(`/api/channel/items/${sent.body.code.toLowerCase()}`)
      .set('X-Qopy-Device', dev)
      .buffer(true)
      .parse((res, cb) => {
        const c = [];
        res.on('data', (d) => c.push(d));
        res.on('end', () => cb(null, Buffer.concat(c)));
      });
    expect(got.status).toBe(200);
    expect(Buffer.compare(got.body, payload)).toBe(0);

    expect(
      (
        await request(ctx.app)
          .delete(`/api/channel/items/${sent.body.code}`)
          .set('X-Qopy-Device', dev)
      ).status
    ).toBe(200);
    expect(
      (await request(ctx.app).get(`/api/channel/items/${sent.body.code}`).set('X-Qopy-Device', dev))
        .status
    ).toBe(404);
  });

  test('once items are delivered exactly once', async () => {
    ctx = setup();
    const dev = await pairedDevice(ctx.app);
    const sent = await request(ctx.app)
      .post('/api/channel/items?once=1')
      .set('X-Qopy-Device', dev)
      .set('Content-Type', 'application/octet-stream')
      .send(payload);
    expect(
      (await request(ctx.app).get(`/api/channel/items/${sent.body.code}`).set('X-Qopy-Device', dev))
        .status
    ).toBe(200);
    expect(
      (await request(ctx.app).get(`/api/channel/items/${sent.body.code}`).set('X-Qopy-Device', dev))
        .status
    ).toBe(404);
  });

  test('validates uploads', async () => {
    ctx = setup();
    const dev = await pairedDevice(ctx.app);
    const post = (q, body, type = 'application/octet-stream') =>
      request(ctx.app)
        .post('/api/channel/items' + q)
        .set('X-Qopy-Device', dev)
        .set('Content-Type', type)
        .send(body);
    expect((await post('?expiration=99y', payload)).status).toBe(400);
    expect((await post('', Buffer.from('tiny'))).status).toBe(400);
    expect((await post('', JSON.stringify({ a: 1 }), 'application/json')).status).toBe(415);
  });

  test('revoked devices lose access', async () => {
    ctx = setup();
    const a = await pairedDevice(ctx.app);
    const b = await pairedDevice(ctx.app);
    const idB = b.split('.')[0];
    const devices = await request(ctx.app).get('/api/channel/devices').set('X-Qopy-Device', a);
    expect(devices.body.devices.map((d) => d.current)).toEqual([true, false]);
    expect(
      (await request(ctx.app).delete(`/api/channel/devices/${idB}`).set('X-Qopy-Device', a)).status
    ).toBe(200);
    expect((await request(ctx.app).get('/api/channel/items').set('X-Qopy-Device', b)).status).toBe(
      403
    );
  });

  test('reset removes channel, devices and items', async () => {
    ctx = setup();
    const dev = await pairedDevice(ctx.app);
    await request(ctx.app)
      .post('/api/channel/items')
      .set('X-Qopy-Device', dev)
      .set('Content-Type', 'application/octet-stream')
      .send(payload);
    expect((await request(ctx.app).delete('/api/channel')).status).toBe(200);
    expect(ctx.pool.db).toMatchObject({ channels: [], devices: [], items: [] });
    // A new key can be used after a reset
    await pairedDevice(ctx.app, KEY_B);
  });

  test('generateCode uses the unambiguous alphabet', () => {
    for (let i = 0; i < 200; i++)
      expect(generateCode()).toMatch(/^[ABCDEFGHJKMNPQRSTUVWXYZ2-9]{4}$/);
  });
});
