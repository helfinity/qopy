#!/usr/bin/env node
/*
 * Copyright (C) 2025 Qopy App
 * qopy CLI entry point.
 */
'use strict';

const { run } = require('../lib/cli');

run(process.argv.slice(2)).then(
  (code) => process.exit(code || 0),
  (err) => {
    process.stderr.write(`qopy: ${err && err.message ? err.message : err}\n`);
    if (process.env.QOPY_DEBUG && err && err.stack) process.stderr.write(err.stack + '\n');
    process.exit(1);
  }
);
