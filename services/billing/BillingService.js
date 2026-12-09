/*
 * Copyright (C) 2025 Qopy App
 * Qopy Pro yearly subscription (10 €/year) with Mollie recurring payments.
 *
 * Flow:
 *  1. checkout(): create Mollie customer (once) + "first" payment -> user pays, a mandate is created
 *  2. webhook / status sync: first payment paid -> create yearly Mollie subscription starting at period end
 *  3. Mollie charges the subscription every 12 months -> webhook extends active_until by one year
 *  4. cancel(): cancel the Mollie subscription; Pro stays active until active_until
 */

const { normalizeLang } = require('./EmailService');

const YEAR_MS = 365 * 24 * 60 * 60 * 1000;
// SEPA direct debits can take several business days; keep Pro during that window.
const GRACE_MS = 7 * 24 * 60 * 60 * 1000;

const PRICE = { currency: 'EUR', value: '10.00' };

class BillingService {
    /**
     * @param {object} deps
     * @param {import('pg').Pool} deps.pool
     * @param {import('./MollieClient')} deps.mollie
     * @param {import('./EmailService')} deps.email
     * @param {string} deps.baseUrl - public base URL, e.g. https://qopy.app
     * @param {Function} [deps.now]
     */
    constructor({ pool, mollie, email, baseUrl, now }) {
        this.pool = pool;
        this.mollie = mollie;
        this.email = email;
        this.baseUrl = (baseUrl || 'https://qopy.app').replace(/\/$/, '');
        this.now = now || (() => Date.now());
    }

    get accountUrl() {
        return `${this.baseUrl}/account`;
    }

    get webhookUrl() {
        // Mollie can't reach localhost; status sync on return covers local development.
        if (/^https?:\/\/(localhost|127\.0\.0\.1)/.test(this.baseUrl)) return undefined;
        return `${this.baseUrl}/api/billing/webhook`;
    }

    async getSubscription(userId) {
        const { rows } = await this.pool.query('SELECT * FROM subscriptions WHERE user_id = $1', [userId]);
        return rows[0] || null;
    }

    isProRow(row) {
        return Boolean(row && row.active_until && Number(row.active_until) + GRACE_MS > this.now());
    }

    async isPro(userId) {
        if (!userId) return false;
        return this.isProRow(await this.getSubscription(userId));
    }

    async getStatus(user) {
        let row = await this.getSubscription(user.id);
        // If the user just returned from checkout, sync the pending payment directly (webhook may lag).
        if (row && row.status === 'pending' && row.pending_payment_id && this.mollie.isConfigured()) {
            try {
                await this.processPayment(row.pending_payment_id);
                row = await this.getSubscription(user.id);
            } catch (err) {
                console.warn('⚠️ Billing status sync failed:', err.message);
            }
        }
        const pro = this.isProRow(row);
        return {
            plan: pro ? 'pro' : 'free',
            pro,
            status: row ? row.status : 'none',
            activeUntil: row && row.active_until ? Number(row.active_until) : null,
            renews: Boolean(pro && row.status === 'active' && row.mollie_subscription_id),
            price: { amount: 10, currency: 'EUR', interval: 'year' }
        };
    }

    /**
     * @param {object} user
     * @param {{lang?: string}} [opts] - site language, used for the Mollie checkout page and billing emails
     */
    async checkout(user, { lang } = {}) {
        lang = normalizeLang(lang);
        if (!this.mollie.isConfigured()) {
            const err = new Error('Payments are not configured');
            err.status = 503;
            throw err;
        }
        let row = await this.getSubscription(user.id);
        if (row && row.status === 'active' && row.mollie_subscription_id && this.isProRow(row)) {
            const err = new Error('Subscription already active');
            err.status = 409;
            throw err;
        }

        let customerId = row && row.mollie_customer_id;
        if (!customerId) {
            const customer = await this.mollie.createCustomer({
                name: user.name || user.email,
                email: user.email,
                metadata: { userId: user.id }
            });
            customerId = customer.id;
        }

        const payment = await this.mollie.createFirstPayment({
            customerId,
            amount: PRICE,
            description: 'Qopy Pro – Jahresabo (1 Jahr)',
            redirectUrl: `${this.accountUrl}?checkout=done`,
            webhookUrl: this.webhookUrl,
            locale: lang === 'en' ? 'en_US' : 'de_DE',
            metadata: { userId: user.id, kind: 'first' }
        });

        const ts = this.now();
        await this.pool.query(`
            INSERT INTO subscriptions (user_id, mollie_customer_id, status, pending_payment_id, created_at, updated_at, lang)
            VALUES ($1, $2, 'pending', $3, $4, $4, $5)
            ON CONFLICT (user_id) DO UPDATE SET
                mollie_customer_id = EXCLUDED.mollie_customer_id,
                lang = EXCLUDED.lang,
                status = CASE WHEN subscriptions.status = 'cancelled' OR subscriptions.status = 'none' OR subscriptions.status = 'pending'
                              THEN 'pending' ELSE subscriptions.status END,
                pending_payment_id = EXCLUDED.pending_payment_id,
                updated_at = EXCLUDED.updated_at
        `, [user.id, customerId, payment.id, ts, lang]);

        const checkoutUrl = payment._links && payment._links.checkout && payment._links.checkout.href;
        return { checkoutUrl };
    }

