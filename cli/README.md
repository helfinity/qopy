# qopy-cli

Send secrets and files end-to-end encrypted with [qopy.app](https://qopy.app) from your terminal.
Zero dependencies, Node.js 20+.

```bash
npm i -g qopy-cli        # or: npx qopy-cli send ...
```

## Share with anyone (links)

```bash
qopy send report.pdf                 # prints a link, valid 24 h
echo "db-password" | qopy send -1    # text from stdin, deleted after first view
qopy send -t "hello" -p extra-pw     # link + password
qopy send -q -t "quick"              # Quick Share: 6+6 characters, 5 minutes
qopy get "https://qopy.app/clip/ABCDEFGH12#..."   # print text / save file
```

Encryption happens locally with the same format as the website (AES-256-GCM, PBKDF2 600k),
so CLI links open in the browser and browser links work with `qopy get`.
The key lives in the part after `#` and is never sent to the server, which is why links stay long:
a short code alone would be guessable.

## Your own devices (short codes, Qopy Pro)

```bash
qopy login                 # confirm the shown code in your browser
qopy pair                  # first device: creates your channel
qopy pair --show           # on a paired device: show the pairing code
qopy pair QP-XXXX-...      # on a new device: join the channel
qopy send notes.txt        # -> K7Q2
qopy get K7Q2              # on any other paired device (or open qopy.app/devices)
qopy ls | qopy rm K7Q2 | qopy devices | qopy revoke ID | qopy logout
```

Paired devices share a random 256-bit channel key that never leaves your devices
(symmetric only: HKDF-SHA-256 + AES-256-GCM). The short code is only a handle inside your
account; without a paired device nothing can be decrypted. Revoked devices are refused by the
server. Use `--link` to create a normal link while paired.

State (session token, device token, channel key) is stored in `~/.config/qopy/state.json` (mode 0600;
`QOPY_CONFIG_DIR` overrides). `QOPY_SERVER` or `--server` points the CLI at a self-hosted instance.

License: AGPL-3.0.
