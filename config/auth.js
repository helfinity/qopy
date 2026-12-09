/*
 * Copyright (C) 2025 Qopy App
 * User accounts with Better Auth (https://better-auth.com): passwordless login via magic link.
 * Better Auth is ESM-only, so it is loaded with dynamic import() from this CommonJS app.
 */

const { langFromHeaders } = require('../services/billing/EmailService');

/**
 * @param {object} deps
 * @param {import('pg').Pool} deps.pool - shared PostgreSQL pool (Better Auth creates its own tables)
 * @param {import('../services/billing/EmailService')} deps.email
 * @param {string} deps.baseUrl
 * @returns {Promise<{auth: object, handler: Function, getSession: (req) => Promise<object|null>}>}
 */
async function createAuth({ pool, email, baseUrl }) {
    const { betterAuth } = await import('better-auth');
    const { magicLink, bearer, deviceAuthorization } = await import('better-auth/plugins');
    const { toNodeHandler, fromNodeHeaders } = await import('better-auth/node');
    const { getMigrations } = await import('better-auth/db/migration');

    const secret = process.env.BETTER_AUTH_SECRET;
    if (!secret && process.env.NODE_ENV === 'production') {
        throw new Error('BETTER_AUTH_SECRET is required in production');
    }

    const options = {
        appName: 'Qopy',
        baseURL: baseUrl,
        basePath: '/api/auth',
        secret: secret || 'qopy-dev-secret-change-me-qopy-dev-secret',
        database: pool,
        trustedOrigins: [baseUrl],
        session: {
            expiresIn: 60 * 60 * 24 * 30, // 30 days
            updateAge: 60 * 60 * 24
        },
        advanced: {
            useSecureCookies: baseUrl.startsWith('https://'),
            // Railway (and most PaaS proxies) pass the client IP in X-Forwarded-For; used for rate limiting.
            ipAddress: { ipAddressHeaders: ['x-forwarded-for'] }
        },
        rateLimit: { enabled: true, window: 60, max: 30 },
        plugins: [
            // CLI login: "qopy login" shows a code, the user confirms it at /device in the browser.
            // The returned session token is then sent as "Authorization: Bearer ..." (bearer plugin).
            deviceAuthorization({
                verificationUri: '/device',
                expiresIn: '15m',
                interval: '5s',
                validateClient: (clientId) => clientId === 'qopy-cli'
            }),
            bearer(),
            magicLink({
                expiresIn: 15 * 60,
                storeToken: 'hashed',
                sendMagicLink: async ({ email: to, url }, ctx) => {
                    // Email in the language the site was used in (account.js sends X-Qopy-Lang)
                    const headers = ctx && (ctx.headers || (ctx.request && ctx.request.headers));
                    const lang = langFromHeaders((name) => (headers && typeof headers.get === 'function' ? headers.get(name) : null));
                    await email.sendMagicLink(to, url, lang);
                }
            })
        ]
    };

    // Create/upgrade Better Auth tables (user, session, account, verification). Idempotent.
    const { runMigrations } = await getMigrations(options);
    await runMigrations();

    const auth = betterAuth(options);

    async function getSession(req) {
        try {
            return await auth.api.getSession({ headers: fromNodeHeaders(req.headers) });
        } catch (err) {
            return null;
        }
    }

    return { auth, handler: toNodeHandler(auth), getSession };
}

module.exports = { createAuth };
