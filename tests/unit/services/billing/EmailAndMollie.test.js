const EmailService = require('../../../../services/billing/EmailService');
const MollieClient = require('../../../../services/billing/MollieClient');

const okResponse = (body = {}, status = 200) => ({
  ok: status < 300,
  status,
  json: async () => body,
  text: async () => JSON.stringify(body)
});

describe('EmailService (Lettermint)', () => {
  test('sends via Lettermint API with the project token', async () => {
    const fetchImpl = jest.fn().mockResolvedValue(okResponse());
    const svc = new EmailService({ apiToken: 'lm_x', from: 'Qopy <noreply@qopy.app>', fetchImpl });
    await svc.sendMagicLink('a@b.de', 'https://qopy.app/api/auth/magic-link/verify?token=t');
    const [url, init] = fetchImpl.mock.calls[0];
    expect(url).toBe('https://api.lettermint.co/v1/send');
    expect(init.headers['x-lettermint-token']).toBe('lm_x');
    const body = JSON.parse(init.body);
    expect(body.to).toEqual(['a@b.de']);
    expect(body.from).toBe('Qopy <noreply@qopy.app>');
    expect(body.html).toContain('token=t');
    expect(body.reply_to).toEqual(['qopy@helfinity.de']);
    expect(body.route).toBeUndefined();
  });

  test('writes German by default and English when asked', async () => {
    const fetchImpl = jest.fn().mockResolvedValue(okResponse());
    const svc = new EmailService({ apiToken: 'lm_x', fetchImpl });
    await svc.sendMagicLink('a@b.de', 'https://qopy.app/x');
    await svc.sendMagicLink('a@b.de', 'https://qopy.app/x', 'en');
    await svc.sendSubscriptionCancelled('a@b.de', Date.UTC(2027, 0, 31), 'https://qopy.app/account', 'en');
    const [de, en, cancelled] = fetchImpl.mock.calls.map((c) => JSON.parse(c[1].body));
    expect(de.subject).toBe('Dein Anmeldelink für Qopy');
    expect(de.html).toContain('<html lang="de">');
    expect(en.subject).toBe('Your Qopy sign-in link');
    expect(en.html).toContain('<html lang="en">');
    expect(en.text).toContain('valid for 15 minutes');
    expect(cancelled.subject).toBe('Qopy Pro cancelled');
    expect(cancelled.html).toContain('31/01/2027');
  });

  test('langFromHeaders prefers X-Qopy-Lang, then Accept-Language, default German', () => {
    const h = (map) => (name) => map[name];
    expect(EmailService.langFromHeaders(h({ 'x-qopy-lang': 'en', 'accept-language': 'de-DE' }))).toBe('en');
    expect(EmailService.langFromHeaders(h({ 'accept-language': 'en-US,en;q=0.9' }))).toBe('en');
    expect(EmailService.langFromHeaders(h({ 'accept-language': 'fr-FR' }))).toBe('de');
    expect(EmailService.langFromHeaders(h({}))).toBe('de');
  });

  test('sends through the configured outbound route', async () => {
    const fetchImpl = jest.fn().mockResolvedValue(okResponse());
    const svc = new EmailService({ apiToken: 'lm_x', route: 'transactional-outgoing-qopyapp', fetchImpl });
    await svc.sendMagicLink('a@b.de', 'https://qopy.app/x');
    expect(JSON.parse(fetchImpl.mock.calls[0][1].body).route).toBe('transactional-outgoing-qopyapp');
  });

  test('escapes HTML in links', async () => {
    const fetchImpl = jest.fn().mockResolvedValue(okResponse());
    const svc = new EmailService({ apiToken: 'lm_x', fetchImpl });
    await svc.sendMagicLink('a@b.de', 'https://x/"><script>');
    expect(JSON.parse(fetchImpl.mock.calls[0][1].body).html).not.toContain('"><script>');
  });

  test('skips sending without a token and never logs the link', async () => {
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => {});
    const fetchImpl = jest.fn();
    const svc = new EmailService({ apiToken: '', fetchImpl });
    expect(await svc.sendMagicLink('a@b.de', 'https://secret-link')).toEqual({ sent: false });
    expect(fetchImpl).not.toHaveBeenCalled();
    expect(warn.mock.calls.flat().join(' ')).not.toContain('secret-link');
    warn.mockRestore();
  });

  test('throws on API errors', async () => {
    const svc = new EmailService({
      apiToken: 'lm_x',
      fetchImpl: jest.fn().mockResolvedValue(okResponse({ message: 'bad' }, 422))
    });
    await expect(svc.send({ to: 'a@b.de', subject: 's', text: 't' })).rejects.toThrow('422');
  });
});

describe('MollieClient', () => {
  test('creates a first payment with bearer auth', async () => {
    const fetchImpl = jest.fn().mockResolvedValue(okResponse({ id: 'tr_1' }, 201));
    const client = new MollieClient({ apiKey: 'test_x', fetchImpl });
    await client.createFirstPayment({
      customerId: 'cst_1',
      amount: { currency: 'EUR', value: '10.00' },
      description: 'd',
      redirectUrl: 'r'
    });
    const [url, init] = fetchImpl.mock.calls[0];
    expect(url).toBe('https://api.mollie.com/v2/payments');
    expect(init.headers.Authorization).toBe('Bearer test_x');
    expect(JSON.parse(init.body)).toMatchObject({ customerId: 'cst_1', sequenceType: 'first' });
  });

  test('cancelSubscription handles 204 and URL-encodes ids', async () => {
    const fetchImpl = jest.fn().mockResolvedValue({ ok: true, status: 204 });
    const client = new MollieClient({ apiKey: 'test_x', fetchImpl });
    expect(await client.cancelSubscription('cst_1', 'sub/1')).toBeNull();
    expect(fetchImpl.mock.calls[0][0]).toBe(
      'https://api.mollie.com/v2/customers/cst_1/subscriptions/sub%2F1'
    );
    expect(fetchImpl.mock.calls[0][1].method).toBe('DELETE');
  });

  test('errors carry the HTTP status', async () => {
    const client = new MollieClient({
      apiKey: 'test_x',
      fetchImpl: jest.fn().mockResolvedValue(okResponse({ detail: 'nope' }, 404))
    });
    await expect(client.getPayment('tr_x')).rejects.toMatchObject({ status: 404 });
  });

  test('refuses to call without an API key', async () => {
    await expect(new MollieClient({ apiKey: '' }).getPayment('tr_1')).rejects.toThrow(
      'MOLLIE_API_KEY'
    );
  });
});
