/*
 * Copyright (C) 2025 Qopy App
 * Checks the German/English dictionary against every key the pages and scripts use.
 */
const fs = require('fs');
const path = require('path');

const PUBLIC = path.join(__dirname, '..', '..', 'public');
require(path.join(PUBLIC, 'js', 'i18n-dict.js'));
const DICT = globalThis.QOPY_I18N_DICT;

const read = (f) => fs.readFileSync(path.join(PUBLIC, f), 'utf8');
const htmlPages = fs.readdirSync(PUBLIC).filter((f) => f.endsWith('.html'));

function htmlKeys(html) {
    const keys = [];
    for (const m of html.matchAll(/data-i18n(?:-html)?="([^"]+)"/g)) keys.push(m[1]);
    for (const m of html.matchAll(/data-i18n-attr="([^"]+)"/g)) {
        for (const pair of m[1].split(';')) {
            const key = pair.split(':').slice(1).join(':').trim();
            if (key) keys.push(key);
        }
    }
    const title = html.match(/data-i18n-title="([^"]+)"/);
    if (title) keys.push(title[1]);
    return keys;
}

describe('i18n dictionary', () => {
    test('has German and English tables with string values', () => {
        for (const lang of ['de', 'en']) {
            expect(typeof DICT[lang]).toBe('object');
            for (const [k, v] of Object.entries(DICT[lang])) {
                expect(typeof v).toBe('string');
                expect(v.length).toBeGreaterThan(0);
                expect(k).toBe(k.trim());
            }
        }
    });

    test.each(htmlPages)('%s: every data-i18n key is translated into the other language', (page) => {
        const html = read(page);
        const keys = htmlKeys(html);
        if (!keys.length) return;
        const source = (html.match(/<html lang="(\w\w)/) || [])[1] || 'en';
        const target = source === 'de' ? 'en' : 'de';
        const missing = keys.filter((k) => !(k in DICT[target]));
        expect(missing).toEqual([]);
        // Pages that use keys must load the dictionary and the engine
        expect(html).toContain('<script src="/js/i18n-dict.js"></script>');
        expect(html).toContain('<script src="/js/i18n.js"></script>');
        expect(html).toContain('data-lang-switch');
    });

    test('every key used from JavaScript exists in both languages', () => {
        const files = ['script.js', 'file-upload.js', 'js/account.js', 'js/channel.js', 'js/device-approve.js', 'js/pro-features.js'];
        const missing = [];
        for (const f of files) {
            const src = read(f);
            for (const m of src.matchAll(/\b(?:qT|tr)\(\s*'([^']+)'/g)) {
                for (const lang of ['de', 'en']) if (!(m[1] in DICT[lang])) missing.push(`${f}: ${lang}.${m[1]}`);
            }
        }
        // pro-features keeps its keys in a table
        for (const k of ['exp.3d', 'exp.7d', 'exp.30d']) {
            for (const lang of ['de', 'en']) if (!(k in DICT[lang])) missing.push(`pro-features: ${lang}.${k}`);
        }
        expect(missing).toEqual([]);
    });

    test('ErrorMessages getters resolve through the dictionary in both languages', () => {
        const src = read('js/standalone/ErrorMessages.js');
        const missing = [];
        for (const g of src.matchAll(/group\('(\w+)', \[([^\]]*)\]/g)) {
            for (const k of g[2].matchAll(/'(\w+)'/g)) {
                for (const lang of ['de', 'en']) if (!(`${g[1]}.${k[1]}` in DICT[lang])) missing.push(`${lang}.${g[1]}.${k[1]}`);
            }
        }
        expect(missing).toEqual([]);
    });

    test('placeholders match between German and English', () => {
        const vars = (s) => (s.match(/\{\w+\}/g) || []).sort().join(',');
        const diff = Object.keys(DICT.en)
            .filter((k) => k in DICT.de && vars(DICT.en[k]) !== vars(DICT.de[k]));
        expect(diff).toEqual([]);
    });
});
