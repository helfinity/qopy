/*
 * Copyright (C) 2025 Qopy App
 * Transactional email via Lettermint (EU email provider, https://lettermint.co).
 */

const LETTERMINT_API_URL = 'https://api.lettermint.co/v1/send';

function escapeHtml(value) {
    return String(value)
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;');
}

// Texts per language. German is the default (existing behaviour); English is used when
// the user chose English on the site (X-Qopy-Lang header) or the browser asks for it.
const TEXTS = {
    de: {
        htmlLang: 'de',
        locale: 'de-DE',
        footer: 'Qopy – sicher und verschlüsselt teilen. Diese E-Mail wurde automatisch versendet.',
        buttonFallback: 'Falls der Button nicht funktioniert:',
        toAccount: 'Zum Konto',
        magicSubject: 'Dein Anmeldelink für Qopy',
        magicText: (url) => `Hallo,\n\nmit diesem Link meldest du dich bei Qopy an (gültig für 15 Minuten):\n${url}\n\nWenn du das nicht angefordert hast, ignoriere diese E-Mail einfach.`,
        magicTitle: 'Bei Qopy anmelden',
        magicIntro: 'Mit diesem Link meldest du dich bei Qopy an. Er ist 15 Minuten gültig und nur einmal verwendbar.',
        magicButton: 'Jetzt anmelden',
        magicIgnore: 'Wenn du das nicht angefordert hast, ignoriere diese E-Mail einfach.',
        activatedSubject: 'Qopy Pro ist aktiv',
        activatedText: (date, url) => `Danke für dein Qopy Pro Abo!\n\nDein Abo (10 € pro Jahr) ist aktiv bis ${date} und verlängert sich automatisch. Kündigen kannst du jederzeit unter ${url}`,
        activatedTitle: 'Danke! Qopy Pro ist aktiv',
        activatedBody: (date) => `<p>Dein Abo (10 € pro Jahr) ist aktiv bis <strong>${escapeHtml(date)}</strong> und verlängert sich automatisch um ein Jahr.</p>` +
            '<p>Kündigen kannst du jederzeit in deinem Konto. Du behältst Pro dann bis zum Ende des bezahlten Zeitraums.</p>',
        renewedSubject: 'Qopy Pro wurde verlängert',
        renewedText: (date, url) => `Dein Qopy Pro Abo wurde um ein Jahr verlängert und ist jetzt aktiv bis ${date}. Konto: ${url}`,
        renewedTitle: 'Qopy Pro wurde verlängert',
        renewedBody: (date) => `<p>Wir haben 10 € abgebucht. Dein Abo ist jetzt aktiv bis <strong>${escapeHtml(date)}</strong>.</p>`,
        cancelledSubject: 'Qopy Pro gekündigt',
        cancelledText: (date, url) => `Dein Qopy Pro Abo ist gekündigt. Du kannst Pro noch bis ${date} nutzen. Konto: ${url}`,
        cancelledTitle: 'Dein Abo ist gekündigt',
        cancelledBody: (date) => `<p>Schade, dass du gehst. Du kannst Qopy Pro noch bis <strong>${escapeHtml(date)}</strong> nutzen, danach wird nichts mehr abgebucht.</p>`
    },
    en: {
        htmlLang: 'en',
        locale: 'en-GB',
        footer: 'Qopy – share securely and encrypted. This email was sent automatically.',
        buttonFallback: 'If the button does not work:',
        toAccount: 'Go to your account',
        magicSubject: 'Your Qopy sign-in link',
        magicText: (url) => `Hello,\n\nuse this link to sign in to Qopy (valid for 15 minutes):\n${url}\n\nIf you did not request this, just ignore this email.`,
        magicTitle: 'Sign in to Qopy',
        magicIntro: 'Use this link to sign in to Qopy. It is valid for 15 minutes and works only once.',
        magicButton: 'Sign in now',
        magicIgnore: 'If you did not request this, just ignore this email.',
        activatedSubject: 'Qopy Pro is active',
        activatedText: (date, url) => `Thank you for subscribing to Qopy Pro!\n\nYour subscription (€10 per year) is active until ${date} and renews automatically. You can cancel any time at ${url}`,
        activatedTitle: 'Thank you! Qopy Pro is active',
        activatedBody: (date) => `<p>Your subscription (€10 per year) is active until <strong>${escapeHtml(date)}</strong> and renews automatically for another year.</p>` +
            '<p>You can cancel any time in your account. You keep Pro until the end of the paid period.</p>',
        renewedSubject: 'Qopy Pro has been renewed',
        renewedText: (date, url) => `Your Qopy Pro subscription has been renewed for one year and is now active until ${date}. Account: ${url}`,
        renewedTitle: 'Qopy Pro has been renewed',
        renewedBody: (date) => `<p>We charged €10. Your subscription is now active until <strong>${escapeHtml(date)}</strong>.</p>`,
        cancelledSubject: 'Qopy Pro cancelled',
        cancelledText: (date, url) => `Your Qopy Pro subscription is cancelled. You can keep using Pro until ${date}. Account: ${url}`,
        cancelledTitle: 'Your subscription is cancelled',
        cancelledBody: (date) => `<p>Sorry to see you go. You can keep using Qopy Pro until <strong>${escapeHtml(date)}</strong>; nothing more will be charged after that.</p>`
    }
};

/** 'de' or 'en'; anything else falls back to German. */
function normalizeLang(lang) {
    return lang === 'en' ? 'en' : 'de';
}

