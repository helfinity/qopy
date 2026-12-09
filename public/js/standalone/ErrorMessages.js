/*
 * Copyright (C) 2025 Qopy App
 * Centralized error messages - standalone version for plain scripts.
 * The texts live in /js/i18n-dict.js (keys err.*, info.*, success.*); each property
 * is a getter, so it always returns the text in the current language.
 */
(function (global) {
    'use strict';
    function group(prefix, keys) {
        const obj = {};
        keys.forEach((k) => {
            Object.defineProperty(obj, k, {
                enumerable: true,
                get: () => (global.QopyI18n ? global.QopyI18n.t(prefix + '.' + k) : prefix + '.' + k)
            });
        });
        return Object.freeze(obj);
    }
    global.ERROR_MESSAGES = group('err', [
        'ACCESS_DENIED',
        'ACCESS_DENIED_FILE',
        'ACCESS_DENIED_PASSWORD',
        'INVALID_CREDENTIALS',
        'AUTHENTICATION_FAILED',
        'FILE_NOT_FOUND',
        'CLIP_NOT_FOUND',
        'FAILED_TO_LOAD_FILE',
        'FAILED_TO_ACCESS_FILE',
        'FAILED_TO_RETRIEVE',
        'FAILED_TO_SHARE',
        'DECRYPTION_FAILED',
        'ENCRYPTION_FAILED',
        'INVALID_PASSWORD',
        'UPLOAD_FAILED',
        'DOWNLOAD_FAILED',
        'FILE_TOO_LARGE',
        'INVALID_FILE_TYPE',
        'SERVER_ERROR',
        'NETWORK_ERROR',
        'TIMEOUT_ERROR',
        'UNKNOWN_ERROR',
        'OPERATION_FAILED',
        'VALIDATION_FAILED'
    ]);
    global.INFO_MESSAGES = group('info', [
        'FILE_PASSWORD_REQUIRED',
        'PASSWORD_REQUIRED'
    ]);
    global.SUCCESS_MESSAGES = group('success', [
        'CONTENT_SHARED',
        'CONTENT_RETRIEVED',
        'FILE_UPLOADED',
        'FILE_DOWNLOADED',
        'CLIPBOARD_COPIED',
        'OPERATION_SUCCESSFUL'
    ]);
})(typeof window !== 'undefined' ? window : globalThis);
