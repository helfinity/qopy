/*
 * Copyright (C) 2025 Qopy App
 * qopy CLI - command parsing and output.
 */
'use strict';

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { parseArgs } = require('node:util');
const { createClient, parseShareRef, EXPIRATIONS } = require('./share');
const { createChannelClient } = require('./channel');
const { loadState, saveState, statePath } = require('./state');

const VERSION = require('../package.json').version;
const SHORT_CODE_RE = /^[0-9A-Za-z]{4,5}$/;

const HELP = `qopy ${VERSION} - send secrets and files end-to-end encrypted

Usage:
  qopy send [FILE] [options]       Send a file, or text from stdin / --text
  qopy get [CODE|LINK] [options]   Receive by short code (channel) or link
  qopy ls                          List items in your device channel
  qopy rm CODE                     Delete an item from your channel

Device channel (requires a qopy account with subscription):
  qopy login                       Log in via code confirmed in your browser
  qopy pair [PAIRING-CODE]         Pair this device (no code: create your channel)
  qopy pair --show                 Show the pairing code for adding another device
  qopy devices                     List paired devices
  qopy revoke DEVICE-ID            Revoke a device
  qopy logout                      Unpair this device and log out
  qopy whoami                      Show the logged-in account

Options:
  -t, --text TEXT        Text to send (instead of a file or stdin)
  -e, --expire TIME      ${EXPIRATIONS.join(', ')} (default 24hr;
                         3d/7d/30d need Pro; channel items: up to 7d)
  -1, --once             Delete after the first download
  -p, --password PW      Extra password for links (not with --quick)
  -q, --quick            Quick Share: short 6+6 character code, 5 minutes
  -l, --link             Create a link even if this device is paired
  -o, --output PATH      Where to save a received file ("-" for stdout)
  -n, --name NAME        Device name when pairing (default: hostname)
  -s, --server URL       qopy server (default $QOPY_SERVER or https://qopy.app)
  -h, --help / -v, --version

Links carry the decryption key after "#". Anyone with the full link can read
the content, so send it over a channel you trust. Short channel codes are only
usable by your own paired devices.
`;

function readStdin() {
  return new Promise((resolve, reject) => {
    const chunks = [];
    process.stdin.on('data', (c) => chunks.push(c));
    process.stdin.on('end', () => resolve(Buffer.concat(chunks)));
    process.stdin.on('error', reject);
  });
}

function guessMime(filename) {
  const ext = path.extname(filename).toLowerCase();
  const map = {
    '.txt': 'text/plain',
    '.md': 'text/markdown',
    '.json': 'application/json',
    '.pdf': 'application/pdf',
    '.png': 'image/png',
    '.jpg': 'image/jpeg',
    '.jpeg': 'image/jpeg',
    '.gif': 'image/gif',
    '.webp': 'image/webp',
    '.zip': 'application/zip',
    '.gz': 'application/gzip',
    '.csv': 'text/csv',
    '.html': 'text/html',
    '.svg': 'image/svg+xml',
    '.mp4': 'video/mp4',
    '.mp3': 'audio/mpeg',
    '.docx': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    '.xlsx': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
  };
  return map[ext] || 'application/octet-stream';
}

/** Strip any path components and control characters from a server-provided filename. */
function safeFilename(name) {
  const base = path
    .basename(String(name || 'qopy-download'))
    .replace(/[\x00-\x1f\x7f]/g, '')
    .replace(/^\.+/, '');
  return base || 'qopy-download';
}

function uniquePath(p) {
  if (!fs.existsSync(p)) return p;
  const { dir, name, ext } = path.parse(p);
  for (let i = 1; i < 1000; i++) {
    const candidate = path.join(dir, `${name} (${i})${ext}`);
    if (!fs.existsSync(candidate)) return candidate;
  }
  throw new Error(`Refusing to overwrite ${p}`);
}

