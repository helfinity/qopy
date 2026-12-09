/*
 * Copyright (C) 2025 Qopy App
 * Tiny i18n layer for the static pages (German / English).
 *
 * Load it synchronously in <head>, after /js/i18n-dict.js:
 *   <script src="/js/i18n-dict.js"></script>
 *   <script src="/js/i18n.js"></script>
 *
 * Markup:
 *   data-i18n="key"              -> textContent
 *   data-i18n-html="key"         -> innerHTML (only for trusted dictionary strings)
 *   data-i18n-attr="placeholder:key; aria-label:key2"  -> attributes
 *   data-lang="de" / data-lang="en"  -> whole blocks shown only in that language (long prose)
 *   <span data-lang-switch></span>   -> DE | EN switcher is rendered here
 *
 * The text written in the HTML is the page's source language (the initial
 * <html lang>). It is kept as fallback, so a missing key never blanks a label.
 *
 * Language choice: ?lang=de|en  >  localStorage 'qopy-lang'  >  browser language  >  en.
 * The choice is stored in localStorage only (no cookie), and every change fires
 * a 'qopy:langchange' event on document so scripts can re-render dynamic text.
 */
(function (global) {
    'use strict';

    var SUPPORTED = ['de', 'en'];
    var STORAGE_KEY = 'qopy-lang';
    var LOCALES = { de: 'de-DE', en: 'en-GB' };
    var dict = global.QOPY_I18N_DICT || { de: {}, en: {} };
    var root = document.documentElement;
    var sourceLang = (root.getAttribute('lang') || 'en').slice(0, 2).toLowerCase();
    if (SUPPORTED.indexOf(sourceLang) < 0) sourceLang = 'en';
    root.setAttribute('data-src-lang', sourceLang);

    function normalize(l) {
        l = String(l || '').slice(0, 2).toLowerCase();
        return SUPPORTED.indexOf(l) >= 0 ? l : null;
    }

    function readStored() {
        try { return normalize(global.localStorage.getItem(STORAGE_KEY)); } catch (e) { return null; }
    }

    function detect() {
        var fromUrl = null;
        try { fromUrl = normalize(new URLSearchParams(global.location.search).get('lang')); } catch (e) { /* old browser */ }
        if (fromUrl) {
            try { global.localStorage.setItem(STORAGE_KEY, fromUrl); } catch (e) { /* private mode */ }
            return fromUrl;
        }
        var stored = readStored();
        if (stored) return stored;
        var langs = global.navigator.languages || [global.navigator.language || ''];
        for (var i = 0; i < langs.length; i++) {
            var l = normalize(langs[i]);
            if (l) return l;
        }
        return 'en';
    }

    var current = detect();
    root.setAttribute('lang', current);

    // Hide blocks of the other language right away (before first paint) and style the switcher.
    var css = 'html[lang="de"] [data-lang="en"],html[lang="en"] [data-lang="de"]{display:none!important}' +
        '.lang-toggle{display:inline-flex;align-items:center;gap:2px;padding:2px;border:1px solid #d0d5dd;border-radius:999px;background:#fff;vertical-align:middle;flex:none}' +
        '.lang-toggle button{all:unset;cursor:pointer;font-family:inherit;font-size:12px;font-weight:600;line-height:1;letter-spacing:.04em;color:#475467;padding:6px 8px;border-radius:999px}' +
        '.lang-toggle button:hover{color:#0b1220}' +
        '.lang-toggle button[aria-pressed="true"]{background:#0b1220;color:#fff}' +
        '.lang-toggle button:focus-visible{outline:2px solid #1f45d1;outline-offset:1px}' +
        '.i18n-en-only{font-size:.9rem;color:#475467;background:#f2f4f7;border-radius:8px;padding:8px 12px;margin:0 0 1rem}';
    var style = document.createElement('style');
    style.setAttribute('data-i18n-style', '');
    style.textContent = css;
    (document.head || root).appendChild(style);

    /** Look up a key; {name} placeholders are filled from vars. */
    function t(key, vars) {
        var table = dict[current] || {};
        var s = Object.prototype.hasOwnProperty.call(table, key) ? table[key] : null;
        if (s == null) {
            var other = dict[current === 'de' ? 'en' : 'de'] || {};
            s = Object.prototype.hasOwnProperty.call(other, key) ? other[key] : key;
        }
        if (vars) {
            s = String(s).replace(/\{(\w+)\}/g, function (m, name) {
                return Object.prototype.hasOwnProperty.call(vars, name) ? vars[name] : m;
            });
        }
        return s;
    }

    /**
     * Translate an English message that came from the server API, if the dictionary
     * knows it (keys 'srv.<message>'). "Error: detail" is translated part by part.
     */
    function server(msg) {
        if (msg == null) return msg;
        msg = String(msg);
        if (has('srv.' + msg)) return dict[current]['srv.' + msg];
        return msg.split(': ').map(function (part) {
            return has('srv.' + part) ? dict[current]['srv.' + part] : part;
        }).join(': ');
    }

    function has(key) {
        return Object.prototype.hasOwnProperty.call(dict[current] || {}, key);
    }

    // Text in the element's source language, remembered the first time we touch it
    function translated(el, store, key, original) {
        if (el[store] === undefined) el[store] = original;
        if (current === sourceLang && !has(key)) return el[store];
        return has(key) ? dict[current][key] : el[store];
    }

    function apply(scope) {
        scope = scope || document;
        var i, el, nodes;

        nodes = scope.querySelectorAll('[data-i18n]');
        for (i = 0; i < nodes.length; i++) {
            el = nodes[i];
            el.textContent = translated(el, '_i18nText', el.getAttribute('data-i18n'), el.textContent);
        }

        nodes = scope.querySelectorAll('[data-i18n-html]');
        for (i = 0; i < nodes.length; i++) {
            el = nodes[i];
            el.innerHTML = translated(el, '_i18nHtml', el.getAttribute('data-i18n-html'), el.innerHTML);
        }

        nodes = scope.querySelectorAll('[data-i18n-attr]');
        for (i = 0; i < nodes.length; i++) {
            el = nodes[i];
            if (!el._i18nAttr) el._i18nAttr = {};
            var pairs = el.getAttribute('data-i18n-attr').split(';');
            for (var p = 0; p < pairs.length; p++) {
                var pair = pairs[p].split(':');
                if (pair.length < 2) continue;
                var attr = pair[0].trim();
                var key = pair.slice(1).join(':').trim();
                if (el._i18nAttr[attr] === undefined) el._i18nAttr[attr] = el.getAttribute(attr) || '';
                var val = has(key) ? dict[current][key] : el._i18nAttr[attr];
                el.setAttribute(attr, val);
            }
        }

        var titleKey = root.getAttribute('data-i18n-title');
        if (titleKey) {
            if (root._i18nTitle === undefined) root._i18nTitle = document.title;
            document.title = has(titleKey) ? dict[current][titleKey] : root._i18nTitle;
        }

        renderSwitchers(scope);
    }

    function renderSwitchers(scope) {
        var slots = (scope || document).querySelectorAll('[data-lang-switch]');
        for (var i = 0; i < slots.length; i++) {
            var slot = slots[i];
            if (!slot._i18nBuilt) {
                slot._i18nBuilt = true;
                slot.className += (slot.className ? ' ' : '') + 'lang-toggle';
                slot.setAttribute('role', 'group');
                SUPPORTED.forEach(function (l) {
                    var b = document.createElement('button');
                    b.type = 'button';
                    b.setAttribute('data-set-lang', l);
                    b.setAttribute('lang', l);
                    b.textContent = l.toUpperCase();
                    b.title = l === 'de' ? 'Deutsch' : 'English';
                    b.addEventListener('click', function () { setLang(l); });
                    slot.appendChild(b);
                });
            }
            slot.setAttribute('aria-label', t('i18n.switch.label'));
            var btns = slot.querySelectorAll('button[data-set-lang]');
            for (var j = 0; j < btns.length; j++) {
                btns[j].setAttribute('aria-pressed', btns[j].getAttribute('data-set-lang') === current ? 'true' : 'false');
            }
        }
    }

    function setLang(l) {
        l = normalize(l);
        if (!l) return;
        try { global.localStorage.setItem(STORAGE_KEY, l); } catch (e) { /* private mode */ }
        if (l === current) return;
        current = l;
        root.setAttribute('lang', l);
        apply(document);
        var ev;
        try { ev = new CustomEvent('qopy:langchange', { detail: { lang: l } }); } catch (e) {
            ev = document.createEvent('CustomEvent');
            ev.initCustomEvent('qopy:langchange', false, false, { lang: l });
        }
        document.dispatchEvent(ev);
    }

    global.QopyI18n = {
        t: t,
        has: has,
        server: server,
        apply: apply,
        setLang: setLang,
        lang: function () { return current; },
        locale: function () { return LOCALES[current]; },
        supported: SUPPORTED.slice()
    };
    // Short global helpers for the page scripts
    global.qT = t;
    global.qLocale = function () { return LOCALES[current]; };

    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', function () { apply(document); });
    } else {
        apply(document);
    }
})(window);
