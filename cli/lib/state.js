/*
 * Copyright (C) 2025 Qopy App
 * qopy CLI - local state (session token, device credentials, channel key).
 * Stored in $QOPY_CONFIG_DIR or ~/.config/qopy/state.json with mode 0600.
 */
'use strict';

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

function configDir() {
  if (process.env.QOPY_CONFIG_DIR) return process.env.QOPY_CONFIG_DIR;
  if (process.platform === 'win32' && process.env.APPDATA)
    return path.join(process.env.APPDATA, 'qopy');
  return path.join(process.env.XDG_CONFIG_HOME || path.join(os.homedir(), '.config'), 'qopy');
}

function statePath() {
  return path.join(configDir(), 'state.json');
}

function loadState() {
  try {
    return JSON.parse(fs.readFileSync(statePath(), 'utf8'));
  } catch {
    return {};
  }
}

function saveState(state) {
  const file = statePath();
  fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
  const tmp = file + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(state, null, 2), { mode: 0o600 });
  fs.renameSync(tmp, file);
}

module.exports = { loadState, saveState, statePath, configDir };