/**
 * Language for an email from request headers: the site's language switch sends X-Qopy-Lang,
 * otherwise the browser's Accept-Language decides. Default German.
 * @param {(name: string) => (string|null|undefined)} getHeader
 */
function langFromHeaders(getHeader) {
    const explicit = String(getHeader('x-qopy-lang') || '').slice(0, 2).toLowerCase();
    if (explicit === 'de' || explicit === 'en') return explicit;
    const accept = String(getHeader('accept-language') || '').trim().slice(0, 2).toLowerCase();
    return accept === 'en' ? 'en' : 'de';
}

function layout(t, title, bodyHtml) {
    return `<!DOCTYPE html><html lang="${t.htmlLang}"><body style="margin:0;background:#f4f5f7;font-family:-apple-system,Segoe UI,Roboto,sans-serif;color:#1f2937">
<div style="max-width:520px;margin:32px auto;background:#fff;border-radius:12px;padding:32px">
<h1 style="font-size:20px;margin:0 0 16px">${escapeHtml(title)}</h1>
${bodyHtml}
<p style="font-size:12px;color:#6b7280;margin-top:32px">${escapeHtml(t.footer)}</p>
</div></body></html>`;
}

function button(t, url, label) {
    return `<p style="margin:24px 0"><a href="${escapeHtml(url)}" style="background:#2563eb;color:#fff;text-decoration:none;padding:12px 20px;border-radius:8px;display:inline-block">${escapeHtml(label)}</a></p>
<p style="font-size:12px;color:#6b7280;word-break:break-all">${escapeHtml(t.buttonFallback)} ${escapeHtml(url)}</p>`;
}

class EmailService {
    /**
     * @param {object} [opts]
     * @param {string} [opts.apiToken] - Lettermint project token (LETTERMINT_API_TOKEN)
     * @param {string} [opts.from] - Sender, e.g. "Qopy <noreply@qopy.app>" (LETTERMINT_FROM)
     * @param {string} [opts.route] - Lettermint outbound route slug (LETTERMINT_ROUTE); default route if unset
     * @param {string} [opts.replyTo] - Reply-To address (LETTERMINT_REPLY_TO); qopy.app receives no mail
     * @param {Function} [opts.fetchImpl] - fetch implementation (for tests)
     */
    constructor(opts = {}) {
        this.apiToken = opts.apiToken ?? process.env.LETTERMINT_API_TOKEN;
        this.from = opts.from ?? process.env.LETTERMINT_FROM ?? 'Qopy <noreply@qopy.app>';
        this.route = opts.route ?? process.env.LETTERMINT_ROUTE ?? '';
        this.replyTo = opts.replyTo ?? process.env.LETTERMINT_REPLY_TO ?? 'qopy@helfinity.de';
        this.fetch = opts.fetchImpl ?? globalThis.fetch;
    }

    isConfigured() {
        return Boolean(this.apiToken);
    }

    async send({ to, subject, html, text }) {
        if (!this.isConfigured()) {
            // Never log the email body: magic links are credentials.
            console.warn(`⚠️ LETTERMINT_API_TOKEN not set, email "${subject}" not sent`);
            return { sent: false };
        }
        const res = await this.fetch(LETTERMINT_API_URL, {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
                'x-lettermint-token': this.apiToken
            },
            body: JSON.stringify({
                from: this.from,
                to: [to],
                subject,
                html,
                text,
                ...(this.replyTo ? { reply_to: [this.replyTo] } : {}),
                ...(this.route ? { route: this.route } : {})
            })
        });
        if (!res.ok) {
            const detail = await res.text().catch(() => '');
            throw new Error(`Lettermint send failed (${res.status}): ${detail.slice(0, 200)}`);
        }
        return { sent: true };
    }

    sendMagicLink(to, url, lang) {
        const t = TEXTS[normalizeLang(lang)];
        return this.send({
            to,
            subject: t.magicSubject,
            text: t.magicText(url),
            html: layout(t, t.magicTitle,
                `<p>${escapeHtml(t.magicIntro)}</p>` +
                button(t, url, t.magicButton) +
                `<p>${escapeHtml(t.magicIgnore)}</p>`)
        });
    }

    sendSubscriptionActivated(to, activeUntil, accountUrl, lang) {
        const t = TEXTS[normalizeLang(lang)];
        const date = new Date(activeUntil).toLocaleDateString(t.locale);
        return this.send({
            to,
            subject: t.activatedSubject,
            text: t.activatedText(date, accountUrl),
            html: layout(t, t.activatedTitle, t.activatedBody(date) + button(t, accountUrl, t.toAccount))
        });
    }

    sendSubscriptionRenewed(to, activeUntil, accountUrl, lang) {
        const t = TEXTS[normalizeLang(lang)];
        const date = new Date(activeUntil).toLocaleDateString(t.locale);
        return this.send({
            to,
            subject: t.renewedSubject,
            text: t.renewedText(date, accountUrl),
            html: layout(t, t.renewedTitle, t.renewedBody(date) + button(t, accountUrl, t.toAccount))
        });
    }

    sendSubscriptionCancelled(to, activeUntil, accountUrl, lang) {
        const t = TEXTS[normalizeLang(lang)];
        const date = new Date(activeUntil).toLocaleDateString(t.locale);
        return this.send({
            to,
            subject: t.cancelledSubject,
            text: t.cancelledText(date, accountUrl),
            html: layout(t, t.cancelledTitle, t.cancelledBody(date) + button(t, accountUrl, t.toAccount))
        });
    }
}

module.exports = EmailService;
module.exports.langFromHeaders = langFromHeaders;
module.exports.normalizeLang = normalizeLang;
