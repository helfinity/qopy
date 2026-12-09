const express = require('express');
const request = require('supertest');
const { registerBillingRoutes } = require('../../../routes/billing');

function createApp({ session = null } = {}) {
  const app = express();
  app.use(express.json());
  app.use(express.urlencoded({ extended: true }));
  const billing = {
    getStatus: jest.fn().mockResolvedValue({ plan: 'pro', pro: true }),
    checkout: jest.fn().mockResolvedValue({ checkoutUrl: 'https://pay' }),
    cancel: jest.fn().mockResolvedValue({ activeUntil: 1 }),
    processPayment: jest.fn().mockResolvedValue('activated')
  };
  registerBillingRoutes(app, { billing, getSession: jest.fn().mockResolvedValue(session) });
  return { app, billing };
}

const signedIn = { user: { id: 'u1', email: 'a@b.de' } };

describe('Billing routes', () => {
  beforeAll(() => {
    jest.spyOn(console, 'log').mockImplementation(() => {});
    jest.spyOn(console, 'error').mockImplementation(() => {});
  });
  afterAll(() => jest.restoreAllMocks());

  test('status for anonymous visitors', async () => {
    const res = await request(createApp().app).get('/api/billing/status');
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ loggedIn: false, pro: false });
    expect(res.headers['cache-control']).toBe('no-store');
  });

  test('status for signed-in users', async () => {
    const res = await request(createApp({ session: signedIn }).app).get('/api/billing/status');
    expect(res.body).toMatchObject({ loggedIn: true, email: 'a@b.de', pro: true });
  });

  test('checkout requires login', async () => {
    const res = await request(createApp().app).post('/api/billing/checkout').send({});
    expect(res.status).toBe(401);
  });

  test('checkout requires JSON (CSRF protection)', async () => {
    const res = await request(createApp({ session: signedIn }).app)
      .post('/api/billing/checkout')
      .type('form')
      .send('a=1');
    expect(res.status).toBe(415);
  });

  test('checkout returns the Mollie checkout URL', async () => {
    const { app, billing } = createApp({ session: signedIn });
    const res = await request(app).post('/api/billing/checkout').send({});
    expect(res.body.checkoutUrl).toBe('https://pay');
    expect(billing.checkout).toHaveBeenCalledWith(signedIn.user, { lang: 'de' });
  });

  test('checkout passes the site language from X-Qopy-Lang', async () => {
    const { app, billing } = createApp({ session: signedIn });
    const res = await request(app).post('/api/billing/checkout').set('X-Qopy-Lang', 'en').send({});
    expect(res.status).toBe(200);
    expect(billing.checkout).toHaveBeenLastCalledWith(signedIn.user, { lang: 'en' });
  });

  test('client errors from the service keep their status', async () => {
    const { app, billing } = createApp({ session: signedIn });
    billing.cancel.mockRejectedValue(
      Object.assign(new Error('No active subscription'), { status: 404 })
    );
    const res = await request(app).post('/api/billing/cancel').send({});
    expect(res.status).toBe(404);
  });

  test('webhook processes valid payment ids', async () => {
    const { app, billing } = createApp();
    const res = await request(app).post('/api/billing/webhook').type('form').send('id=tr_abc123');
    expect(res.status).toBe(200);
    expect(billing.processPayment).toHaveBeenCalledWith('tr_abc123');
  });

  test('webhook ignores malformed ids', async () => {
    const { app, billing } = createApp();
    const res = await request(app).post('/api/billing/webhook').type('form').send('id=../../etc');
    expect(res.status).toBe(200);
    expect(billing.processPayment).not.toHaveBeenCalled();
  });

  test('webhook returns 500 on processing errors so Mollie retries', async () => {
    const { app, billing } = createApp();
    billing.processPayment.mockRejectedValue(new Error('db down'));
    const res = await request(app).post('/api/billing/webhook').type('form').send('id=tr_abc123');
    expect(res.status).toBe(500);
  });
});
