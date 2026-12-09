/*
 * Copyright (C) 2025 Qopy App
 * Explicit static routes for root assets and icon aliases (favicon.ico ->
 * Favicon.png). Page assets are referenced with absolute paths, so no /clip/-
 * prefixed asset routes are needed; everything else is served by express.static.
 */

const path = require('path');

/**
 * Register static file routes
 * @param {import('express').Application} app
 */
function registerStaticRoutes(app) {
    const publicDir = path.join(__dirname, '..', 'public');

    app.get('/script.js', (req, res) => {
        res.sendFile(path.join(publicDir, 'script.js'));
    });
    app.get('/styles.css', (req, res) => {
        res.sendFile(path.join(publicDir, 'styles.css'));
    });
    app.get('/index.html', (req, res) => {
        res.sendFile(path.join(publicDir, 'index.html'));
    });
    app.get('/admin.html', (req, res) => {
        res.sendFile(path.join(publicDir, 'admin.html'));
    });

    app.get('/qrcode.min.js', (req, res) => {
        res.sendFile(path.join(publicDir, 'qrcode.min.js'));
    });

    // The German feature page is now part of the bilingual /features.html
    app.get('/features-de.html', (req, res) => {
        res.redirect(301, '/features.html?lang=de');
    });

    app.get('/favicon.ico', (req, res) => {
        res.sendFile(path.join(publicDir, 'logos', 'Favicon.png'));
    });
    app.get('/apple-touch-icon.png', (req, res) => {
        res.sendFile(path.join(publicDir, 'logos', 'Favicon.png'));
    });
}

module.exports = { registerStaticRoutes };