function formatSize(n) {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / 1024 / 1024).toFixed(1)} MB`;
}

function formatExpiry(ms) {
  const mins = Math.max(0, Math.round((ms - Date.now()) / 60000));
  if (mins < 60) return `${mins} min`;
  if (mins < 60 * 48) return `${Math.round(mins / 60)} h`;
  return `${Math.round(mins / 1440)} d`;
}

async function promptLine(question) {
  const rl = require('node:readline').createInterface({
    input: process.stdin,
    output: process.stderr
  });
  return new Promise((resolve) =>
    rl.question(question, (a) => {
      rl.close();
      resolve(a.trim());
    })
  );
}

function writeOutput(out, { data, filename, isText, text }, io) {
  if (isText && !out) {
    io.stdout.write(text.endsWith('\n') ? text : text + '\n');
    return null;
  }
  const bytes = isText ? Buffer.from(text) : Buffer.from(data);
  if (out === '-') {
    io.stdout.write(bytes);
    return null;
  }
  let target;
  if (!out) target = uniquePath(safeFilename(filename));
  else if (fs.existsSync(out) && fs.statSync(out).isDirectory())
    target = uniquePath(path.join(out, safeFilename(filename)));
  else target = out; // explicitly named by the user
  fs.writeFileSync(target, bytes, { mode: 0o600 });
  return target;
}

async function run(
  argv,
  io = { stdout: process.stdout, stderr: process.stderr, stdin: process.stdin }
) {
  const { values, positionals } = parseArgs({
    args: argv,
    allowPositionals: true,
    options: {
      text: { type: 'string', short: 't' },
      expire: { type: 'string', short: 'e' },
      once: { type: 'boolean', short: '1' },
      password: { type: 'string', short: 'p' },
      quick: { type: 'boolean', short: 'q' },
      link: { type: 'boolean', short: 'l' },
      output: { type: 'string', short: 'o' },
      name: { type: 'string', short: 'n' },
      server: { type: 'string', short: 's' },
      show: { type: 'boolean' },
      help: { type: 'boolean', short: 'h' },
      version: { type: 'boolean', short: 'v' }
    }
  });

  if (values.version) {
    io.stdout.write(VERSION + '\n');
    return 0;
  }
  const [cmd, ...rest] = positionals;
  if (values.help || !cmd || cmd === 'help') {
    io.stdout.write(HELP);
    return 0;
  }

  const state = loadState();
  const server = values.server || process.env.QOPY_SERVER || state.server || 'https://qopy.app';
  if (state.server && values.server && values.server !== state.server && state.sessionToken) {
    throw new Error(
      `This device is logged in to ${state.server}. Run qopy logout first to switch servers.`
    );
  }
  // When logged in, links are created with the account (enables Pro expirations like 7d)
  const anon = createClient({
    server,
    headers: state.sessionToken ? { Authorization: `Bearer ${state.sessionToken}` } : {}
  });
  const persist = async (s) => {
    s.server = s.sessionToken ? server : s.server;
    saveState(s);
  };
  const channel = createChannelClient({ server, state, saveState: persist });
  const paired = !!(state.sessionToken && state.channelKey && state.deviceId);
  const err = (s) => io.stderr.write(s + '\n');

  switch (cmd) {
    case 'send':
    case 's': {
      const file = rest[0];
      let isText = true,
        data,
        filename,
        mimeType;
      if (values.text !== undefined) {
        data = values.text;
      } else if (file && file !== '-') {
        const st = fs.statSync(file);
        if (!st.isFile()) throw new Error(`${file} is not a file`);
        data = fs.readFileSync(file);
        filename = path.basename(file);
        mimeType = guessMime(filename);
        isText = false;
      } else if (!io.stdin.isTTY) {
        data = (await readStdin()).toString('utf8');
      } else {
        data = await promptLine('Text to send: ');
      }

      const useChannel = paired && !values.link && !values.quick && !values.password;
      if (useChannel) {
        const res = await channel.send(
          data,
          isText ? { kind: 'text' } : { kind: 'file', filename, mimeType },
          {
            expiration: values.expire || '24hr',
            once: !!values.once
          }
        );
        io.stdout.write(res.code + '\n');
        err(
          `Sent to your devices. Receive with: qopy get ${res.code}  (expires in ${formatExpiry(res.expiresAt)})`
        );
        return 0;
      }
      const opts = {
        expiration: values.expire || '24hr',
        oneTime: !!values.once,
        quickShare: !!values.quick,
        password: values.password
      };
      const res = isText
        ? await anon.sendText(data, opts)
        : await anon.sendFile(data, { ...opts, filename, mimeType });
      io.stdout.write(res.url + '\n');
      if (values.quick)
        err(`Quick Share code: ${res.clipId}  secret: ${res.secret}  (valid 5 min)`);
      else
        err(
          `Expires in ${formatExpiry(res.expiresAt)}${values.once ? ', deleted after first download' : ''}${values.password ? ', password required' : ''}.`
        );
      return 0;
    }

    case 'get':
    case 'g': {
      const ref = rest[0];
      if (!ref || (SHORT_CODE_RE.test(ref) && !ref.includes('#'))) {
        if (!paired)
          throw new Error(
            ref
              ? 'Short codes need a paired device (qopy login, then qopy pair). For links, pass the full link.'
              : 'Usage: qopy get CODE|LINK'
          );
        const { code, meta, data } = await channel.get(ref);
        const isText = meta.kind === 'text';
        const saved = writeOutput(
          values.output,
          {
            data,
            filename: meta.filename,
            isText,
            text: isText ? new TextDecoder().decode(data) : null
          },
          io
        );
        if (saved) err(`Saved ${code} to ${saved} (${formatSize(data.length)})`);
        return 0;
      }
      let { clipId, secret } = parseShareRef(ref);
      if (!secret && clipId.length === 6)
        secret = (await promptLine('Quick Share secret: ')).toUpperCase();
      let password = values.password;
      let res;
      try {
        res = await anon.get({ clipId, secret }, { password });
      } catch (e) {
        if (e.status === 401 && !password && io.stdin.isTTY) {
          password = await promptLine('Password: ');
          res = await anon.get({ clipId, secret }, { password });
        } else throw e;
      }
      if (res.type === 'text') {
        writeOutput(values.output, { isText: true, text: res.text }, io);
      } else {
        const saved = writeOutput(
          values.output,
          { data: res.data, filename: res.metadata.filename },
          io
        );
        if (saved) err(`Saved to ${saved} (${formatSize(res.data.length)})`);
      }
      return 0;
    }

    case 'ls':
    case 'list': {
      const items = await channel.list();
      if (!items.length) {
        err('Your channel is empty.');
        return 0;
      }
      for (const it of items) {
        io.stdout.write(
          `${it.code}  ${formatSize(it.size).padStart(9)}  from ${it.fromDevice || '?'}  expires in ${formatExpiry(it.expiresAt)}${it.once ? '  (once)' : ''}\n`
        );
      }
      return 0;
    }

    case 'rm': {
      if (!rest[0]) throw new Error('Usage: qopy rm CODE');
      await channel.remove(rest[0]);
      err(`Deleted ${rest[0].toUpperCase()}`);
      return 0;
    }

    case 'login': {
      const user = await channel.login({
        onCode: async (d) => {
          err(
            `Open ${d.verification_uri_complete || d.verification_uri} and confirm the code: ${d.user_code}`
          );
          err('Waiting for confirmation...');
        }
      });
      err(`Logged in as ${user.email || user.name || user.id}.`);
      if (!state.channelKey)
        err('Next: qopy pair (first device) or qopy pair <PAIRING-CODE> (from a paired device).');
      return 0;
    }

    case 'pair': {
      if (values.show) {
        const code = await channel.pairingCode();
        io.stdout.write(code + '\n');
        err(
          'Enter this code on the new device (qopy pair <code>, or "Gerät koppeln" in the browser).'
        );
        err(
          'Anyone with this code and access to your account can read your channel, so keep it private.'
        );
        return 0;
      }
      const name = values.name || `${os.hostname()} (CLI)`;
      const res = await channel.pair({ code: rest.join(' ') || undefined, name });
      err(
        res.created
          ? `Channel created. This device is "${name}". Add more devices with: qopy pair --show`
          : `Paired as "${name}".`
      );
      return 0;
    }

    case 'devices': {
      const list = await channel.devices();
      for (const d of list) {
        io.stdout.write(
          `${d.id}  ${d.name}${d.current ? '  (this device)' : ''}  last seen ${d.lastSeenAt ? new Date(d.lastSeenAt).toLocaleString() : '-'}\n`
        );
      }
      return 0;
    }

    case 'revoke': {
      if (!rest[0]) throw new Error('Usage: qopy revoke DEVICE-ID');
      await channel.revoke(rest[0]);
      err(`Revoked ${rest[0]}`);
      return 0;
    }

    case 'whoami': {
      const user = await channel.whoami();
      io.stdout.write(`${user.email || user.name || user.id}\n`);
      if (paired) err(`Paired as "${state.deviceName}" (${state.deviceId})`);
      return 0;
    }

    case 'logout': {
      await channel.logout();
      err('Logged out and unpaired this device.');
      return 0;
    }

    default:
      throw new Error(`Unknown command "${cmd}". Run qopy --help`);
  }
}

module.exports = { run, safeFilename, statePath };
