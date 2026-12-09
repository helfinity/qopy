const BillingService = require('../../../../services/billing/BillingService');

const NOW = Date.UTC(2026, 11, 9);
const { YEAR_MS, GRACE_MS } = BillingService;

function setup({ row = null, inserted = true, payment = {} } = {}) {
  const state = { row };
  const pool = {
    query: jest.fn(async (sql, params) => {
      if (sql.includes('FROM subscriptions WHERE user_id'))
        return { rows: state.row ? [state.row] : [] };
      if (sql.includes('FROM subscriptions WHERE mollie_customer_id'))
        return { rows: state.row ? [state.row] : [] };
      if (sql.includes('INSERT INTO billing_payments'))
        return { rows: inserted ? [{ payment_id: params[0] }] : [] };
      if (sql.includes('FROM "user"')) return { rows: [{ email: 'a@b.de' }] };
      return { rows: [] };
    })
  };
  const mollie = {
    isConfigured: () => true,
    createCustomer: jest.fn().mockResolvedValue({ id: 'cst_1' }),
    createFirstPayment: jest
      .fn()
      .mockResolvedValue({ id: 'tr_1', _links: { checkout: { href: 'https://pay' } } }),
    getPayment: jest
      .fn()
      .mockResolvedValue({
        id: 'tr_1',
        customerId: 'cst_1',
        status: 'paid',
        sequenceType: 'first',
        amount: { value: '10.00', currency: 'EUR' },
        ...payment
      }),
    createSubscription: jest.fn().mockResolvedValue({ id: 'sub_1' }),
    cancelSubscription: jest.fn().mockResolvedValue(null)
  };
  const email = {
    sendSubscriptionActivated: jest.fn().mockResolvedValue({}),
    sendSubscriptionRenewed: jest.fn().mockResolvedValue({}),
    sendSubscriptionCancelled: jest.fn().mockResolvedValue({})
  };
  const billing = new BillingService({
    pool,
    mollie,
    email,
    baseUrl: 'https://qopy.app/',
    now: () => NOW
  });
  return { billing, pool, mollie, email };
}

const user = { id: 'u1', email: 'a@b.de', name: '' };
const updateCall = (pool) =>
  pool.query.mock.calls.find(([sql]) => sql.includes('UPDATE subscriptions'));

