/*
 * Copyright (C) 2025 Qopy App
 * Minimal Mollie REST client (only the calls Qopy needs). https://docs.mollie.com/reference
 */

const MOLLIE_API_URL = 'https://api.mollie.com/v2';

class MollieClient {
    /**
     * @param {object} [opts]
     * @param {string} [opts.apiKey] - live_... or test_... key (MOLLIE_API_KEY)
     * @param {Function} [opts.fetchImpl]
     */
    constructor(opts = {}) {
        this.apiKey = opts.apiKey ?? process.env.MOLLIE_API_KEY;
        this.fetch = opts.fetchImpl ?? globalThis.fetch;
    }

    isConfigured() {
        return Boolean(this.apiKey);
    }

    async request(method, pathname, body) {
        if (!this.isConfigured()) throw new Error('MOLLIE_API_KEY not configured');
        const res = await this.fetch(`${MOLLIE_API_URL}${pathname}`, {
            method,
            headers: {
                Authorization: `Bearer ${this.apiKey}`,
                'Content-Type': 'application/json'
            },
            body: body ? JSON.stringify(body) : undefined
        });
        if (res.status === 204) return null;
        const data = await res.json().catch(() => ({}));
        if (!res.ok) {
            const err = new Error(`Mollie ${method} ${pathname} failed (${res.status}): ${data.detail || data.title || 'unknown error'}`);
            err.status = res.status;
            throw err;
        }
        return data;
    }

    createCustomer({ name, email, metadata }) {
        return this.request('POST', '/customers', { name, email, metadata });
    }

    createFirstPayment({ customerId, amount, description, redirectUrl, webhookUrl, metadata, locale }) {
        return this.request('POST', '/payments', {
            amount,
            description,
            redirectUrl,
            webhookUrl,
            metadata,
            ...(locale ? { locale } : {}),
            customerId,
            sequenceType: 'first'
        });
    }

    getPayment(paymentId) {
        return this.request('GET', `/payments/${encodeURIComponent(paymentId)}`);
    }

    createSubscription(customerId, { amount, interval, description, startDate, webhookUrl, metadata }) {
        return this.request('POST', `/customers/${encodeURIComponent(customerId)}/subscriptions`, {
            amount, interval, description, startDate, webhookUrl, metadata
        });
    }

    cancelSubscription(customerId, subscriptionId) {
        return this.request('DELETE', `/customers/${encodeURIComponent(customerId)}/subscriptions/${encodeURIComponent(subscriptionId)}`);
    }
}

module.exports = MollieClient;
