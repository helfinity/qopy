/*
 * Copyright (C) 2025 Qopy App
 * Account & billing routes (Qopy Pro, 10 €/year via Mollie)
 */

const path = require('path');
const { langFromHeaders } = require('../services/billing/EmailService');

/**
 * @param {import('express').Application} app
 * @param {object} deps
 * @param {import('../services/billing/BillingService')} deps.billing
 * @param {(req) => Promise<{user: object}|null>} deps.getSession
 */
function registerBillingRoutes(app, { billing, getSession }) {
    // Cookie-authenticated POSTs must be JSON: cross-site HTML forms can't send that
    // without a CORS preflight, which our CORS policy rejects (CSRF protection).
    function requireJson(req, res, next) {
        if (!req.is('application/json')) {
            return res.status(415).json({ error: 'Content-Type must be application/json' });
        }
        next();
    }

    async function requireUser(req, res, next) {
        const session = await getSession(req);
        if (!session || !session.user) {
            return res.status(401).json({ error: 'Not signed in' });
        }
        req.user = session.user;
        next();
    }

    function sendError(res, err, fallback) {
        const status = err.status && err.status < 500 ? err.status : (err.status === 503 ? 503 : 500);
        if (status >= 500) console.error(`❌ ${fallback}:`, err.message);
        res.status(status).json({ error: status >= 500 ? fallback : err.message });
    }

    app.get('/account', (req, res) => {
        res.sendFile(path.join(__dirname, '..', 'public', 'account.html'));
    });

    app.get('/api/billing/status', async (req, res) => {
        res.set('Cache-Control', 'no-store');
        const session = await getSession(req);
        if (!session || !session.user) {
            return res.json({ loggedIn: false, plan: 'free', pro: false, price: { amount: 10, currency: 'EUR', interval: 'year' } });
        }
        try {
            const status = await billing.getStatus(session.user);
            res.json({ loggedIn: true, email: session.user.email, ...status });
        } catch (err) {
            sendError(res, err, 'Could not load subscription');
        }
    });

    app.post('/api/billing/checkout', requireJson, requireUser, async (req, res) => {
        try {
            res.json(await billing.checkout(req.user, { lang: langFromHeaders((h) => req.get(h)) }));
        } catch (err) {
            sendError(res, err, 'Could not start checkout');
        }
    });

    app.post('/api/billing/cancel', requireJson, requireUser, async (req, res) => {
        try {
            res.json(await billing.cancel(req.user, { lang: langFromHeaders((h) => req.get(h)) }));
        } catch (err) {
            sendError(res, err, 'Could not cancel subscription');
        }
    });

    // Mollie webhook: body is "id=tr_..." (form-encoded). We re-fetch the payment from Mollie,
    // so the request itself is untrusted. Unknown ids get 200 so nothing leaks.
    app.post('/api/billing/webhook', async (req, res) => {
        const id = req.body && typeof req.body.id === 'string' ? req.body.id : '';
        if (!/^tr_[A-Za-z0-9]{1,64}$/.test(id)) {
            return res.status(200).end();
        }
        try {
            const result = await billing.processPayment(id);
            console.log(`💳 Mollie webhook ${id}: ${result}`);
            res.status(200).end();
        } catch (err) {
            if (err.status === 404) return res.status(200).end();
            console.error('❌ Mollie webhook failed:', err.message);
            res.status(500).end(); // Mollie retries
        }
    });
}

module.exports = { registerBillingRoutes };