describe('BillingService', () => {
  test('isProRow honours active_until plus grace period', () => {
    const { billing } = setup();
    expect(billing.isProRow(null)).toBe(false);
    expect(billing.isProRow({ active_until: NOW + 1000 })).toBe(true);
    expect(billing.isProRow({ active_until: NOW - GRACE_MS + 1000 })).toBe(true);
    expect(billing.isProRow({ active_until: NOW - GRACE_MS - 1 })).toBe(false);
  });

  test('webhookUrl is omitted for localhost', () => {
    expect(setup().billing.webhookUrl).toBe('https://qopy.app/api/billing/webhook');
    const local = new BillingService({
      pool: {},
      mollie: {},
      email: {},
      baseUrl: 'http://localhost:8080'
    });
    expect(local.webhookUrl).toBeUndefined();
  });

  test('checkout creates a customer and a first payment for 10 EUR', async () => {
    const { billing, mollie } = setup();
    const result = await billing.checkout(user);
    expect(result.checkoutUrl).toBe('https://pay');
    expect(mollie.createCustomer).toHaveBeenCalledWith(
      expect.objectContaining({ email: 'a@b.de' })
    );
    expect(mollie.createFirstPayment).toHaveBeenCalledWith(
      expect.objectContaining({
        customerId: 'cst_1',
        amount: { currency: 'EUR', value: '10.00' },
        redirectUrl: 'https://qopy.app/account?checkout=done',
        metadata: { userId: 'u1', kind: 'first' }
      })
    );
  });

  test('checkout uses the site language for the Mollie page and stores it for emails', async () => {
    const { billing, mollie, pool } = setup();
    await billing.checkout(user, { lang: 'en' });
    expect(mollie.createFirstPayment).toHaveBeenCalledWith(expect.objectContaining({ locale: 'en_US' }));
    const insert = pool.query.mock.calls.find(([sql]) => /INSERT INTO subscriptions/.test(sql));
    expect(insert[1][4]).toBe('en');
  });

  test('checkout reuses an existing Mollie customer', async () => {
    const { billing, mollie } = setup({
      row: { user_id: 'u1', mollie_customer_id: 'cst_9', status: 'cancelled' }
    });
    await billing.checkout(user);
    expect(mollie.createCustomer).not.toHaveBeenCalled();
    expect(mollie.createFirstPayment).toHaveBeenCalledWith(
      expect.objectContaining({ customerId: 'cst_9' })
    );
  });

  test('checkout refuses when a renewing subscription is active', async () => {
    const { billing } = setup({
      row: {
        user_id: 'u1',
        status: 'active',
        mollie_subscription_id: 'sub_1',
        active_until: NOW + YEAR_MS
      }
    });
    await expect(billing.checkout(user)).rejects.toMatchObject({ status: 409 });
  });

  test('checkout returns 503 when Mollie is not configured', async () => {
    const { billing, mollie } = setup();
    mollie.isConfigured = () => false;
    await expect(billing.checkout(user)).rejects.toMatchObject({ status: 503 });
  });

  test('paid first payment activates Pro for a year and creates the yearly subscription', async () => {
    const { billing, mollie, pool, email } = setup({
      row: { user_id: 'u1', mollie_customer_id: 'cst_1', status: 'pending' }
    });
    expect(await billing.processPayment('tr_1')).toBe('activated');
    expect(mollie.createSubscription).toHaveBeenCalledWith(
      'cst_1',
      expect.objectContaining({
        interval: '12 months',
        amount: { currency: 'EUR', value: '10.00' },
        startDate: new Date(NOW + YEAR_MS).toISOString().slice(0, 10)
      })
    );
    expect(updateCall(pool)[1]).toEqual(['u1', NOW + YEAR_MS, 'sub_1', NOW]);
    expect(email.sendSubscriptionActivated).toHaveBeenCalledWith(
      'a@b.de',
      NOW + YEAR_MS,
      'https://qopy.app/account',
      undefined
    );
  });

  test('resubscribing while still active extends from the current end date', async () => {
    const until = NOW + 100 * 24 * 60 * 60 * 1000;
    const { billing, pool } = setup({
      row: { user_id: 'u1', mollie_customer_id: 'cst_1', status: 'cancelled', active_until: until }
    });
    await billing.processPayment('tr_1');
    expect(updateCall(pool)[1][1]).toBe(until + YEAR_MS);
  });

  test('recurring payment extends active_until by one year', async () => {
    const until = NOW + 1000;
    const { billing, pool, mollie, email } = setup({
      row: {
        user_id: 'u1',
        mollie_customer_id: 'cst_1',
        status: 'active',
        active_until: until,
        mollie_subscription_id: 'sub_1'
      },
      payment: { id: 'tr_2', sequenceType: 'recurring', subscriptionId: 'sub_1' }
    });
    expect(await billing.processPayment('tr_2')).toBe('renewed');
    expect(mollie.createSubscription).not.toHaveBeenCalled();
    expect(updateCall(pool)[1]).toEqual(['u1', until + YEAR_MS, NOW]);
    expect(email.sendSubscriptionRenewed).toHaveBeenCalled();
  });

  test('duplicate webhook for the same payment is ignored', async () => {
    const { billing, pool } = setup({
      row: { user_id: 'u1', mollie_customer_id: 'cst_1' },
      inserted: false
    });
    expect(await billing.processPayment('tr_1')).toBe('duplicate');
    expect(updateCall(pool)).toBeUndefined();
  });

  test('unpaid or unknown payments never grant Pro', async () => {
    let s = setup({
      row: {
        user_id: 'u1',
        mollie_customer_id: 'cst_1',
        status: 'pending',
        pending_payment_id: 'tr_1'
      },
      payment: { status: 'failed' }
    });
    expect(await s.billing.processPayment('tr_1')).toBe('status:failed');
    expect(updateCall(s.pool)[0]).toContain("THEN 'none'");

    s = setup({ row: null });
    expect(await s.billing.processPayment('tr_1')).toBe('ignored:unknown-customer');

    s = setup({ payment: { customerId: undefined } });
    expect(await s.billing.processPayment('tr_1')).toBe('ignored:no-customer');
  });

  test('a failing subscription creation still activates the paid year', async () => {
    const { billing, mollie, pool } = setup({
      row: { user_id: 'u1', mollie_customer_id: 'cst_1', status: 'pending' }
    });
    mollie.createSubscription.mockRejectedValue(new Error('boom'));
    jest.spyOn(console, 'error').mockImplementation(() => {});
    expect(await billing.processPayment('tr_1')).toBe('activated');
    expect(updateCall(pool)[1]).toEqual(['u1', NOW + YEAR_MS, null, NOW]);
    console.error.mockRestore();
  });

  test('cancel cancels at Mollie and keeps Pro until the end of the period', async () => {
    const until = NOW + YEAR_MS;
    const { billing, mollie, pool, email } = setup({
      row: {
        user_id: 'u1',
        mollie_customer_id: 'cst_1',
        mollie_subscription_id: 'sub_1',
        status: 'active',
        active_until: until
      }
    });
    expect(await billing.cancel(user)).toEqual({ activeUntil: until });
    expect(mollie.cancelSubscription).toHaveBeenCalledWith('cst_1', 'sub_1');
    expect(updateCall(pool)[0]).toContain("status = 'cancelled'");
    expect(email.sendSubscriptionCancelled).toHaveBeenCalled();
  });

  test('cancel tolerates a subscription already gone at Mollie', async () => {
    const { billing, mollie } = setup({
      row: {
        user_id: 'u1',
        mollie_customer_id: 'cst_1',
        mollie_subscription_id: 'sub_1',
        status: 'active',
        active_until: NOW
      }
    });
    mollie.cancelSubscription.mockRejectedValue(Object.assign(new Error('gone'), { status: 410 }));
    await expect(billing.cancel(user)).resolves.toBeDefined();
  });

  test('cancel without subscription is a 404', async () => {
    const { billing } = setup();
    await expect(billing.cancel(user)).rejects.toMatchObject({ status: 404 });
  });

  test('getStatus syncs a pending payment (user returning from checkout)', async () => {
    const { billing, mollie } = setup({
      row: {
        user_id: 'u1',
        mollie_customer_id: 'cst_1',
        status: 'pending',
        pending_payment_id: 'tr_1'
      }
    });
    const status = await billing.getStatus(user);
    expect(mollie.getPayment).toHaveBeenCalledWith('tr_1');
    expect(status.price).toEqual({ amount: 10, currency: 'EUR', interval: 'year' });
  });
});