    /**
     * Handle a Mollie payment id (webhook or status sync). Always re-fetches the payment from
     * Mollie, so a forged webhook can't grant Pro. Idempotent via billing_payments.
     * @returns {Promise<string>} what happened (for logs/tests)
     */
    async processPayment(paymentId) {
        const payment = await this.mollie.getPayment(paymentId);
        const customerId = payment.customerId;
        if (!customerId) return 'ignored:no-customer';

        const { rows } = await this.pool.query('SELECT * FROM subscriptions WHERE mollie_customer_id = $1', [customerId]);
        const row = rows[0];
        if (!row) return 'ignored:unknown-customer';

        if (payment.status !== 'paid') {
            if (['failed', 'canceled', 'expired'].includes(payment.status) && row.pending_payment_id === payment.id) {
                await this.pool.query(
                    `UPDATE subscriptions SET status = CASE WHEN status = 'pending' THEN 'none' ELSE status END,
                     pending_payment_id = NULL, updated_at = $2 WHERE user_id = $1`,
                    [row.user_id, this.now()]
                );
            }
            return `status:${payment.status}`;
        }

        const ts = this.now();
        const inserted = await this.pool.query(`
            INSERT INTO billing_payments (payment_id, user_id, amount_value, amount_currency, sequence_type, mollie_subscription_id, paid_at, created_at)
            VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
            ON CONFLICT (payment_id) DO NOTHING
            RETURNING payment_id
        `, [
            payment.id, row.user_id, payment.amount && payment.amount.value, payment.amount && payment.amount.currency,
            payment.sequenceType || null, payment.subscriptionId || null,
            payment.paidAt ? Date.parse(payment.paidAt) : ts, ts
        ]);
        if (inserted.rows.length === 0) return 'duplicate';

        const base = Math.max(Number(row.active_until) || 0, ts);
        const activeUntil = base + YEAR_MS;
        const user = await this.getUserEmail(row.user_id);

        if (payment.sequenceType === 'first') {
            // Mandate is ready: create the yearly subscription, first charge at the end of the paid year.
            let subscriptionId = null;
            try {
                const sub = await this.mollie.createSubscription(customerId, {
                    amount: PRICE,
                    interval: '12 months',
                    description: `Qopy Pro Jahresabo ${new Date(ts).toISOString().slice(0, 10)}`,
                    startDate: new Date(activeUntil).toISOString().slice(0, 10),
                    webhookUrl: this.webhookUrl,
                    metadata: { userId: row.user_id }
                });
                subscriptionId = sub.id;
            } catch (err) {
                // Payment is booked either way; user keeps Pro for the paid year.
                console.error('❌ Creating Mollie subscription failed:', err.message);
            }
            await this.pool.query(`
                UPDATE subscriptions SET status = 'active', active_until = $2, mollie_subscription_id = $3,
                    pending_payment_id = NULL, updated_at = $4
                WHERE user_id = $1
            `, [row.user_id, activeUntil, subscriptionId, ts]);
            await this.safeEmail(() => user && this.email.sendSubscriptionActivated(user, activeUntil, this.accountUrl, row.lang));
            return 'activated';
        }

        // Recurring yearly charge from the subscription.
        await this.pool.query(
            `UPDATE subscriptions SET status = 'active', active_until = $2, updated_at = $3 WHERE user_id = $1`,
            [row.user_id, activeUntil, ts]
        );
        await this.safeEmail(() => user && this.email.sendSubscriptionRenewed(user, activeUntil, this.accountUrl, row.lang));
        return 'renewed';
    }

    async cancel(user, { lang } = {}) {
        const row = await this.getSubscription(user.id);
        if (!row || !row.mollie_subscription_id || row.status !== 'active') {
            const err = new Error('No active subscription');
            err.status = 404;
            throw err;
        }
        try {
            await this.mollie.cancelSubscription(row.mollie_customer_id, row.mollie_subscription_id);
        } catch (err) {
            // 404/410: already canceled at Mollie, which is what we want.
            if (err.status !== 404 && err.status !== 410) throw err;
        }
        await this.pool.query(
            `UPDATE subscriptions SET status = 'cancelled', mollie_subscription_id = NULL, updated_at = $2 WHERE user_id = $1`,
            [user.id, this.now()]
        );
        await this.safeEmail(() => this.email.sendSubscriptionCancelled(user.email, Number(row.active_until), this.accountUrl, lang ? normalizeLang(lang) : row.lang));
        return { activeUntil: Number(row.active_until) };
    }

    async getUserEmail(userId) {
        const { rows } = await this.pool.query('SELECT email FROM "user" WHERE id = $1', [userId]);
        return rows[0] ? rows[0].email : null;
    }

    async safeEmail(fn) {
        try {
            await fn();
        } catch (err) {
            console.warn('⚠️ Billing email failed:', err.message);
        }
    }
}

BillingService.YEAR_MS = YEAR_MS;
BillingService.GRACE_MS = GRACE_MS;

module.exports = BillingService;
